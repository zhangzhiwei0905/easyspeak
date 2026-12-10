"""Tests for cross-model content audit queue, validation, replacement, and revert."""
from datetime import date, timedelta
import json
import os
import sys
import unittest
from pathlib import Path
from typing import Optional

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

os.environ.setdefault("DATABASE_URL", "sqlite://")

import app.models  # noqa: F401,E402
from app.database import Base, get_db  # noqa: E402
from app.models.content_revision import ContentRevision, ContentRevisionAudit  # noqa: E402
from app.models.daily import DailyContent  # noqa: E402
from app.models.favorite import Favorite  # noqa: E402
from app.models.phrase import Phrase  # noqa: E402
from app.models.word import Word  # noqa: E402
from app.routers import admin  # noqa: E402
from app.schemas.daily import ContentImport  # noqa: E402
from app.utils import gen_jobs  # noqa: E402
from app.utils.content_audit import AUDIT_PROMPT_KEY, compute_payload_hash  # noqa: E402
from app.utils.publication import stage_content  # noqa: E402

ADMIN_KEY = {"X-API-Key": "change-me-in-production"}


def _build_valid_day(
    target: date,
    *,
    difficulty: str = "intermediate",
    cefr_level: str = "B1-B2",
    theme_zh: str = "机场安检",
    theme_en: str = "Airport Security",
    seed: str = "a",
) -> dict:
    phrases = [
        {
            "phrase": f"clear security {seed}{i}",
            "meaning": f"通过安检 {i}",
            "explanation": f"机场安检常用表达 {i}",
            "examples": [
                {
                    "en": f"We need to clear security {seed}{i} before boarding.",
                    "cn": f"登机前我们需要通过安检 {i}。",
                }
            ],
            "source": "场景编写",
        }
        for i in range(10)
    ]
    words = [
        {
            "word": f"luggage_{seed}{i}",
            "phonetic": "/ˈlʌɡɪdʒ/",
            "part_of_speech": "n.",
            "meaning": f"行李 {i}",
            "example": f"Please place your luggage_{seed}{i} on the belt.",
            "example_cn": f"请把你的行李 {i} 放到传送带上。",
            "usage_note": "常用不可数名词",
            "context_meanings": [{"context": "机场安检", "meaning": "随身或托运行李"}],
        }
        for i in range(10)
    ]
    return {
        "date": target.isoformat(),
        "theme_zh": theme_zh,
        "theme_en": theme_en,
        "category": "travel",
        "category_zh": "旅行出行",
        "difficulty": difficulty,
        "cefr_level": cefr_level,
        "introduction": "今天学习机场安检常用表达。",
        "practice_tips": "结合托盘和随身物品场景大声跟读。",
        "phrases": phrases,
        "words": words,
    }


def _dim_scores(val: int = 85) -> dict:
    return {
        "topic_relevance": val,
        "difficulty_fit": val,
        "authenticity": val,
        "quiz_readiness": val,
        "accuracy": val,
    }


class ContentAuditTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        cls.SessionLocal = sessionmaker(
            autocommit=False,
            autoflush=False,
            expire_on_commit=False,
            bind=cls.engine,
        )
        Base.metadata.create_all(bind=cls.engine)

        app = FastAPI()
        app.include_router(admin.router, prefix="/api/v1/admin")

        def override_db():
            db = cls.SessionLocal()
            try:
                yield db
            finally:
                db.close()

        app.dependency_overrides[get_db] = override_db
        cls.client = TestClient(app)

    def setUp(self):
        Base.metadata.drop_all(bind=self.engine)
        Base.metadata.create_all(bind=self.engine)
        gen_jobs.reset()
        self._orig_jobs_db = gen_jobs.SessionLocal
        gen_jobs.SessionLocal = self.SessionLocal

    def tearDown(self):
        gen_jobs.SessionLocal = self._orig_jobs_db
        gen_jobs.reset()

    def _stage_with_job(
        self,
        day_dict: dict,
        *,
        model_name: str = "qwen3.5-plus",
        image_path: Optional[str] = "cover-1.png",
    ) -> ContentRevision:
        with self.SessionLocal() as db:
            rev = stage_content(db, ContentImport.model_validate(day_dict))
            if image_path:
                rev.image_path = image_path
                db.commit()
                db.refresh(rev)
            job = gen_jobs.new_job(
                "autofill",
                day_dict["date"],
                model=model_name,
                db=db,
                revision_id=rev.id,
                difficulty=day_dict["difficulty"],
            )
            gen_jobs.record_done(job, {"revision_id": rev.id}, "ok", model=model_name, db=db)
            return rev

    def test_audit_prompt_registered_in_ai_config(self):
        res = self.client.get("/api/v1/admin/ai/config", headers=ADMIN_KEY)
        self.assertEqual(res.status_code, 200)
        prompts = {p["key"]: p for p in res.json()["prompts"]}
        self.assertIn(AUDIT_PROMPT_KEY, prompts)
        self.assertTrue(prompts[AUDIT_PROMPT_KEY]["is_default"])
        self.assertIn("{guide_beginner}", prompts[AUDIT_PROMPT_KEY]["value"])

        upd = self.client.put(
            "/api/v1/admin/ai/config",
            headers=ADMIN_KEY,
            json={"prompts": {AUDIT_PROMPT_KEY: "自定义审计模板 {guide_intermediate}"}},
        )
        self.assertEqual(upd.status_code, 200)
        custom = next(p for p in upd.json()["prompts"] if p["key"] == AUDIT_PROMPT_KEY)
        self.assertFalse(custom["is_default"])
        self.assertIn("自定义审计模板", custom["value"])

        reset = self.client.put(
            "/api/v1/admin/ai/config",
            headers=ADMIN_KEY,
            json={"prompts": {AUDIT_PROMPT_KEY: ""}},
        )
        self.assertEqual(reset.status_code, 200)
        restored = next(p for p in reset.json()["prompts"] if p["key"] == AUDIT_PROMPT_KEY)
        self.assertTrue(restored["is_default"])

    def test_audit_queue_groups_same_day_and_is_blind(self):
        d1 = date(2099, 12, 10)
        d2 = date(2099, 12, 11)
        prev_day = date(2099, 12, 9)

        # Historical published intermediate phrase for recent_phrases check
        with self.SessionLocal() as db:
            dc = DailyContent(
                date=prev_day,
                difficulty="intermediate",
                cefr_level="B1-B2",
                theme_zh="值机",
                theme_en="Check In",
                category="travel",
                category_zh="旅行出行",
                status="published",
            )
            db.add(dc)
            db.flush()
            db.add(Phrase(
                content_id=dc.id,
                phrase="check your bag",
                meaning="托运行李",
                explanation="机场托运",
                sort_order=0,
            ))
            db.commit()

        self._stage_with_job(_build_valid_day(d1, difficulty="advanced", cefr_level="C1-C2", seed="adv"))
        self._stage_with_job(_build_valid_day(d1, difficulty="beginner", cefr_level="A1-A2", seed="beg"))
        self._stage_with_job(_build_valid_day(d1, difficulty="intermediate", cefr_level="B1-B2", seed="int"))
        self._stage_with_job(_build_valid_day(d2, difficulty="intermediate", cefr_level="B1-B2", seed="d2"))

        res = self.client.get("/api/v1/admin/content/revisions/audit-queue?limit=3", headers=ADMIN_KEY)
        self.assertEqual(res.status_code, 200, res.text)
        body = res.json()
        self.assertEqual(body["total_unaudited"], 4)
        self.assertEqual(len(body["items"]), 3)
        self.assertEqual([i["difficulty"] for i in body["items"]], ["beginner", "intermediate", "advanced"])
        self.assertNotIn("generator_model", body["items"][0])
        self.assertNotIn("qwen3.5-plus", json.dumps(body["items"], ensure_ascii=False))
        self.assertNotIn("{guide_beginner}", body["audit_prompt"])
        self.assertIn("CEFR A1", body["audit_prompt"])
        self.assertIn("美式 IPA 与英式 IPA 均可接受", body["audit_prompt"])

        inter_item = body["items"][1]
        self.assertIn("check your bag", inter_item["recent_phrases"])
        self.assertEqual(len(inter_item["sibling_tiers"]), 2)

        # Filtering by target_date strictly scopes to that date
        res_d2 = self.client.get(
            f"/api/v1/admin/content/revisions/audit-queue?limit=3&target_date={d2.isoformat()}",
            headers=ADMIN_KEY,
        )
        self.assertEqual(res_d2.status_code, 200, res_d2.text)
        body_d2 = res_d2.json()
        self.assertEqual(body_d2["total_unaudited"], 1)
        self.assertEqual([i["date"] for i in body_d2["items"]], [d2.isoformat()])

        res_none = self.client.get(
            "/api/v1/admin/content/revisions/audit-queue?limit=3&target_date=2099-12-28",
            headers=ADMIN_KEY,
        )
        self.assertEqual(res_none.status_code, 200, res_none.text)
        self.assertEqual(res_none.json()["items"], [])

    def test_pass_revised_flag_revert_and_filter_flow(self):
        d1 = date(2099, 12, 12)
        d2 = date(2099, 12, 13)
        d3 = date(2099, 12, 14)

        rev_pass = self._stage_with_job(_build_valid_day(d1, difficulty="beginner", cefr_level="A1-A2", seed="p"))
        rev_rev = self._stage_with_job(_build_valid_day(d2, difficulty="intermediate", cefr_level="B1-B2", seed="r"))
        rev_flag = self._stage_with_job(_build_valid_day(d3, difficulty="advanced", cefr_level="C1-C2", seed="f"))

        # 1. Submit PASS
        h_pass = compute_payload_hash(rev_pass.payload_json)
        r1 = self.client.post(
            f"/api/v1/admin/content/revisions/{rev_pass.id}/audit",
            headers=ADMIN_KEY,
            json={
                "auditor_model": "gemini-4-neon-high",
                "expected_payload_hash": h_pass,
                "verdict": "pass",
                "overall_score": 91,
                "dimension_scores": _dim_scores(91),
                "summary": "主题与A1-A2难度高度匹配，例句简短清晰。",
                "phrase_reviews": [
                    {"index": 0, "original_text": "clear security p0", "action": "keep", "score": 92, "estimated_cefr": "A2", "comment": "自然"}
                ],
                "word_reviews": [],
            },
        )
        self.assertEqual(r1.status_code, 200, r1.text)
        b1 = r1.json()
        self.assertEqual(b1["audit_status"], "pass")
        self.assertEqual(b1["audit"]["generator_model"], "qwen3.5-plus")
        self.assertEqual(b1["audit"]["auditor_model"], "gemini-4-neon-high")
        self.assertFalse(b1["audit"]["can_revert"])

        # 2. Submit REVISED with 1 phrase replacement + 1 word replacement + meta update
        h_rev = compute_payload_hash(rev_rev.payload_json)
        r2 = self.client.post(
            f"/api/v1/admin/content/revisions/{rev_rev.id}/audit",
            headers=ADMIN_KEY,
            json={
                "auditor_model": "gemini-4-neon-high",
                "expected_payload_hash": h_rev,
                "verdict": "revised",
                "overall_score": 74,
                "post_revision_score": 92,
                "dimension_scores": _dim_scores(74),
                "summary": "整体实用，但第1条短语与第1个单词难度偏低，已替换。",
                "cross_tier_note": "中级比初级更具交际策略性。",
                "phrase_reviews": [
                    {
                        "index": 0,
                        "original_text": "clear security r0",
                        "action": "replace",
                        "score": 60,
                        "estimated_cefr": "A2",
                        "issues": ["difficulty_too_low"],
                        "comment": "偏基础且与编号模板化",
                        "replace_reason": "替换为更贴合B2语境的高频机场沟通短语",
                        "replacement": {
                            "phrase": "declare at customs",
                            "meaning": "向海关申报",
                            "explanation": "入境或过关时主动申报携带物品的地道表达。",
                            "examples": [{"en": "Passengers carrying gifts should declare at customs upon arrival.", "cn": "携带礼物的旅客应在抵达时向海关申报。"}],
                            "source": "场景编写",
                        },
                    }
                ],
                "word_reviews": [
                    {
                        "index": 0,
                        "original_text": "luggage_r0",
                        "action": "replace",
                        "score": 58,
                        "estimated_cefr": "A1",
                        "issues": ["difficulty_too_low"],
                        "comment": "过浅",
                        "replace_reason": "替换为 B2 常用安检动词 confiscate",
                        "replacement": {
                            "word": "confiscate",
                            "phonetic": "/ˈkɒnfɪskeɪt/",
                            "part_of_speech": "v.",
                            "meaning": "没收，扣留",
                            "example": "Security officers had to confiscate the oversized bottle.",
                            "example_cn": "安检人员不得不扣留了那个超尺寸瓶子。",
                            "usage_note": "常用于官方或安检场合，及物动词。",
                            "context_meanings": [{"context": "机场安检", "meaning": "依法扣留违禁品"}],
                        },
                    }
                ],
                "meta_updates": {"practice_tips": "重点练习海关申报和安检沟通中的礼貌询问。"},
            },
        )
        self.assertEqual(r2.status_code, 200, r2.text)
        b2 = r2.json()
        self.assertEqual(b2["audit_status"], "revised")
        self.assertTrue(b2["audit"]["can_revert"])
        self.assertEqual(b2["audit"]["replaced_phrase_count"], 1)
        self.assertEqual(b2["audit"]["replaced_word_count"], 1)
        self.assertEqual(b2["content"]["phrases"][0]["phrase"], "declare at customs")
        self.assertEqual(b2["content"]["words"][0]["word"], "confiscate")
        self.assertEqual(b2["content"]["theme_zh"], "机场安检")
        self.assertTrue(b2["cover_image_url"])
        self.assertEqual(b2["audit"]["phrase_reviews"][0]["before"]["phrase"], "clear security r0")
        self.assertEqual(b2["audit"]["word_reviews"][0]["before"]["word"], "luggage_r0")

        # 3. Submit FLAG
        h_flag = compute_payload_hash(rev_flag.payload_json)
        r3 = self.client.post(
            f"/api/v1/admin/content/revisions/{rev_flag.id}/audit",
            headers=ADMIN_KEY,
            json={
                "auditor_model": "gemini-4-neon-high",
                "expected_payload_hash": h_flag,
                "verdict": "flag",
                "overall_score": 48,
                "dimension_scores": _dim_scores(48),
                "summary": "大量词条与高级 C1-C2 定位严重不符，建议直接驳回重生成。",
                "phrase_reviews": [],
                "word_reviews": [],
            },
        )
        self.assertEqual(r3.status_code, 200, r3.text)
        self.assertEqual(r3.json()["audit_status"], "flag")

        # Queue should now be empty!
        q_empty = self.client.get("/api/v1/admin/content/revisions/audit-queue", headers=ADMIN_KEY)
        self.assertEqual(q_empty.status_code, 200)
        self.assertEqual(q_empty.json()["items"], [])

        # Filter by audit_state
        f_rev = self.client.get("/api/v1/admin/content/revisions?audit_state=revised", headers=ADMIN_KEY)
        self.assertEqual(f_rev.status_code, 200)
        self.assertEqual([i["id"] for i in f_rev.json()["items"]], [rev_rev.id])
        self.assertEqual(
            f_rev.json()["items"][0]["audit"]["replacements_preview"],
            [
                {"kind": "phrase", "index": 0, "before": "clear security r0", "after": "declare at customs"},
                {"kind": "word", "index": 0, "before": "luggage_r0", "after": "confiscate"},
            ],
        )

        # Revert rev_rev back to original
        reverted = self.client.post(
            f"/api/v1/admin/content/revisions/{rev_rev.id}/audit/revert",
            headers=ADMIN_KEY,
        )
        self.assertEqual(reverted.status_code, 200, reverted.text)
        rb = reverted.json()
        self.assertEqual(rb["audit_status"], "reverted")
        self.assertEqual(rb["audit"]["replacements_preview"], [])
        self.assertFalse(rb["audit"]["can_revert"])
        self.assertEqual(rb["content"]["phrases"][0]["phrase"], "clear security r0")
        self.assertEqual(rb["content"]["words"][0]["word"], "luggage_r0")

        # Reverted revision should NOT re-enter auto audit-queue
        q_after_revert = self.client.get("/api/v1/admin/content/revisions/audit-queue", headers=ADMIN_KEY)
        self.assertEqual(q_after_revert.json()["items"], [])

        # Still filterable by audit_state=reverted
        f_reverted = self.client.get("/api/v1/admin/content/revisions?audit_state=reverted", headers=ADMIN_KEY)
        self.assertEqual([i["id"] for i in f_reverted.json()["items"]], [rev_rev.id])

        # Converged audit_state aliases: passed (= pass + revised), pending_audit (= unaudited + reverted)
        # Re-seed one revised revision on a new date so both pass and revised exist
        d_new = date(2099, 12, 16)
        with self.SessionLocal() as db:
            rev_new_rev = stage_content(db, ContentImport.model_validate(_build_valid_day(d_new, difficulty="beginner", cefr_level="A1-A2", seed="n")))
            rev_new_un = stage_content(db, ContentImport.model_validate(_build_valid_day(d_new, difficulty="intermediate", cefr_level="B1-B2", seed="u")))
            h_new = compute_payload_hash(json.loads(rev_new_rev.payload_json))
        self.assertEqual(
            self.client.post(
                f"/api/v1/admin/content/revisions/{rev_new_rev.id}/audit",
                headers=ADMIN_KEY,
                json={
                    "auditor_model": "gemini-4-neon-high",
                    "expected_payload_hash": h_new,
                    "verdict": "revised",
                    "overall_score": 76,
                    "post_revision_score": 92,
                    "dimension_scores": _dim_scores(80),
                    "summary": "refined",
                    "phrase_reviews": [
                        {
                            "index": 0,
                            "action": "replace",
                            "score": 65,
                            "comment": "too simple",
                            "replacement": {
                                "phrase": "proceed to boarding",
                                "meaning": "前往登机",
                                "explanation": "登机口常用",
                                "examples": [{"en": "Please proceed to boarding gate 5.", "cn": "请前往5号登机口。"}],
                                "source": "场景编写",
                            },
                        }
                    ],
                },
            ).status_code,
            200,
        )
        passed = self.client.get("/api/v1/admin/content/revisions?audit_state=passed", headers=ADMIN_KEY).json()
        self.assertEqual({i["id"] for i in passed["items"]}, {rev_pass.id, rev_new_rev.id})
        pending_audit = self.client.get("/api/v1/admin/content/revisions?audit_state=pending_audit", headers=ADMIN_KEY).json()
        self.assertEqual({i["id"] for i in pending_audit["items"]}, {rev_rev.id, rev_new_un.id})

        # day_summaries aggregates full-day generation & AI conclusion even when status=pending filters out approved
        self.assertEqual(self.client.post(f"/api/v1/admin/content/revisions/{rev_new_rev.id}/publish", headers=ADMIN_KEY).status_code, 200)
        pending_only = self.client.get("/api/v1/admin/content/revisions?status=pending", headers=ADMIN_KEY).json()
        d_new_summary = pending_only["day_summaries"][d_new.isoformat()]
        self.assertEqual(d_new_summary["generated_count"], 2)
        self.assertEqual(d_new_summary["generated_tiers"], ["beginner", "intermediate"])
        self.assertEqual(d_new_summary["audited_count"], 1)
        self.assertEqual(d_new_summary["ai_pass_count"], 1)
        self.assertEqual(d_new_summary["ai_revised_count"], 1)
        self.assertEqual(d_new_summary["replaced_total"], 1)
        self.assertEqual(d_new_summary["approved_count"], 1)
        self.assertEqual(d_new_summary["pending_count"], 1)
        self.assertEqual(d_new_summary["avg_score"], 92)

    def test_audit_validation_optimistic_lock_and_referenced_guards(self):
        d = date(2099, 12, 15)
        # Seed live content with a referenced phrase so replacement revision protects it
        with self.SessionLocal() as db:
            live = DailyContent(
                date=d,
                difficulty="intermediate",
                cefr_level="B1-B2",
                theme_zh="机场安检",
                theme_en="Airport Security",
                category="travel",
                category_zh="旅行出行",
                status="published",
            )
            db.add(live)
            db.flush()
            p0 = Phrase(
                content_id=live.id,
                phrase="clear security x0",
                meaning="通过安检",
                explanation="常用",
                sort_order=0,
            )
            db.add(p0)
            db.flush()
            db.add(Favorite(openid="u1", phrase_id=p0.id))
            db.commit()

        rev = self._stage_with_job(_build_valid_day(d, difficulty="intermediate", cefr_level="B1-B2", seed="x"))
        valid_hash = compute_payload_hash(rev.payload_json)

        # Wrong hash -> 409
        bad_hash = self.client.post(
            f"/api/v1/admin/content/revisions/{rev.id}/audit",
            headers=ADMIN_KEY,
            json={
                "auditor_model": "gemini-4-neon-high",
                "expected_payload_hash": "deadbeef12345678",
                "verdict": "pass",
                "overall_score": 88,
                "dimension_scores": _dim_scores(88),
                "summary": "ok",
            },
        )
        self.assertEqual(bad_hash.status_code, 409)

        # Replacement phrase that doesn't appear verbatim in example -> 422
        bad_blank = self.client.post(
            f"/api/v1/admin/content/revisions/{rev.id}/audit",
            headers=ADMIN_KEY,
            json={
                "auditor_model": "gemini-4-neon-high",
                "expected_payload_hash": valid_hash,
                "verdict": "revised",
                "overall_score": 70,
                "post_revision_score": 88,
                "dimension_scores": _dim_scores(70),
                "summary": "replaced phrase 1",
                "phrase_reviews": [
                    {
                        "index": 1,
                        "action": "replace",
                        "score": 60,
                        "comment": "bad",
                        "replacement": {
                            "phrase": "pass through screening",
                            "meaning": "通过安检",
                            "explanation": "机场安检表达",
                            "examples": [{"en": "Everyone must passed through screening quickly.", "cn": "大家必须快速通过安检。"}],
                            "source": "场景编写",
                        },
                    }
                ],
            },
        )
        self.assertEqual(bad_blank.status_code, 422)
        self.assertIn("填空", bad_blank.json()["detail"])

        # Attempting to replace locked phrase (index 0: clear security x0) -> 422
        locked_fail = self.client.post(
            f"/api/v1/admin/content/revisions/{rev.id}/audit",
            headers=ADMIN_KEY,
            json={
                "auditor_model": "gemini-4-neon-high",
                "expected_payload_hash": valid_hash,
                "verdict": "revised",
                "overall_score": 70,
                "post_revision_score": 88,
                "dimension_scores": _dim_scores(70),
                "summary": "try replace locked",
                "phrase_reviews": [
                    {
                        "index": 0,
                        "action": "replace",
                        "score": 60,
                        "comment": "bad",
                        "replacement": {
                            "phrase": "empty your pockets",
                            "meaning": "掏空口袋",
                            "explanation": "安检时掏空口袋",
                            "examples": [{"en": "Please empty your pockets before walking through the gate.", "cn": "过门前请掏空口袋。"}],
                            "source": "场景编写",
                        },
                    }
                ],
            },
        )
        self.assertEqual(locked_fail.status_code, 422)
        self.assertIn("已有用户学习/收藏记录", locked_fail.json()["detail"])

        # Publish then try to audit -> 409
        pub = self.client.post(f"/api/v1/admin/content/revisions/{rev.id}/publish", headers=ADMIN_KEY)
        self.assertEqual(pub.status_code, 200)
        after_pub = self.client.post(
            f"/api/v1/admin/content/revisions/{rev.id}/audit",
            headers=ADMIN_KEY,
            json={
                "auditor_model": "gemini-4-neon-high",
                "expected_payload_hash": valid_hash,
                "verdict": "pass",
                "overall_score": 90,
                "dimension_scores": _dim_scores(90),
                "summary": "ok",
            },
        )
        self.assertEqual(after_pub.status_code, 409)


if __name__ == "__main__":
    unittest.main()

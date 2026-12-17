import json
import os
import sys
import threading
import time
import unittest
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import AsyncMock, patch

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
from app.models.content_revision import ContentRevision  # noqa: E402
from app.models.daily import DailyContent  # noqa: E402
from app.models.favorite import Favorite  # noqa: E402
from app.models.learn_session import LearnSession  # noqa: E402
from app.models.memory import MemoryState  # noqa: E402
from app.models.phrase import Phrase  # noqa: E402
from app.models.user import User, UserProgress  # noqa: E402
from app.models.word import Word  # noqa: E402
from app.routers import admin  # noqa: E402
from app.utils import content_gen, gen_jobs  # noqa: E402
from app.utils.provider import set_setting  # noqa: E402

ADMIN_KEY = {"X-API-Key": "change-me-in-production"}


def make_generated_day(
    target: date,
    *,
    difficulty: str = "intermediate",
    theme_zh: str = "候机室买咖啡",
    theme_en: str = "Buying Coffee at the Gate",
    category: str = "travel",
    category_zh: str = "旅行出行",
    phrase_prefix: str = "grab a cup",
) -> dict:
    cefr_map = {"beginner": "A1-A2", "intermediate": "B1-B2", "advanced": "C1-C2"}
    return {
        "date": target.isoformat(),
        "difficulty": difficulty,
        "cefr_level": cefr_map[difficulty],
        "theme_zh": theme_zh,
        "theme_en": theme_en,
        "category": category,
        "category_zh": category_zh,
        "introduction": f"{theme_zh}（{difficulty}）导语",
        "practice_tips": f"{theme_zh}（{difficulty}）练习建议",
        "phrases": [
            {
                "phrase": f"{phrase_prefix} {difficulty} {idx}",
                "meaning": f"短语释义 {difficulty} {idx}",
                "explanation": "地道表达解析",
                "examples": [
                    {
                        "en": f"Let us {phrase_prefix} {difficulty} {idx} before boarding.",
                        "cn": f"登机前先来一句 {idx}。",
                    }
                ],
                "source": "场景编写",
            }
            for idx in range(10)
        ],
        "words": [
            {
                "word": f"vocab{difficulty}{idx}",
                "phonetic": "/vəˈkæb/",
                "part_of_speech": "n.",
                "meaning": f"单词释义 {difficulty} {idx}",
                "example": f"Use vocab{difficulty}{idx} naturally in speech.",
                "example_cn": f"自然使用单词 {idx}。",
                "usage_note": "注意语境",
                "context_meanings": [{"context": "日常", "meaning": f"语境词义 {idx}"}],
            }
            for idx in range(10)
        ],
    }


class AdminReplaceThemeTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        cls.SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=cls.engine)
        Base.metadata.create_all(bind=cls.engine)

        app = FastAPI()
        app.include_router(admin.router, prefix="/api/v1/admin", tags=["admin"])

        def override_get_db():
            db = cls.SessionLocal()
            try:
                yield db
            finally:
                db.close()

        app.dependency_overrides[get_db] = override_get_db
        cls.client = TestClient(app)

    def setUp(self):
        Base.metadata.drop_all(bind=self.engine)
        Base.metadata.create_all(bind=self.engine)
        gen_jobs.reset()
        self._orig_jobs_db = gen_jobs.SessionLocal
        gen_jobs.SessionLocal = self.SessionLocal
        self.target = date.today() + timedelta(days=2)

        with self.SessionLocal() as db:
            set_setting(db, "ai.api_key", "sk-replace-theme-test")
            set_setting(db, "ai.model", "test-content-model")
            db.add(User(openid="learner-1"))

            for idx, diff in enumerate(("beginner", "intermediate", "advanced"), start=1):
                cefr = {"beginner": "A1-A2", "intermediate": "B1-B2", "advanced": "C1-C2"}[diff]
                payload = make_generated_day(
                    self.target,
                    difficulty=diff,
                    theme_zh="机场值机",
                    theme_en="Airport Check-in",
                    category="travel",
                    category_zh="旅行出行",
                    phrase_prefix=f"check in {idx}",
                )
                db.add(ContentRevision(
                    id=f"rev-{diff}",
                    target_date=self.target,
                    difficulty=diff,
                    cefr_level=cefr,
                    payload_json=json.dumps(payload, ensure_ascii=False),
                    base_hash="absent",
                    status="approved" if diff == "intermediate" else "pending",
                    scheduled_date=self.target if diff == "intermediate" else None,
                    image_path="old-airport-cover.webp",
                ))
            db.commit()

    def tearDown(self):
        gen_jobs.SessionLocal = self._orig_jobs_db
        gen_jobs.reset()

    def _start_and_wait_replace(self, body: dict) -> tuple[int, dict]:
        resp = self.client.post(
            f"/api/v1/admin/content/day/{self.target.isoformat()}/replace-theme",
            headers=ADMIN_KEY,
            json=body,
        )
        if resp.status_code != 200:
            return resp.status_code, resp.json()
        job_id = resp.json()["job_id"]
        deadline = time.time() + 10
        thread = next(
            (t for t in threading.enumerate() if t.name == f"gen-job-{job_id}"),
            None,
        )
        while thread and thread.is_alive() and time.time() < deadline:
            time.sleep(0.05)
        if thread and thread.is_alive():
            raise AssertionError(f"replace-theme job {job_id} timed out")
        job = self.client.get(f"/api/v1/admin/generate/job/{job_id}", headers=ADMIN_KEY).json()
        return 200, job

    def test_preview_and_guard_block_when_learner_records_exist(self):
        # Unreferenced date (even with DailyContent rows) is allowed
        with self.SessionLocal() as db:
            dc = DailyContent(
                id=10,
                date=self.target,
                difficulty="intermediate",
                cefr_level="B1-B2",
                theme_zh="机场值机",
                theme_en="Airport Check-in",
                category="travel",
                category_zh="旅行出行",
                status="hidden",
            )
            db.add(dc)
            db.flush()
            db.add(Phrase(id=101, content_id=dc.id, phrase="board on time", meaning="准时登机", explanation="按时登机"))
            db.add(Word(id=201, content_id=dc.id, word="luggage", meaning="行李"))
            db.commit()

        preview = self.client.get(
            f"/api/v1/admin/content/day/{self.target.isoformat()}/replace-theme-preview",
            headers=ADMIN_KEY,
        )
        self.assertEqual(preview.status_code, 200)
        self.assertTrue(preview.json()["can_replace"])
        self.assertEqual(preview.json()["theme_zh"], "机场值机")

        # 1) Block on UserProgress
        with self.SessionLocal() as db:
            up = UserProgress(openid="learner-1", phrase_id=101, mastery=1)
            db.add(up)
            db.commit()
            up_id = up.id

        blocked_preview = self.client.get(
            f"/api/v1/admin/content/day/{self.target.isoformat()}/replace-theme-preview",
            headers=ADMIN_KEY,
        ).json()
        self.assertFalse(blocked_preview["can_replace"])
        self.assertIn("学员", blocked_preview["blocked_reason"])

        code, err = self._start_and_wait_replace({"mode": "auto"})
        self.assertEqual(code, 409)
        self.assertIn("学员", err["detail"])

        # Remove UserProgress and verify Favorite, LearnSession, MemoryState also block
        with self.SessionLocal() as db:
            db.query(UserProgress).filter_by(id=up_id).delete()
            fav = Favorite(openid="learner-1", word_id=201)
            db.add(fav)
            db.commit()
            fav_id = fav.id
        self.assertFalse(
            self.client.get(
                f"/api/v1/admin/content/day/{self.target.isoformat()}/replace-theme-preview",
                headers=ADMIN_KEY,
            ).json()["can_replace"]
        )

        with self.SessionLocal() as db:
            db.query(Favorite).filter_by(id=fav_id).delete()
            ls = LearnSession(openid="learner-1", content_id=10, learn_type="phrase", total_items=1)
            db.add(ls)
            db.commit()
            ls_id = ls.id
        self.assertFalse(
            self.client.get(
                f"/api/v1/admin/content/day/{self.target.isoformat()}/replace-theme-preview",
                headers=ADMIN_KEY,
            ).json()["can_replace"]
        )

        with self.SessionLocal() as db:
            db.query(LearnSession).filter_by(id=ls_id).delete()
            ms = MemoryState(
                openid="learner-1",
                item_type="word",
                item_id=201,
                word_id=201,
                step=1,
                due_on=self.target,
                acquired_on=self.target,
                acquired_at=datetime.now(timezone.utc),
                version=1,
            )
            db.add(ms)
            db.commit()
        self.assertFalse(
            self.client.get(
                f"/api/v1/admin/content/day/{self.target.isoformat()}/replace-theme-preview",
                headers=ADMIN_KEY,
            ).json()["can_replace"]
        )

    def test_custom_mode_validation_rejects_bad_inputs(self):
        bad_cat = self.client.post(
            f"/api/v1/admin/content/day/{self.target.isoformat()}/replace-theme",
            headers=ADMIN_KEY,
            json={"mode": "custom", "category": "unknown", "theme_zh": "周末早午餐"},
        )
        self.assertEqual(bad_cat.status_code, 422)

        short_theme = self.client.post(
            f"/api/v1/admin/content/day/{self.target.isoformat()}/replace-theme",
            headers=ADMIN_KEY,
            json={"mode": "custom", "category": "life", "theme_zh": "茶"},
        )
        self.assertEqual(short_theme.status_code, 422)

    def test_auto_replace_excludes_old_theme_atomically_stages_3_tiers_without_old_cover(self):
        seen_calls: list[dict] = []

        async def fake_generate_day_content(db, target, **kwargs):
            diff = kwargs["difficulty"]
            seen_calls.append({"difficulty": diff, **kwargs})
            if diff == "intermediate":
                self.assertTrue(kwargs.get("force_new_theme"))
                self.assertEqual(kwargs.get("override_category"), "work")
                excluded = kwargs.get("extra_excluded_themes") or []
                self.assertTrue(any(zh == "机场值机" for _, zh, _ in excluded))
                return make_generated_day(
                    target,
                    difficulty="intermediate",
                    theme_zh="职场站会同步",
                    theme_en="Daily Standup Sync",
                    category="work",
                    category_zh="职场商务",
                    phrase_prefix="touch base",
                )
            locked = kwargs.get("override_theme") or {}
            self.assertEqual(locked.get("theme_zh"), "职场站会同步")
            self.assertEqual(locked.get("theme_en"), "Daily Standup Sync")
            self.assertEqual(locked.get("category"), "work")
            return make_generated_day(
                target,
                difficulty=diff,
                theme_zh=locked["theme_zh"],
                theme_en=locked["theme_en"],
                category=locked["category"],
                category_zh=locked["category_zh"],
                phrase_prefix="loop back",
            )

        with (
            patch.object(gen_jobs, "generate_day_content", side_effect=fake_generate_day_content),
            patch.object(gen_jobs, "start_revision_image_job_safely", return_value={"id": "cov-1"}) as mock_cover,
        ):
            code, job = self._start_and_wait_replace({"mode": "auto", "category": "work"})

        self.assertEqual(code, 200)
        self.assertEqual(job["status"], "done", job)
        self.assertEqual(job["result"]["theme_zh"], "职场站会同步")
        self.assertEqual(job["result"]["previous_theme_zh"], "机场值机")
        self.assertEqual(len(seen_calls), 3)
        self.assertEqual(seen_calls[0]["difficulty"], "intermediate")
        self.assertEqual({seen_calls[1]["difficulty"], seen_calls[2]["difficulty"]}, {"beginner", "advanced"})
        mock_cover.assert_called_once()

        with self.SessionLocal() as db:
            old_revs = db.query(ContentRevision).filter(ContentRevision.id.in_(["rev-beginner", "rev-intermediate", "rev-advanced"])).all()
            self.assertEqual(len(old_revs), 3)
            self.assertTrue(all(r.status == "rejected" for r in old_revs))

            new_revs = (
                db.query(ContentRevision)
                .filter(
                    ContentRevision.target_date == self.target,
                    ContentRevision.status == "pending",
                )
                .all()
            )
            self.assertEqual(len(new_revs), 3)
            self.assertEqual({r.difficulty for r in new_revs}, {"beginner", "intermediate", "advanced"})
            for r in new_revs:
                self.assertIsNone(r.image_path)
                payload = json.loads(r.payload_json)
                self.assertEqual(payload["theme_zh"], "职场站会同步")
                self.assertEqual(payload["category"], "work")
            mock_cover.assert_called_once_with(next(r.id for r in new_revs if r.difficulty == "intermediate"))

    def test_custom_mode_fills_blank_english_title_and_locks_across_tiers(self):
        # Exercise real build_prompt + generate_day_content with mocked _chat
        def make_model_json(diff: str, theme_zh: str, theme_en: str) -> str:
            payload = make_generated_day(
                self.target,
                difficulty=diff,
                theme_zh=theme_zh,
                theme_en=theme_en,
                category="life",
                category_zh="生活场景",
                phrase_prefix="brew fresh",
            )
            return json.dumps(payload, ensure_ascii=False)

        async def fake_chat(cfg, messages, **kwargs):
            text = messages[0]["content"]
            if "A1–A2" in text or "A1-A2" in text or "beginner" in text:
                return make_model_json("beginner", "手冲咖啡体验", "Should Stay Locked")
            if "C1–C2" in text or "C1-C2" in text or "advanced" in text:
                return make_model_json("advanced", "手冲咖啡体验", "Should Stay Locked")
            return make_model_json("intermediate", "手冲咖啡体验", "Pour-Over Coffee")

        with (
            patch.object(content_gen, "_chat", side_effect=fake_chat),
            patch.object(gen_jobs, "start_revision_image_job_safely", return_value=None),
        ):
            code, job = self._start_and_wait_replace({
                "mode": "custom",
                "category": "life",
                "theme_zh": "手冲咖啡体验",
                "theme_en": "",
            })

        self.assertEqual(code, 200)
        self.assertEqual(job["status"], "done", job)
        self.assertEqual(job["result"]["theme_zh"], "手冲咖啡体验")
        self.assertEqual(job["result"]["theme_en"], "Pour-Over Coffee")

        with self.SessionLocal() as db:
            new_revs = (
                db.query(ContentRevision)
                .filter(ContentRevision.target_date == self.target, ContentRevision.status == "pending")
                .all()
            )
            self.assertEqual(len(new_revs), 3)
            for r in new_revs:
                payload = json.loads(r.payload_json)
                self.assertEqual(payload["theme_zh"], "手冲咖啡体验")
                self.assertEqual(payload["theme_en"], "Pour-Over Coffee")
                self.assertEqual(payload["category"], "life")

    def test_failure_in_sibling_tier_preserves_existing_active_revisions(self):
        async def failing_generate(db, target, **kwargs):
            diff = kwargs["difficulty"]
            if diff == "advanced":
                raise RuntimeError("mock advanced timeout")
            return make_generated_day(
                target,
                difficulty=diff,
                theme_zh="新主题",
                theme_en="New Theme",
                category="life",
                category_zh="生活场景",
                phrase_prefix="stay calm",
            )

        with patch.object(gen_jobs, "generate_day_content", side_effect=failing_generate):
            code, job = self._start_and_wait_replace({"mode": "auto"})

        self.assertEqual(code, 200)
        self.assertEqual(job["status"], "failed")
        self.assertIn("mock advanced timeout", job["error"])

        with self.SessionLocal() as db:
            revs = db.query(ContentRevision).filter_by(target_date=self.target).all()
            self.assertEqual(len(revs), 3)
            by_id = {r.id: r for r in revs}
            self.assertEqual(by_id["rev-intermediate"].status, "approved")
            self.assertEqual(by_id["rev-beginner"].status, "pending")
            self.assertEqual(by_id["rev-advanced"].status, "pending")
            self.assertEqual(by_id["rev-intermediate"].image_path, "old-airport-cover.webp")


if __name__ == "__main__":
    unittest.main()

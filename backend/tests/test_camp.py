"""Comprehensive unit and API tests for the 7-day travel camp."""
import asyncio
from datetime import date, datetime, timedelta
import json
import re
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import app.models  # noqa: F401
from app.camp.registry import CAMP_LIST, all_camp_expressions, get_camp_day, get_camp_rendered
from app.camp.travel_content import CITY_ZH, TRAVEL_CAMP, all_expressions, get_day
from app.database import Base, get_db
from app.models.camp import CampAttempt, CampEnrollment, CampOrder, CampRedeemCode, CampRoleplaySession
from app.models.learning_funnel import LearningFunnelEvent
from app.models.quota import QuotaTransaction, UserQuota
from app.models.user import User
from app.routers import admin_camp, camp, learn, quota as quota_router
from app.routers.auth import get_current_user
from app.utils import camp as camp_utils
from app.utils import camp_ai, quota as quota_utils, ratelimit, speaking_audio, speaking_evaluator

ADMIN_HEADERS = {"X-API-Key": "change-me-in-production"}
OPENID_8678 = "sms:13800008678"
OPENID_OTHER = "sms:13800001234"
OPENID_EMAIL = "email:traveler@example.com"


class CampTestBase(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        self.SessionLocal = sessionmaker(bind=self.engine, expire_on_commit=False, autoflush=False)
        Base.metadata.create_all(self.engine)
        ratelimit._buckets.clear()

        self.db = self.SessionLocal()
        self.db.add_all([
            User(openid=OPENID_8678, nickname="Alice8678"),
            User(openid=OPENID_OTHER, nickname="Bob1234"),
            User(openid=OPENID_EMAIL, email="traveler@example.com", nickname="EmailUser"),
        ])
        self.db.commit()

        app = FastAPI()
        app.include_router(camp.router, prefix="/api/v1/camp")
        app.include_router(admin_camp.router, prefix="/api/v1/admin")
        app.include_router(quota_router.router, prefix="/api/v1/quota")
        app.include_router(learn.router, prefix="/api/v1/learn")

        self.current_openid = OPENID_8678

        def override_get_db():
            with self.SessionLocal() as session:
                yield session

        def override_user(db=Depends(get_db)):
            return db.query(User).filter(User.openid == self.current_openid).one()

        app.dependency_overrides[get_db] = override_get_db
        app.dependency_overrides[get_current_user] = override_user
        self.client = TestClient(app)

        patch.object(
            quota_utils,
            "get_settings",
            return_value=SimpleNamespace(CONVERSATION_GIFT_MINUTES=15),
        ).start()
        self.addCleanup(patch.stopall)

    def tearDown(self):
        self.client.close()
        self.db.close()
        self.engine.dispose()

    def _complete_day0(self):
        self.client.post(
            "/api/v1/camp/travel/onboarding",
            json={"destination": "Tokyo", "depart_window": "1m", "level": "basic"},
        )
        day0 = self.client.get("/api/v1/camp/travel/days/0").json()["content"]
        with patch.object(
            speaking_evaluator,
            "evaluate_transcript",
            AsyncMock(return_value=({"score": 82, "verdict": "good", "dimension_scores": {}}, {"model": "m", "is_deepseek": False})),
        ):
            for item in day0["baseline_speaking"]:
                r = self.client.post(
                    "/api/v1/camp/travel/speak",
                    data={
                        "day": 0,
                        "step": "baseline_speak",
                        "item_id": item["id"],
                        "client_attempt_id": f"d0-{item['id']}",
                        "hint_level": 0,
                        "skipped": False,
                        "text": item["reference"][0],
                    },
                )
                self.assertEqual(r.status_code, 200, r.text)
        self.client.post("/api/v1/camp/travel/days/0/steps/baseline_speak")
        self.client.post(
            "/api/v1/camp/travel/days/0/steps/baseline_listen",
            json={"items": [{"item_id": item["id"], "correct": True} for item in day0["baseline_listening"]]},
        )
        self.client.post(
            "/api/v1/camp/travel/days/0/steps/lifesavers",
            json={"viewed": [x["id"] for x in day0["lifesavers"]]},
        )
        chk = self.client.post("/api/v1/camp/travel/days/0/checkin")
        self.assertEqual(chk.status_code, 200, chk.text)
        return chk.json()

    def _complete_learning_day(self, day: int):
        ratelimit._buckets.clear()
        day_payload = self.client.get(f"/api/v1/camp/travel/days/{day}").json()
        content = day_payload["content"]
        r = self.client.post(
            f"/api/v1/camp/travel/days/{day}/steps/review",
            json={"items": [{"item_id": item["id"], "self_grade": "known"} for item in content["review_items"]]},
        )
        self.assertEqual(r.status_code, 200, r.text)
        r = self.client.post(
            f"/api/v1/camp/travel/days/{day}/steps/learn",
            json={"viewed": [e["id"] for e in content["expressions"]]},
        )
        self.assertEqual(r.status_code, 200, r.text)
        r = self.client.post(
            f"/api/v1/camp/travel/days/{day}/steps/listen",
            json={"items": [{"item_id": item["id"], "correct": True, "replays": 0} for item in content["listening"]]},
        )
        self.assertEqual(r.status_code, 200, r.text)
        with patch.object(
            speaking_evaluator,
            "evaluate_transcript",
            AsyncMock(return_value=({"score": 90, "verdict": "excellent", "dimension_scores": {}}, {"model": "m", "is_deepseek": False})),
        ):
            for item in content["speaking"]:
                rs = self.client.post(
                    "/api/v1/camp/travel/speak",
                    data={
                        "day": day,
                        "step": "speak",
                        "item_id": item["id"],
                        "client_attempt_id": f"d{day}-{item['id']}",
                        "hint_level": 0,
                        "skipped": False,
                        "text": item["reference"][0],
                    },
                )
                self.assertEqual(rs.status_code, 200, rs.text)
        r = self.client.post(f"/api/v1/camp/travel/days/{day}/steps/speak")
        self.assertEqual(r.status_code, 200, r.text)

        rp = self.client.post("/api/v1/camp/travel/roleplay/start", json={"day": day}).json()
        task_ids = [t["id"] for t in rp["tasks"]]
        with patch.object(
            camp_ai,
            "chat_completion",
            AsyncMock(
                side_effect=[
                    json.dumps({
                        "reply": "Sure, window seat confirmed.",
                        "tasks_completed": task_ids,
                        "complication_triggered": True,
                        "lifesaver_used": False,
                        "should_end": True,
                    }),
                    json.dumps({"score": 92, "corrections": [], "rescue_zh": "表现很棒"}),
                ]
            ),
        ), patch.object(camp_ai, "resolve_provider", return_value=SimpleNamespace(api_key="k", model="m", protocol="openai_compatible", base_url="http://x")):
            self.client.post(
                f"/api/v1/camp/travel/roleplay/{rp['session_id']}/turn",
                data={"text": "I'd like to check in for my flight and have a window seat please."},
            )
            fin = self.client.post(f"/api/v1/camp/travel/roleplay/{rp['session_id']}/finish")
            self.assertEqual(fin.status_code, 200, fin.text)
            self.assertTrue(fin.json()["passed"])

        suggested = " ".join(content["checkin_task"]["suggested"])
        checkin_eval_json = json.dumps({
            "score": 91,
            "corrected_expression": f"Hello, {suggested}, thank you very much.",
            "model_expression": "Good morning! Could I check in for my flight and get a window seat, please?",
            "comment_zh": "关键词表达完整，句式很礼貌。",
            "highlights_zh": ["信息完整", "礼貌得体"],
        })
        with patch.object(
            camp_ai,
            "chat_completion",
            AsyncMock(return_value=checkin_eval_json),
        ), patch.object(
            camp_ai,
            "resolve_provider",
            return_value=SimpleNamespace(api_key="k", model="m", protocol="openai_compatible", base_url="http://x"),
        ):
            chk_speak = self.client.post(
                "/api/v1/camp/travel/speak",
                data={
                    "day": day,
                    "step": "checkin",
                    "item_id": "checkin",
                    "client_attempt_id": f"d{day}-checkin",
                    "hint_level": 0,
                    "skipped": False,
                    "text": f"Hello, {suggested} thank you very much!",
                },
            )
            self.assertEqual(chk_speak.status_code, 200, chk_speak.text)
            chk_payload = chk_speak.json()
            self.assertEqual(chk_payload["score"], 91)
            self.assertIn("corrected_expression", chk_payload["feedback"])
            self.assertIn("model_expression", chk_payload["feedback"])

        res = self.client.post(f"/api/v1/camp/travel/days/{day}/checkin")
        self.assertEqual(res.status_code, 200, res.text)
        body = res.json()
        self.assertEqual(body["day_summary"]["total_days"], 7)
        self.assertTrue(body["day_summary"]["core_expressions"])
        self.assertNotIn("[[", body["day_summary"]["core_expressions"][0]["zh"])
        return body


class CampTests(CampTestBase):
    def test_content_integrity_48_expressions_and_slots(self):
        exprs = all_expressions("Tokyo")
        self.assertEqual(len(exprs), 48)
        self.assertEqual(len(TRAVEL_CAMP["day0"]["lifesavers"]), 6)
        self.assertEqual(len(TRAVEL_CAMP["emergency"]), 4)
        for e in exprs:
            self.assertGreaterEqual(len(e["replies"]), 2)
            if e["slot"] is not None:
                options = e["slot"]["options"]
                options_zh = e["slot"].get("options_zh") or []
                self.assertGreaterEqual(len(options), 3)
                self.assertEqual(len(options_zh), len(options), f"options_zh length mismatch on {e['id']}")
                self.assertTrue(
                    all(isinstance(item, str) and item.strip() for item in options_zh),
                    f"empty option_zh on {e['id']}",
                )
                en_match = re.search(r"\[\[([^\]]+)\]\]", e["en"])
                zh_match = re.search(r"\[\[([^\]]+)\]\]", e["zh"])
                self.assertIsNotNone(en_match, f"missing en slot marker on {e['id']}")
                self.assertIsNotNone(zh_match, f"missing zh slot marker on {e['id']}")
                token_idx = options.index(en_match.group(1))
                self.assertEqual(zh_match.group(1), options_zh[token_idx], f"zh marker mismatch on {e['id']}")

        for city_key in CITY_ZH:
            city_expr = get_day(1, city_key)["expressions"][0]
            en_tok = re.search(r"\[\[([^\]]+)\]\]", city_expr["en"]).group(1)
            zh_tok = re.search(r"\[\[([^\]]+)\]\]", city_expr["zh"]).group(1)
            self.assertEqual(
                zh_tok,
                city_expr["slot"]["options_zh"][city_expr["slot"]["options"].index(en_tok)],
            )
        d1 = get_day(1, "Tokyo")
        self.assertIn("Tokyo", d1["expressions"][0]["en"])
        self.assertIn("东京", d1["expressions"][0]["zh"])

        for d in range(0, 8):
            rendered = json.dumps(get_day(d, "Tokyo"), ensure_ascii=False)
            self.assertNotIn("zhang", rendered.lower(), f"Found Zhang in Day {d}")

        d0 = get_day(0, "London")
        d3 = get_day(3, "London")
        self.assertIn("Jack", d0["baseline_speaking"][2]["zh_prompt"])
        self.assertIn("Jack", d0["baseline_speaking"][2]["reference"][0])
        self.assertIn("Jack", d3["expressions"][0]["en"])
        self.assertIn("Jack", d3["expressions"][0]["slot"]["options"])
        self.assertIn("Jack", d3["speaking"][0]["zh_prompt"])

        self.assertIn({"key": "undecided", "label_zh": "还没确定"}, TRAVEL_CAMP["destinations"])
        self.assertGreaterEqual(len({q["answer"] for q in d0["baseline_listening"]}), 2)
        for day_num in range(1, 7):
            qs = get_day(day_num, "London")["listening"]
            self.assertGreaterEqual(len({q["answer"] for q in qs}), 2, f"Day {day_num} answers not varied")
            for q in qs:
                self.assertGreaterEqual(q["answer"], 0)
                self.assertLess(q["answer"], len(q["options_zh"]))

    def test_undecided_destination_flow(self):
        self.client.post("/api/v1/camp/travel/enroll", json={"channel": "free"})
        onb = self.client.post(
            "/api/v1/camp/travel/onboarding",
            json={"destination": "undecided", "depart_window": "unknown", "level": "basic"},
        )
        self.assertEqual(onb.status_code, 200, onb.text)
        self.assertEqual(onb.json()["enrollment"]["destination"], "undecided")

        self.client.post(
            f"/api/v1/admin/camp/students/{OPENID_8678}/actions",
            json={"action": "unlock_all"},
            headers=ADMIN_HEADERS,
        )
        day0 = self.client.get("/api/v1/camp/travel/days/0").json()["content"]
        with patch.object(
            speaking_evaluator,
            "evaluate_transcript",
            AsyncMock(return_value=({"score": 82, "verdict": "good", "dimension_scores": {}}, {"model": "m", "is_deepseek": False})),
        ):
            for item in day0["baseline_speaking"]:
                self.client.post(
                    "/api/v1/camp/travel/speak",
                    data={
                        "day": 0,
                        "step": "baseline_speak",
                        "item_id": item["id"],
                        "client_attempt_id": f"undecided-d0-{item['id']}",
                        "hint_level": 0,
                        "skipped": False,
                        "text": item["reference"][0],
                    },
                )
        self.client.post("/api/v1/camp/travel/days/0/steps/baseline_speak")
        self.client.post(
            "/api/v1/camp/travel/days/0/steps/baseline_listen",
            json={"items": [{"item_id": item["id"], "correct": True} for item in day0["baseline_listening"]]},
        )
        self.client.post(
            "/api/v1/camp/travel/days/0/steps/lifesavers",
            json={"viewed": [x["id"] for x in day0["lifesavers"]]},
        )
        self.client.post("/api/v1/camp/travel/days/0/checkin")

        d1 = self.client.get("/api/v1/camp/travel/days/1").json()["content"]
        self.assertIn("London", d1["expressions"][0]["en"])
        self.assertIn("伦敦", d1["expressions"][0]["zh"])

        report = self.client.get("/api/v1/camp/travel/report").json()
        self.assertEqual(report["certificate"]["destination_zh"], "还没确定")
        phrasebook = self.client.get("/api/v1/camp/travel/phrasebook").json()
        self.assertEqual(phrasebook["destination_zh"], "出国旅行")

    def test_visibility_allowlist_and_404_gate(self):
        # 8678 visible by default
        self.current_openid = OPENID_8678
        me = self.client.get("/api/v1/camp/me")
        self.assertEqual(me.status_code, 200)
        self.assertTrue(me.json()["visible"])

        # 1234 hidden by default -> /me visible=false, /travel returns 404
        self.current_openid = OPENID_OTHER
        self.assertFalse(self.client.get("/api/v1/camp/me").json()["visible"])
        self.assertEqual(self.client.get("/api/v1/camp/travel").status_code, 404)

        # Add email + full openid to allowlist
        r = self.client.put(
            "/api/v1/admin/camp/settings",
            json={"enabled": True, "public": False, "allowlist": f"8678\ntraveler@example.com\n{OPENID_OTHER}"},
            headers=ADMIN_HEADERS,
        )
        self.assertEqual(r.status_code, 200)
        self.current_openid = OPENID_EMAIL
        self.assertTrue(self.client.get("/api/v1/camp/me").json()["visible"])
        self.current_openid = OPENID_OTHER
        self.assertTrue(self.client.get("/api/v1/camp/me").json()["visible"])

        # enabled=false hides from everyone
        self.client.put(
            "/api/v1/admin/camp/settings",
            json={"enabled": False, "public": True, "allowlist": "8678"},
            headers=ADMIN_HEADERS,
        )
        self.current_openid = OPENID_8678
        self.assertFalse(self.client.get("/api/v1/camp/me").json()["visible"])
        self.assertEqual(self.client.get("/api/v1/camp/travel").status_code, 404)

    def test_free_enroll_idempotent(self):
        r1 = self.client.post("/api/v1/camp/travel/enroll", json={"channel": "free"})
        r2 = self.client.post("/api/v1/camp/travel/enroll", json={"channel": "free"})
        self.assertEqual(r1.status_code, 200)
        self.assertEqual(r2.status_code, 200)
        self.assertEqual(r1.json()["enrollment"]["status"], "onboarding")
        with self.SessionLocal() as s:
            self.assertEqual(s.query(CampOrder).filter_by(openid=OPENID_8678).count(), 1)
            self.assertEqual(s.query(CampEnrollment).filter_by(openid=OPENID_8678).count(), 1)

    def test_camp_redeem_via_quota_unlocks_non_allowlisted_user(self):
        gen = self.client.post(
            "/api/v1/admin/camp/redeem-codes",
            json={"count": 1, "batch": "pilot-1"},
            headers=ADMIN_HEADERS,
        )
        self.assertEqual(gen.status_code, 200)
        code = gen.json()["codes"][0]["code"]
        self.assertTrue(code.startswith("CAMP-"))

        self.current_openid = OPENID_OTHER
        self.assertFalse(self.client.get("/api/v1/camp/me").json()["visible"])

        redeem_resp = self.client.post("/api/v1/quota/redeem", json={"code": f" {code.lower()} "})
        self.assertEqual(redeem_resp.status_code, 200, redeem_resp.text)
        self.assertEqual(redeem_resp.json()["camp_slug"], "travel")
        self.assertEqual(redeem_resp.json()["added_seconds"], 0)

        # Now visible & enrolled
        self.assertTrue(self.client.get("/api/v1/camp/me").json()["visible"])

        # Re-using the same code fails with 400
        self.current_openid = OPENID_EMAIL
        dup = self.client.post("/api/v1/quota/redeem", json={"code": code})
        self.assertEqual(dup.status_code, 400)

    def test_day_unlock_window_unlock_all_expiry_and_makeup(self):
        day1_date = date(2026, 12, 17)
        with (
            patch.object(camp_utils, "camp_today", return_value=day1_date),
            patch.object(camp, "camp_today", return_value=day1_date),
        ):
            self.client.post("/api/v1/camp/travel/enroll", json={"channel": "free"})
            self._complete_day0()
            self.assertEqual(self.client.get("/api/v1/camp/travel").json()["window_days"], 7)
            init_home = self.client.get("/api/v1/camp/travel/home").json()
            self.assertEqual(init_home["days_left"], 7)
            self.assertEqual(init_home["expires_on"], (day1_date + timedelta(days=6)).isoformat())
            self.assertEqual(self.client.get("/api/v1/camp/travel/days/1").status_code, 200)
            self.assertEqual(self.client.get("/api/v1/camp/travel/days/2").status_code, 403)

        # Day 3 on calendar -> days 1..3 unlocked, day 4 locked
        with (
            patch.object(camp_utils, "camp_today", return_value=day1_date + timedelta(days=2)),
            patch.object(camp, "camp_today", return_value=day1_date + timedelta(days=2)),
        ):
            self.assertEqual(self.client.get("/api/v1/camp/travel/days/3").status_code, 200)
            self.assertEqual(self.client.get("/api/v1/camp/travel/days/4").status_code, 403)

        # Admin unlock_all opens day 7 immediately
        self.client.post(
            f"/api/v1/admin/camp/students/{OPENID_8678}/actions",
            json={"action": "unlock_all"},
            headers=ADMIN_HEADERS,
        )
        with (
            patch.object(camp_utils, "camp_today", return_value=day1_date + timedelta(days=2)),
            patch.object(camp, "camp_today", return_value=day1_date + timedelta(days=2)),
        ):
            self.assertEqual(self.client.get("/api/v1/camp/travel/days/7").status_code, 200)

        # Lock normal and advance past 7-day window -> expired -> makeup extends 3 days
        self.client.post(
            f"/api/v1/admin/camp/students/{OPENID_8678}/actions",
            json={"action": "lock_normal"},
            headers=ADMIN_HEADERS,
        )
        expired_day = day1_date + timedelta(days=7)
        with (
            patch.object(camp_utils, "camp_today", return_value=expired_day),
            patch.object(camp, "camp_today", return_value=expired_day),
        ):
            home = self.client.get("/api/v1/camp/travel/home").json()
            self.assertEqual(home["enrollment"]["status"], "expired")
            self.assertTrue(home["makeup_available"])
            self.assertEqual(self.client.get("/api/v1/camp/travel/days/2").status_code, 403)

            mk = self.client.post("/api/v1/camp/travel/makeup")
            self.assertEqual(mk.status_code, 200, mk.text)
            self.assertEqual(mk.json()["enrollment"]["status"], "active")
            self.assertEqual(self.client.get("/api/v1/camp/travel/days/2").status_code, 200)
            # Second makeup rejected
            self.assertEqual(self.client.post("/api/v1/camp/travel/makeup").status_code, 409)

    def test_short_checkin_sentence_and_legacy_window_normalization(self):
        with self.SessionLocal() as s:
            d0 = date(2026, 12, 17)
            s.add_all([
                CampEnrollment(
                    openid=OPENID_8678,
                    camp_slug="travel",
                    status="active",
                    start_date=d0,
                    expires_on=d0 + timedelta(days=9),
                    makeup_used=False,
                ),
                CampEnrollment(
                    openid=OPENID_OTHER,
                    camp_slug="travel",
                    status="active",
                    start_date=d0,
                    expires_on=d0 + timedelta(days=12),
                    makeup_used=True,
                ),
            ])
            s.commit()
            migrated = camp_utils.normalize_legacy_camp_window(s)
            self.assertEqual(migrated, 1)
            row1 = s.query(CampEnrollment).filter_by(openid=OPENID_8678).one()
            row2 = s.query(CampEnrollment).filter_by(openid=OPENID_OTHER).one()
            self.assertEqual(row1.expires_on, d0 + timedelta(days=6))
            self.assertEqual(row2.expires_on, d0 + timedelta(days=12))

        with patch.object(
            camp_ai,
            "chat_completion",
            AsyncMock(return_value=json.dumps({
                "score": 84,
                "corrected_expression": "Could I have a window seat?",
                "model_expression": "Could I have a window seat for this flight, please?",
                "comment_zh": "短句完整清晰。",
                "highlights_zh": ["句式简洁"],
            })),
        ), patch.object(
            camp_ai,
            "resolve_provider",
            return_value=SimpleNamespace(api_key="k", model="m", protocol="openai_compatible", base_url="http://x"),
        ):
            short_res = self.client.post(
                "/api/v1/camp/travel/speak",
                data={
                    "day": 1,
                    "step": "checkin",
                    "item_id": "checkin",
                    "client_attempt_id": "short-1",
                    "hint_level": 0,
                    "skipped": False,
                    "duration_ms": 1500,
                    "text": "Window seat please.",
                },
            )
            self.assertEqual(short_res.status_code, 200, short_res.text)
            self.assertEqual(short_res.json()["score"], 84)
            self.assertEqual(
                short_res.json()["feedback"]["model_expression"],
                "Could I have a window seat for this flight, please?",
            )

    def test_step_guards_speak_409_and_roleplay_blocked(self):
        self.client.post("/api/v1/camp/travel/enroll", json={"channel": "free"})
        self._complete_day0()
        r_speak = self.client.post("/api/v1/camp/travel/days/1/steps/speak")
        self.assertEqual(r_speak.status_code, 409)
        self.assertEqual(r_speak.json()["detail"]["code"], "step_incomplete")

        r_rp = self.client.post("/api/v1/camp/travel/days/1/steps/roleplay", json={})
        self.assertEqual(r_rp.status_code, 400)

    def test_roleplay_turn_failure_502_no_mutation_and_finish_pass(self):
        self.client.post("/api/v1/camp/travel/enroll", json={"channel": "free"})
        self._complete_day0()
        rp = self.client.post("/api/v1/camp/travel/roleplay/start", json={"day": 1}).json()
        sid = rp["session_id"]

        with patch.object(camp_ai, "chat_completion", AsyncMock(side_effect=camp_ai.ProviderError("down"))), \
             patch.object(camp_ai, "resolve_provider", return_value=SimpleNamespace(api_key="k", model="m", protocol="openai_compatible", base_url="http://x")):
            fail_resp = self.client.post(f"/api/v1/camp/travel/roleplay/{sid}/turn", data={"text": "Hello"})
            self.assertEqual(fail_resp.status_code, 502)

        with self.SessionLocal() as s:
            row = s.query(CampRoleplaySession).filter_by(id=sid).one()
            self.assertEqual(row.user_turns, 0)
            self.assertEqual(len(json.loads(row.turns_json)), 1)  # only opening line

        with patch.object(
            camp_ai,
            "chat_completion",
            AsyncMock(side_effect=[
                json.dumps({
                    "reply": "Got it, Gate 12 at 8:40.",
                    "tasks_completed": ["t1", "t2", "t3"],
                    "complication_triggered": True,
                    "lifesaver_used": True,
                    "should_end": True,
                }),
                json.dumps({
                    "score": 88,
                    "corrections": [{"said": "Window", "better": "Could I have a window seat?", "why_zh": "完整句更礼貌"}],
                    "rescue_zh": "使用救命句非常稳",
                }),
            ]),
        ), patch.object(camp_ai, "resolve_provider", return_value=SimpleNamespace(api_key="k", model="m", protocol="openai_compatible", base_url="http://x")):
            ok_turn = self.client.post(f"/api/v1/camp/travel/roleplay/{sid}/turn", data={"text": "Could you say that again?"})
            self.assertEqual(ok_turn.status_code, 200)
            self.assertTrue(ok_turn.json()["ended"])
            fin = self.client.post(f"/api/v1/camp/travel/roleplay/{sid}/finish")
            self.assertEqual(fin.status_code, 200)
            self.assertTrue(fin.json()["passed"])
            self.assertEqual(fin.json()["score"], 88)

    def test_full_7_day_completion_grants_reward_once(self):
        self.client.post("/api/v1/camp/travel/enroll", json={"channel": "free"})
        self._complete_day0()
        self.client.post(
            f"/api/v1/admin/camp/students/{OPENID_8678}/actions",
            json={"action": "unlock_all"},
            headers=ADMIN_HEADERS,
        )
        for d in range(1, 7):
            res = self._complete_learning_day(d)
            self.assertFalse(res["finished"])

        # Day 7 weak_review + final + checkin
        d7 = self.client.get("/api/v1/camp/travel/days/7").json()["content"]
        self.client.post(
            "/api/v1/camp/travel/days/7/steps/weak_review",
            json={"items": [{"item_id": x["id"], "self_grade": "known"} for x in d7["review_items"]]},
        )
        rp7 = self.client.post("/api/v1/camp/travel/roleplay/start", json={"day": 7}).json()
        task_ids7 = [t["id"] for t in rp7["tasks"]]
        with patch.object(
            camp_ai,
            "chat_completion",
            AsyncMock(side_effect=[
                json.dumps({
                    "reply": "Great job across all stations!",
                    "tasks_completed": task_ids7,
                    "complication_triggered": True,
                    "lifesaver_used": True,
                    "should_end": True,
                }),
                json.dumps({
                    "score": 89,
                    "corrections": [],
                    "rescue_zh": "全程救场冷静清晰",
                    "dims": {"task": 100, "intel": 85, "resp": 86, "fluency": 88},
                }),
            ]),
        ), patch.object(camp_ai, "resolve_provider", return_value=SimpleNamespace(api_key="k", model="m", protocol="openai_compatible", base_url="http://x")):
            self.client.post(f"/api/v1/camp/travel/roleplay/{rp7['session_id']}/turn", data={"text": "Completed all 6 stations."})
            self.client.post(f"/api/v1/camp/travel/roleplay/{rp7['session_id']}/finish")

        fin_chk = self.client.post("/api/v1/camp/travel/days/7/checkin")
        self.assertEqual(fin_chk.status_code, 200, fin_chk.text)
        body = fin_chk.json()
        self.assertTrue(body["finished"])
        self.assertEqual(body["reward_seconds"], 600)
        self.assertEqual(body["final"]["level"], "excellent")

        # Repeat checkin must not grant reward twice
        fin_chk2 = self.client.post("/api/v1/camp/travel/days/7/checkin")
        self.assertEqual(fin_chk2.status_code, 200)
        self.assertEqual(fin_chk2.json()["reward_seconds"], 0)

        with self.SessionLocal() as s:
            grants = s.query(QuotaTransaction).filter_by(openid=OPENID_8678, note="camp:travel:complete").all()
            self.assertEqual(len(grants), 1)
            self.assertEqual(grants[0].amount_seconds, 600)

        report = self.client.get("/api/v1/camp/travel/report")
        self.assertEqual(report.status_code, 200)
        self.assertEqual(report.json()["certificate"]["level"], "excellent")
        phrasebook = self.client.get("/api/v1/camp/travel/phrasebook")
        self.assertEqual(phrasebook.status_code, 200)
        self.assertEqual(len(phrasebook.json()["days"]), 6)

    def test_admin_overview_students_orders_and_reset_restores_code(self):
        gen = self.client.post(
            "/api/v1/admin/camp/redeem-codes",
            json={"count": 1, "batch": "reset-test"},
            headers=ADMIN_HEADERS,
        ).json()
        code = gen["codes"][0]["code"]
        self.client.post("/api/v1/camp/travel/enroll", json={"channel": "redeem", "code": code})
        self._complete_day0()

        students = self.client.get("/api/v1/admin/camp/students", headers=ADMIN_HEADERS).json()
        self.assertEqual(students["total"], 1)
        self.assertEqual(students["items"][0]["openid"], OPENID_8678)

        orders = self.client.get("/api/v1/admin/camp/orders", headers=ADMIN_HEADERS).json()
        self.assertEqual(orders["total"], 1)
        self.assertEqual(orders["items"][0]["channel"], "redeem")

        detail = self.client.get(f"/api/v1/admin/camp/students/{OPENID_8678}", headers=ADMIN_HEADERS).json()
        self.assertEqual(detail["enrollment"]["destination"], "Tokyo")

        overview = self.client.get("/api/v1/admin/camp/overview", headers=ADMIN_HEADERS).json()
        self.assertEqual(overview["totals"]["enrolled"], 1)

        reset = self.client.post(
            f"/api/v1/admin/camp/students/{OPENID_8678}/actions",
            json={"action": "reset"},
            headers=ADMIN_HEADERS,
        )
        self.assertEqual(reset.status_code, 200)
        self.assertEqual(self.client.get("/api/v1/admin/camp/students", headers=ADMIN_HEADERS).json()["total"], 0)
        # Code restored to unused
        with self.SessionLocal() as s:
            row = s.query(CampRedeemCode).filter_by(code=code).one()
            self.assertIsNone(row.used_by)

    def test_camp_funnel_events_accepted(self):
        resp = self.client.post(
            "/api/v1/learn/funnel-events",
            json={
                "events": [
                    {
                        "event_id": "camp-ev-1",
                        "event": "camp_ad_viewed",
                        "metadata": {"camp": "travel", "day": 1, "camp_step": "ad", "source": "home"},
                    },
                    {
                        "event_id": "camp-ev-2",
                        "event": "camp_landing_viewed",
                        "metadata": {"camp": "travel", "source": "home"},
                    },
                ]
            },
        )
        self.assertEqual(resp.status_code, 202, resp.text)
        self.assertEqual(resp.json()["accepted"], 2)
        with self.SessionLocal() as s:
            self.assertEqual(s.query(LearningFunnelEvent).count(), 2)

    def test_phrasebook_and_review_strip_slot_markers(self):
        self.client.post("/api/v1/camp/travel/enroll", json={"channel": "free"})
        self._complete_day0()
        self.client.post(
            f"/api/v1/admin/camp/students/{OPENID_8678}/actions",
            json={"action": "unlock_all"},
            headers=ADMIN_HEADERS,
        )
        pb = self.client.get("/api/v1/camp/travel/phrasebook")
        self.assertEqual(pb.status_code, 200, pb.text)
        days = pb.json()["days"]
        self.assertEqual(len(days), 6)
        for day_obj in days:
            for expr in day_obj["expressions"]:
                self.assertNotIn("[[", expr["en"])
                self.assertNotIn("]]", expr["en"])
                self.assertNotIn("[[", expr["zh"])
                self.assertNotIn("]]", expr["zh"])

        with self.SessionLocal() as s:
            enr = s.query(CampEnrollment).filter_by(openid=OPENID_8678).one()
            for d in range(1, 8):
                for item in camp_utils.build_review_items(s, enr, d):
                    self.assertNotIn("[[", item["en"])
                    self.assertNotIn("]]", item["en"])
                    self.assertNotIn("[[", item["zh"])
                    self.assertNotIn("]]", item["zh"])

    def test_camp_ai_extracts_fenced_or_prose_json_and_uses_thinking_safe_budget(self):
        self.assertIsNone(camp_ai._extract_json_dict("plain text without json"))
        self.assertEqual(camp_ai._extract_json_dict('{"reply": "Hi"}'), {"reply": "Hi"})
        fenced = 'Sure, here is the JSON:\n```json\n{"reply": "Gate 12.", "tasks_completed": ["t1"]}\n```\nHave a nice trip.'
        self.assertEqual(
            camp_ai._extract_json_dict(fenced),
            {"reply": "Gate 12.", "tasks_completed": ["t1"]},
        )

        mock_cfg = SimpleNamespace(api_key="k", model="gemini-3.8-flash", protocol="gemini", base_url="http://x", provider_name="Gemini")
        with patch.object(camp_ai, "resolve_provider", return_value=mock_cfg), patch.object(
            camp_ai,
            "chat_completion",
            AsyncMock(side_effect=[
                camp_ai.ProviderError("模型返回空内容（finish_reason=MAX_TOKENS）"),
                fenced,
                '```json\n{"score": 86, "corrections": [], "rescue_zh": "表达清晰"}\n```',
            ]),
        ) as mock_chat:
            turn_res = asyncio.run(
                camp_ai.roleplay_turn(
                    self.db,
                    day=1,
                    day_content=get_day(1, "London"),
                    city="London",
                    turns=[],
                    user_text="Where is gate 12?",
                    tasks_state={"t1": False},
                    complication_due=None,
                    user_turns=0,
                )
            )
            self.assertEqual(turn_res["reply"], "Gate 12.")
            self.assertEqual(turn_res["tasks_completed"], ["t1"])
            self.assertGreaterEqual(mock_chat.call_args_list[0].kwargs["max_tokens"], 2000)
            self.assertGreaterEqual(mock_chat.call_args_list[1].kwargs["max_tokens"], 2400)

            eval_res = asyncio.run(
                camp_ai.roleplay_evaluate(
                    self.db,
                    day=1,
                    day_content=get_day(1, "London"),
                    turns=[{"role": "user", "text": "Where is gate 12?"}],
                    tasks_state={"t1": True},
                    lifesaver_used=False,
                )
            )
            self.assertEqual(eval_res["score"], 86)
            self.assertGreaterEqual(mock_chat.call_args_list[2].kwargs["max_tokens"], 2000)

        fenced_eval = """```json
{
  "dimension_scores": {
    "semantic_accuracy": 28,
    "grammar": 23,
    "expression_flow": 18,
    "naturalness": 14,
    "context_fit": 9
  },
  "corrected_translation": "Could I have an aisle seat, please?",
  "most_natural_version": "Could I get an aisle seat, please?",
  "alternative_versions": [],
  "diagnoses": [],
  "overall_comment_zh": "很清楚自然。",
  "retry_focus": "保持句型完整。"
}
```"""
        parsed = speaking_evaluator._parse_payload(fenced_eval)
        self.assertEqual(parsed.corrected_translation, "Could I have an aisle seat, please?")

    def test_camp_roleplay_turn_flattens_history_into_user_message_and_uses_json_mode(self):
        mock_cfg = SimpleNamespace(
            api_key="k",
            model="glm-5.3-flash",
            protocol="openai_compatible",
            base_url="https://open.bigmodel.cn/api/coding/paas/v4",
            provider_name="智谱 coding plan",
        )
        with patch.object(camp_ai, "resolve_provider", return_value=mock_cfg), patch.object(
            camp_ai,
            "chat_completion",
            AsyncMock(return_value='{"reply": "Sure, gate 8.", "tasks_completed": ["t1"], "should_end": false}'),
        ) as mock_chat:
            res = asyncio.run(
                camp_ai.roleplay_turn(
                    self.db,
                    day=1,
                    day_content=get_day(1, "London"),
                    city="London",
                    turns=[
                        {"role": "ai", "text": "May I see your passport?"},
                        {"role": "user", "text": "Here you go."},
                    ],
                    user_text="Which gate is it?",
                    tasks_state={"t1": False},
                    complication_due=None,
                    user_turns=1,
                )
            )
        self.assertEqual(res["reply"], "Sure, gate 8.")
        call_args = mock_chat.call_args
        msgs = call_args.args[1]
        self.assertEqual([m["role"] for m in msgs], ["system", "user"])
        self.assertNotIn("难度 basic", msgs[0]["content"])
        self.assertNotIn("难度 advanced", msgs[0]["content"])
        self.assertIn("AI: May I see your passport?", msgs[1]["content"])
        self.assertIn("Learner: Here you go.", msgs[1]["content"])
        self.assertIn("Which gate is it?", msgs[1]["content"])
        self.assertTrue(call_args.kwargs.get("json_mode"))

    def test_all_8_camps_content_integrity(self):
        expected_slugs = ["travel", "living", "social", "interview", "meeting", "medical", "study", "business"]
        self.assertEqual([c["slug"] for c in CAMP_LIST], expected_slugs)
        for idx, camp_obj in enumerate(CAMP_LIST, start=1):
            slug = camp_obj["slug"]
            self.assertEqual(camp_obj["episode"], idx)
            rendered_meta = get_camp_rendered(slug, None)
            for ph in ("{ctx}", "{ctx_zh}", "{city}", "{city_zh}"):
                self.assertNotIn(ph, str(rendered_meta["emergency"]))
            day0 = get_camp_day(slug, 0, None)
            self.assertEqual(len(day0["lifesavers"]), 6)
            self.assertEqual(len(day0["baseline_speaking"]), 6)
            self.assertEqual(len(day0["baseline_listening"]), 6)
            for d in range(1, 7):
                day_data = get_camp_day(slug, d, None)
                self.assertEqual(len(day_data["expressions"]), 8)
                self.assertEqual(len(day_data["listening"]), 6)
                self.assertEqual(len(day_data["speaking"]), 6)
                self.assertGreaterEqual(len(day_data["roleplay"]["tasks"]), 3)
                for ex in day_data["expressions"]:
                    m_en = re.findall(r"\[\[([^\]]+)\]\]", ex["en"])
                    m_zh = re.findall(r"\[\[([^\]]+)\]\]", ex["zh"])
                    self.assertEqual(len(m_en), 1, f"{slug} {ex['id']} en")
                    self.assertEqual(len(m_zh), 1, f"{slug} {ex['id']} zh")
                    slot = ex["slot"]
                    self.assertGreaterEqual(len(slot["options"]), 3)
                    self.assertEqual(len(slot["options"]), len(slot["options_zh"]))
                    self.assertEqual(m_en[0], slot["token"])
                    self.assertEqual(slot["options"].index(m_en[0]), slot["options_zh"].index(m_zh[0]))
            day7 = get_camp_day(slug, 7, None)
            self.assertGreaterEqual(len(day7["final_roleplay"]["tasks"]), 5)
            self.assertGreaterEqual(len(day7["final_roleplay"]["complication_pool"]), 3)
            self.assertEqual(len(all_camp_expressions(slug)), 48)

    def test_coming_soon_preview_and_enroll_gate(self):
        me = self.client.get("/api/v1/camp/me")
        self.assertEqual(me.status_code, 200)
        body = me.json()
        self.assertTrue(body["visible"])
        self.assertEqual(len(body["camps"]), 8)
        by_slug = {c["slug"]: c for c in body["camps"]}
        self.assertTrue(by_slug["travel"]["can_enroll"])
        self.assertFalse(by_slug["travel"]["preview_only"])
        self.assertEqual(by_slug["living"]["release_status"], "coming_soon")
        self.assertFalse(by_slug["living"]["can_enroll"])
        self.assertTrue(by_slug["living"]["preview_only"])
        self.assertFalse(by_slug["living"]["price_configured"])

        landing = self.client.get("/api/v1/camp/living")
        self.assertEqual(landing.status_code, 200)
        ldata = landing.json()
        self.assertTrue(ldata["preview_only"])
        self.assertFalse(ldata["can_enroll"])
        self.assertEqual(len(ldata["syllabus"]), 8)
        self.assertTrue(bool(ldata["disclaimer_zh"]))

        blocked = self.client.post("/api/v1/camp/living/enroll", json={"channel": "free"})
        self.assertEqual(blocked.status_code, 403)
        self.assertEqual(blocked.json()["detail"]["code"], "camp_coming_soon")

        self.current_openid = OPENID_OTHER
        hidden_me = self.client.get("/api/v1/camp/me").json()
        self.assertFalse(hidden_me["visible"])
        self.assertEqual(hidden_me["camps"], [])
        self.assertEqual(self.client.get("/api/v1/camp/living").status_code, 404)

    def test_admin_catalog_pricing_and_release_flow(self):
        cat = self.client.get("/api/v1/admin/camp/catalog", headers=ADMIN_HEADERS)
        self.assertEqual(cat.status_code, 200)
        items = cat.json()["items"]
        self.assertEqual(len(items), 8)
        self.assertEqual([i["slug"] for i in items][1], "living")

        bad_price = self.client.put(
            "/api/v1/admin/camp/settings",
            headers=ADMIN_HEADERS,
            json={"slug": "living", "release_status": "public", "price_cents": 2990, "original_price_cents": 990},
        )
        self.assertEqual(bad_price.status_code, 400)

        ok_pub = self.client.put(
            "/api/v1/admin/camp/settings",
            headers=ADMIN_HEADERS,
            json={"slug": "living", "release_status": "public", "price_cents": 990, "original_price_cents": 1990},
        )
        self.assertEqual(ok_pub.status_code, 200)
        sdata = ok_pub.json()
        self.assertEqual(sdata["release_status"], "public")
        self.assertEqual(sdata["price_cents"], 990)
        self.assertEqual(sdata["original_price_cents"], 1990)
        self.assertTrue(sdata["price_configured"])

        pay_req = self.client.post("/api/v1/camp/living/enroll", json={"channel": "free"})
        self.assertEqual(pay_req.status_code, 403)
        self.assertEqual(pay_req.json()["detail"]["code"], "redeem_required")

        gen = self.client.post(
            "/api/v1/admin/camp/redeem-codes",
            headers=ADMIN_HEADERS,
            json={"slug": "living", "count": 1, "batch": "living-launch"},
        )
        self.assertEqual(gen.status_code, 200)
        code = gen.json()["codes"][0]["code"]

        enr = self.client.post("/api/v1/camp/living/enroll", json={"channel": "redeem", "code": code})
        self.assertEqual(enr.status_code, 200)

        onb = self.client.post(
            "/api/v1/camp/living/onboarding",
            json={"destination": "Toronto", "depart_window": "1m", "level": "basic"},
        )
        self.assertEqual(onb.status_code, 200)

        home = self.client.get("/api/v1/camp/living/home")
        self.assertEqual(home.status_code, 200)
        self.assertEqual(home.json()["camp"]["context_label_zh"], "安家城市")

        report = self.client.get("/api/v1/camp/living/report")
        self.assertEqual(report.status_code, 200)
        self.assertEqual(report.json()["certificate"]["level"], "in_progress")
        self.assertEqual(report.json()["certificate"]["destination_zh"], "多伦多")

        pb = self.client.get("/api/v1/camp/living/phrasebook")
        self.assertEqual(pb.status_code, 200)
        self.assertEqual(pb.json()["destination_zh"], "多伦多")
        self.assertEqual(pb.json()["camp"]["phrasebook_title_zh"], "安家随身句卡")

    def test_timed_free_open_window_lifecycle(self):
        # Reject end <= start
        bad_window = self.client.put(
            "/api/v1/admin/camp/settings",
            headers=ADMIN_HEADERS,
            json={
                "slug": "living",
                "release_status": "public",
                "free_open_mode": "timed",
                "free_open_start_at": "2026-12-28T01:00:00Z",
                "free_open_end_at": "2026-12-28T01:00:00Z",
            },
        )
        self.assertEqual(bad_window.status_code, 400)

        # Auto-fills free_open_end_at = start + 3 days when omitted
        ok_window = self.client.put(
            "/api/v1/admin/camp/settings",
            headers=ADMIN_HEADERS,
            json={
                "slug": "living",
                "release_status": "public",
                "free_open_mode": "timed",
                "free_open_start_at": "2026-12-28T01:00:00Z",
            },
        )
        self.assertEqual(ok_window.status_code, 200, ok_window.text)
        wdata = ok_window.json()
        self.assertEqual(wdata["free_open_mode"], "timed")
        self.assertEqual(wdata["free_open_start_at"], "2026-12-28T01:00:00Z")
        self.assertEqual(wdata["free_open_end_at"], "2026-12-31T01:00:00Z")

        # Generate a redeem code to test scheduled rejection and post-window redemption
        gen = self.client.post(
            "/api/v1/admin/camp/redeem-codes",
            headers=ADMIN_HEADERS,
            json={"slug": "living", "count": 1, "batch": "timed-test"},
        )
        code = gen.json()["codes"][0]["code"]

        # Switch to a non-allowlisted user
        self.current_openid = OPENID_OTHER

        # 1. Before start: previewable, cannot enroll free, cannot redeem non-allowlisted
        with patch.object(camp_utils, "utc_now", return_value=datetime(2026, 12, 27, 12, 0, 0)):
            me = self.client.get("/api/v1/camp/me").json()
            self.assertTrue(me["visible"])
            living = {c["slug"]: c for c in me["camps"]}["living"]
            self.assertTrue(living["preview_only"])
            self.assertFalse(living["can_enroll"])
            self.assertEqual(living["free_window_state"], "scheduled")
            self.assertFalse(living["free_enroll_available"])
            free_resp = self.client.post("/api/v1/camp/living/enroll", json={"channel": "free"})
            self.assertEqual(free_resp.status_code, 403)
            self.assertEqual(free_resp.json()["detail"]["code"], "camp_scheduled")
            redeem_resp = self.client.post("/api/v1/camp/living/enroll", json={"channel": "redeem", "code": code})
            self.assertEqual(redeem_resp.status_code, 403)

        # 2. Inside [start, end): free enrollment succeeds
        with patch.object(camp_utils, "utc_now", return_value=datetime(2026, 12, 29, 0, 0, 0)):
            me = self.client.get("/api/v1/camp/me").json()
            living = {c["slug"]: c for c in me["camps"]}["living"]
            self.assertFalse(living["preview_only"])
            self.assertTrue(living["can_enroll"])
            self.assertEqual(living["free_window_state"], "open")
            self.assertTrue(living["free_enroll_available"])
            free_resp = self.client.post("/api/v1/camp/living/enroll", json={"channel": "free"})
            self.assertEqual(free_resp.status_code, 200, free_resp.text)

        # 3. After end: free enrollment blocked for new user, redeem succeeds
        self.current_openid = OPENID_EMAIL
        with patch.object(camp_utils, "utc_now", return_value=datetime(2026, 12, 31, 2, 0, 0)):
            me = self.client.get("/api/v1/camp/me").json()
            living = {c["slug"]: c for c in me["camps"]}["living"]
            self.assertTrue(living["can_enroll"])
            self.assertFalse(living["free_enroll_available"])
            self.assertEqual(living["free_window_state"], "ended")
            free_resp = self.client.post("/api/v1/camp/living/enroll", json={"channel": "free"})
            self.assertEqual(free_resp.status_code, 403)
            self.assertEqual(free_resp.json()["detail"]["code"], "free_window_closed")
            redeem_resp = self.client.post("/api/v1/camp/living/enroll", json={"channel": "redeem", "code": code})
            self.assertEqual(redeem_resp.status_code, 200, redeem_resp.text)

    def test_quota_redeem_resolves_multi_camp_slug(self):
        # Codes for a coming_soon camp are rejected for unallowlisted users.
        gen_soon = self.client.post(
            "/api/v1/admin/camp/redeem-codes",
            headers=ADMIN_HEADERS,
            json={"slug": "living", "count": 1},
        )
        soon_code = gen_soon.json()["codes"][0]["code"]
        self.current_openid = OPENID_OTHER
        fail_soon = self.client.post("/api/v1/quota/redeem", json={"code": soon_code})
        self.assertEqual(fail_soon.status_code, 400)

        # Switching social to allowlist lets anyone with a code redeem directly.
        self.client.put(
            "/api/v1/admin/camp/settings",
            headers=ADMIN_HEADERS,
            json={"slug": "social", "release_status": "allowlist", "allowlist": "8678", "price_cents": 990, "original_price_cents": 1990},
        )
        gen_social = self.client.post(
            "/api/v1/admin/camp/redeem-codes",
            headers=ADMIN_HEADERS,
            json={"slug": "social", "count": 1},
        )
        social_code = gen_social.json()["codes"][0]["code"]
        ok_redeem = self.client.post("/api/v1/quota/redeem", json={"code": social_code})
        self.assertEqual(ok_redeem.status_code, 200, ok_redeem.text)
        self.assertEqual(ok_redeem.json()["camp_slug"], "social")
        self.assertEqual(self.client.get("/api/v1/camp/social/home").status_code, 200)

    def test_admin_students_search_and_detailed_progress(self):
        # Allow all users to enroll in travel for search coverage.
        self.client.put(
            "/api/v1/admin/camp/settings",
            headers=ADMIN_HEADERS,
            json={"slug": "travel", "release_status": "public"},
        )
        # Alice8678 (phone sms:13800008678) -> Tokyo, completes Day 0
        self.current_openid = OPENID_8678
        self.client.post("/api/v1/camp/travel/enroll", json={"channel": "free"})
        self._complete_day0()
        # Submit Day 1 review step and one Day 1 speaking attempt via text to confirm prompt_zh enrichment.
        rev_resp = self.client.post(
            "/api/v1/camp/travel/days/1/steps/review",
            json={"items": [{"item_id": "ls1", "self_grade": "known"}]},
        )
        self.assertEqual(rev_resp.status_code, 200, rev_resp.text)
        with self.SessionLocal() as s:
            enr = s.query(CampEnrollment).filter_by(openid=OPENID_8678, camp_slug="travel").one()
            s.add(CampAttempt(
                enrollment_id=enr.id,
                day=1,
                step="speak",
                item_id="d1s1",
                correct=True,
                score=86,
                hint_level=0,
                skipped=False,
                transcript="I'd like to check in for the flight to Tokyo.",
                input_mode="text",
                client_attempt_id="search-test-attempt-1",
            ))
            s.commit()

        # EmailUser (email:traveler@example.com) -> enrolls in Sydney
        self.current_openid = OPENID_EMAIL
        self.client.post("/api/v1/camp/travel/enroll", json={"channel": "free"})
        self.client.post(
            "/api/v1/camp/travel/onboarding",
            json={"destination": "Sydney", "depart_window": "1m", "level": "basic"},
        )

        # Unfiltered returns both students with days_summary and pagination metadata.
        all_resp = self.client.get("/api/v1/admin/camp/students?page=1&size=1", headers=ADMIN_HEADERS).json()
        self.assertEqual(all_resp["total"], 2)
        self.assertEqual(all_resp["all_total"], 2)
        self.assertEqual(all_resp["pages"], 2)
        self.assertEqual(len(all_resp["items"]), 1)
        self.assertEqual(len(all_resp["items"][0]["days_summary"]), 8)

        # Search by phone last-4, full phone, email, nickname, destination (English & Chinese).
        for query, expected_openid in [
            ("8678", OPENID_8678),
            ("13800008678", OPENID_8678),
            ("Alice8678", OPENID_8678),
            ("东京", OPENID_8678),
            ("traveler@example.com", OPENID_EMAIL),
            ("EmailUser", OPENID_EMAIL),
            ("sydney", OPENID_EMAIL),
            ("悉尼", OPENID_EMAIL),
        ]:
            with self.subTest(query=query):
                res = self.client.get(
                    f"/api/v1/admin/camp/students?q={query}",
                    headers=ADMIN_HEADERS,
                ).json()
                self.assertEqual(res["total"], 1)
                self.assertEqual(res["all_total"], 2)
                self.assertEqual(res["items"][0]["openid"], expected_openid)

        # Combine search with status filter.
        combo = self.client.get(
            "/api/v1/admin/camp/students?q=8678&status=onboarding",
            headers=ADMIN_HEADERS,
        ).json()
        self.assertEqual(combo["total"], 0)
        self.assertEqual(combo["all_total"], 2)

        # Detail includes summary, steps_detail, and prompt_zh enrichment.
        detail = self.client.get(
            f"/api/v1/admin/camp/students/{OPENID_8678}",
            headers=ADMIN_HEADERS,
        ).json()
        self.assertTrue(detail["summary"]["day0_completed"])
        self.assertEqual(detail["summary"]["total_attempts"], len(detail["attempts"]))
        self.assertGreater(detail["summary"]["total_attempts"], 1)
        day1 = next(d for d in detail["days"] if d["day"] == 1)
        self.assertEqual(len(day1["steps_detail"]), 6)
        self.assertEqual(day1["steps_detail"][0]["label"], "复习巩固")
        self.assertTrue(day1["steps_detail"][0]["done"])
        self.assertEqual(day1["attempt_count"], 2)
        speak_attempt = next(a for a in detail["attempts"] if a["item_id"] == "d1s1")
        self.assertEqual(speak_attempt["step_label"], "情景口语")
        self.assertTrue(speak_attempt["prompt_zh"])
        self.assertNotIn("[[", speak_attempt["prompt_zh"])

    def test_finished_camp_persists_with_existing_quota_and_blocks_relearning(self):
        # Pre-seed quota to mirror production SessionLocal(autoflush=False) behavior
        # where lock_quota() calls expire_all().
        with self.SessionLocal() as s:
            s.add(UserQuota(openid=OPENID_8678, balance_seconds=600, gifted_seconds=600))
            s.commit()

        self.client.post("/api/v1/camp/travel/enroll", json={"channel": "free"})
        self._complete_day0()
        with self.SessionLocal() as s:
            enr = s.query(CampEnrollment).filter_by(openid=OPENID_8678).one()
            enr.unlock_all = True
            s.commit()

        for d in range(1, 7):
            res = self._complete_learning_day(d)
            self.assertFalse(res["finished"])

        d7 = self.client.get("/api/v1/camp/travel/days/7").json()["content"]
        self.client.post(
            "/api/v1/camp/travel/days/7/steps/weak_review",
            json={"items": [{"item_id": x["id"], "self_grade": "known"} for x in d7["review_items"]]},
        )
        rp7 = self.client.post("/api/v1/camp/travel/roleplay/start", json={"day": 7}).json()
        task_ids7 = [t["id"] for t in rp7["tasks"]]
        with patch.object(
            camp_ai,
            "chat_completion",
            AsyncMock(side_effect=[
                json.dumps({
                    "reply": "Completed!", "tasks_completed": task_ids7,
                    "complication_triggered": True, "lifesaver_used": True, "should_end": True,
                }),
                json.dumps({
                    "score": 88, "corrections": [], "rescue_zh": "稳健",
                    "dims": {"task": 100, "intel": 85, "resp": 85, "fluency": 85},
                }),
            ]),
        ), patch.object(camp_ai, "resolve_provider", return_value=SimpleNamespace(api_key="k", model="m", protocol="openai_compatible", base_url="http://x")):
            self.client.post(f"/api/v1/camp/travel/roleplay/{rp7['session_id']}/turn", data={"text": "Finished."})
            self.client.post(f"/api/v1/camp/travel/roleplay/{rp7['session_id']}/finish")

        fin_chk = self.client.post("/api/v1/camp/travel/days/7/checkin")
        self.assertEqual(fin_chk.status_code, 200, fin_chk.text)
        self.assertTrue(fin_chk.json()["finished"])
        self.assertEqual(fin_chk.json()["reward_seconds"], 600)

        with self.SessionLocal() as s:
            enr = s.query(CampEnrollment).filter_by(openid=OPENID_8678).one()
            self.assertEqual(enr.status, "finished")
            self.assertIsNotNone(enr.finished_at)
            self.assertIsNotNone(enr.reward_granted_at)
            quota = s.query(UserQuota).filter_by(openid=OPENID_8678).one()
            self.assertEqual(quota.balance_seconds, 1200)

        # All learning / re-entry endpoints must return 403 camp_finished
        for method, path, kwargs in [
            ("GET", "/api/v1/camp/travel/days/0", {}),
            ("GET", "/api/v1/camp/travel/days/1", {}),
            ("GET", "/api/v1/camp/travel/days/7", {}),
            ("POST", "/api/v1/camp/travel/onboarding", {"json": {"destination": "Tokyo", "depart_window": "1m", "level": "basic"}}),
            ("POST", "/api/v1/camp/travel/days/1/steps/learn", {"json": {"viewed": ["e1"]}}),
            ("POST", "/api/v1/camp/travel/speak", {"data": {"day": 1, "step": "speak", "item_id": "d1s1", "client_attempt_id": "blocked", "hint_level": 0, "skipped": False, "text": "hello"}}),
            ("POST", "/api/v1/camp/travel/roleplay/start", {"json": {"day": 7}}),
            ("POST", "/api/v1/camp/travel/days/1/checkin", {}),
        ]:
            resp = self.client.request(method, path, **kwargs)
            self.assertEqual(resp.status_code, 403, f"{method} {path} -> {resp.status_code} {resp.text}")
            self.assertEqual(resp.json()["detail"]["code"], "camp_finished")

        # Read-only endpoints & idempotent Day 7 checkin retry stay 200
        report = self.client.get("/api/v1/camp/travel/report")
        self.assertEqual(report.status_code, 200)
        self.assertFalse(report.json()["retake_allowed"])
        pb = self.client.get("/api/v1/camp/travel/phrasebook")
        self.assertEqual(pb.status_code, 200)
        self.assertEqual(pb.json()["enrollment_status"], "finished")
        home = self.client.get("/api/v1/camp/travel/home")
        self.assertEqual(home.status_code, 200)
        self.assertEqual(home.json()["enrollment"]["status"], "finished")
        retry_chk = self.client.post("/api/v1/camp/travel/days/7/checkin")
        self.assertEqual(retry_chk.status_code, 200)
        self.assertTrue(retry_chk.json()["finished"])
        self.assertEqual(retry_chk.json()["reward_seconds"], 0)

    def test_refresh_enrollment_expiry_auto_heals_stuck_seven_day_active_enrollment(self):
        from datetime import datetime
        from app.models.camp import CampDayProgress

        base_ts = datetime(2026, 12, 17, 8, 0, 0)
        with self.SessionLocal() as s:
            enr = CampEnrollment(
                openid=OPENID_8678,
                camp_slug="travel",
                status="active",
                start_date=date(2026, 12, 17),
                expires_on=date(2026, 12, 23),
                finished_at=None,
                final_json=json.dumps({"total": 88, "level": "excellent", "scenes_ready": 7, "scenes_total": 7, "weak_items": []}),
            )
            s.add(enr)
            s.flush()
            for d in range(1, 8):
                s.add(CampDayProgress(
                    enrollment_id=enr.id,
                    day=d,
                    steps_json="{}",
                    started_at=base_ts + timedelta(days=d - 1),
                    completed_at=base_ts + timedelta(days=d - 1, hours=1),
                    score=88,
                ))
            s.commit()

        me = self.client.get("/api/v1/camp/me")
        self.assertEqual(me.status_code, 200, me.text)
        travel = next(c for c in me.json()["camps"] if c["slug"] == "travel")
        self.assertEqual(travel["enrollment"]["status"], "finished")
        self.assertIsNotNone(travel["enrollment"]["finished_at"])

        with self.SessionLocal() as s:
            healed = s.query(CampEnrollment).filter_by(openid=OPENID_8678).one()
            self.assertEqual(healed.status, "finished")
            self.assertIsNotNone(healed.finished_at)

    def test_update_onboarding_goal_while_active_and_legacy_level_compat(self):
        self.client.post("/api/v1/camp/travel/enroll", json={"channel": "free"})
        onb = self.client.post(
            "/api/v1/camp/travel/onboarding",
            json={"destination": "Tokyo", "depart_window": "1m"},
        )
        self.assertEqual(onb.status_code, 200, onb.text)
        self.assertEqual(onb.json()["enrollment"]["destination"], "Tokyo")
        self.assertEqual(onb.json()["enrollment"]["depart_window"], "1m")

        # Complete Day 0 to activate camp
        day0 = self.client.get("/api/v1/camp/travel/days/0").json()["content"]
        with patch.object(
            speaking_evaluator,
            "evaluate_transcript",
            AsyncMock(return_value=({"score": 82, "verdict": "good", "dimension_scores": {}}, {"model": "m", "is_deepseek": False})),
        ):
            for item in day0["baseline_speaking"]:
                r = self.client.post(
                    "/api/v1/camp/travel/speak",
                    data={
                        "day": 0,
                        "step": "baseline_speak",
                        "item_id": item["id"],
                        "client_attempt_id": f"goal-edit-d0-{item['id']}",
                        "hint_level": 0,
                        "skipped": False,
                        "text": item["reference"][0],
                    },
                )
                self.assertEqual(r.status_code, 200, r.text)
        self.client.post("/api/v1/camp/travel/days/0/steps/baseline_speak")
        self.client.post(
            "/api/v1/camp/travel/days/0/steps/baseline_listen",
            json={"items": [{"item_id": i["id"], "correct": True} for i in day0["baseline_listening"]]},
        )
        self.client.post(
            "/api/v1/camp/travel/days/0/steps/lifesavers",
            json={"viewed": [i["id"] for i in day0["lifesavers"]]},
        )
        chk0 = self.client.post("/api/v1/camp/travel/days/0/checkin")
        self.assertEqual(chk0.status_code, 200, chk0.text)

        from app.models.camp import CampDayProgress

        with self.SessionLocal() as s:
            enr_before = s.query(CampEnrollment).filter_by(openid=OPENID_8678).one()
            d0_before = s.query(CampDayProgress).filter_by(enrollment_id=enr_before.id, day=0).one()
            orig_d0_completed = d0_before.completed_at
            orig_d0_steps = d0_before.steps_json
            orig_level = enr_before.level
        self.assertIsNotNone(orig_d0_completed)

        # Update city & window while active (without level)
        upd = self.client.post(
            "/api/v1/camp/travel/onboarding",
            json={"destination": "Paris", "depart_window": "3m"},
        )
        self.assertEqual(upd.status_code, 200, upd.text)
        self.assertEqual(upd.json()["enrollment"]["status"], "active")
        self.assertEqual(upd.json()["enrollment"]["destination"], "Paris")
        self.assertEqual(upd.json()["enrollment"]["depart_window"], "3m")

        with self.SessionLocal() as s:
            enr_after = s.query(CampEnrollment).filter_by(openid=OPENID_8678).one()
            d0_after = s.query(CampDayProgress).filter_by(enrollment_id=enr_after.id, day=0).one()
            self.assertEqual(d0_after.completed_at, orig_d0_completed)
            self.assertEqual(d0_after.steps_json, orig_d0_steps)

        pb = self.client.get("/api/v1/camp/travel/phrasebook")
        self.assertEqual(pb.status_code, 200, pb.text)
        self.assertEqual(pb.json()["destination"], "Paris")
        self.assertEqual(pb.json()["destination_zh"], "巴黎")

        # Legacy payload sending level is still accepted without overwriting stored level
        legacy = self.client.post(
            "/api/v1/camp/travel/onboarding",
            json={"destination": "London", "depart_window": "2w", "level": "advanced"},
        )
        self.assertEqual(legacy.status_code, 200, legacy.text)
        self.assertEqual(legacy.json()["enrollment"]["destination"], "London")
        with self.SessionLocal() as s:
            enr_legacy = s.query(CampEnrollment).filter_by(openid=OPENID_8678).one()
            self.assertEqual(enr_legacy.level, orig_level)


if __name__ == "__main__":
    unittest.main()

import asyncio
import json
import os
import unittest
from datetime import date, timedelta
from pathlib import Path
import sys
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
from app.models.daily import DailyContent  # noqa: E402
from app.models.content_revision import ContentRevision, GenerationJob
from app.routers import admin  # noqa: E402
from app.utils import autofill  # noqa: E402
from tests.test_admin_content_ai import ADMIN_KEY, make_day_payload  # noqa: E402


class AutofillTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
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
        # autofill 用全局 SessionLocal（run_fill_pass 自建会话），指向同一个内存库
        self._orig_session_local = autofill.SessionLocal
        autofill.SessionLocal = self.SessionLocal

    def tearDown(self):
        autofill.SessionLocal = self._orig_session_local

    def _seed_existing(self, days_from_now: int, difficulty: str = "intermediate"):
        db = self.SessionLocal()
        db.add(DailyContent(
            date=autofill.shanghai_today() + timedelta(days=days_from_now),
            difficulty=difficulty,
            theme_zh="已有",
            theme_en="x",
            category="life",
            category_zh="x",
        ))
        db.commit()
        db.close()

    def _seed_all_tiers(self, days_from_now: int):
        today = autofill.shanghai_today()
        db = self.SessionLocal()
        for diff in autofill.AUTOFILL_DIFFICULTIES:
            db.add(DailyContent(
                date=today + timedelta(days=days_from_now),
                difficulty=diff,
                theme_zh="已有",
                theme_en="x",
                category="life",
                category_zh="x",
            ))
        db.commit()
        db.close()

    def test_missing_dates_respects_runway_and_existing(self):
        today = autofill.shanghai_today()
        self._seed_existing(0, "intermediate")
        db = self.SessionLocal()
        slots_partial = autofill.missing_slots(db)
        dates_partial = autofill.missing_dates(db)
        db.close()
        self.assertIn((today, "beginner"), slots_partial)
        self.assertIn((today, "advanced"), slots_partial)
        self.assertIn(today, dates_partial)

        db = self.SessionLocal()
        for diff in ("beginner", "advanced"):
            db.add(DailyContent(date=today, difficulty=diff, theme_zh="已有", theme_en="x", category="life", category_zh="x"))
        db.commit()
        missing = autofill.missing_dates(db)
        db.close()
        self.assertNotIn(today, missing)
        self.assertEqual(len(missing), autofill.RUNWAY_DAYS)

    def test_existing_courses_and_revisions_remain_stock_without_rewriting(self):
        today = autofill.shanghai_today()
        db = self.SessionLocal()
        for offset in range(2):
            for diff in autofill.AUTOFILL_DIFFICULTIES:
                db.add(DailyContent(
                    date=today + timedelta(days=offset),
                    difficulty=diff,
                    theme_zh="已有课程",
                    theme_en="Existing course",
                    category="life",
                    category_zh="生活",
                    status="hidden",
                ))
        for offset in range(2, autofill.RUNWAY_DAYS + 1):
            for diff in autofill.AUTOFILL_DIFFICULTIES:
                db.add(ContentRevision(
                    id=f"existing-{offset}-{diff}",
                    target_date=today + timedelta(days=offset),
                    difficulty=diff,
                    payload_json="{}",
                    base_hash="absent",
                    status="pending",
                ))
        db.commit()

        self.assertEqual(autofill.missing_slots(db), [])
        self.assertEqual(autofill.missing_dates(db), [])
        self.assertEqual(db.query(DailyContent).count(), 6)
        self.assertEqual(db.query(ContentRevision).count(), (autofill.RUNWAY_DAYS - 1) * 3)
        self.assertEqual(autofill.trim_beyond_horizon(db), 0)
        self.assertEqual(db.query(DailyContent).count(), 6)
        self.assertEqual(db.query(ContentRevision).count(), (autofill.RUNWAY_DAYS - 1) * 3)
        db.close()

    def test_trim_beyond_horizon_keeps_history_and_window(self):
        db = self.SessionLocal()
        for offset in (-3, 0, 3, autofill.RUNWAY_DAYS, autofill.RUNWAY_DAYS + 1, 40):
            db.add(DailyContent(date=date.today() + timedelta(days=offset), theme_zh="t",
                                theme_en="x", category="life", category_zh="x"))
        db.commit()
        db.close()

        removed = autofill.trim_beyond_horizon(self.SessionLocal())

        self.assertEqual(removed, 0)  # Review/publishing data must not be auto-deleted.
        db = self.SessionLocal()
        remaining = sorted(row[0] for row in db.query(DailyContent.date))
        db.close()
        self.assertEqual(remaining, [
            date.today() - timedelta(days=3),
            date.today(),
            date.today() + timedelta(days=3),
            date.today() + timedelta(days=autofill.RUNWAY_DAYS),
            date.today() + timedelta(days=autofill.RUNWAY_DAYS + 1),
            date.today() + timedelta(days=40),
        ])

    def test_fill_pass_generates_all_missing_days(self):
        target = date.today() + timedelta(days=1)
        # 每天生成唯一短语与小主题（真实模型不会多天全同；相同会被跨天去重拒绝）
        counter = {"n": 0}

        async def unique_chat(cfg, messages, on_progress=None):
            counter["n"] += 1
            payload = make_day_payload(target, phrase_text=f"make your point {counter['n']}")
            payload["theme_zh"] = f"细分场景{counter['n']}"
            payload["theme_en"] = f"Custom Scenario {counter['n']}"
            return json.dumps(payload, ensure_ascii=False)

        with patch("app.utils.content_gen._chat", new=unique_chat), patch.object(
            autofill.gen_jobs, "start_revision_image_job_safely", return_value=None,
        ) as cover_start:
            result = autofill.run_fill_pass()

        window = autofill.RUNWAY_DAYS + 1  # 今天 + 未来 RUNWAY_DAYS 天
        expected_slots = window * 3
        self.assertEqual(result["filled"], expected_slots)
        self.assertEqual(cover_start.call_count, window)
        db = self.SessionLocal()
        self.assertEqual(db.query(DailyContent).count(), 0)
        self.assertEqual(db.query(ContentRevision).filter_by(status="pending").count(), expected_slots)
        db.close()

        status = autofill.get_status(self.SessionLocal())
        self.assertEqual(status["missing_count"], 0)
        self.assertIsNotNone(status["last_run"])

    def test_cover_start_failure_does_not_fail_completed_autofill_content(self):
        target = autofill.shanghai_today()
        payload = make_day_payload(target)
        slots = [(target, "intermediate"), (target, "beginner"), (target, "advanced")]
        with patch.object(autofill, "missing_slots", return_value=slots), patch.object(
            autofill, "generate_day_content", new=AsyncMock(return_value=payload),
        ), patch.object(
            autofill.gen_jobs, "start_revision_image_job", side_effect=RuntimeError("scheduler unavailable"),
        ) as cover_start:
            result = autofill.run_fill_pass()

        self.assertEqual(result["filled"], 3)
        self.assertEqual(result["failed"], 0)
        cover_start.assert_called_once()
        db = self.SessionLocal()
        revisions = db.query(ContentRevision).all()
        self.assertEqual(len(revisions), 3)
        jobs = [json.loads(row.snapshot_json) for row in db.query(GenerationJob).all()]
        self.assertEqual(len(jobs), 3)
        self.assertTrue(all(j["status"] == "done" and j["kind"] == "autofill" for j in jobs))
        db.close()

    def test_autofill_persists_independent_cover_job(self):
        target = autofill.shanghai_today()
        enabled = type("Cfg", (), {"enabled": True, "api_key": "image-key", "model": "image-model"})()
        original_jobs_db = autofill.gen_jobs.SessionLocal
        autofill.gen_jobs.SessionLocal = self.SessionLocal
        self.addCleanup(setattr, autofill.gen_jobs, "SessionLocal", original_jobs_db)
        self.addCleanup(autofill.gen_jobs.reset)
        slots = [(target, "intermediate"), (target, "beginner"), (target, "advanced")]
        with patch.object(autofill, "missing_slots", return_value=slots), patch.object(
            autofill, "generate_day_content", new=AsyncMock(return_value=make_day_payload(target)),
        ), patch.object(autofill.gen_jobs, "resolve_image_provider", return_value=enabled), patch.object(
            autofill.gen_jobs, "_spawn",
        ) as spawn:
            result = autofill.run_fill_pass()

        self.assertEqual((result["filled"], result["failed"]), (3, 0))
        spawn.assert_called_once()
        db = self.SessionLocal()
        first_rev = db.query(ContentRevision).filter_by(difficulty="intermediate").one()
        jobs = [json.loads(row.snapshot_json) for row in db.query(GenerationJob).all()]
        content_jobs = [job for job in jobs if job["kind"] == "autofill"]
        cover_job = next(job for job in jobs if job["kind"] == "revision_image")
        self.assertEqual(len(content_jobs), 3)
        self.assertTrue(all(j["status"] == "done" for j in content_jobs))
        self.assertEqual(cover_job["status"], "running")
        self.assertEqual(cover_job["revision_id"], first_rev.id)
        self.assertEqual(cover_job["date"], str(target))
        self.assertEqual(cover_job["model"], "image-model")
        db.close()

    def test_fill_pass_without_api_key_stops_early(self):
        # 未配置 Key：第一天就 ProviderError 且包含 API Key 提示，直接停止
        result = autofill.run_fill_pass()
        self.assertEqual(result["filled"], 0)
        self.assertEqual(result["failed"], 1)
        self.assertIn("API Key", result["errors"][0])

    def test_disabled_flag_persists(self):
        resp = self.client.put("/api/v1/admin/autofill", headers=ADMIN_KEY, json={"enabled": False})
        self.assertEqual(resp.status_code, 200)
        self.assertFalse(resp.json()["enabled"])

        resp = self.client.put("/api/v1/admin/autofill", headers=ADMIN_KEY, json={"enabled": True})
        self.assertTrue(resp.json()["enabled"])

    def test_status_endpoint_shape(self):
        resp = self.client.get("/api/v1/admin/autofill", headers=ADMIN_KEY)
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertTrue(data["enabled"])  # 默认开启
        self.assertEqual(data["runway_days"], autofill.RUNWAY_DAYS)
        self.assertGreaterEqual(data["missing_count"], 1)

    def test_run_endpoint_starts_background_pass(self):
        with patch("app.utils.autofill.start_background_pass", return_value=True) as mocked:
            resp = self.client.post("/api/v1/admin/autofill/run", headers=ADMIN_KEY)
        self.assertEqual(resp.status_code, 200)
        self.assertTrue(resp.json()["started"])
        mocked.assert_called_once()


if __name__ == "__main__":
    unittest.main()

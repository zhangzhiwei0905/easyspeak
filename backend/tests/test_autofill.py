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
from app.models.content_revision import ContentRevision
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

    def _seed_existing(self, days_from_now: int):
        db = self.SessionLocal()
        db.add(DailyContent(date=date.today() + timedelta(days=days_from_now), theme_zh="已有",
                            theme_en="x", category="life", category_zh="x"))
        db.commit()
        db.close()

    def test_missing_dates_respects_runway_and_existing(self):
        self._seed_existing(0)
        db = self.SessionLocal()
        missing = autofill.missing_dates(db)
        db.close()
        self.assertNotIn(date.today(), missing)
        self.assertEqual(len(missing), autofill.RUNWAY_DAYS)  # 8 天窗口缺 7 天

    def test_existing_courses_and_revisions_remain_stock_without_rewriting(self):
        today = autofill.shanghai_today()
        db = self.SessionLocal()
        for offset in range(4):
            db.add(DailyContent(
                date=today + timedelta(days=offset),
                theme_zh="已有课程",
                theme_en="Existing course",
                category="life",
                category_zh="生活",
                status="hidden",
            ))
        for offset in range(4, autofill.RUNWAY_DAYS + 1):
            db.add(ContentRevision(
                id=f"existing-{offset}",
                target_date=today + timedelta(days=offset),
                payload_json="{}",
                base_hash="absent",
                status="pending",
            ))
        db.commit()

        self.assertEqual(autofill.missing_dates(db), [])
        self.assertEqual(db.query(DailyContent).count(), 4)
        self.assertEqual(db.query(ContentRevision).count(), 4)
        self.assertEqual(autofill.trim_beyond_horizon(db), 0)
        self.assertEqual(db.query(DailyContent).count(), 4)
        self.assertEqual(db.query(ContentRevision).count(), 4)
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
        # 每天生成唯一短语（真实模型不会多天全同；相同会被新的跨天去重拒绝）
        counter = {"n": 0}

        async def unique_chat(cfg, messages, on_progress=None):
            counter["n"] += 1
            return json.dumps(
                make_day_payload(target, phrase_text=f"make your point {counter['n']}"),
                ensure_ascii=False)

        with patch("app.utils.content_gen._chat", new=unique_chat):
            result = autofill.run_fill_pass()

        window = autofill.RUNWAY_DAYS + 1  # 今天 + 未来 RUNWAY_DAYS 天
        self.assertEqual(result["filled"], window)
        db = self.SessionLocal()
        self.assertEqual(db.query(DailyContent).count(), 0)
        self.assertEqual(db.query(ContentRevision).filter_by(status="pending").count(), window)
        db.close()

        status = autofill.get_status(self.SessionLocal())
        self.assertEqual(status["missing_count"], 0)
        self.assertIsNotNone(status["last_run"])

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

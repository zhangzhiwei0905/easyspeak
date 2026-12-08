"""Tests for native check-in reminder preferences and 7-day safe theme preview plan."""
import json
import sys
import tempfile
import unittest
from datetime import date, timedelta
from pathlib import Path
from unittest.mock import patch

from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import app.models  # noqa: F401
from app.database import Base, get_db
from app.models.checkin import LearningCheckIn
from app.models.content_revision import ContentRevision
from app.models.daily import DailyContent
from app.models.phrase import Phrase
from app.models.user import User
from app.routers import auth, checkin, user


class ReminderPlanTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.engine = create_engine(
            f"sqlite:///{self.tmp.name}/test.db",
            connect_args={"check_same_thread": False, "timeout": 10},
        )
        self.addCleanup(self.engine.dispose)
        Base.metadata.create_all(self.engine)
        self.Session = sessionmaker(bind=self.engine, autoflush=False)

        self.today = date(2026, 12, 7)
        with self.Session() as db:
            db.add(User(openid="rem-user", difficulty_preference="beginner"))
            c_today = DailyContent(
                id=1,
                date=self.today,
                theme_zh="机场值机",
                theme_en="Airport Check-in",
                category="travel",
                category_zh="旅行出行",
                difficulty="beginner",
                cefr_level="A1-A2",
                status="published",
            )
            db.add(c_today)
            db.flush()
            db.add(Phrase(content_id=1, phrase="window seat", meaning="靠窗座位", explanation="选座", sort_order=0))
            db.add(ContentRevision(
                id="rev-tomorrow",
                target_date=self.today + timedelta(days=1),
                difficulty="beginner",
                cefr_level="A1-A2",
                status="approved",
                base_hash="absent",
                payload_json=json.dumps({
                    "date": str(self.today + timedelta(days=1)),
                    "theme_zh": "餐厅加菜",
                    "theme_en": "Ordering Extra Dishes",
                    "category": "life",
                    "category_zh": "生活日常",
                    "phrases": [{"phrase": "SECRET PHRASE DO NOT LEAK", "meaning": "机密", "explanation": "机密", "examples": []}],
                    "words": [],
                }),
            ))
            db.add(ContentRevision(
                id="rev-pending",
                target_date=self.today + timedelta(days=2),
                difficulty="beginner",
                cefr_level="A1-A2",
                status="pending",
                base_hash="absent",
                payload_json=json.dumps({
                    "date": str(self.today + timedelta(days=2)),
                    "theme_zh": "未审核主题不可露出",
                    "theme_en": "Pending Draft",
                    "category": "life",
                    "category_zh": "生活日常",
                    "phrases": [],
                    "words": [],
                }),
            ))
            db.commit()

        self.app = FastAPI()
        self.app.include_router(checkin.router, prefix="/api/v1/checkin")
        self.app.include_router(user.router, prefix="/api/v1/user")

        def database():
            with self.Session() as db:
                yield db

        def current_user(db: Session = Depends(get_db)):
            return db.get(User, "rem-user")

        self.app.dependency_overrides[get_db] = database
        self.app.dependency_overrides[auth.get_current_user] = current_user
        self.client = TestClient(self.app)

    def test_reminder_settings_defaults_validation_and_persistence(self):
        defaults = self.client.get("/api/v1/user/reminder-settings")
        self.assertEqual(defaults.status_code, 200)
        self.assertEqual(defaults.json(), {
            "reminder_enabled": False,
            "reminder_time": "09:00",
            "evening_nudge_enabled": True,
            "evening_nudge_time": "20:30",
        })

        bad = self.client.put("/api/v1/user/reminder-settings", json={
            "reminder_enabled": True,
            "reminder_time": "25:99",
            "evening_nudge_enabled": True,
            "evening_nudge_time": "20:30",
        })
        self.assertEqual(bad.status_code, 422)

        updated = self.client.put("/api/v1/user/reminder-settings", json={
            "reminder_enabled": True,
            "reminder_time": "08:30",
            "evening_nudge_enabled": False,
            "evening_nudge_time": "21:00",
        })
        self.assertEqual(updated.status_code, 200)
        self.assertEqual(updated.json(), {
            "reminder_enabled": True,
            "reminder_time": "08:30",
            "evening_nudge_enabled": False,
            "evening_nudge_time": "21:00",
        })

    def test_reminder_plan_returns_seven_days_approved_titles_without_leaking_phrases(self):
        with patch("app.utils.checkin.study_business_date", return_value=self.today):
            res = self.client.get("/api/v1/checkin/reminder-plan")
        self.assertEqual(res.status_code, 200)
        self.assertIn("no-store", res.headers["cache-control"])
        data = res.json()
        self.assertEqual(data["today"], "2026-12-07")
        self.assertFalse(data["checked_in_today"])
        self.assertEqual(len(data["days"]), 7)
        self.assertTrue(data["days"][0]["is_today"])
        self.assertEqual(data["days"][0]["theme_zh"], "机场值机")
        self.assertEqual(data["days"][1]["theme_zh"], "餐厅加菜")
        self.assertIsNone(data["days"][2]["theme_zh"])
        self.assertNotIn("SECRET PHRASE DO NOT LEAK", res.text)
        self.assertNotIn("未审核主题不可露出", res.text)

        # Marking today checked in reflects immediately in reminder-plan
        with self.Session() as db:
            db.add(LearningCheckIn(openid="rem-user", local_date=self.today, streak_day=1, reward_seconds=300))
            db.commit()
        with patch("app.utils.checkin.study_business_date", return_value=self.today):
            after = self.client.get("/api/v1/checkin/reminder-plan")
        self.assertTrue(after.json()["checked_in_today"])


if __name__ == "__main__":
    unittest.main()

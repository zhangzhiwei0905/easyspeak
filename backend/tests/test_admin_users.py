"""GET /admin/users — 注册用户与使用情况聚合。"""
import sys
import unittest
from datetime import date, datetime, timezone
from pathlib import Path

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import app.models  # noqa: F401
from app.database import Base, get_db
from app.models.learn_session import LearnSession
from app.models.quiz import QuizRecord
from app.models.review_log import ReviewLog
from app.models.user import User, UserAchievement, UserProgress
from app.routers import admin

ADMIN_KEY = {"X-API-Key": "change-me-in-production"}


class AdminUsersTest(unittest.TestCase):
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
        db = self.SessionLocal()
        db.add(User(openid="sms:18162628678", study_streak=3, total_study_days=5,
                    last_study_date=date(2026, 11, 3),
                    created_at=datetime(2026, 11, 2, 10, 0, tzinfo=timezone.utc)))
        db.add(User(openid="web_owner", created_at=datetime(2026, 10, 27, 8, 0, tzinfo=timezone.utc)))
        db.flush()
        db.add_all([
            UserProgress(openid="sms:18162628678", phrase_id=1, mastery=4),
            UserProgress(openid="sms:18162628678", phrase_id=2, mastery=2),
        ])
        db.add(LearnSession(openid="sms:18162628678", content_id=None, learn_type="phrase",
                            total_items=2, duration_seconds=300,
                            created_at=datetime(2026, 11, 3, 6, 38, tzinfo=timezone.utc)))
        db.add(QuizRecord(openid="sms:18162628678", quiz_type="word_meaning",
                          question_id=1, correct=True,
                          answered_at=datetime(2026, 11, 3, 7, 0, tzinfo=timezone.utc)))
        db.add(ReviewLog(openid="sms:18162628678", item_type="phrase", item_id=1, mastery=3))
        db.add(UserAchievement(openid="sms:18162628678", achievement_id="first_day"))
        db.commit()
        db.close()

    def test_users_list_aggregates_and_masks(self):
        resp = self.client.get("/api/v1/admin/users", headers=ADMIN_KEY)
        self.assertEqual(resp.status_code, 200, resp.text)
        body = resp.json()
        self.assertEqual(body["total"], 2)

        by_openid = {u["openid"]: u for u in body["items"]}
        # 手机号打码，其他账号原样
        self.assertIn("sms:181****8678", by_openid)
        self.assertIn("web_owner", by_openid)

        active = by_openid["sms:181****8678"]
        self.assertEqual(active["study_streak"], 3)
        self.assertEqual(active["total_study_days"], 5)
        self.assertEqual(active["last_study_date"], "2026-11-03")
        self.assertEqual(active["learned_items"], 2)
        self.assertEqual(active["avg_mastery"], 3.0)
        self.assertEqual(active["learn_sessions"], 1)
        self.assertEqual(active["learn_seconds"], 300)
        self.assertTrue(active["last_learn_at"].startswith("2026-11-03"))
        self.assertEqual(active["quiz_answers"], 1)
        self.assertEqual(active["review_count"], 1)
        self.assertEqual(active["achievements"], 1)

        idle = by_openid["web_owner"]
        self.assertEqual(idle["study_streak"], 0)
        self.assertEqual(idle["learned_items"], 0)
        self.assertIsNone(idle["avg_mastery"])
        self.assertIsNone(idle["last_learn_at"])

    def test_users_list_requires_admin_key(self):
        resp = self.client.get("/api/v1/admin/users")
        self.assertEqual(resp.status_code, 422)  # 缺 X-API-Key header


if __name__ == "__main__":
    unittest.main()

"""成就接口的进度字段：progress/target/suffix 与解锁联动。"""
import sys
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import app.models  # noqa: F401
from app.database import Base, get_db
from app.models.learn_session import LearnSession
from app.models.quiz import QuizRecord
from app.models.user import User, UserAchievement
from app.routers import user as user_router
from app.routers.auth import get_current_user


class AchievementsProgressTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.engine = create_engine(
            "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
        )
        Base.metadata.create_all(cls.engine)
        cls.TestingSession = sessionmaker(bind=cls.engine)

        app = FastAPI()
        app.include_router(user_router.router, prefix="/api/v1/user")

        def override_get_db():
            db = cls.TestingSession()
            try:
                yield db
            finally:
                db.close()

        def override_get_current_user():
            db = cls.TestingSession()
            try:
                return db.query(User).filter(User.openid == "test-user").first()
            finally:
                db.close()

        app.dependency_overrides[get_db] = override_get_db
        app.dependency_overrides[get_current_user] = override_get_current_user
        cls.client = TestClient(app)

    def setUp(self):
        db = self.TestingSession()
        for model in (UserAchievement, QuizRecord, LearnSession, User):
            db.query(model).delete()
        db.add(User(openid="test-user", study_streak=4))
        today = datetime.now(ZoneInfo("Asia/Shanghai")).replace(hour=12, minute=0, second=0)
        # Four genuine activity days; the legacy field alone is not evidence.
        db.add_all([
            LearnSession(id=1, openid="test-user", content_id=1, learn_type="phrase",
                         total_items=8, first_pass_correct=6, retry_correct=1,
                         duration_seconds=300, created_at=(today - timedelta(days=3)).astimezone(timezone.utc)),
            LearnSession(id=2, openid="test-user", content_id=1, learn_type="word",
                         total_items=16, first_pass_correct=12, retry_correct=2,
                         duration_seconds=420, created_at=(today - timedelta(days=2)).astimezone(timezone.utc)),
            QuizRecord(id=1, openid="test-user", quiz_type="t", question_id=1, correct=True,
                       answered_at=(today - timedelta(days=1)).astimezone(timezone.utc)),
            QuizRecord(id=2, openid="test-user", quiz_type="t", question_id=2, correct=True,
                       answered_at=today.astimezone(timezone.utc)),
            QuizRecord(id=3, openid="test-user", quiz_type="t", question_id=3, correct=True,
                       answered_at=today.astimezone(timezone.utc)),
        ])
        db.commit()
        db.close()

    def test_progress_fields_track_stats(self):
        r = self.client.get("/api/v1/user/achievements")
        self.assertEqual(r.status_code, 200)
        by_id = {a["id"]: a for a in r.json()["achievements"]}

        self.assertEqual(by_id["first_learn"]["progress"], 1)
        self.assertTrue(by_id["first_learn"]["unlocked"])

        self.assertEqual(by_id["learn_10"]["progress"], 2)
        self.assertEqual(by_id["learn_10"]["target"], 10)
        self.assertFalse(by_id["learn_10"]["unlocked"])

        self.assertEqual(by_id["streak_7"]["progress"], 4)
        self.assertEqual(by_id["streak_7"]["suffix"], "天")

        self.assertEqual(by_id["quiz_20"]["progress"], 3)
        self.assertEqual(by_id["quiz_20"]["suffix"], "题")

        # accuracy 100% 但题数 < 20：进度条满、不解锁
        self.assertEqual(by_id["quiz_accuracy"]["progress"], 80)
        self.assertEqual(by_id["quiz_accuracy"]["target"], 80)
        self.assertEqual(by_id["quiz_accuracy"]["suffix"], "%")
        self.assertFalse(by_id["quiz_accuracy"]["unlocked"])

        # 进度不会超过目标
        for a in by_id.values():
            self.assertLessEqual(a["progress"], a["target"])


if __name__ == "__main__":
    unittest.main()

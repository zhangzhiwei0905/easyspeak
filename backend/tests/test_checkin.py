"""Learning check-in reward ladder, idempotency and report integration."""
import sys
import unittest
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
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
from app.database import Base, get_db
from app.models.checkin import LearningCheckIn
from app.models.daily import DailyContent
from app.models.memory import MemoryPolicy
from app.models.phrase import Phrase
from app.models.quota import QuotaTransaction, UserQuota
from app.models.user import User, UserProgress
from app.models.word import Word
from app.routers import checkin, learn
from app.routers.auth import get_current_user
from app.utils import checkin as checkin_utils
from app.utils import learning_progress as learning_progress_utils
from app.utils.activity import SHANGHAI_TZ

DAY = date(2026, 11, 26)
NOW = datetime(2026, 11, 26, 2, tzinfo=timezone.utc)
OPENID = "checkin-user"


class Clock(datetime):
    value = NOW

    @classmethod
    def now(cls, tz=None):
        return cls.value.astimezone(tz) if tz else cls.value.replace(tzinfo=None)


class CheckInTest(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine(
            "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
        )
        self.SessionLocal = sessionmaker(bind=self.engine, expire_on_commit=False, autoflush=False)
        Base.metadata.create_all(self.engine)
        self.db = self.SessionLocal()
        self.db.add_all([
            User(openid=OPENID),
            MemoryPolicy(id=1, mode="disabled"),
            DailyContent(id=1, date=DAY, theme_zh="签到", theme_en="check in",
                         category="daily", category_zh="日常", status="published"),
            Phrase(id=1, content_id=1, phrase="check in", meaning="登记", explanation="登记"),
            Word(id=1, content_id=1, word="refill", meaning="续杯"),
        ])
        self.db.commit()

        app = FastAPI()
        app.include_router(checkin.router, prefix="/api/v1/checkin")
        app.include_router(learn.router, prefix="/api/v1/learn")

        def database():
            with self.SessionLocal() as db:
                yield db

        def user(db=Depends(get_db)):
            return db.get(User, OPENID)

        app.dependency_overrides[get_db] = database
        app.dependency_overrides[get_current_user] = user
        self.client = TestClient(app)
        Clock.value = NOW
        self.patches = [
            patch("app.routers.learn.datetime", Clock),
            patch("app.routers.learn._learn_distractors", AsyncMock(return_value=["错误一", "错误二", "错误三"])),
        ]
        for item in self.patches:
            item.start()

    def tearDown(self):
        for item in reversed(self.patches):
            item.stop()
        self.client.close()
        self.db.close()
        self.engine.dispose()

    def _add_reward(self, day: date, streak_day: int, seconds: int):
        self.db.add(LearningCheckIn(openid=OPENID, local_date=day, streak_day=streak_day,
                                    reward_seconds=seconds))
        self.db.commit()

    def _balance(self):
        db = self.SessionLocal()
        try:
            return db.query(UserQuota).filter_by(openid=OPENID).one().balance_seconds
        finally:
            db.close()

    def test_ladder_and_status_cycle(self):
        expected = [300, 360, 420, 480, 540, 600, 900]
        for index, seconds in enumerate(expected, start=1):
            day = DAY - timedelta(days=len(expected) - index)
            self._add_reward(day, index, seconds)
        status = self.client.get("/api/v1/checkin/me").json()
        self.assertTrue(status["checked_in"])
        self.assertEqual(status["streak_day"], 7)
        self.assertEqual(status["reward_seconds"], 900)
        self.assertEqual([day["reward_seconds"] for day in status["days"]], expected)

        self.assertEqual(status["next_reward_seconds"], expected[0])

    def test_cycle_restarts_after_seven_days(self):
        self._add_reward(DAY - timedelta(days=1), 7, 900)
        status = self.client.get("/api/v1/checkin/me").json()
        self.assertEqual(status["streak_day"], 1)
        self.assertEqual(status["reward_seconds"], 300)

    def test_breaking_the_streak_restarts_ladder(self):
        self._add_reward(DAY - timedelta(days=3), 5, 540)
        status = self.client.get("/api/v1/checkin/me").json()
        self.assertEqual(status["streak_day"], 1)
        self.assertEqual(status["reward_seconds"], 300)
        self.assertEqual(status["next_reward_seconds"], 360)

    def test_grant_is_idempotent_and_writes_quota_transaction(self):
        db = self.SessionLocal()
        try:
            user = db.get(User, OPENID)
            first, _ = checkin_utils.grant_learning_checkin(db, user, DAY)
            second, _ = checkin_utils.grant_learning_checkin(db, user, DAY)
            db.commit()
            self.assertIsNotNone(first)
            self.assertIsNone(second)
            self.assertEqual(db.query(LearningCheckIn).count(), 1)
            self.assertEqual(db.query(QuotaTransaction).filter_by(kind="check_in").count(), 1)
            self.assertEqual(db.query(UserQuota).filter_by(openid=OPENID).one().balance_seconds, 900 + 300)
        finally:
            db.close()

    def test_report_only_rewards_today_content(self):
        # Older content can still be reviewed but never creates a check-in.
        self.db.query(DailyContent).update({DailyContent.date: DAY - timedelta(days=2)})
        self.db.commit()
        response = self.client.post("/api/v1/learn/report", json={
            "content_id": 1, "learn_type": "phrase", "total_items": 1,
            "first_pass_correct": 1, "retry_correct": 0, "duration_seconds": 40,
            "mastery_distribution": {"forgot": 0, "fuzzy": 0, "remembered": 0, "solid": 1},
        })
        self.assertIn(response.status_code, (200, 422))
        self.assertEqual(self.db.query(LearningCheckIn).count(), 0)

    def test_get_does_not_create_reward(self):
        self.assertEqual(self.client.get("/api/v1/checkin/me").status_code, 200)
        self.assertEqual(self.db.query(LearningCheckIn).count(), 0)
        self.assertEqual(self.db.query(QuotaTransaction).count(), 0)

    def test_checkin_day_follows_the_nine_am_release_gate(self):
        with patch("app.utils.publication.datetime", Clock):
            Clock.value = datetime(2026, 11, 27, 0, 30, tzinfo=timezone.utc)  # 08:30 Shanghai
            self.assertEqual(checkin_utils.checkin_status(self.db, OPENID)["today"], DAY.isoformat())
            Clock.value = datetime(2026, 11, 27, 2, 0, tzinfo=timezone.utc)   # 10:00 Shanghai
            self.assertEqual(checkin_utils.checkin_status(self.db, OPENID)["today"],
                             (DAY + timedelta(days=1)).isoformat())

    def test_completing_today_lesson_grants_reward_through_report(self):
        self.db.add(UserProgress(openid=OPENID, phrase_id=1, mastery=4))
        self.db.add(UserProgress(openid=OPENID, word_id=1, mastery=4))
        self.db.commit()
        response = self.client.post("/api/v1/learn/report", json={
            "content_id": 1, "learn_type": "word", "total_items": 1,
            "first_pass_correct": 1, "retry_correct": 0, "duration_seconds": 40,
            "mastery_distribution": {"forgot": 0, "fuzzy": 0, "remembered": 0, "solid": 1},
        })
        self.assertEqual(response.status_code, 200, response.text)
        body = response.json()
        self.assertTrue(body["daily_completed"])
        self.assertEqual(body["check_in"]["reward_seconds"], 300)
        self.assertEqual(self.db.query(LearningCheckIn).count(), 1)
        self.assertEqual(self._balance(), 900 + 300)

    def test_report_keeps_one_business_day_across_the_nine_am_gate(self):
        self.db.add(UserProgress(openid=OPENID, phrase_id=1, mastery=4))
        self.db.add(UserProgress(openid=OPENID, word_id=1, mastery=4))
        self.db.commit()
        # Same open lesson, but one UTC hour later so the 09:00 gate is crossed
        # between the legacy lesson check and the check-in helper.
        Clock.value = NOW + timedelta(hours=1)
        calls = []

        def crossed(db, openid, local_date):
            calls.append(local_date)
            return completed(db, openid, local_date)

        completed = learning_progress_utils.today_learning_completed
        with patch("app.routers.learn.visible_before", return_value=DAY), patch(
            "app.routers.learn.today_learning_completed", side_effect=crossed,
        ), patch("app.routers.learn.datetime", Clock):
            response = self.client.post("/api/v1/learn/report", json={
                "content_id": 1, "learn_type": "word", "total_items": 1,
                "first_pass_correct": 1, "retry_correct": 0, "duration_seconds": 40,
                "mastery_distribution": {"forgot": 0, "fuzzy": 0, "remembered": 0, "solid": 1},
            })
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(calls, [DAY])
        self.assertEqual(response.json()["check_in"]["checked_in"], True)
        self.assertEqual(self.db.query(LearningCheckIn).filter_by(local_date=DAY).count(), 1)

        repeated = self.client.post("/api/v1/learn/report", json={
            "content_id": 1, "learn_type": "word", "total_items": 1,
            "first_pass_correct": 1, "retry_correct": 0, "duration_seconds": 40,
            "mastery_distribution": {"forgot": 0, "fuzzy": 0, "remembered": 0, "solid": 1},
        })
        self.assertEqual(repeated.status_code, 200, repeated.text)
        self.assertEqual(self.db.query(LearningCheckIn).count(), 1)
        self.assertEqual(self._balance(), 900 + 300)

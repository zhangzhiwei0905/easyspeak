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
from app.models.review_log import ReviewLog
from app.models.user import User, UserProgress
from app.models.word import Word
from app.routers import checkin, daily, learn
from app.routers.auth import get_current_user
from app.utils import activity as activity_utils
from app.utils import checkin as checkin_utils
from app.utils import learning_progress as learning_progress_utils
from app.utils.activity import SHANGHAI_TZ

# Mon 2026-11-23 .. Sun 2026-11-29 (DAY is Sunday so full Mon-Sun cycle is testable)
DAY = date(2026, 11, 29)
NOW = datetime(2026, 11, 29, 2, tzinfo=timezone.utc)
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
            patch("app.routers.daily.datetime", Clock),
            patch("app.routers.learn.datetime", Clock),
            patch("app.utils.publication.datetime", Clock),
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

    def test_cycle_restarts_every_monday(self):
        # Sunday check-in Day 7 -> Monday status starts fresh at Day 1
        self._add_reward(DAY, 7, 900)
        monday = DAY + timedelta(days=1)
        status = checkin_utils.checkin_status(self.db, OPENID, today=monday)
        self.assertEqual(status["streak_day"], 1)
        self.assertEqual(status["reward_seconds"], 300)
        self.assertFalse(status["checked_in"])

    def test_monday_resets_weekly_reward_cycle_without_affecting_continuous_streak(self):
        # Fri/Sat/Sun active review dates + check-in rows (3 consecutive days ending Sunday)
        for idx, offset in enumerate((-2, -1, 0), start=1):
            d = DAY + timedelta(days=offset)
            self._add_reward(d, idx, checkin_utils.reward_for_streak_day(idx))
            self.db.add(ReviewLog(
                openid=OPENID,
                item_type="word",
                item_id=1,
                reviewed_at=datetime.combine(d, datetime.min.time(), tzinfo=SHANGHAI_TZ).replace(hour=10).astimezone(timezone.utc),
            ))
        self.db.commit()

        # On Sunday (day 3 of Fri-Sun streak), tomorrow is Monday so next_reward_seconds resets to Day 1 (300s)
        sun_status = checkin_utils.checkin_status(self.db, OPENID, today=DAY)
        self.assertEqual(sun_status["streak_day"], 3)
        self.assertEqual(sun_status["next_reward_seconds"], 300)

        # On Monday morning, weekly check-in resets to Day 1 (300s) while continuous study streak stays intact (3 -> 4)
        monday = DAY + timedelta(days=1)
        mon_status = checkin_utils.checkin_status(self.db, OPENID, today=monday)
        self.assertEqual(mon_status["streak_day"], 1)
        self.assertEqual(mon_status["reward_seconds"], 300)
        self.assertFalse(mon_status["checked_in"])
        self.assertTrue(mon_status["days"][0]["today"])
        self.assertFalse(mon_status["days"][0]["checked"])

        user = self.db.get(User, OPENID)
        mon_row, _ = checkin_utils.grant_learning_checkin(self.db, user, monday)
        self.db.add(ReviewLog(
            openid=OPENID,
            item_type="word",
            item_id=1,
            reviewed_at=datetime.combine(monday, datetime.min.time(), tzinfo=SHANGHAI_TZ).replace(hour=10).astimezone(timezone.utc),
        ))
        self.db.commit()
        self.assertEqual(mon_row.streak_day, 1)
        self.assertEqual(mon_row.reward_seconds, 300)

        mon_now = datetime.combine(monday, datetime.min.time(), tzinfo=SHANGHAI_TZ).replace(hour=11).astimezone(timezone.utc)
        continuous_streak = activity_utils.activity_snapshot(OPENID, self.db, mon_now).current_streak
        self.assertEqual(continuous_streak, 4)

        # Consecutive Tue -> Day 2 (360s); skip Wed -> Thu resets to Day 1
        tue_row, _ = checkin_utils.grant_learning_checkin(self.db, user, monday + timedelta(days=1))
        self.db.commit()
        self.assertEqual(tue_row.streak_day, 2)
        self.assertEqual(tue_row.reward_seconds, 360)

        thu_status = checkin_utils.checkin_status(self.db, OPENID, today=monday + timedelta(days=3))
        self.assertEqual(thu_status["streak_day"], 1)
        self.assertEqual(thu_status["reward_seconds"], 300)

    def test_breaking_the_streak_restarts_ladder(self):
        # Mon checked in, Tue/Wed missed -> Fri status restarts ladder mid-week
        friday = DAY - timedelta(days=2)
        self._add_reward(friday - timedelta(days=4), 1, 300)
        status = checkin_utils.checkin_status(self.db, OPENID, today=friday)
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

    def test_checkin_day_follows_the_four_am_late_night_cutoff(self):
        Clock.value = datetime(2026, 11, 29, 19, 59, tzinfo=timezone.utc)  # 03:59 Shanghai Nov 30
        self.assertEqual(checkin_utils.checkin_status(self.db, OPENID)["today"], DAY.isoformat())
        Clock.value = datetime(2026, 11, 29, 20, 0, tzinfo=timezone.utc)   # 04:00 Shanghai Nov 30
        self.assertEqual(checkin_utils.checkin_status(self.db, OPENID)["today"],
                         (DAY + timedelta(days=1)).isoformat())
        Clock.value = datetime(2026, 11, 30, 2, 0, tzinfo=timezone.utc)   # 10:00 Shanghai Nov 30
        self.assertEqual(checkin_utils.checkin_status(self.db, OPENID)["today"],
                         (DAY + timedelta(days=1)).isoformat())

    def test_late_night_window_allows_learning_until_four_am_then_blocks_until_nine_am(self):
        app = self.client.app
        app.include_router(daily.router, prefix="/api/v1/daily")

        # 02:30 Shanghai on Nov 30 -> still business date Nov 29 (DAY), lesson is open and check-in counts for DAY
        Clock.value = datetime(2026, 11, 29, 18, 30, tzinfo=timezone.utc)
        today_late = self.client.get("/api/v1/daily/today")
        self.assertEqual(today_late.status_code, 200, today_late.text)
        late_body = today_late.json()
        self.assertEqual(late_body["availability"], "available")
        self.assertEqual(late_body["business_date"], DAY.isoformat())
        self.assertEqual(late_body["content"]["id"], 1)
        self.assertIsNotNone(late_body["checkin_deadline_at"])

        for learn_type in ("phrase", "word"):
            sess = self.client.post("/api/v1/learn/session", json={"content_id": 1, "learn_type": learn_type})
            self.assertEqual(sess.status_code, 200, sess.text)
            item_id = sess.json()["items"][0]["id"]
            prog = self.client.post("/api/v1/learn/progress", json={
                "content_id": 1, "learn_type": learn_type,
                "items": [{"item_type": learn_type, "item_id": item_id, "mastery": 4}],
            })
            self.assertEqual(prog.status_code, 200, prog.text)
            rep = self.client.post("/api/v1/learn/report", json={
                "content_id": 1, "learn_type": learn_type, "total_items": 1,
                "first_pass_correct": 1, "retry_correct": 0, "duration_seconds": 30,
                "mastery_distribution": {"solid": 1},
            })
            self.assertEqual(rep.status_code, 200, rep.text)

        row = self.db.query(LearningCheckIn).filter_by(openid=OPENID).one()
        self.assertEqual(row.local_date, DAY)

        # 04:00 and 08:30 Shanghai on Nov 30 -> previous day closed, today locked until 09:00, previous_content surfaced
        for utc_hour, utc_min in ((20, 0), (0, 30)):
            day_offset = 0 if utc_hour == 20 else 1
            Clock.value = datetime(2026, 11, 29 + day_offset, utc_hour, utc_min, tzinfo=timezone.utc)
            wait_resp = self.client.get("/api/v1/daily/today")
            self.assertEqual(wait_resp.status_code, 200, wait_resp.text)
            wait_body = wait_resp.json()
            self.assertEqual(wait_body["availability"], "before_release")
            self.assertIsNone(wait_body["content"])
            self.assertEqual(wait_body["previous_content"]["id"], 1)
            expired = self.client.post("/api/v1/learn/session", json={"content_id": 1, "learn_type": "word"})
            self.assertEqual(expired.status_code, 422, expired.text)

    def test_completing_phrase_lesson_grants_reward_through_report(self):
        self.db.add(UserProgress(openid=OPENID, phrase_id=1, mastery=4))
        self.db.commit()
        response = self.client.post("/api/v1/learn/report", json={
            "content_id": 1, "learn_type": "phrase", "total_items": 1,
            "first_pass_correct": 1, "retry_correct": 0, "duration_seconds": 40,
            "mastery_distribution": {"forgot": 0, "fuzzy": 0, "remembered": 0, "solid": 1},
        })
        self.assertEqual(response.status_code, 200, response.text)
        body = response.json()
        self.assertFalse(body["daily_completed"])
        self.assertTrue(body["check_in"]["checked_in"])
        self.assertEqual(body["check_in"]["reward_seconds"], 300)
        self.assertEqual(self.db.query(LearningCheckIn).count(), 1)
        self.assertEqual(self._balance(), 900 + 300)

    def test_word_only_does_not_checkin_when_phrases_exist(self):
        self.db.add(UserProgress(openid=OPENID, word_id=1, mastery=4))
        self.db.commit()
        response = self.client.post("/api/v1/learn/report", json={
            "content_id": 1, "learn_type": "word", "total_items": 1,
            "first_pass_correct": 1, "retry_correct": 0, "duration_seconds": 40,
            "mastery_distribution": {"forgot": 0, "fuzzy": 0, "remembered": 0, "solid": 1},
        })
        self.assertEqual(response.status_code, 200, response.text)
        body = response.json()
        self.assertFalse(body["daily_completed"])
        self.assertIsNone(body["check_in"])
        self.assertEqual(self.db.query(LearningCheckIn).count(), 0)

    def test_word_only_day_grants_checkin_when_no_phrases_exist(self):
        self.db.query(Phrase).filter_by(content_id=1).delete()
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
        self.assertTrue(body["check_in"]["checked_in"])
        self.assertEqual(body["check_in"]["reward_seconds"], 300)
        self.assertEqual(self.db.query(LearningCheckIn).count(), 1)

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
        with patch("app.routers.learn.study_business_date", return_value=DAY), patch(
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

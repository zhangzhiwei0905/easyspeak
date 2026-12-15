"""Tests for the Admin Users Management operational dashboard metrics & streaks."""
import inspect
import os
import sys
import unittest
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

os.environ.setdefault("DATABASE_URL", "sqlite://")

import app.models  # noqa: F401
from app.database import Base, get_db
from app.models.checkin import LearningCheckIn
from app.models.daily import DailyContent
from app.models.learn_session import LearnSession
from app.models.memory import MemoryPolicy, MemoryState
from app.models.phrase import Phrase
from app.models.quiz import QuizRecord
from app.models.review_log import ReviewLog
from app.models.user import User, UserProgress
from app.models.word import Word
from app.routers import admin
from app.utils.memory_projection import public_memory, public_memory_summaries
from tests.test_admin_content_ai import ADMIN_KEY

SHANGHAI_TZ = timezone(timedelta(hours=8))


def _utc_naive(shanghai_dt: datetime) -> datetime:
    return shanghai_dt.astimezone(timezone.utc).replace(tzinfo=None)


class AdminUsersDashboardTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        Base.metadata.create_all(cls.engine)
        cls.SessionLocal = sessionmaker(bind=cls.engine, expire_on_commit=False)

        app = FastAPI()
        app.include_router(admin.router, prefix="/api/v1/admin")

        def override_get_db():
            db = cls.SessionLocal()
            try:
                yield db
            finally:
                db.close()

        app.dependency_overrides[get_db] = override_get_db
        cls.client = TestClient(app)

    def setUp(self):
        Base.metadata.drop_all(self.engine)
        Base.metadata.create_all(self.engine)
        self.db = self.SessionLocal()

    def tearDown(self):
        self.db.close()

    def _headers(self) -> dict[str, str]:
        return ADMIN_KEY

    def test_dashboard_registrations_checkins_live_streaks_and_trend(self):
        now_shanghai = datetime(2026, 12, 4, 10, 0, tzinfo=SHANGHAI_TZ)
        now_utc = now_shanghai.astimezone(timezone.utc)

        # User A: registered today, studied 7 consecutive days ending today, checked in today & yesterday.
        user_a = User(
            openid="sms:13800000001",
            created_at=_utc_naive(datetime(2026, 12, 4, 9, 15, tzinfo=SHANGHAI_TZ)),
            study_streak=7,
            total_study_days=7,
            last_study_date=date(2026, 12, 4),
        )
        # User B: registered yesterday, studied 3 consecutive days ending yesterday (inactive today).
        user_b = User(
            openid="sms:13800000002",
            created_at=_utc_naive(datetime(2026, 12, 3, 18, 0, tzinfo=SHANGHAI_TZ)),
            study_streak=3,
            total_study_days=3,
            last_study_date=date(2026, 12, 3),
        )
        # User C: registered 5 days ago, stale legacy study_streak=9 from Nov 29 (should NOT be counted as active streak).
        user_c = User(
            openid="sms:13800000003",
            created_at=_utc_naive(datetime(2026, 11, 29, 12, 0, tzinfo=SHANGHAI_TZ)),
            study_streak=9,
            total_study_days=9,
            last_study_date=date(2026, 11, 29),
        )
        # User D: registered 20 days ago, checked in once 10 days ago.
        user_d = User(
            openid="sms:13800000004",
            created_at=_utc_naive(datetime(2026, 11, 14, 12, 0, tzinfo=SHANGHAI_TZ)),
            study_streak=1,
            total_study_days=1,
            last_study_date=date(2026, 11, 24),
        )
        # User E: registered 40 days ago, never studied or checked in.
        user_e = User(
            openid="web_old_user",
            created_at=_utc_naive(datetime(2026, 10, 25, 10, 0, tzinfo=SHANGHAI_TZ)),
            study_streak=0,
            total_study_days=0,
            last_study_date=None,
        )
        self.db.add_all([user_a, user_b, user_c, user_d, user_e])

        # User A activity: 7 days 11-28 .. 12-04
        for offset in range(7):
            d = date(2026, 11, 28) + timedelta(days=offset)
            ts = _utc_naive(datetime(d.year, d.month, d.day, 10, 0, tzinfo=SHANGHAI_TZ))
            if offset % 3 == 0:
                self.db.add(LearnSession(openid=user_a.openid, learn_type="phrase", total_items=4, duration_seconds=60, created_at=ts))
            elif offset % 3 == 1:
                self.db.add(ReviewLog(openid=user_a.openid, item_type="word", item_id=offset + 1, mastery=3, reviewed_at=ts))
            else:
                self.db.add(QuizRecord(openid=user_a.openid, quiz_type="word_meaning_choice", question_id=offset + 1, correct=True, answered_at=ts))

        # User B activity: 3 days 12-01 .. 12-03
        for d in (date(2026, 12, 1), date(2026, 12, 2), date(2026, 12, 3)):
            ts = _utc_naive(datetime(d.year, d.month, d.day, 20, 0, tzinfo=SHANGHAI_TZ))
            self.db.add(LearnSession(openid=user_b.openid, learn_type="phrase", total_items=3, duration_seconds=45, created_at=ts))

        # User C activity: 11-27, 11-28, 11-29 (gap before Dec 3/4 -> active_streak_days == 0)
        for d in (date(2026, 11, 27), date(2026, 11, 28), date(2026, 11, 29)):
            ts = _utc_naive(datetime(d.year, d.month, d.day, 15, 0, tzinfo=SHANGHAI_TZ))
            self.db.add(LearnSession(openid=user_c.openid, learn_type="phrase", total_items=2, duration_seconds=30, created_at=ts))

        # User D activity: 11-24
        self.db.add(LearnSession(
            openid=user_d.openid,
            learn_type="word",
            total_items=2,
            duration_seconds=20,
            created_at=_utc_naive(datetime(2026, 11, 24, 16, 0, tzinfo=SHANGHAI_TZ)),
        ))

        # Check-ins
        self.db.add_all([
            LearningCheckIn(
                openid=user_a.openid, local_date=date(2026, 12, 4), streak_day=2, reward_seconds=360,
                created_at=_utc_naive(datetime(2026, 12, 4, 9, 45, tzinfo=SHANGHAI_TZ)),
            ),
            LearningCheckIn(
                openid=user_a.openid, local_date=date(2026, 12, 3), streak_day=1, reward_seconds=300,
                created_at=_utc_naive(datetime(2026, 12, 3, 11, 0, tzinfo=SHANGHAI_TZ)),
            ),
            LearningCheckIn(
                openid=user_b.openid, local_date=date(2026, 12, 3), streak_day=1, reward_seconds=300,
                created_at=_utc_naive(datetime(2026, 12, 3, 21, 0, tzinfo=SHANGHAI_TZ)),
            ),
            LearningCheckIn(
                openid=user_c.openid, local_date=date(2026, 11, 29), streak_day=1, reward_seconds=300,
                created_at=_utc_naive(datetime(2026, 11, 29, 15, 30, tzinfo=SHANGHAI_TZ)),
            ),
            LearningCheckIn(
                openid=user_d.openid, local_date=date(2026, 11, 24), streak_day=1, reward_seconds=300,
                created_at=_utc_naive(datetime(2026, 11, 24, 16, 5, tzinfo=SHANGHAI_TZ)),
            ),
        ])
        self.db.commit()

        with patch("app.routers.admin._admin_users_now", return_value=now_utc):
            resp = self.client.get("/api/v1/admin/users", headers=self._headers())

        self.assertEqual(resp.status_code, 200)
        payload = resp.json()
        dash = payload["dashboard"]
        self.assertIsNotNone(dash)
        self.assertEqual(dash["as_of_date"], "2026-12-04")
        self.assertEqual(dash["checkin_date"], "2026-12-04")
        self.assertEqual(dash["total_users"], 5)
        self.assertEqual(dash["new_today"], 1)
        self.assertEqual(dash["new_yesterday"], 1)
        self.assertEqual(dash["new_7d"], 3)
        self.assertEqual(dash["new_30d"], 4)

        self.assertEqual(dash["checked_in_today"], 1)
        self.assertEqual(dash["checked_in_yesterday"], 2)
        self.assertEqual(dash["checked_in_7d_users"], 3)
        self.assertEqual(dash["total_checkin_users"], 4)

        self.assertEqual(dash["active_today"], 1)
        self.assertEqual(dash["active_yesterday"], 2)
        self.assertEqual(dash["active_7d"], 3)

        self.assertEqual(dash["streak_2_plus_users"], 2)
        self.assertEqual(dash["streak_3_plus_users"], 2)
        self.assertEqual(dash["streak_7_plus_users"], 1)
        self.assertEqual(dash["max_active_streak"], 7)

        trend = dash["daily_trend"]
        self.assertEqual(len(trend), 14)
        self.assertEqual(trend[0]["date"], "2026-11-21")
        self.assertEqual(trend[-1]["date"], "2026-12-04")
        self.assertEqual(sum(p["new_users"] for p in trend[-7:]), dash["new_7d"])
        self.assertEqual(trend[-1], {"date": "2026-12-04", "new_users": 1, "checkins": 1, "active_users": 1})
        self.assertEqual(trend[-2], {"date": "2026-12-03", "new_users": 1, "checkins": 2, "active_users": 2})

        by_id = {item["user_id"]: item for item in payload["items"]}
        self.assertTrue(by_id[user_a.openid]["registered_today"])
        self.assertTrue(by_id[user_a.openid]["checked_in_today"])
        self.assertEqual(by_id[user_a.openid]["checkin_days"], 2)
        self.assertEqual(by_id[user_a.openid]["active_streak_days"], 7)
        self.assertTrue(by_id[user_a.openid]["active_today"])

        self.assertFalse(by_id[user_b.openid]["checked_in_today"])
        self.assertEqual(by_id[user_b.openid]["active_streak_days"], 3)
        self.assertFalse(by_id[user_b.openid]["active_today"])
        self.assertTrue(by_id[user_b.openid]["active_7d"])

        # Stale legacy study_streak=9 is kept on user.study_streak, while live active_streak_days is 0.
        self.assertEqual(by_id[user_c.openid]["study_streak"], 9)
        self.assertEqual(by_id[user_c.openid]["active_streak_days"], 0)

    def test_pre_nine_am_checkin_business_day_does_not_inflate_streak(self):
        now_shanghai = datetime(2026, 12, 4, 8, 30, tzinfo=SHANGHAI_TZ)
        now_utc = now_shanghai.astimezone(timezone.utc)

        user_f = User(
            openid="sms:13800000099",
            created_at=_utc_naive(datetime(2026, 12, 4, 8, 10, tzinfo=SHANGHAI_TZ)),
        )
        self.db.add(user_f)
        self.db.add(LearnSession(
            openid=user_f.openid,
            learn_type="phrase",
            total_items=3,
            duration_seconds=40,
            created_at=_utc_naive(datetime(2026, 12, 4, 8, 25, tzinfo=SHANGHAI_TZ)),
        ))
        self.db.add(LearningCheckIn(
            openid=user_f.openid,
            local_date=date(2026, 12, 3),  # Pre-09:00 business date on Dec 4
            streak_day=1,
            reward_seconds=300,
            created_at=_utc_naive(datetime(2026, 12, 4, 8, 26, tzinfo=SHANGHAI_TZ)),
        ))
        self.db.commit()

        with patch("app.routers.admin._admin_users_now", return_value=now_utc):
            resp = self.client.get("/api/v1/admin/users", headers=self._headers())

        self.assertEqual(resp.status_code, 200)
        payload = resp.json()
        dash = payload["dashboard"]
        self.assertEqual(dash["as_of_date"], "2026-12-04")
        self.assertEqual(dash["checkin_date"], "2026-12-03")
        self.assertEqual(dash["checked_in_today"], 1)
        self.assertEqual(dash["active_today"], 1)
        self.assertEqual(dash["streak_2_plus_users"], 0)
        self.assertEqual(dash["max_active_streak"], 1)

        item = payload["items"][0]
        self.assertTrue(item["checked_in_today"])
        self.assertEqual(item["active_streak_days"], 1)

    def test_public_memory_summaries_matches_public_memory_and_is_o1_queries(self):
        now_shanghai = datetime(2026, 12, 4, 10, 0, tzinfo=SHANGHAI_TZ)
        now_utc = now_shanghai.astimezone(timezone.utc)
        acq_at = _utc_naive(datetime(2026, 12, 3, 12, 0, tzinfo=SHANGHAI_TZ))

        self.db.add(MemoryPolicy(id=1, mode="active"))

        pub_day = DailyContent(
            date=date(2026, 12, 3),
            difficulty="intermediate",
            cefr_level="B1-B2",
            theme_zh="公开主题",
            theme_en="Public Theme",
            category="daily",
            category_zh="日常生活",
            status="published",
        )
        future_day = DailyContent(
            date=date(2026, 12, 5),
            difficulty="intermediate",
            cefr_level="B1-B2",
            theme_zh="未来主题",
            theme_en="Future Theme",
            category="daily",
            category_zh="日常生活",
            status="published",
        )
        self.db.add_all([pub_day, future_day])
        self.db.flush()

        pub_word_1 = Word(content_id=pub_day.id, word="resilient", sort_order=1)
        pub_word_2 = Word(content_id=pub_day.id, word="candid", sort_order=2)
        pub_phrase = Phrase(content_id=pub_day.id, phrase="break a leg", explanation="good luck", sort_order=1)
        future_word = Word(content_id=future_day.id, word="ephemeral", sort_order=1)
        self.db.add_all([pub_word_1, pub_word_2, pub_phrase, future_word])
        self.db.flush()

        users = []
        for idx in range(20):
            openid = f"sms:13900000{idx:03d}"
            users.append(User(openid=openid, created_at=acq_at))
        self.db.add_all(users)
        self.db.flush()

        for idx, user in enumerate(users):
            if idx < 15:
                # Word 1 + Word 2 + Phrase with formal UserProgress membership & mixed steps
                s1 = idx % 5
                s2 = (idx + 1) % 5
                s3 = (idx + 2) % 5
                self.db.add_all([
                    UserProgress(openid=user.openid, word_id=pub_word_1.id, mastery=s1),
                    UserProgress(openid=user.openid, word_id=pub_word_2.id, mastery=s2),
                    UserProgress(openid=user.openid, phrase_id=pub_phrase.id, mastery=s3),
                    MemoryState(
                        openid=user.openid, item_type="word", item_id=pub_word_1.id,
                        word_id=pub_word_1.id, step=s1, due_on=date(2026, 12, 5),
                        acquired_on=date(2026, 12, 3), acquired_at=acq_at,
                    ),
                    MemoryState(
                        openid=user.openid, item_type="word", item_id=pub_word_2.id,
                        word_id=pub_word_2.id, step=s2, due_on=date(2026, 12, 5),
                        acquired_on=date(2026, 12, 3), acquired_at=acq_at,
                    ),
                    MemoryState(
                        openid=user.openid, item_type="phrase", item_id=pub_phrase.id,
                        phrase_id=pub_phrase.id, step=s3, due_on=date(2026, 12, 5),
                        acquired_on=date(2026, 12, 3), acquired_at=acq_at,
                    ),
                ])
            elif idx < 18:
                # Non-formal MemoryState (no UserProgress) and future unpublished content -> must be excluded
                self.db.add_all([
                    MemoryState(
                        openid=user.openid, item_type="word", item_id=pub_word_1.id,
                        word_id=pub_word_1.id, step=4, due_on=date(2026, 12, 10),
                        acquired_on=date(2026, 12, 3), acquired_at=acq_at,
                    ),
                    UserProgress(openid=user.openid, word_id=future_word.id, mastery=4),
                    MemoryState(
                        openid=user.openid, item_type="word", item_id=future_word.id,
                        word_id=future_word.id, step=4, due_on=date(2026, 12, 10),
                        acquired_on=date(2026, 12, 3), acquired_at=acq_at,
                    ),
                ])
        self.db.commit()

        summaries = public_memory_summaries(self.db, now=now_utc)
        expected = {}
        for user in users:
            proj = public_memory(self.db, user.openid, now=now_utc)
            if proj.counts["total"] > 0:
                expected[user.openid] = (proj.counts["total"], proj.average_step)
        self.assertEqual(summaries, expected)

        query_count = 0

        def _count_query(conn, cursor, statement, parameters, context, executemany):
            nonlocal query_count
            query_count += 1

        event.listen(self.engine, "before_cursor_execute", _count_query)
        try:
            with patch("app.routers.admin._admin_users_now", return_value=now_utc):
                resp = self.client.get("/api/v1/admin/users", headers=self._headers())
        finally:
            event.remove(self.engine, "before_cursor_execute", _count_query)

        self.assertEqual(resp.status_code, 200)
        # Constant query count (~11 queries for 20 users, instead of 4N + 12 = ~92).
        self.assertLessEqual(query_count, 15, f"Expected O(1) queries, saw {query_count}")

        payload = resp.json()
        self.assertEqual(len(payload["items"]), 20)
        for item in payload["items"]:
            exp_count, exp_avg = expected.get(item["user_id"], (0, None))
            self.assertEqual(item["learned_items"], exp_count)
            self.assertEqual(item["avg_mastery"], exp_avg)

    def test_admin_user_endpoints_are_sync_threadpool(self):
        for handler in (
            admin.list_users,
            admin.get_users_new_summary,
            admin.mark_users_seen,
        ):
            self.assertFalse(
                inspect.iscoroutinefunction(handler),
                f"{handler.__name__} must be synchronous def to run in FastAPI threadpool",
            )

    def test_late_night_study_before_four_am_preserves_streak_and_aligns_trend(self):
        now_shanghai = datetime(2026, 12, 4, 10, 0, tzinfo=SHANGHAI_TZ)
        now_utc = now_shanghai.astimezone(timezone.utc)

        user_late = User(
            openid="sms:13800008678",
            created_at=_utc_naive(datetime(2026, 11, 30, 10, 0, tzinfo=SHANGHAI_TZ)),
            study_streak=1,
            total_study_days=2,
            last_study_date=date(2026, 12, 4),
        )
        self.db.add(user_late)
        self.db.add_all([
            LearnSession(
                openid=user_late.openid, learn_type="phrase", total_items=10, duration_seconds=120,
                created_at=_utc_naive(datetime(2026, 12, 1, 21, 0, tzinfo=SHANGHAI_TZ)),
            ),
            LearnSession(
                openid=user_late.openid, learn_type="phrase", total_items=10, duration_seconds=120,
                created_at=_utc_naive(datetime(2026, 12, 2, 22, 0, tzinfo=SHANGHAI_TZ)),
            ),
            LearnSession(
                openid=user_late.openid, learn_type="phrase", total_items=10, duration_seconds=120,
                created_at=_utc_naive(datetime(2026, 12, 4, 0, 30, tzinfo=SHANGHAI_TZ)),  # Business day Dec 3
            ),
            LearningCheckIn(
                openid=user_late.openid,
                local_date=date(2026, 12, 3),
                streak_day=3,
                reward_seconds=420,
                created_at=_utc_naive(datetime(2026, 12, 4, 0, 30, tzinfo=SHANGHAI_TZ)),
            ),
        ])
        self.db.commit()

        with patch("app.routers.admin._admin_users_now", return_value=now_utc):
            resp = self.client.get("/api/v1/admin/users", headers=self._headers())

        self.assertEqual(resp.status_code, 200)
        payload = resp.json()
        item = payload["items"][0]
        dash = payload["dashboard"]
        self.assertEqual(item["active_streak_days"], 3)
        self.assertFalse(item["active_today"])
        self.assertEqual(item["total_study_days"], 3)
        self.assertEqual(dash["active_today"], 0)
        self.assertEqual(dash["active_yesterday"], 1)
        self.assertEqual(dash["checked_in_yesterday"], 1)

        trend_by_date = {p["date"]: p for p in dash["daily_trend"]}
        self.assertEqual(trend_by_date["2026-12-03"], {
            "date": "2026-12-03", "new_users": 0, "checkins": 1, "active_users": 1,
        })
        self.assertEqual(trend_by_date["2026-12-04"]["active_users"], 0)

    def test_pg_study_business_day_col_compiles_with_four_hour_cutoff(self):
        from sqlalchemy.dialects import postgresql

        compiled = str(
            admin._pg_study_business_day_col(LearnSession.created_at).compile(
                dialect=postgresql.dialect(),
                compile_kwargs={"literal_binds": True},
            )
        )
        self.assertIn("Asia/Shanghai", compiled)
        self.assertIn("INTERVAL '4 hours'", compiled)


if __name__ == "__main__":
    unittest.main()

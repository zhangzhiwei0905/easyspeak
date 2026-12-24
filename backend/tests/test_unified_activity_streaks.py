"""Tests for unified 7-source activity calculation, streaks, achievements, and backfill."""

import os
import sys
import unittest
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.dialects import postgresql
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

os.environ.setdefault("DATABASE_URL", "sqlite://")

import app.models  # noqa: F401
from app.database import Base, get_db
from app.models.camp import (
    CampAttempt,
    CampDayProgress,
    CampEnrollment,
    CampRoleplaySession,
)
from app.models.checkin import LearningCheckIn
from app.models.learn_session import LearnSession
from app.models.quiz import QuizRecord
from app.models.quota import ConversationSession, UserQuota
from app.models.review_log import ReviewLog
from app.models.speaking import SpeakingAttempt, SpeakingPrompt, SpeakingScene, SpeakingSession
from app.models.user import User, UserAchievement
from app.routers import admin, review
from app.routers.auth import get_current_user
from app.utils.achievements import (
    STANDARD_ACHIEVEMENTS,
    ULTIMATE_ACHIEVEMENT_ID,
    sync_user_activity_and_achievements,
)
from app.utils.activity import SHANGHAI_TZ, activity_snapshot
from app.utils.conversation_sessions import finalize_relay
from app.utils.learning_funnel import build_user_learning_journey
from tests.test_admin_content_ai import ADMIN_KEY


def _utc_naive(shanghai_dt: datetime) -> datetime:
    return shanghai_dt.astimezone(timezone.utc).replace(tzinfo=None)


def _utc_aware(shanghai_dt: datetime) -> datetime:
    return shanghai_dt.astimezone(timezone.utc)


class UnifiedActivityStreaksTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        cls.SessionLocal = sessionmaker(bind=cls.engine, expire_on_commit=False)
        Base.metadata.create_all(cls.engine)

        app = FastAPI()
        app.include_router(admin.router, prefix="/api/v1/admin")
        app.include_router(review.router, prefix="/api/v1/review")

        def override_db():
            db = cls.SessionLocal()
            try:
                yield db
            finally:
                db.close()

        def override_user():
            db = cls.SessionLocal()
            try:
                return db.query(User).filter(User.openid == cls.current_openid).first()
            finally:
                db.close()

        cls.current_openid = "sms:13800000001"
        app.dependency_overrides[get_db] = override_db
        app.dependency_overrides[get_current_user] = override_user
        cls.client = TestClient(app)

    def setUp(self):
        Base.metadata.drop_all(self.engine)
        Base.metadata.create_all(self.engine)
        self.db = self.SessionLocal()
        self.__class__.current_openid = "sms:13800000001"

    def tearDown(self):
        self.db.close()

    def _seed_speaking_prompt(self) -> SpeakingPrompt:
        scene = SpeakingScene(
            slug="daily-test",
            title="日常",
            description="desc",
            setting="setting",
            user_role="learner",
            counterpart_role="friend",
            register="casual",
            communicative_goal="goal",
        )
        self.db.add(scene)
        self.db.flush()
        prompt = SpeakingPrompt(
            scene_id=scene.id,
            sequence=1,
            chinese_text="你好",
            communicative_intent="greet",
        )
        self.db.add(prompt)
        self.db.flush()
        return prompt

    def test_seven_sources_streak_summary_and_achievements_including_ultimate(self):
        now_shanghai = datetime(2026, 12, 10, 12, 0, tzinfo=SHANGHAI_TZ)
        now_utc = _utc_aware(now_shanghai)

        user = User(
            openid="sms:13800000001",
            study_streak=0,
            total_study_days=0,
            created_at=_utc_naive(datetime(2026, 12, 1, 9, 0, tzinfo=SHANGHAI_TZ)),
        )
        self.db.add(user)
        self.db.flush()

        # Pre-seed all standard awards except streak_7 so streak_7 unlocks ultimate_all.
        existing_time = datetime(2026, 11, 1, 0, 0, tzinfo=timezone.utc)
        for ach in STANDARD_ACHIEVEMENTS:
            if ach["id"] in ("streak_7",):
                continue
            self.db.add(UserAchievement(
                openid=user.openid,
                achievement_id=ach["id"],
                unlocked_at=existing_time,
            ))

        # 7 consecutive days across all 7 sources (Dec 4 .. Dec 10)
        self.db.add(LearnSession(
            openid=user.openid, learn_type="phrase", total_items=5, duration_seconds=60,
            created_at=_utc_naive(datetime(2026, 12, 4, 10, 0, tzinfo=SHANGHAI_TZ)),
        ))
        self.db.add(ReviewLog(
            openid=user.openid, item_type="word", item_id=1, mastery=3,
            reviewed_at=_utc_naive(datetime(2026, 12, 5, 10, 0, tzinfo=SHANGHAI_TZ)),
        ))
        self.db.add(QuizRecord(
            openid=user.openid, quiz_type="word_meaning_choice", question_id=1, correct=True,
            answered_at=_utc_naive(datetime(2026, 12, 6, 10, 0, tzinfo=SHANGHAI_TZ)),
        ))
        self.db.add(LearningCheckIn(
            openid=user.openid, local_date=date(2026, 12, 7), streak_day=1, reward_seconds=300,
            created_at=_utc_naive(datetime(2026, 12, 7, 10, 0, tzinfo=SHANGHAI_TZ)),
        ))

        enrollment = CampEnrollment(openid=user.openid, camp_slug="travel", status="active")
        self.db.add(enrollment)
        self.db.flush()
        self.db.add(CampAttempt(
            enrollment_id=enrollment.id, day=1, step="speak", item_id="i1", correct=True, score=85,
            created_at=_utc_naive(datetime(2026, 12, 8, 10, 0, tzinfo=SHANGHAI_TZ)),
        ))
        self.db.add(CampDayProgress(
            enrollment_id=enrollment.id, day=1, steps_json='{"learn":{"done_at":"2026-12-08T02:00:00Z"}}',
            started_at=_utc_naive(datetime(2026, 12, 8, 9, 0, tzinfo=SHANGHAI_TZ)),
            completed_at=_utc_naive(datetime(2026, 12, 8, 11, 0, tzinfo=SHANGHAI_TZ)),
        ))
        self.db.add(CampRoleplaySession(
            enrollment_id=enrollment.id, day=1, status="completed", user_turns=3,
            created_at=_utc_naive(datetime(2026, 12, 8, 11, 30, tzinfo=SHANGHAI_TZ)),
            ended_at=_utc_naive(datetime(2026, 12, 8, 11, 45, tzinfo=SHANGHAI_TZ)),
        ))

        prompt = self._seed_speaking_prompt()
        session = SpeakingSession(
            openid=user.openid, scene_id=prompt.scene_id, scene_version=1, scene_snapshot_json={},
        )
        self.db.add(session)
        self.db.flush()
        self.db.add(SpeakingAttempt(
            session_id=session.session_id,
            client_attempt_id="c1",
            status="ready",
            openid=user.openid,
            prompt_id=prompt.id,
            sequence=1,
            attempt_number=1,
            transcript="Hello there",
            stt_model="m1",
            audio_duration_seconds=1.2,
            evaluator_provider="p1",
            evaluator_model="m2",
            feedback_json={},
            score=90,
            created_at=_utc_aware(datetime(2026, 12, 9, 10, 0, tzinfo=SHANGHAI_TZ)),
        ))

        # Today (Dec 10) ONLY active via AI conversation (02:30 on Dec 11 would be Dec 10 business day too)
        self.db.add(ConversationSession(
            session_id="conv-active-1",
            openid=user.openid,
            provider="gemini",
            status="settled",
            accounted_seconds=45,
            relay_active_seconds=45,
            started_at=_utc_naive(datetime(2026, 12, 10, 11, 0, tzinfo=SHANGHAI_TZ)),
            ended_at=_utc_naive(datetime(2026, 12, 10, 11, 1, tzinfo=SHANGHAI_TZ)),
        ))
        self.db.commit()

        snapshot, changed, newly = sync_user_activity_and_achievements(user, self.db, now_utc)
        self.db.commit()

        self.assertTrue(changed)
        self.assertEqual(snapshot.current_streak, 7)
        self.assertEqual(snapshot.longest_streak, 7)
        self.assertEqual(user.study_streak, 7)
        self.assertEqual(user.total_study_days, 7)
        self.assertEqual(user.last_study_date, date(2026, 12, 10))
        self.assertEqual([ach.id for ach in newly], ["streak_7", ULTIMATE_ACHIEVEMENT_ID])

        # Idempotency check + permanent awards retained
        _, changed_again, newly_again = sync_user_activity_and_achievements(user, self.db, now_utc)
        self.db.commit()
        self.assertFalse(changed_again)
        self.assertEqual(newly_again, [])
        self.assertEqual(
            self.db.query(UserAchievement).filter_by(openid=user.openid, achievement_id="first_learn").one().unlocked_at.replace(tzinfo=timezone.utc),
            existing_time,
        )

        # Progress summary reflects today's conversation source
        class FixedDateTime(datetime):
            @classmethod
            def now(cls, tz=None):
                return now_utc.astimezone(tz) if tz else now_utc.replace(tzinfo=None)

        with patch.object(review, "datetime", FixedDateTime):
            resp = self.client.get("/api/v1/review/progress/summary")
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["active_streak_days"], 7)
        self.assertEqual(body["total_study_days"], 7)
        self.assertEqual(body["last_active_date"], "2026-12-10")
        self.assertEqual(body["streak_sources"], ["conversation"])
        self.assertEqual(body["today_activity"], {
            "learn_sessions": 0,
            "review_items": 0,
            "quiz_answers": 0,
            "camp_activities": 0,
            "speaking_attempts": 0,
            "conversation_sessions": 1,
            "checkins": 0,
        })

    def test_noise_rows_excluded_and_non_streak_awards_not_inflated(self):
        now_shanghai = datetime(2026, 12, 10, 12, 0, tzinfo=SHANGHAI_TZ)
        now_utc = _utc_aware(now_shanghai)

        noise_user = User(openid="sms:13800000002", created_at=_utc_naive(now_shanghai))
        camp_only = User(openid="sms:13800000003", created_at=_utc_naive(now_shanghai))
        self.db.add_all([noise_user, camp_only])
        self.db.flush()

        # Noise rows that MUST NOT count as active
        noise_enroll = CampEnrollment(openid=noise_user.openid, camp_slug="travel", status="active")
        self.db.add(noise_enroll)
        self.db.flush()
        self.db.add(CampDayProgress(
            enrollment_id=noise_enroll.id, day=1, steps_json="{}",
            started_at=_utc_naive(now_shanghai), completed_at=None,
        ))
        self.db.add(CampRoleplaySession(
            enrollment_id=noise_enroll.id, day=1, status="active", user_turns=0,
            created_at=_utc_naive(now_shanghai),
        ))
        prompt = self._seed_speaking_prompt()
        spk_sess = SpeakingSession(
            openid=noise_user.openid, scene_id=prompt.scene_id, scene_version=1, scene_snapshot_json={},
        )
        self.db.add(spk_sess)
        self.db.flush()
        self.db.add(SpeakingAttempt(
            session_id=spk_sess.session_id,
            client_attempt_id="failed-1",
            status="failed",
            openid=noise_user.openid,
            prompt_id=prompt.id,
            sequence=1,
            attempt_number=1,
            transcript="",
            stt_model="m1",
            audio_duration_seconds=0.0,
            evaluator_provider="p1",
            evaluator_model="m2",
            feedback_json={},
            score=0,
            created_at=_utc_aware(now_shanghai),
        ))
        self.db.add_all([
            ConversationSession(
                session_id="conv-pending", openid=noise_user.openid, provider="elevenlabs",
                status="pending", started_at=_utc_naive(now_shanghai),
            ),
            ConversationSession(
                session_id="conv-zero", openid=noise_user.openid, provider="gemini",
                status="settled_unverified", accounted_seconds=0, relay_active_seconds=0,
                started_at=_utc_naive(now_shanghai),
            ),
        ])

        # Camp-only user active 3 consecutive days -> gets streak_3, NOT first_learn or quiz_20
        camp_enroll = CampEnrollment(openid=camp_only.openid, camp_slug="travel", status="active")
        self.db.add(camp_enroll)
        self.db.flush()
        for day_num in (8, 9, 10):
            self.db.add(CampAttempt(
                enrollment_id=camp_enroll.id, day=day_num - 7, step="speak", item_id=f"c{day_num}",
                correct=True, score=80,
                created_at=_utc_naive(datetime(2026, 12, day_num, 12, 0, tzinfo=SHANGHAI_TZ)),
            ))
        self.db.commit()

        noise_snap = activity_snapshot(noise_user.openid, self.db, now_utc)
        self.assertEqual(noise_snap.active_dates, set())
        self.assertEqual(noise_snap.current_streak, 0)

        camp_snap, _, newly = sync_user_activity_and_achievements(camp_only, self.db, now_utc)
        self.db.commit()
        self.assertEqual(camp_snap.current_streak, 3)
        self.assertEqual([a.id for a in newly], ["streak_3"])
        self.assertEqual(len(camp_snap.source_days["learn"]), 0)
        self.assertEqual(len(camp_snap.source_days["quiz"]), 0)

    def test_finalize_relay_syncs_only_active_sessions(self):
        active_user = User(openid="sms:13800000010", created_at=datetime(2026, 12, 1, tzinfo=timezone.utc).replace(tzinfo=None))
        zero_user = User(openid="sms:13800000011", created_at=datetime(2026, 12, 1, tzinfo=timezone.utc).replace(tzinfo=None))
        self.db.add_all([active_user, zero_user])
        self.db.add_all([
            UserQuota(openid=active_user.openid, balance_seconds=600, gifted_seconds=600),
            UserQuota(openid=zero_user.openid, balance_seconds=600, gifted_seconds=600),
            ConversationSession(
                session_id="relay-active", openid=active_user.openid, provider="gemini",
                status="pending", session_limit_seconds=600, relay_active_seconds=30,
                started_at=datetime.utcnow(),
            ),
            ConversationSession(
                session_id="relay-zero", openid=zero_user.openid, provider="gemini",
                status="pending", session_limit_seconds=600, relay_active_seconds=0,
                started_at=datetime.utcnow(),
            ),
        ])
        self.db.commit()

        finalize_relay(self.db, "relay-active", 30, source="relay_clock", provider="gemini")
        finalize_relay(self.db, "relay-zero", 0, source="relay_clock", provider="gemini")

        self.db.expire_all()
        self.assertEqual(self.db.get(User, active_user.openid).study_streak, 1)
        self.assertEqual(self.db.get(User, active_user.openid).total_study_days, 1)
        self.assertEqual(self.db.get(User, zero_user.openid).study_streak, 0)
        self.assertEqual(self.db.get(User, zero_user.openid).total_study_days, 0)

    def test_admin_analytics_sorting_journey_query_budget_and_pg_compile(self):
        now_shanghai = datetime(2026, 12, 10, 15, 0, tzinfo=SHANGHAI_TZ)
        now_utc = _utc_aware(now_shanghai)

        u_camp = User(
            openid="sms:13800000021",
            created_at=_utc_naive(datetime(2026, 12, 9, 9, 0, tzinfo=SHANGHAI_TZ)),
        )
        u_spk = User(
            openid="sms:13800000022",
            created_at=_utc_naive(datetime(2026, 12, 9, 9, 0, tzinfo=SHANGHAI_TZ)),
        )
        u_conv = User(
            openid="sms:13800000023",
            created_at=_utc_naive(datetime(2026, 12, 9, 9, 0, tzinfo=SHANGHAI_TZ)),
        )
        self.db.add_all([u_camp, u_spk, u_conv])
        self.db.flush()

        enroll = CampEnrollment(openid=u_camp.openid, camp_slug="travel", status="active")
        self.db.add(enroll)
        self.db.flush()
        self.db.add(CampAttempt(
            enrollment_id=enroll.id, day=1, step="speak", item_id="i1", correct=True, score=80,
            created_at=_utc_naive(datetime(2026, 12, 10, 10, 0, tzinfo=SHANGHAI_TZ)),
        ))

        prompt = self._seed_speaking_prompt()
        sess = SpeakingSession(
            openid=u_spk.openid, scene_id=prompt.scene_id, scene_version=1, scene_snapshot_json={},
        )
        self.db.add(sess)
        self.db.flush()
        self.db.add(SpeakingAttempt(
            session_id=sess.session_id,
            client_attempt_id="ok-1",
            status="ready",
            openid=u_spk.openid,
            prompt_id=prompt.id,
            sequence=1,
            attempt_number=1,
            transcript="Good morning",
            stt_model="m1",
            audio_duration_seconds=1.1,
            evaluator_provider="p1",
            evaluator_model="m2",
            feedback_json={},
            score=88,
            created_at=_utc_aware(datetime(2026, 12, 10, 12, 0, tzinfo=SHANGHAI_TZ)),
        ))

        conv_at = _utc_naive(datetime(2026, 12, 10, 14, 0, tzinfo=SHANGHAI_TZ))
        self.db.add(ConversationSession(
            session_id="conv-u3",
            openid=u_conv.openid,
            provider="gemini",
            status="settled",
            accounted_seconds=60,
            relay_active_seconds=60,
            started_at=conv_at,
        ))
        self.db.commit()

        query_count = 0

        def _count(conn, cursor, statement, parameters, context, executemany):
            nonlocal query_count
            query_count += 1

        event.listen(self.engine, "before_cursor_execute", _count)
        try:
            with patch("app.routers.admin._admin_users_now", return_value=now_utc):
                resp = self.client.get("/api/v1/admin/users/analytics?days=14", headers=ADMIN_KEY)
        finally:
            event.remove(self.engine, "before_cursor_execute", _count)

        self.assertEqual(resp.status_code, 200)
        self.assertLessEqual(query_count, 15, f"Expected O(1) queries <= 15, got {query_count}")
        data = resp.json()
        self.assertEqual(data["dashboard"]["active_today"], 3)
        self.assertEqual(data["dashboard"]["daily_trend"][-1]["active_users"], 3)
        cohorts = {row["date"]: row for row in data["retention_cohorts"]}
        self.assertEqual(cohorts["2026-12-09"]["d1_count"], 3)
        self.assertEqual(cohorts["2026-12-09"]["d1_rate"], 100)

        with patch("app.routers.admin._admin_users_now", return_value=now_utc):
            sorted_resp = self.client.get(
                "/api/v1/admin/users?sort_by=last_active&sort_dir=desc",
                headers=ADMIN_KEY,
            )
        self.assertEqual(sorted_resp.status_code, 200)
        items = sorted_resp.json()["items"]
        self.assertEqual(
            [item["user_id"] for item in items],
            [u_conv.openid, u_spk.openid, u_camp.openid],
        )
        self.assertEqual(items[0]["last_active_date"], "2026-12-10")
        self.assertTrue(items[0]["last_active_at"].startswith("2026-12-10T06:00:00"))

        journey = build_user_learning_journey(self.db, u_conv)
        self.assertTrue(journey.last_active_at.startswith("2026-12-10T06:00:00"))

        naive_sql = str(
            admin._pg_study_business_day_col(LearnSession.created_at).compile(
                dialect=postgresql.dialect(), compile_kwargs={"literal_binds": True},
            )
        )
        aware_sql = str(
            admin._pg_study_business_day_col(SpeakingAttempt.created_at).compile(
                dialect=postgresql.dialect(), compile_kwargs={"literal_binds": True},
            )
        )
        self.assertEqual(naive_sql.lower().count("timezone("), 2)
        self.assertEqual(aware_sql.lower().count("timezone("), 1)
        self.assertIn("Asia/Shanghai", aware_sql)


if __name__ == "__main__":
    unittest.main()

"""Self-service account deletion, FK-safe purge, and admin deletion analytics tests."""
import os
import sys
import unittest
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Optional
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
from app.models.account_deletion import AccountDeletionRecord
from app.models.camp import (
    CampAttempt,
    CampDayProgress,
    CampEnrollment,
    CampOrder,
    CampRedeemCode,
    CampRoleplaySession,
)
from app.models.checkin import LearningCheckIn
from app.models.conversation_experience import (
    ConversationRecap,
    ConversationTranslation,
    UserConversationPreference,
)
from app.models.daily import DailyContent
from app.models.email_otp import EmailOtp
from app.models.favorite import Favorite, FavoriteSentence
from app.models.feedback import UserFeedback, UserFeedbackMessage
from app.models.learn_session import LearnSession, LearnSessionDraft
from app.models.learning_funnel import LearningFunnelEvent
from app.models.memory import (
    MemoryActivityReceipt,
    MemoryAssessment,
    MemoryEvent,
    MemoryState,
)
from app.models.memory_activity import MemoryActivity, MemoryActivityAnswer
from app.models.quiz import QuizRecord
from app.models.quota import (
    ConversationSession,
    ConversationStartAttempt,
    QuotaTransaction,
    RedeemCode,
    UserQuota,
)
from app.models.review_log import ReviewLog
from app.models.speaking import (
    SpeakingAttempt,
    SpeakingPrompt,
    SpeakingScene,
    SpeakingSession,
)
from app.models.user import (
    User,
    UserAchievement,
    UserNotificationLog,
    UserProgress,
    UserPushToken,
)
from app.models.user_exception import UserExceptionLog
from app.models.word import Word
from app.routers import admin, auth, email_auth, sms_auth, user
from app.utils.account_deletion import compute_account_hash

ADMIN_KEY = {"X-API-Key": "change-me-in-production"}
SHANGHAI_TZ = timezone(timedelta(hours=8))


class AccountDeletionTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )

        @event.listens_for(cls.engine, "connect")
        def _set_sqlite_pragma(dbapi_connection, _connection_record):
            cursor = dbapi_connection.cursor()
            cursor.execute("PRAGMA foreign_keys=ON")
            cursor.close()

        Base.metadata.create_all(bind=cls.engine)
        cls.SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=cls.engine)

        app = FastAPI()
        app.include_router(auth.router, prefix="/api/v1/auth")
        app.include_router(sms_auth.router, prefix="/api/v1/auth")
        app.include_router(email_auth.router, prefix="/api/v1/auth")
        app.include_router(user.router, prefix="/api/v1/user")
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
        Base.metadata.drop_all(bind=self.engine)
        Base.metadata.create_all(bind=self.engine)

    def _auth_headers(self, openid: str, platform: str = "ios") -> dict[str, str]:
        return {
            "Authorization": f"Bearer {auth.create_token(openid)}",
            "X-Client-Platform": platform,
        }

    def _seed_full_user(self, openid: str, email: Optional[str] = None, *, days_ago: int = 10):
        now = datetime.now(timezone.utc)
        created_at = now - timedelta(days=days_ago)
        db = self.SessionLocal()

        content = DailyContent(
            date=date(2026, 12, 1),
            theme_zh="咖啡馆",
            theme_en="Cafe",
            category="life",
            category_zh="生活场景",
            status="published",
        )
        db.add(content)
        db.flush()
        word = Word(content_id=content.id, word="latte", meaning="拿铁")
        db.add(word)
        db.flush()

        target_user = User(
            openid=openid,
            email=email,
            nickname="Learner",
            difficulty_preference="intermediate",
            register_platform="ios",
            last_study_platform="web",
            client_native_version="1.4.2",
            client_ota_version="0.29.18",
            total_study_days=4,
            created_at=created_at,
        )
        db.add(target_user)
        db.flush()

        # Quota + check-in + redeem code
        db.add(UserQuota(openid=openid, balance_seconds=420, gifted_seconds=900, consumed_seconds=480))
        tx = QuotaTransaction(
            openid=openid,
            kind="check_in",
            amount_seconds=300,
            balance_after=420,
            note="签到奖励",
        )
        db.add(tx)
        db.flush()
        db.add(LearningCheckIn(
            openid=openid,
            local_date=date(2026, 12, 20),
            streak_day=2,
            reward_seconds=300,
            quota_transaction_id=tx.id,
        ))
        db.add(RedeemCode(
            code="ES-DELTEST001",
            minutes=15,
            used_by=openid,
            used_at=now - timedelta(days=2),
        ))

        # Camp hierarchy
        order = CampOrder(order_no="ORD-DEL-001", openid=openid, channel="redeem")
        db.add(order)
        db.flush()
        enrollment = CampEnrollment(openid=openid, order_id=order.id, camp_slug="travel", status="active")
        db.add(enrollment)
        db.flush()
        db.add(CampRedeemCode(code="CAMP-DEL001", used_by=openid, used_at=now - timedelta(days=1)))
        db.add(CampDayProgress(enrollment_id=enrollment.id, day=1, steps_json="{}"))
        db.add(CampAttempt(enrollment_id=enrollment.id, day=1, step="listen", item_id="item-1"))
        db.add(CampRoleplaySession(enrollment_id=enrollment.id, day=1, status="completed"))

        # Conversation hierarchy
        conv = ConversationSession(
            openid=openid,
            session_id="conv-del-001",
            provider="qwen",
            status="settled",
            accounted_seconds=180,
            started_at=now - timedelta(days=1),
            ended_at=now - timedelta(days=1) + timedelta(minutes=3),
        )
        db.add(conv)
        db.flush()
        db.add(ConversationStartAttempt(
            openid=openid,
            start_attempt_id="attempt-del-001",
            session_id="conv-del-001",
            cancelled_at=now - timedelta(days=1),
        ))
        db.add(UserConversationPreference(openid=openid))
        db.add(ConversationTranslation(
            openid=openid,
            session_id="conv-del-001",
            source_hash="src-hash-1",
            translated_text="你好",
        ))
        db.add(ConversationRecap(session_id="conv-del-001", openid=openid, status="ready"))

        # Memory & activity hierarchy
        db.add(MemoryState(
            openid=openid,
            item_type="word",
            item_id=word.id,
            word_id=word.id,
            step=1,
            due_on=date(2026, 12, 26),
            acquired_on=date(2026, 12, 20),
            acquired_at=now - timedelta(days=5),
        ))
        assessment = MemoryAssessment(
            openid=openid,
            activity_id="act-del-1",
            item_type="word",
            item_id=word.id,
            source="learn",
            required_checks=["meaning"],
            opened_at=now - timedelta(days=5),
            opened_on=date(2026, 12, 20),
            base_version=1,
        )
        db.add(assessment)
        db.flush()
        db.add(MemoryEvent(
            assessment_id=assessment.id,
            openid=openid,
            activity_id="act-del-1",
            item_type="word",
            item_id=word.id,
            source="learn",
            fingerprint="fp-1",
            evidence={"ok": True},
            accepted_at=now - timedelta(days=5),
            accepted_on=date(2026, 12, 20),
            result={"step": 1},
        ))
        db.add(MemoryActivityReceipt(
            openid=openid,
            activity_id="act-del-1",
            source="learn",
            part="final",
            fingerprint="fp-r-1",
            accepted_at=now - timedelta(days=5),
        ))
        act = MemoryActivity(
            openid=openid,
            activity_id="act-del-1",
            source="learn",
            manifest={"items": []},
            response={"items": []},
            opened_at=now - timedelta(days=5),
        )
        db.add(act)
        db.flush()
        db.add(MemoryActivityAnswer(activity_pk=act.id, check_id="chk-1", payload={"choice": "A"}))

        # Speaking hierarchy
        scene = SpeakingScene(
            slug="cafe-del",
            title="点咖啡",
            description="点单练习",
            setting="咖啡馆",
            user_role="顾客",
            counterpart_role="店员",
            register="casual",
            communicative_goal="点一杯拿铁",
        )
        db.add(scene)
        db.flush()
        prompt = SpeakingPrompt(
            scene_id=scene.id,
            sequence=1,
            chinese_text="我想点一杯热拿铁",
            communicative_intent="order drink",
        )
        db.add(prompt)
        db.flush()
        sp_session = SpeakingSession(
            session_id="sp-del-001",
            openid=openid,
            scene_id=scene.id,
            scene_version=1,
            scene_snapshot_json={"title": "点咖啡"},
        )
        db.add(sp_session)
        db.flush()
        db.add(SpeakingAttempt(
            client_attempt_id="sp-att-001",
            session_id="sp-del-001",
            openid=openid,
            prompt_id=prompt.id,
            sequence=1,
            attempt_number=1,
            transcript="I'd like a hot latte.",
            stt_model="scribe-v1",
            audio_duration_seconds=3.2,
            evaluator_provider="test",
            evaluator_model="test-model",
            feedback_json={"tip": "good"},
            score=90,
        ))

        # Core tables
        db.add_all([
            Favorite(openid=openid, word_id=word.id),
            FavoriteSentence(
                openid=openid,
                text="I'd like a hot latte.",
                normalized_text="i'd like a hot latte.",
                normalized_hash="del-sentence-hash-1",
                source_type="speaking",
            ),
            ReviewLog(openid=openid, item_type="word", item_id=word.id, mastery=3),
            QuizRecord(openid=openid, quiz_type="word_meaning", question_id=word.id, correct=True),
            LearnSession(openid=openid, content_id=content.id, learn_type="word", total_items=5, duration_seconds=240),
            LearnSessionDraft(
                openid=openid,
                content_id=content.id,
                learn_type="word",
                phase="exposure",
                draft_json="{}",
            ),
            LearningFunnelEvent(
                event_id="evt-del-001",
                openid=openid,
                event="home_viewed",
                business_date=date(2026, 12, 20),
                occurred_at=now.replace(tzinfo=None),
            ),
            UserNotificationLog(
                openid=openid,
                kind="daily_checkin",
                title="打卡提醒",
                body="来学习吧",
                scheduled_at=now.replace(tzinfo=None),
            ),
            UserPushToken(openid=openid, platform="ios", token="a" * 64),
            UserAchievement(openid=openid, achievement_id="first_day"),
            UserProgress(openid=openid, word_id=word.id, mastery=3),
        ])

        if email:
            db.add(EmailOtp(
                email=email,
                purpose="login",
                code_hash="h" * 64,
                salt="s" * 16,
                expires_at=now + timedelta(minutes=5),
                sent_at=now,
            ))

        # Audit / retention tables that must survive deletion
        fb = UserFeedback(
            openid=openid,
            account_type="email" if email else "sms",
            account_label="retained-label",
            content="希望增加离线词库",
        )
        db.add(fb)
        db.flush()
        db.add(UserFeedbackMessage(feedback_id=fb.id, sender_role="user", content="希望增加离线词库"))
        db.add(UserExceptionLog(
            event_id="exc-del-001",
            user_id=openid,
            authenticated=True,
            account_type="sms",
            account_label="retained-label",
            source="server",
            module="conversation",
            kind="system",
            severity="error",
            error_code="test.err",
            reason="测试保留",
            metadata_json="{}",
        ))

        db.commit()
        db.close()

    def test_self_delete_with_feedback_purges_all_fk_tables_and_records_snapshot(self):
        openid = "email:abcdef1234567890"
        email = "alice@example.com"
        self._seed_full_user(openid, email=email, days_ago=12)

        resp = self.client.post(
            "/api/v1/user/account/delete",
            headers=self._auth_headers(openid, platform="ios"),
            json={
                "reasons": ["not_enough_time", "ai_voice_experience", "not_enough_time"],
                "comment": "  最近加班太忙了，以后再回来  ",
            },
        )
        self.assertEqual(resp.status_code, 200, resp.text)
        self.assertEqual(resp.json()["status"], "ok")
        self.assertTrue(resp.json()["deleted_at"])

        # Deleted JWT is immediately rejected
        me_resp = self.client.get("/api/v1/auth/me", headers=self._auth_headers(openid))
        self.assertEqual(me_resp.status_code, 401)

        db = self.SessionLocal()
        self.assertIsNone(db.query(User).filter_by(openid=openid).first())
        for model in (
            CampRoleplaySession, CampAttempt, CampDayProgress, CampEnrollment, CampOrder,
            ConversationTranslation, ConversationRecap, UserConversationPreference,
            ConversationStartAttempt, ConversationSession,
            LearningCheckIn, QuotaTransaction, UserQuota,
            MemoryActivityAnswer, MemoryActivity, MemoryEvent, MemoryAssessment,
            MemoryActivityReceipt, MemoryState,
            SpeakingAttempt, SpeakingSession,
            Favorite, FavoriteSentence, ReviewLog, QuizRecord,
            LearnSessionDraft, LearnSession, LearningFunnelEvent,
            UserNotificationLog, UserPushToken, UserAchievement, UserProgress,
        ):
            self.assertEqual(db.query(model).count(), 0, model.__name__)
        self.assertEqual(db.query(EmailOtp).filter_by(email=email).count(), 0)

        # Preserved audit records
        redeem = db.query(RedeemCode).filter_by(code="ES-DELTEST001").one()
        self.assertIsNone(redeem.used_by)
        self.assertIsNotNone(redeem.used_at)
        camp_redeem = db.query(CampRedeemCode).filter_by(code="CAMP-DEL001").one()
        self.assertIsNone(camp_redeem.used_by)
        self.assertIsNotNone(camp_redeem.used_at)
        self.assertEqual(db.query(UserFeedback).count(), 1)
        self.assertEqual(db.query(UserFeedbackMessage).count(), 1)
        self.assertEqual(db.query(UserExceptionLog).count(), 1)

        # Deletion snapshot
        rec = db.query(AccountDeletionRecord).one()
        self.assertEqual(rec.account_hash, compute_account_hash(openid, email=email))
        self.assertEqual(rec.account_type, "email")
        self.assertEqual(rec.account_label, "al***@example.com")
        self.assertEqual(rec.source, "self")
        self.assertTrue(rec.has_feedback)
        self.assertEqual(rec.comment, "最近加班太忙了，以后再回来")
        self.assertEqual(rec.delete_platform, "ios")
        self.assertEqual(rec.register_platform, "ios")
        self.assertEqual(rec.lifetime_days, 12)
        self.assertEqual(rec.learn_sessions, 1)
        self.assertEqual(rec.learn_seconds, 240)
        self.assertEqual(rec.quiz_answers, 1)
        self.assertEqual(rec.review_count, 1)
        self.assertEqual(rec.speaking_attempts, 1)
        self.assertEqual(rec.checkin_days, 1)
        self.assertEqual(rec.conversation_sessions, 1)
        self.assertEqual(rec.conversation_seconds, 480)
        self.assertEqual(rec.remaining_quota_seconds, 420)
        self.assertTrue(rec.camp_enrolled)
        db.close()

    def test_self_delete_without_feedback_and_empty_body_succeeds(self):
        db = self.SessionLocal()
        db.add(User(openid="sms:13800001234", register_platform="web"))
        db.commit()
        db.close()

        resp = self.client.post(
            "/api/v1/user/account/delete",
            headers=self._auth_headers("sms:13800001234", platform="web"),
        )
        self.assertEqual(resp.status_code, 200, resp.text)

        db = self.SessionLocal()
        rec = db.query(AccountDeletionRecord).one()
        self.assertFalse(rec.has_feedback)
        self.assertEqual(rec.reasons_json, "[]")
        self.assertIsNone(rec.comment)
        self.assertEqual(rec.account_label, "sms:138****1234")
        db.close()

    def test_validation_rejects_invalid_reason_and_long_comment(self):
        db = self.SessionLocal()
        db.add(User(openid="sms:13800009999"))
        db.commit()
        db.close()

        bad_reason = self.client.post(
            "/api/v1/user/account/delete",
            headers=self._auth_headers("sms:13800009999"),
            json={"reasons": ["unknown_key"]},
        )
        self.assertEqual(bad_reason.status_code, 422)

        too_long = self.client.post(
            "/api/v1/user/account/delete",
            headers=self._auth_headers("sms:13800009999"),
            json={"comment": "字" * 501},
        )
        self.assertEqual(too_long.status_code, 422)

        db = self.SessionLocal()
        self.assertIsNotNone(db.query(User).filter_by(openid="sms:13800009999").first())
        self.assertEqual(db.query(AccountDeletionRecord).count(), 0)
        db.close()

    def test_live_conversation_blocks_self_delete_with_409(self):
        db = self.SessionLocal()
        db.add(User(openid="sms:13800007777"))
        db.flush()
        db.add(UserQuota(
            openid="sms:13800007777",
            balance_seconds=600,
            active_session_id="live-1",
            active_session_expires_at=datetime(2099, 1, 1),
        ))
        db.commit()
        db.close()

        resp = self.client.post(
            "/api/v1/user/account/delete",
            headers=self._auth_headers("sms:13800007777"),
            json={"reasons": ["other"]},
        )
        self.assertEqual(resp.status_code, 409)
        self.assertIn("进行中的 AI 对话", resp.json()["detail"])

        db = self.SessionLocal()
        self.assertIsNotNone(db.query(User).filter_by(openid="sms:13800007777").first())
        self.assertEqual(db.query(AccountDeletionRecord).count(), 0)
        db.close()

    def test_reregistration_and_admin_analytics_and_deletions_filters(self):
        now_shanghai = datetime(2026, 12, 25, 14, 0, tzinfo=SHANGHAI_TZ)
        now_utc = now_shanghai.astimezone(timezone.utc)

        db = self.SessionLocal()
        u1 = User(
            openid="sms:13911112222",
            register_platform="ios",
            created_at=now_utc - timedelta(days=2),
        )
        u2 = User(
            openid="email:bob001",
            email="bob@example.com",
            register_platform="web",
            created_at=now_utc - timedelta(hours=2),
        )
        u3 = User(
            openid="sms:13933334444",
            register_platform="android",
            created_at=now_utc - timedelta(days=40),
        )
        db.add_all([u1, u2, u3])
        db.commit()
        db.close()

        with patch("app.routers.admin._admin_users_now", return_value=now_utc):
            # Delete u1 (with reason + comment)
            r1 = self.client.post(
                "/api/v1/user/account/delete",
                headers=self._auth_headers("sms:13911112222", platform="ios"),
                json={"reasons": ["not_enough_time", "quota_or_cost"], "comment": "额度太少"},
            )
            self.assertEqual(r1.status_code, 200)
            # Delete u2 (same day, no feedback)
            r2 = self.client.post(
                "/api/v1/user/account/delete",
                headers=self._auth_headers("email:bob001", platform="web"),
                json={},
            )
            self.assertEqual(r2.status_code, 200)
            # Admin delete u3 — must NOT count in self-deletion analytics
            r3 = self.client.delete(
                "/api/v1/admin/users/sms%3A13933334444",
                headers=ADMIN_KEY,
            )
            self.assertEqual(r3.status_code, 200)

            # Re-register SMS phone and Email cleanly
            with patch("app.routers.sms_auth.aliyun_sms.verify_otp_sms", return_value=True):
                re_sms = self.client.post(
                    "/api/v1/auth/sms/login",
                    json={"phone": "13911112222", "code": "123456"},
                )
            self.assertEqual(re_sms.status_code, 200, re_sms.text)
            self.assertTrue(re_sms.json()["is_new_user"])

            with patch("app.routers.email_auth.email_otp.verify_otp_email", return_value=True):
                re_email = self.client.post(
                    "/api/v1/auth/email/login",
                    json={"email": "bob@example.com", "code": "123456"},
                )
            self.assertEqual(re_email.status_code, 200, re_email.text)
            self.assertTrue(re_email.json()["is_new_user"])

            # Analytics summary
            analytics = self.client.get("/api/v1/admin/users/analytics?days=14", headers=ADMIN_KEY)
            self.assertEqual(analytics.status_code, 200, analytics.text)
            ds = analytics.json()["deletion_summary"]
            self.assertEqual(ds["total_deleted"], 2)
            self.assertEqual(ds["with_feedback_count"], 1)
            self.assertEqual(ds["feedback_rate"], 50)
            self.assertEqual(ds["no_reason_count"], 1)
            self.assertEqual(ds["re_registered_count"], 2)

            # Unfiltered list
            all_list = self.client.get("/api/v1/admin/users/deletions", headers=ADMIN_KEY)
            self.assertEqual(all_list.status_code, 200, all_list.text)
            body = all_list.json()
            self.assertEqual(body["total"], 2)
            self.assertEqual(body["filtered_total"], 2)
            self.assertTrue(all(item["re_registered"] for item in body["items"]))

            # Filter by reason
            by_reason = self.client.get(
                "/api/v1/admin/users/deletions?reason=quota_or_cost",
                headers=ADMIN_KEY,
            ).json()
            self.assertEqual(by_reason["filtered_total"], 1)
            self.assertEqual(by_reason["items"][0]["account_label"], "sms:139****2222")

            # Filter by reason=none
            no_reason = self.client.get(
                "/api/v1/admin/users/deletions?reason=none",
                headers=ADMIN_KEY,
            ).json()
            self.assertEqual(no_reason["filtered_total"], 1)
            self.assertEqual(no_reason["items"][0]["account_label"], "bo***@example.com")

            # Filter by has_feedback, platform, search q, days, and pagination
            by_fb = self.client.get(
                "/api/v1/admin/users/deletions?has_feedback=yes&platform=ios&q=额度&days=7",
                headers=ADMIN_KEY,
            ).json()
            self.assertEqual(by_fb["filtered_total"], 1)

            paged = self.client.get(
                "/api/v1/admin/users/deletions?page=1&page_size=1",
                headers=ADMIN_KEY,
            ).json()
            self.assertEqual(paged["pages"], 2)
            self.assertEqual(len(paged["items"]), 1)

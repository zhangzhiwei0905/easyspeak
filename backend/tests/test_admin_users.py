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
from app.models.checkin import LearningCheckIn
from app.models.favorite import Favorite
from app.models.learn_session import LearnSession
from app.models.quota import (
    ConversationSession, ConversationStartAttempt, QuotaTransaction, RedeemCode, UserQuota,
)
from app.models.quiz import QuizRecord
from app.models.review_log import ReviewLog
from app.models.user import User, UserAchievement, UserProgress
from app.models.user_exception import UserExceptionLog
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
        db.add(UserQuota(openid="sms:18162628678", balance_seconds=1234, gifted_seconds=1500))
        db.add(RedeemCode(
            code="ES-ABCDEFGHJK", minutes=30, used_by="sms:18162628678",
            used_at=datetime(2026, 11, 4, 8, 0, tzinfo=timezone.utc),
        ))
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
        self.assertEqual(active["user_id"], "sms:18162628678")
        self.assertEqual(active["phone"], "18162628678")
        self.assertEqual(active["account_type"], "sms")
        self.assertEqual(active["account_label"], "sms:181****8678")
        self.assertEqual(active["balance_seconds"], 1234)
        self.assertTrue(active["quota_initialized"])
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
        self.assertEqual(idle["phone"], None)
        self.assertEqual(idle["account_type"], "web")
        self.assertEqual(idle["account_label"], "web_owner")
        self.assertEqual(idle["balance_seconds"], 0)
        self.assertFalse(idle["quota_initialized"])
        self.assertEqual(idle["study_streak"], 0)
        self.assertEqual(idle["learned_items"], 0)
        self.assertIsNone(idle["avg_mastery"])
        self.assertIsNone(idle["last_learn_at"])

    def test_users_list_requires_admin_key(self):
        resp = self.client.get("/api/v1/admin/users")
        self.assertEqual(resp.status_code, 422)  # 缺 X-API-Key header

    def test_delete_user_purges_owned_data_and_keeps_redeem_audit(self):
        db = self.SessionLocal()
        checkin_transaction = QuotaTransaction(
            openid="sms:18162628678", kind="check_in", amount_seconds=300,
            balance_after=1800, note="学习签到 第 1 天",
        )
        db.add(checkin_transaction)
        db.flush()
        db.add_all([
            Favorite(openid="sms:18162628678"),
            QuotaTransaction(
                openid="sms:18162628678", kind="grant", amount_seconds=1500,
                balance_after=1500, note="test",
            ),
            LearningCheckIn(
                openid="sms:18162628678", local_date=date(2026, 11, 3),
                streak_day=1, reward_seconds=300,
                quota_transaction_id=checkin_transaction.id,
            ),
            ConversationSession(
                openid="sms:18162628678", session_id="settled-session",
                provider="qwen", status="settled",
                ended_at=datetime(2026, 11, 4, 8, 0),
            ),
            ConversationStartAttempt(
                openid="sms:18162628678", start_attempt_id="settled-attempt",
                session_id="settled-session", cancelled_at=datetime(2026, 11, 4, 8, 1),
            ),
            UserExceptionLog(
                event_id="retained-after-delete",
                occurred_at=datetime.utcnow(),
                received_at=datetime.utcnow(),
                user_id="sms:18162628678",
                authenticated=True,
                account_type="sms",
                account_label="sms:181****8678",
                phone="18162628678",
                source="server",
                module="conversation",
                kind="system",
                severity="error",
                error_code="qwen.relay.output_overload",
                reason="Qwen 中继输出拥塞",
                metadata_json="{}",
            ),
        ])
        db.commit()
        db.close()

        resp = self.client.delete(
            "/api/v1/admin/users/sms%3A18162628678",
            headers=ADMIN_KEY,
        )
        self.assertEqual(resp.status_code, 200, resp.text)
        self.assertEqual(resp.json()["redeem_links_cleared"], 1)

        db = self.SessionLocal()
        self.assertIsNone(db.query(User).filter_by(openid="sms:18162628678").first())
        for model in (
            UserProgress, UserAchievement, QuizRecord, LearnSession, ReviewLog, Favorite,
            UserQuota, QuotaTransaction, LearningCheckIn, ConversationSession,
            ConversationStartAttempt,
        ):
            self.assertEqual(
                db.query(model).filter(model.openid == "sms:18162628678").count(),
                0,
                model.__name__,
            )
        redeem = db.query(RedeemCode).filter_by(code="ES-ABCDEFGHJK").one()
        self.assertIsNone(redeem.used_by)
        self.assertIsNotNone(redeem.used_at)
        retained = db.query(UserExceptionLog).filter_by(event_id="retained-after-delete").one()
        self.assertEqual(retained.user_id, "sms:18162628678")
        self.assertEqual(retained.phone, "18162628678")
        db.close()

    def test_delete_user_rejects_live_conversation(self):
        db = self.SessionLocal()
        quota = db.query(UserQuota).filter_by(openid="sms:18162628678").one()
        quota.active_session_id = "live-session"
        quota.active_session_expires_at = datetime(2099, 1, 1)
        db.add(ConversationSession(
            openid="sms:18162628678", session_id="live-session",
            provider="qwen", status="pending",
        ))
        db.commit()
        db.close()

        resp = self.client.delete(
            "/api/v1/admin/users/sms%3A18162628678",
            headers=ADMIN_KEY,
        )
        self.assertEqual(resp.status_code, 409)
        self.assertIn("进行中的 AI 对话", resp.json()["detail"])

        db = self.SessionLocal()
        self.assertIsNotNone(db.query(User).filter_by(openid="sms:18162628678").first())
        db.close()

    def test_delete_user_rejects_recent_start_attempt(self):
        db = self.SessionLocal()
        db.add(ConversationStartAttempt(
            openid="web_owner", start_attempt_id="recent-start",
            created_at=datetime.utcnow(),
        ))
        db.commit()
        db.close()

        resp = self.client.delete("/api/v1/admin/users/web_owner", headers=ADMIN_KEY)
        self.assertEqual(resp.status_code, 409)

    def test_delete_user_requires_admin_and_unknown_is_404(self):
        missing = self.client.delete("/api/v1/admin/users/web_owner")
        self.assertEqual(missing.status_code, 422)
        unknown = self.client.delete("/api/v1/admin/users/missing", headers=ADMIN_KEY)
        self.assertEqual(unknown.status_code, 404)

    def test_adjust_quota_delta_increase_and_decrease(self):
        inc = self.client.post(
            "/api/v1/admin/users/sms%3A18162628678/quota",
            headers=ADMIN_KEY,
            json={"mode": "delta", "seconds": 900, "note": "内测补偿"},
        )
        self.assertEqual(inc.status_code, 200, inc.text)
        body = inc.json()
        self.assertEqual(body["user_id"], "sms:18162628678")
        self.assertEqual(body["previous_balance_seconds"], 1234)
        self.assertEqual(body["delta_seconds"], 900)
        self.assertEqual(body["balance_seconds"], 2134)
        self.assertEqual(body["gifted_seconds"], 2400)

        dec = self.client.post(
            "/api/v1/admin/users/sms%3A18162628678/quota",
            headers=ADMIN_KEY,
            json={"mode": "delta", "seconds": -300},
        )
        self.assertEqual(dec.status_code, 200, dec.text)
        dec_body = dec.json()
        self.assertEqual(dec_body["previous_balance_seconds"], 2134)
        self.assertEqual(dec_body["delta_seconds"], -300)
        self.assertEqual(dec_body["balance_seconds"], 1834)
        self.assertEqual(dec_body["gifted_seconds"], 2400)

        db = self.SessionLocal()
        quota = db.query(UserQuota).filter_by(openid="sms:18162628678").one()
        self.assertEqual(quota.balance_seconds, 1834)
        self.assertEqual(quota.consumed_seconds, 0)
        txns = (
            db.query(QuotaTransaction)
            .filter_by(openid="sms:18162628678", kind="admin_adjust")
            .order_by(QuotaTransaction.id.asc())
            .all()
        )
        self.assertEqual(len(txns), 2)
        self.assertEqual(txns[0].amount_seconds, 900)
        self.assertEqual(txns[0].balance_after, 2134)
        self.assertEqual(txns[0].note, "管理员调整：内测补偿")
        self.assertEqual(txns[1].amount_seconds, -300)
        self.assertEqual(txns[1].balance_after, 1834)
        self.assertEqual(txns[1].note, "管理员调整：-5 分钟")
        db.close()

    def test_adjust_quota_set_mode_and_zero(self):
        set_resp = self.client.post(
            "/api/v1/admin/users/sms%3A18162628678/quota",
            headers=ADMIN_KEY,
            json={"mode": "set", "seconds": 1800},
        )
        self.assertEqual(set_resp.status_code, 200, set_resp.text)
        body = set_resp.json()
        self.assertEqual(body["previous_balance_seconds"], 1234)
        self.assertEqual(body["delta_seconds"], 566)
        self.assertEqual(body["balance_seconds"], 1800)

        zero_resp = self.client.post(
            "/api/v1/admin/users/sms%3A18162628678/quota",
            headers=ADMIN_KEY,
            json={"mode": "set", "seconds": 0, "note": "清零"},
        )
        self.assertEqual(zero_resp.status_code, 200, zero_resp.text)
        zero_body = zero_resp.json()
        self.assertEqual(zero_body["delta_seconds"], -1800)
        self.assertEqual(zero_body["balance_seconds"], 0)

    def test_adjust_quota_uninitialized_user_does_not_double_grant(self):
        from app.utils.quota import ensure_quota

        resp = self.client.post(
            "/api/v1/admin/users/web_owner/quota",
            headers=ADMIN_KEY,
            json={"mode": "delta", "seconds": 900, "note": "补发新手额度"},
        )
        self.assertEqual(resp.status_code, 200, resp.text)
        body = resp.json()
        self.assertEqual(body["previous_balance_seconds"], 0)
        self.assertEqual(body["balance_seconds"], 900)

        db = self.SessionLocal()
        quota = ensure_quota(db, "web_owner")
        self.assertEqual(quota.balance_seconds, 900)
        grants = db.query(QuotaTransaction).filter_by(openid="web_owner", kind="grant").count()
        self.assertEqual(grants, 0)
        db.close()

    def test_adjust_quota_overdraft_rejected_and_rolls_back_uninitialized_row(self):
        resp = self.client.post(
            "/api/v1/admin/users/web_owner/quota",
            headers=ADMIN_KEY,
            json={"mode": "delta", "seconds": -60},
        )
        self.assertEqual(resp.status_code, 400, resp.text)
        self.assertIn("扣减超出当前余额", resp.json()["detail"])

        db = self.SessionLocal()
        self.assertEqual(db.query(UserQuota).filter_by(openid="web_owner").count(), 0)
        db.close()

    def test_adjust_quota_validation_and_auth(self):
        no_change = self.client.post(
            "/api/v1/admin/users/sms%3A18162628678/quota",
            headers=ADMIN_KEY,
            json={"mode": "set", "seconds": 1234},
        )
        self.assertEqual(no_change.status_code, 400)

        unknown = self.client.post(
            "/api/v1/admin/users/missing/quota",
            headers=ADMIN_KEY,
            json={"mode": "delta", "seconds": 300},
        )
        self.assertEqual(unknown.status_code, 404)

        missing_key = self.client.post(
            "/api/v1/admin/users/sms%3A18162628678/quota",
            json={"mode": "delta", "seconds": 300},
        )
        self.assertEqual(missing_key.status_code, 422)

        wrong_key = self.client.post(
            "/api/v1/admin/users/sms%3A18162628678/quota",
            headers={"X-API-Key": "wrong-key"},
            json={"mode": "delta", "seconds": 300},
        )
        self.assertEqual(wrong_key.status_code, 403)


if __name__ == "__main__":
    unittest.main()

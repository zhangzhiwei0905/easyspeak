"""Tests for iOS direct APNs push delivery, real-time cross-device dispatch, and feedback replies."""
import base64
import json
import os
import sys
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Optional
from unittest.mock import patch
import unittest

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.asymmetric.utils import encode_dss_signature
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
from app.config import get_settings  # noqa: E402
from app.database import Base, get_db  # noqa: E402
from app.models.checkin import LearningCheckIn  # noqa: E402
from app.models.daily import DailyContent  # noqa: E402
from app.models.quota import ConversationSession  # noqa: E402
from app.models.user import User, UserNotificationLog, UserPushToken  # noqa: E402
from app.routers import admin, auth, feedback, user  # noqa: E402
from app.utils.activity import SHANGHAI_TZ  # noqa: E402
from app.utils.apns import (  # noqa: E402
    ApnsSendResult,
    _resolve_private_key_pem,
    build_apns_jwt,
    clear_jwt_cache,
    send_apns_notification,
)
from app.utils.push_notifications import dispatch_due_apns_reminders  # noqa: E402

ADMIN_HEADERS = {"X-API-Key": "change-me-in-production"}


def _generate_ec_p8_pem() -> tuple[ec.EllipticCurvePrivateKey, str]:
    private_key = ec.generate_private_key(ec.SECP256R1())
    pem = private_key.private_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PrivateFormat.PKCS8,
        encryption_algorithm=serialization.NoEncryption(),
    ).decode("utf-8")
    return private_key, pem


def _b64url_decode(segment: str) -> bytes:
    padding = "=" * (-len(segment) % 4)
    return base64.urlsafe_b64decode(segment + padding)


class ApnsJwtAndClientTest(unittest.TestCase):
    def setUp(self):
        clear_jwt_cache()

    def tearDown(self):
        clear_jwt_cache()

    def test_resolve_private_key_pem_strips_surrounding_quotes(self):
        _, pem = _generate_ec_p8_pem()
        escaped = pem.strip().replace("\n", "\\n")
        settings = get_settings()
        for wrapped in (f'"{escaped}"', f"'{escaped}'", escaped):
            with patch.object(settings, "APNS_PRIVATE_KEY", wrapped):
                self.assertEqual(_resolve_private_key_pem(), pem.strip())

    def test_build_apns_jwt_signs_es256_and_verifies_with_public_key(self):
        priv, pem = _generate_ec_p8_pem()
        token = build_apns_jwt("KEY1234567", "TEAM987654", pem, now=1765300000)
        parts = token.split(".")
        self.assertEqual(len(parts), 3)

        header = json.loads(_b64url_decode(parts[0]))
        claims = json.loads(_b64url_decode(parts[1]))
        self.assertEqual(header, {"alg": "ES256", "kid": "KEY1234567"})
        self.assertEqual(claims, {"iss": "TEAM987654", "iat": 1765300000})

        raw_sig = _b64url_decode(parts[2])
        self.assertEqual(len(raw_sig), 64)
        r = int.from_bytes(raw_sig[:32], "big")
        s = int.from_bytes(raw_sig[32:], "big")
        der_sig = encode_dss_signature(r, s)
        signing_input = f"{parts[0]}.{parts[1]}".encode("ascii")
        priv.public_key().verify(der_sig, signing_input, ec.ECDSA(hashes.SHA256()))

    def test_send_apns_notification_retries_expired_jwt_and_flags_invalid_token(self):
        _, pem = _generate_ec_p8_pem()
        settings = get_settings()
        calls: list[dict] = []

        class FakeResp:
            def __init__(
                self,
                status_code: int,
                body: Optional[dict] = None,
                headers: Optional[dict] = None,
            ):
                self.status_code = status_code
                self._body = body or {}
                self.headers = headers or {}
                self.text = json.dumps(self._body)

            def json(self):
                return self._body

        class FakeHttpxClient:
            def __init__(self, **kwargs):
                self.kwargs = kwargs

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

            def post(self, url, json=None, headers=None):
                calls.append({"url": url, "json": json, "headers": headers, "http2": self.kwargs.get("http2")})
                if len(calls) == 1:
                    return FakeResp(403, {"reason": "ExpiredProviderToken"})
                if len(calls) == 2:
                    return FakeResp(200, {}, {"apns-id": "apns-uuid-1"})
                return FakeResp(410, {"reason": "Unregistered"})

        with (
            patch.object(settings, "APNS_KEY_ID", "KEY123"),
            patch.object(settings, "APNS_TEAM_ID", "TEAM456"),
            patch.object(settings, "APNS_BUNDLE_ID", "xyz.amazingzz.easyspeak"),
            patch.object(settings, "APNS_PRIVATE_KEY", pem.replace("\n", "\\n")),
            patch("app.utils.apns.httpx.Client", FakeHttpxClient),
        ):
            ok_res = send_apns_notification(
                "A" * 64,
                title="标题",
                body="内容",
                route="/settings?feedback=9",
                kind="feedback_reply",
                apns_env="production",
                collapse_id="feedback-9",
            )
            self.assertTrue(ok_res.ok)
            self.assertEqual(ok_res.apns_id, "apns-uuid-1")
            self.assertEqual(len(calls), 2)
            self.assertTrue(calls[0]["http2"])
            self.assertTrue(calls[1]["url"].startswith("https://api.push.apple.com/3/device/"))

            gone_res = send_apns_notification(
                "B" * 64,
                title="标题",
                body="内容",
                apns_env="sandbox",
            )
            self.assertFalse(gone_res.ok)
            self.assertTrue(gone_res.invalid_token)
            self.assertEqual(gone_res.environment, "sandbox")
            self.assertTrue(calls[2]["url"].startswith("https://api.sandbox.push.apple.com/3/device/"))


class ApnsEndToEndFlowTest(unittest.TestCase):
    def setUp(self):
        clear_jwt_cache()
        self.engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        Base.metadata.create_all(self.engine)
        self.SessionLocal = sessionmaker(bind=self.engine, autoflush=False, expire_on_commit=False)

        self.current_openid = "sms:18162628678"
        with self.SessionLocal() as db:
            db.add(User(
                openid="sms:18162628678",
                reminder_enabled=True,
                morning_reminder_enabled=True,
                reminder_time="09:00",
                evening_nudge_enabled=True,
                evening_nudge_time="20:30",
                ai_practice_reminder_enabled=True,
            ))
            db.add(User(openid="sms:13900000002", reminder_enabled=False))
            db.add(DailyContent(
                id=100,
                date=date(2026, 12, 9),
                theme_zh="邻里相处",
                theme_en="Getting Along With Neighbors",
                introduction="学会用自然得体的方式和邻居打招呼、借东西或沟通生活小事。",
                category="life",
                category_zh="生活日常",
                difficulty="intermediate",
                cefr_level="B1-B2",
                status="published",
            ))
            db.commit()

        app = FastAPI()
        app.include_router(user.router, prefix="/api/v1/user")
        app.include_router(feedback.router, prefix="/api/v1/feedback")
        app.include_router(feedback.admin_router, prefix="/api/v1/admin")
        app.include_router(admin.router, prefix="/api/v1/admin")

        def override_db():
            db = self.SessionLocal()
            try:
                yield db
            finally:
                db.close()

        def override_user():
            with self.SessionLocal() as db:
                return db.query(User).filter(User.openid == self.current_openid).one()

        app.dependency_overrides[get_db] = override_db
        app.dependency_overrides[auth.get_current_user] = override_user
        self.client = TestClient(app)

    def tearDown(self):
        clear_jwt_cache()
        self.engine.dispose()

    def test_token_register_reassignment_stale_schedule_purge_and_unregister(self):
        _, pem = _generate_ec_p8_pem()
        settings = get_settings()
        with self.SessionLocal() as db:
            db.add(UserNotificationLog(
                openid="sms:18162628678",
                slot_id=2001,
                kind="streak_guard",
                title="旧本地定时通知",
                body="今晚别断签",
                scheduled_at=datetime(2099, 12, 9, 12, 30),
                status="scheduled",
                platform="ios",
            ))
            db.commit()

        token_hex = "a1b2c3d4" * 8
        with (
            patch.object(settings, "APNS_KEY_ID", "KEY123"),
            patch.object(settings, "APNS_TEAM_ID", "TEAM456"),
            patch.object(settings, "APNS_PRIVATE_KEY", pem),
        ):
            resp = self.client.post("/api/v1/user/push-token", json={
                "platform": "ios",
                "token": token_hex.upper(),
                "apns_env": "production",
                "app_version": "0.28.12",
                "permission_state": "granted",
            })
            self.assertEqual(resp.status_code, 200)
            self.assertEqual(resp.json(), {
                "status": "ok",
                "apns_configured": True,
                "remote_push_active": True,
            })

        with self.SessionLocal() as db:
            tok = db.query(UserPushToken).filter_by(token=token_hex).one()
            self.assertEqual(tok.openid, "sms:18162628678")
            self.assertTrue(tok.is_active)
            u = db.query(User).filter_by(openid="sms:18162628678").one()
            self.assertEqual(u.reminder_permission, "granted")
            future_ios_scheduled = db.query(UserNotificationLog).filter_by(
                openid="sms:18162628678", platform="ios", status="scheduled",
            ).count()
            self.assertEqual(future_ios_scheduled, 0)

        # Device switches account -> token reassigns cleanly to second account
        self.current_openid = "sms:13900000002"
        r2 = self.client.post("/api/v1/user/push-token", json={
            "platform": "ios",
            "token": token_hex,
            "apns_env": "sandbox",
        })
        self.assertEqual(r2.status_code, 200)
        with self.SessionLocal() as db:
            tok = db.query(UserPushToken).filter_by(token=token_hex).one()
            self.assertEqual(tok.openid, "sms:13900000002")
            self.assertEqual(tok.apns_env, "sandbox")

        # Logout deactivates token for that user
        r3 = self.client.post("/api/v1/user/push-token/unregister", json={"token": token_hex})
        self.assertEqual(r3.status_code, 200)
        with self.SessionLocal() as db:
            tok = db.query(UserPushToken).filter_by(token=token_hex).one()
            self.assertFalse(tok.is_active)

    def test_cross_device_checkin_sends_ai_practice_at_2030_instead_of_streak_guard(self):
        _, pem = _generate_ec_p8_pem()
        settings = get_settings()
        today = date(2026, 12, 9)
        token_hex = "c3d4e5f6" * 8
        with self.SessionLocal() as db:
            db.add(UserPushToken(openid="sms:18162628678", platform="ios", token=token_hex, is_active=True))
            # User already completed today's check-in on Web at 17:33
            db.add(LearningCheckIn(
                openid="sms:18162628678",
                local_date=today,
                streak_day=3,
                reward_seconds=420,
            ))
            db.commit()

        sent_calls: list[dict] = []

        def fake_send(token, **kwargs):
            sent_calls.append({"token": token, **kwargs})
            return ApnsSendResult(True, 200, "id-1", None, False, "production")

        now_evening = datetime(2026, 12, 9, 20, 31, tzinfo=SHANGHAI_TZ)
        with (
            patch.object(settings, "APNS_KEY_ID", "KEY123"),
            patch.object(settings, "APNS_TEAM_ID", "TEAM456"),
            patch.object(settings, "APNS_PRIVATE_KEY", pem),
            patch("app.utils.checkin.study_business_date", return_value=today),
            patch("app.utils.push_notifications.send_apns_notification", side_effect=fake_send),
        ):
            with self.SessionLocal() as db:
                stats1 = dispatch_due_apns_reminders(db, now=now_evening)
                stats2 = dispatch_due_apns_reminders(db, now=now_evening + timedelta(minutes=1))

        self.assertEqual(stats1["evening_sent"], 1)
        self.assertEqual(stats2["evening_sent"], 0)
        self.assertEqual(len(sent_calls), 1)
        self.assertEqual(sent_calls[0]["kind"], "ai_practice")
        self.assertEqual(sent_calls[0]["title"], "今日打卡已完成，来场 AI 场景实战？")
        self.assertIn("邻里相处", sent_calls[0]["body"])
        self.assertEqual(sent_calls[0]["route"], "/conversation")

        with self.SessionLocal() as db:
            logs = db.query(UserNotificationLog).filter_by(openid="sms:18162628678").all()
            self.assertEqual(len(logs), 1)
            self.assertEqual(logs[0].status, "delivered")
            self.assertEqual(logs[0].delivery_channel, "apns")
            self.assertEqual(logs[0].kind, "ai_practice")

    def test_checked_in_plus_ai_practiced_skips_evening_push_and_0900_morning(self):
        _, pem = _generate_ec_p8_pem()
        settings = get_settings()
        today = date(2026, 12, 9)
        token_hex = "d4e5f6a7" * 8
        with self.SessionLocal() as db:
            db.add(UserPushToken(openid="sms:18162628678", platform="ios", token=token_hex, is_active=True))
            db.add(LearningCheckIn(openid="sms:18162628678", local_date=today, streak_day=3, reward_seconds=420))
            db.add(ConversationSession(
                session_id="conv-today",
                openid="sms:18162628678",
                provider="gemini",
                status="settled",
                started_at=datetime(2026, 12, 9, 10, 0),
            ))
            db.commit()

        sent_calls: list[dict] = []

        def fake_send(token, **kwargs):
            sent_calls.append(kwargs)
            return ApnsSendResult(True, 200, "id-1", None, False, "production")

        with (
            patch.object(settings, "APNS_KEY_ID", "KEY123"),
            patch.object(settings, "APNS_TEAM_ID", "TEAM456"),
            patch.object(settings, "APNS_PRIVATE_KEY", pem),
            patch("app.utils.checkin.study_business_date", return_value=today),
            patch("app.utils.push_notifications.send_apns_notification", side_effect=fake_send),
        ):
            with self.SessionLocal() as db:
                m_stats = dispatch_due_apns_reminders(db, now=datetime(2026, 12, 9, 9, 1, tzinfo=SHANGHAI_TZ))
                e_stats = dispatch_due_apns_reminders(db, now=datetime(2026, 12, 9, 20, 31, tzinfo=SHANGHAI_TZ))

        self.assertEqual(m_stats["morning_sent"], 0)
        self.assertEqual(e_stats["evening_sent"], 0)
        self.assertEqual(sent_calls, [])

    def test_invalid_410_token_deactivates_without_crashing_and_test_endpoint_reports(self):
        _, pem = _generate_ec_p8_pem()
        settings = get_settings()
        token_hex = "e5f6a7b8" * 8
        with self.SessionLocal() as db:
            db.add(UserPushToken(openid="sms:18162628678", platform="ios", token=token_hex, is_active=True))
            db.commit()

        with (
            patch.object(settings, "APNS_KEY_ID", "KEY123"),
            patch.object(settings, "APNS_TEAM_ID", "TEAM456"),
            patch.object(settings, "APNS_PRIVATE_KEY", pem),
            patch(
                "app.utils.push_notifications.send_apns_notification",
                return_value=ApnsSendResult(False, 410, None, "Unregistered", True, "production"),
            ),
        ):
            res = self.client.post("/api/v1/user/push-token/test")

        self.assertEqual(res.status_code, 200)
        self.assertFalse(res.json()["ok"])
        self.assertEqual(res.json()["detail"], "Unregistered")
        with self.SessionLocal() as db:
            tok = db.query(UserPushToken).filter_by(token=token_hex).one()
            self.assertFalse(tok.is_active)
            self.assertEqual(tok.last_error, "Unregistered")

    def test_admin_feedback_reply_and_accept_trigger_realtime_ios_push_and_delete_cascades(self):
        _, pem = _generate_ec_p8_pem()
        settings = get_settings()
        token_hex = "f6a7b8c9" * 8
        self.current_openid = "sms:13900000002"  # note: reminder_enabled=False!
        with self.SessionLocal() as db:
            db.add(UserPushToken(openid="sms:13900000002", platform="ios", token=token_hex, is_active=True))
            db.commit()

        created = self.client.post("/api/v1/feedback", json={"content": "发音偶尔会卡顿一下，能否优化？"})
        self.assertEqual(created.status_code, 201)
        fb_id = created.json()["id"]

        pushed: list[dict] = []

        def fake_send(token, **kwargs):
            pushed.append({"token": token, **kwargs})
            return ApnsSendResult(True, 200, f"fb-{len(pushed)}", None, False, "production")

        with (
            patch.object(settings, "APNS_KEY_ID", "KEY123"),
            patch.object(settings, "APNS_TEAM_ID", "TEAM456"),
            patch.object(settings, "APNS_PRIVATE_KEY", pem),
            patch("app.utils.push_notifications.SessionLocal", self.SessionLocal),
            patch("app.utils.push_notifications.send_apns_notification", side_effect=fake_send),
        ):
            msg_resp = self.client.post(
                f"/api/v1/admin/feedback/{fb_id}/messages",
                json={"content": "感谢反馈！我们已经在 v0.28.12 优化了音频缓冲。"},
                headers=ADMIN_HEADERS,
            )
            self.assertEqual(msg_resp.status_code, 201)

            acc_resp = self.client.post(
                f"/api/v1/admin/feedback/{fb_id}/accept",
                json={"note": "已采纳，送上 15 分钟体验", "reward_minutes": 15},
                headers=ADMIN_HEADERS,
            )
            self.assertEqual(acc_resp.status_code, 200)

        self.assertEqual(len(pushed), 2)
        self.assertEqual(pushed[0]["kind"], "feedback_reply")
        self.assertEqual(pushed[0]["title"], "管理员回复了你的意见反馈")
        self.assertEqual(pushed[0]["route"], f"/settings?feedback={fb_id}")
        self.assertEqual(pushed[1]["title"], "反馈已采纳 · 获赠 15 分钟对话额度")

        # Verify user deletion cascades UserPushToken rows cleanly
        del_resp = self.client.delete("/api/v1/admin/users/sms:13900000002", headers=ADMIN_HEADERS)
        self.assertEqual(del_resp.status_code, 200)
        with self.SessionLocal() as db:
            self.assertEqual(db.query(UserPushToken).filter_by(openid="sms:13900000002").count(), 0)


if __name__ == "__main__":
    unittest.main()

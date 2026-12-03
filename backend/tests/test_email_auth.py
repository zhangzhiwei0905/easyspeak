"""Tests for passwordless SMTP Email OTP registration/login & /auth/me identity."""
import smtplib
import sys
import unittest
from pathlib import Path
from typing import Optional
from unittest.mock import MagicMock, patch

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
from app.models.email_otp import EmailOtp
from app.models.user import User
from app.routers import auth, email_auth, user
from app.utils import ratelimit

EMAIL = "Learner@163.com"
NORM_EMAIL = "learner@163.com"


class EmailAuthApiTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        Base.metadata.create_all(cls.engine)
        cls.TestingSession = sessionmaker(bind=cls.engine, expire_on_commit=False)

        app = FastAPI()
        app.include_router(auth.router, prefix="/api/v1/auth")
        app.include_router(email_auth.router, prefix="/api/v1/auth")
        app.include_router(user.router, prefix="/api/v1/user")

        def override_get_db():
            db = cls.TestingSession()
            try:
                yield db
            finally:
                db.close()

        app.dependency_overrides[get_db] = override_get_db
        cls.client = TestClient(app)

    def setUp(self):
        self.db = self.TestingSession()
        self.db.query(EmailOtp).delete()
        self.db.query(User).delete()
        self.db.commit()
        ratelimit._buckets.clear()

        s = email_auth.settings
        self._orig = {
            "SMTP_HOST": s.SMTP_HOST,
            "SMTP_PORT": s.SMTP_PORT,
            "SMTP_USER": s.SMTP_USER,
            "SMTP_PASSWORD": s.SMTP_PASSWORD,
            "SMTP_USE_SSL": s.SMTP_USE_SSL,
            "SMTP_FROM_NAME": s.SMTP_FROM_NAME,
            "OTP_DEV_ALLOW": s.OTP_DEV_ALLOW,
            "OTP_MASTER_CODE": s.OTP_MASTER_CODE,
            "DEBUG": s.DEBUG,
        }
        s.SMTP_HOST = ""
        s.SMTP_PORT = 465
        s.SMTP_USER = ""
        s.SMTP_PASSWORD = ""
        s.SMTP_USE_SSL = True
        s.SMTP_FROM_NAME = "EasySpeak"
        s.OTP_DEV_ALLOW = False
        s.OTP_MASTER_CODE = ""
        s.DEBUG = True

    def tearDown(self):
        s = email_auth.settings
        for key, value in self._orig.items():
            setattr(s, key, value)
        self.db.close()

    def _send(self, email: str = EMAIL):
        return self.client.post("/api/v1/auth/email/send", json={"email": email})

    def _login(self, email: str = EMAIL, code: Optional[str] = None):
        if code is None:
            code = self._send(email).json()["dev_code"]
        return self.client.post("/api/v1/auth/email/login", json={"email": email, "code": code})

    def test_send_rejects_invalid_email(self):
        for bad in ("", "not-an-email", "foo@", "@163.com", "foo@bar"):
            resp = self._send(bad)
            self.assertEqual(resp.status_code, 400, bad)
            self.assertIn("邮箱", resp.json()["detail"])

    def test_dev_fallback_returns_six_digit_code_and_cooldown_enforced(self):
        first = self._send()
        self.assertEqual(first.status_code, 200)
        data = first.json()
        self.assertTrue(data["ok"])
        self.assertFalse(data["registered"])
        self.assertRegex(data["dev_code"], r"^\d{6}$")

        # 60 秒内重发拒绝
        second = self._send()
        self.assertEqual(second.status_code, 429)
        self.assertIn("60 秒", second.json()["detail"])

    def test_wrong_code_five_attempts_invalidates_otp(self):
        code = self._send().json()["dev_code"]
        for _ in range(5):
            bad = self._login(code="000000")
            self.assertEqual(bad.status_code, 401)
        # 连续 5 次输错后原 OTP 作废
        replay_real = self._login(code=code)
        self.assertEqual(replay_real.status_code, 401)
        self.assertEqual(self.db.query(EmailOtp).count(), 0)

    def test_login_registers_user_onboarding_and_rejects_replay(self):
        code = self._send().json()["dev_code"]
        resp = self._login(code=code)
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertTrue(body["openid"].startswith("email:"))
        self.assertEqual(body["email"], NORM_EMAIL)
        self.assertTrue(body["is_new_user"])
        self.assertTrue(body["needs_onboarding"])
        self.assertEqual(body["difficulty_preference"], "intermediate")

        # 一次性：重放拒绝
        replay = self._login(code=code)
        self.assertEqual(replay.status_code, 401)

        # /auth/me 返回脱敏邮箱 + 难度偏好 + 引导状态
        headers = {"Authorization": f"Bearer {body['token']}"}
        me = self.client.get("/api/v1/auth/me", headers=headers)
        self.assertEqual(me.status_code, 200)
        me_data = me.json()
        self.assertEqual(me_data["account_type"], "email")
        self.assertTrue(me_data["email"].endswith("@163.com"))
        self.assertIn("***", me_data["email"])
        self.assertEqual(me_data["difficulty_preference"], "intermediate")
        self.assertEqual(me_data["cefr_level"], "B1-B2")
        self.assertTrue(me_data["needs_onboarding"])

        # 完成引导后老用户再次登录 needs_onboarding=False
        pref = self.client.put(
            "/api/v1/user/preferences",
            headers=headers,
            json={"difficulty_preference": "advanced"},
        )
        self.assertEqual(pref.status_code, 200)
        self.db.query(EmailOtp).delete()
        self.db.commit()
        again = self._login()
        self.assertEqual(again.status_code, 200)
        again_data = again.json()
        self.assertFalse(again_data["is_new_user"])
        self.assertFalse(again_data["needs_onboarding"])
        self.assertEqual(again_data["difficulty_preference"], "advanced")

    def test_smtp_163_auto_infer_and_cleanup_on_failure(self):
        s = email_auth.settings
        s.SMTP_HOST = ""
        s.SMTP_USER = "sender@163.com"
        s.SMTP_PASSWORD = "app-secret-password"
        s.SMTP_PORT = 465
        s.SMTP_USE_SSL = True

        mock_server = MagicMock()
        mock_server.__enter__.return_value = mock_server
        mock_server.send_message.return_value = {}

        with patch.object(smtplib, "SMTP_SSL", return_value=mock_server) as smtp_cls:
            resp = self._send("user@qq.com")

        self.assertEqual(resp.status_code, 200, resp.text)
        self.assertIsNone(resp.json()["dev_code"])
        smtp_cls.assert_called_once_with("smtp.163.com", 465, timeout=12)
        mock_server.login.assert_called_once_with("sender@163.com", "app-secret-password")
        mock_server.send_message.assert_called_once()
        self.assertEqual(self.db.query(EmailOtp).count(), 1)

        # 发送失败时回滚/删除已存 OTP，允许立即重试
        with patch.object(smtplib, "SMTP_SSL", side_effect=smtplib.SMTPException("auth failed")):
            fail = self._send("other@163.com")
        self.assertEqual(fail.status_code, 503)
        self.assertIsNone(
            self.db.query(EmailOtp).filter(EmailOtp.email == "other@163.com").first()
        )

    def test_master_code_requires_existing_registered_email(self):
        email_auth.settings.OTP_MASTER_CODE = "888888"
        unregistered = self._login(code="888888")
        self.assertEqual(unregistered.status_code, 403)
        self.assertIn("还没注册", unregistered.json()["detail"])

        # 先正常注册
        self._login()
        ok = self._login(code="888888")
        self.assertEqual(ok.status_code, 200)
        self.assertFalse(ok.json()["is_new_user"])


if __name__ == "__main__":
    unittest.main()

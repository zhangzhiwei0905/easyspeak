"""Tests for the phone SMS login/register endpoints (local dev-fallback channel).

The Aliyun channel is force-disabled per-test (empty ALIYUN_PNS_* + DEBUG=true)
so the local OTP fallback issues codes; dev_code rides back in the send response
exactly as it does in local development.
"""
import sys
import unittest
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
from app.models.user import User
from app.routers import sms_auth
from app.routers.auth import create_token
from app.utils import aliyun_sms
from app.utils import ratelimit

PHONE = "13800001234"


class SmsAuthApiTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        Base.metadata.create_all(cls.engine)
        cls.TestingSession = sessionmaker(bind=cls.engine)

        app = FastAPI()
        app.include_router(sms_auth.router, prefix="/api/v1/auth")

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
        self.db.query(User).filter(User.openid == f"sms:{PHONE}").delete()
        self.db.commit()

        # 隔离通道配置与频控/OTP 存储：强制走本地回退
        self._orig = {
            "key_id": sms_auth.settings.ALIYUN_PNS_KEY_ID,
            "key_secret": sms_auth.settings.ALIYUN_PNS_KEY_SECRET,
            "sign_name": sms_auth.settings.ALIYUN_PNS_SIGN_NAME,
            "master": sms_auth.settings.OTP_MASTER_CODE,
            "review_phone": sms_auth.settings.REVIEW_TEST_PHONE,
            "review_code": sms_auth.settings.REVIEW_TEST_CODE,
            "debug": sms_auth.settings.DEBUG,
            "dev_allow": sms_auth.settings.OTP_DEV_ALLOW,
        }
        sms_auth.settings.ALIYUN_PNS_KEY_ID = ""
        sms_auth.settings.ALIYUN_PNS_KEY_SECRET = ""
        sms_auth.settings.ALIYUN_PNS_SIGN_NAME = ""
        sms_auth.settings.OTP_MASTER_CODE = ""
        sms_auth.settings.REVIEW_TEST_PHONE = ""
        sms_auth.settings.REVIEW_TEST_CODE = ""
        sms_auth.settings.DEBUG = True
        sms_auth.settings.OTP_DEV_ALLOW = False
        aliyun_sms._local_otp.clear()
        ratelimit._buckets.clear()

    def tearDown(self):
        s = sms_auth.settings
        s.ALIYUN_PNS_KEY_ID = self._orig["key_id"]
        s.ALIYUN_PNS_KEY_SECRET = self._orig["key_secret"]
        s.ALIYUN_PNS_SIGN_NAME = self._orig["sign_name"]
        s.OTP_MASTER_CODE = self._orig["master"]
        s.REVIEW_TEST_PHONE = self._orig["review_phone"]
        s.REVIEW_TEST_CODE = self._orig["review_code"]
        s.DEBUG = self._orig["debug"]
        s.OTP_DEV_ALLOW = self._orig["dev_allow"]
        self.db.close()

    def _send(self, phone=PHONE):
        return self.client.post("/api/v1/auth/sms/send", json={"phone": phone})

    def _login(self, phone=PHONE, code=None):
        if code is None:
            code = self._send().json()["dev_code"]
        return self.client.post("/api/v1/auth/sms/login", json={"phone": phone, "code": code})

    def test_send_rejects_invalid_phone(self):
        for bad in ("12345", "23800001234", "1380000123x", ""):
            resp = self._send(bad)
            self.assertEqual(resp.status_code, 400, bad)
            self.assertIn("手机号", resp.json()["detail"])

    def test_send_returns_dev_code_and_registered_flag(self):
        resp = self._send()
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertTrue(data["ok"])
        self.assertFalse(data["registered"])
        self.assertTrue(data["dev_code"], "dev fallback must return the code")

        # 注册后再次发码，registered 翻转为 True（清 OTP 存储模拟 60s 窗口已过）
        self.assertEqual(self._login(code=data["dev_code"]).status_code, 200)
        aliyun_sms._local_otp.clear()
        resp = self._send()
        self.assertEqual(resp.status_code, 200)
        self.assertTrue(resp.json()["registered"])

    def test_send_local_resend_window(self):
        self.assertEqual(self._send().status_code, 200)
        resp = self._send()
        self.assertEqual(resp.status_code, 503)
        self.assertIn("60 秒", resp.json()["detail"])

    def test_login_wrong_code_rejected(self):
        self._send()  # 占住 60s 重发窗口，但拿到的码故意不用
        resp = self._login(code="000000")
        self.assertEqual(resp.status_code, 401)
        self.assertIn("验证码", resp.json()["detail"])

    def test_login_registers_new_user_and_issues_token(self):
        resp = self._login()
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertEqual(data["openid"], f"sms:{PHONE}")
        self.assertEqual(data["phone"], PHONE)
        self.assertTrue(data["is_new_user"])
        self.assertEqual(create_token(f"sms:{PHONE}"), data["token"])
        self.assertIsNotNone(
            self.db.query(User).filter(User.openid == f"sms:{PHONE}").first()
        )

    def test_login_replay_rejected_after_use(self):
        code = self._send().json()["dev_code"]
        self.assertEqual(self._login(code=code).status_code, 200)
        # 一次性：用过的码重放 → 401
        resp = self._login(code=code)
        self.assertEqual(resp.status_code, 401)

    def test_master_code_only_logs_in_registered_users(self):
        sms_auth.settings.OTP_MASTER_CODE = "888888"

        resp = self._login(code="888888")
        self.assertEqual(resp.status_code, 403)
        self.assertIn("还没注册", resp.json()["detail"])

        # 注册后万能码可登录
        self._login()
        resp = self._login(code="888888")
        self.assertEqual(resp.status_code, 200)
        self.assertFalse(resp.json()["is_new_user"])

    def test_review_test_account_scoped_to_single_phone(self):
        review_phone = "13900002026"
        review_code = "849261"
        self.db.query(User).filter(User.openid == f"sms:{review_phone}").delete()
        self.db.commit()

        sms_auth.settings.REVIEW_TEST_PHONE = review_phone
        sms_auth.settings.REVIEW_TEST_CODE = review_code

        # 点击获取验证码对审核测试号直接放行且不泄漏 dev_code
        send_resp = self._send(phone=review_phone)
        self.assertEqual(send_resp.status_code, 200)
        self.assertTrue(send_resp.json()["ok"])
        self.assertIsNone(send_resp.json()["dev_code"])

        # 正确固定码可重复登录
        login_resp = self._login(phone=review_phone, code=review_code)
        self.assertEqual(login_resp.status_code, 200)
        self.assertEqual(login_resp.json()["openid"], f"sms:{review_phone}")
        again = self._login(phone=review_phone, code=review_code)
        self.assertEqual(again.status_code, 200)
        self.assertFalse(again.json()["is_new_user"])

        # 错误验证码仍拒绝
        bad_code = self._login(phone=review_phone, code="000000")
        self.assertEqual(bad_code.status_code, 401)

        # 绝不能用审核固定码登录其他已注册用户
        self._login(phone=PHONE)
        other_user = self._login(phone=PHONE, code=review_code)
        self.assertEqual(other_user.status_code, 401)

    def test_ip_send_rate_limit(self):
        ratelimit._buckets.clear()
        last = None
        for i in range(11):
            last = self._send(phone=f"139{i:08d}")
        self.assertEqual(last.status_code, 429)


if __name__ == "__main__":
    unittest.main()

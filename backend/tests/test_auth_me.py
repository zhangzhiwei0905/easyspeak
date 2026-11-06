"""Tests for GET /auth/me — web 启动时的登录态探针（openid 打码）。"""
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
from app.routers import auth
from app.routers.auth import create_token, mask_openid


class AuthMeTest(unittest.TestCase):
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
        app.include_router(auth.router, prefix="/api/v1/auth")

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
        self.db.query(User).delete()
        self.db.commit()

    def tearDown(self):
        self.db.close()

    def _create_user(self, openid: str) -> str:
        self.db.add(User(openid=openid))
        self.db.commit()
        return create_token(openid)

    def test_me_returns_masked_phone_openid(self):
        token = self._create_user("sms:18123458678")
        resp = self.client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {token}"})
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertTrue(body["authenticated"])
        self.assertEqual(body["openid"], "sms:181****8678")
        self.assertNotIn("18123458678", str(body))

    def test_me_keeps_non_phone_openid_as_is(self):
        token = self._create_user("web_owner")
        resp = self.client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {token}"})
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()["openid"], "web_owner")

    def test_me_rejects_expired_token(self):
        token = self._create_user("sms:18123458678")
        # 篡改签名 → 校验失败等价于过期/作废
        resp = self.client.get(
            "/api/v1/auth/me",
            headers={"Authorization": f"Bearer {token[:-4]}{token[-4:][::-1]}"},
        )
        self.assertEqual(resp.status_code, 401)

    def test_me_rejects_missing_user(self):
        token = create_token("sms:13900000000")  # 未建用户的 token
        resp = self.client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {token}"})
        self.assertEqual(resp.status_code, 401)

    def test_mask_openid_short_sms_prefix_left_untouched(self):
        # 少于 12 字符的 sms: 前缀不足以打码，原样返回
        self.assertEqual(mask_openid("sms:12345"), "sms:12345")


if __name__ == "__main__":
    unittest.main()

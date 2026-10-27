"""Tests for the web/PWA access-code login endpoint."""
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
from app.routers.auth import create_token


class WebLoginApiTest(unittest.TestCase):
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
        self.db.query(User).filter(User.openid == "web_owner").delete()
        self.db.commit()
        self._orig_code = auth.settings.WEB_ACCESS_CODE
        self._orig_openid = auth.settings.WEB_USER_OPENID
        auth.settings.WEB_ACCESS_CODE = "secret-code"
        auth.settings.WEB_USER_OPENID = "web_owner"

    def tearDown(self):
        auth.settings.WEB_ACCESS_CODE = self._orig_code
        auth.settings.WEB_USER_OPENID = self._orig_openid
        self.db.close()

    def test_web_login_disabled_returns_404(self):
        auth.settings.WEB_ACCESS_CODE = ""
        resp = self.client.post(
            "/api/v1/auth/web-login", json={"access_code": "secret-code"}
        )
        self.assertEqual(resp.status_code, 404)

    def test_web_login_wrong_code_returns_401(self):
        resp = self.client.post(
            "/api/v1/auth/web-login", json={"access_code": "wrong"}
        )
        self.assertEqual(resp.status_code, 401)
        self.assertIn("访问码", resp.json()["detail"])

    def test_web_login_correct_creates_user_and_token(self):
        resp = self.client.post(
            "/api/v1/auth/web-login", json={"access_code": "secret-code"}
        )
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertEqual(data["openid"], "web_owner")
        self.assertTrue(data["is_new_user"])
        # Token decodable and bound to the web user
        self.assertEqual(create_token("web_owner"), data["token"])
        user = self.db.query(User).filter(User.openid == "web_owner").first()
        self.assertIsNotNone(user)

    def test_web_login_reuses_existing_user(self):
        self.client.post("/api/v1/auth/web-login", json={"access_code": "secret-code"})
        resp = self.client.post(
            "/api/v1/auth/web-login", json={"access_code": "secret-code"}
        )
        self.assertEqual(resp.status_code, 200)
        self.assertFalse(resp.json()["is_new_user"])
        count = (
            self.db.query(User).filter(User.openid == "web_owner").count()
        )
        self.assertEqual(count, 1)


if __name__ == "__main__":
    unittest.main()

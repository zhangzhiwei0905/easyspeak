"""Tests for admin newly registered user count badge and mark-seen watermark."""
from datetime import datetime, timedelta, timezone
import unittest

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base, get_db
from app.models import (  # noqa: F401
    AppSetting, LearnSession, QuizRecord, ReviewLog, User, UserAchievement,
    UserProgress, UserQuota,
)
from app.routers import admin


class AdminNewUsersTests(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        Base.metadata.create_all(bind=self.engine)
        self.Session = sessionmaker(bind=self.engine)
        self.app = FastAPI()
        self.app.include_router(admin.router, prefix="/api/v1/admin")

        def override_db():
            db = self.Session()
            try:
                yield db
            finally:
                db.close()

        self.app.dependency_overrides[get_db] = override_db
        self.app.dependency_overrides[admin.verify_admin] = lambda: "admin"
        self.client = TestClient(self.app)

    def tearDown(self):
        self.engine.dispose()

    def _add_user(self, openid: str, created_at: datetime):
        with self.Session() as db:
            db.add(User(openid=openid, nickname="", created_at=created_at.replace(tzinfo=None)))
            db.commit()

    def test_tracks_new_users_across_mark_seen_and_subsequent_signups(self):
        now = datetime.now(timezone.utc)
        self._add_user("sms:13800000001", now - timedelta(days=3))
        self._add_user("sms:13800000002", now - timedelta(minutes=5))

        # Before first admin visit, defaults to Shanghai today 00:00 so today's signup counts as new
        summary = self.client.get("/api/v1/admin/users/new-summary")
        self.assertEqual(summary.status_code, 200)
        self.assertEqual(summary.json()["total"], 2)
        self.assertEqual(summary.json()["new_count"], 1)
        self.assertEqual(summary.json()["today_count"], 1)
        self.assertIsNone(summary.json()["last_seen_at"])

        listed = self.client.get("/api/v1/admin/users")
        self.assertEqual(listed.status_code, 200)
        body = listed.json()
        self.assertEqual(body["new_count"], 1)
        self.assertEqual(body["today_count"], 1)
        by_id = {u["user_id"]: u for u in body["items"]}
        self.assertFalse(by_id["sms:13800000001"]["is_new"])
        self.assertTrue(by_id["sms:13800000002"]["is_new"])

        # Mark seen clears unread new_count
        marked = self.client.post("/api/v1/admin/users/mark-seen")
        self.assertEqual(marked.status_code, 200)
        self.assertEqual(marked.json()["new_count"], 0)
        self.assertIsNotNone(marked.json()["last_seen_at"])

        after_seen = self.client.get("/api/v1/admin/users/new-summary").json()
        self.assertEqual(after_seen["new_count"], 0)
        self.assertEqual(after_seen["today_count"], 1)

        # A brand-new signup after mark-seen increments new_count back to 1
        self._add_user("sms:13800000003", datetime.now(timezone.utc) + timedelta(seconds=2))
        summary2 = self.client.get("/api/v1/admin/users/new-summary").json()
        self.assertEqual(summary2["total"], 3)
        self.assertEqual(summary2["new_count"], 1)
        self.assertEqual(summary2["today_count"], 2)

        listed2 = self.client.get("/api/v1/admin/users").json()
        by_id2 = {u["user_id"]: u for u in listed2["items"]}
        self.assertFalse(by_id2["sms:13800000001"]["is_new"])
        self.assertFalse(by_id2["sms:13800000002"]["is_new"])
        self.assertTrue(by_id2["sms:13800000003"]["is_new"])


if __name__ == "__main__":
    unittest.main()

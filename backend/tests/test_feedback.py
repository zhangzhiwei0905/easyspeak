"""Tests for user feedback submission and admin acceptance (+10 min quota)."""
import os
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

os.environ.setdefault("DATABASE_URL", "sqlite://")

import app.models  # noqa: F401,E402
from app.database import Base, get_db  # noqa: E402
from app.models.quota import QuotaTransaction, UserQuota  # noqa: E402
from app.models.user import User  # noqa: E402
from app.routers import auth, feedback  # noqa: E402
from app.utils.ratelimit import _buckets  # noqa: E402

ADMIN_HEADERS = {"X-API-Key": "change-me-in-production"}


class FeedbackApiTest(unittest.TestCase):
    def setUp(self):
        _buckets.clear()
        self.engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        self.SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=self.engine)
        Base.metadata.create_all(bind=self.engine)

        self.current_openid = "sms:13800138000"
        with self.SessionLocal() as db:
            db.add(User(openid=self.current_openid))
            db.commit()

        app = FastAPI()
        app.include_router(feedback.router, prefix="/api/v1/feedback")
        app.include_router(feedback.admin_router, prefix="/api/v1/admin")

        def override_get_db():
            db = self.SessionLocal()
            try:
                yield db
            finally:
                db.close()

        def override_current_user():
            with self.SessionLocal() as db:
                return db.query(User).filter(User.openid == self.current_openid).one()

        app.dependency_overrides[get_db] = override_get_db
        app.dependency_overrides[auth.get_current_user] = override_current_user
        self.client = TestClient(app)

    def tearDown(self):
        self.engine.dispose()

    def test_submit_validate_and_list_my_feedback(self):
        too_short = self.client.post("/api/v1/feedback", json={"content": "太短"})
        self.assertEqual(too_short.status_code, 422)

        created = self.client.post(
            "/api/v1/feedback",
            json={"content": "希望口语练习支持离线收藏常用例句"},
        )
        self.assertEqual(created.status_code, 201)
        body = created.json()
        self.assertEqual(body["status"], "pending")
        self.assertEqual(body["reward_seconds"], 0)
        self.assertEqual(body["content"], "希望口语练习支持离线收藏常用例句")

        mine = self.client.get("/api/v1/feedback/mine")
        self.assertEqual(mine.status_code, 200)
        data = mine.json()
        self.assertEqual(data["reward_minutes"], 10)
        self.assertEqual(len(data["items"]), 1)
        self.assertEqual(data["items"][0]["id"], body["id"])

    def test_admin_accept_grants_ten_minutes_once(self):
        created = self.client.post(
            "/api/v1/feedback",
            json={"content": "首页打卡卡片建议增加点击查看规则"},
        ).json()
        fid = created["id"]

        unauth = self.client.get("/api/v1/admin/feedback")
        self.assertEqual(unauth.status_code, 422)
        wrong_key = self.client.get("/api/v1/admin/feedback", headers={"X-API-Key": "wrong"})
        self.assertEqual(wrong_key.status_code, 403)

        listed = self.client.get("/api/v1/admin/feedback?status=pending", headers=ADMIN_HEADERS)
        self.assertEqual(listed.status_code, 200)
        self.assertEqual(listed.json()["pending_count"], 1)
        self.assertEqual(listed.json()["items"][0]["phone"], "13800138000")

        accepted = self.client.post(
            f"/api/v1/admin/feedback/{fid}/accept",
            json={"note": "好建议，已采纳！"},
            headers=ADMIN_HEADERS,
        )
        self.assertEqual(accepted.status_code, 200)
        res = accepted.json()
        self.assertEqual(res["added_seconds"], 600)
        self.assertEqual(res["item"]["status"], "accepted")
        self.assertEqual(res["item"]["reward_seconds"], 600)
        self.assertEqual(res["item"]["admin_note"], "好建议，已采纳！")

        # Verify UserQuota + QuotaTransaction
        with self.SessionLocal() as db:
            quota = db.query(UserQuota).filter_by(openid=self.current_openid).one()
            self.assertEqual(quota.balance_seconds, res["balance_seconds"])
            txs = db.query(QuotaTransaction).filter_by(openid=self.current_openid, kind="feedback").all()
            self.assertEqual(len(txs), 1)
            self.assertEqual(txs[0].amount_seconds, 600)

        # Duplicate accept must fail with 409 and never double-credit
        second = self.client.post(f"/api/v1/admin/feedback/{fid}/accept", headers=ADMIN_HEADERS)
        self.assertEqual(second.status_code, 409)
        with self.SessionLocal() as db:
            txs = db.query(QuotaTransaction).filter_by(openid=self.current_openid, kind="feedback").all()
            self.assertEqual(len(txs), 1)

    def test_admin_reject_does_not_grant_quota_and_blocks_accept(self):
        created = self.client.post(
            "/api/v1/feedback",
            json={"content": "这是一条暂不采纳的测试反馈意见"},
        ).json()
        fid = created["id"]

        rejected = self.client.post(
            f"/api/v1/admin/feedback/{fid}/reject",
            json={"note": "当前版本暂不调整"},
            headers=ADMIN_HEADERS,
        )
        self.assertEqual(rejected.status_code, 200)
        self.assertEqual(rejected.json()["item"]["status"], "rejected")
        self.assertEqual(rejected.json()["item"]["reward_seconds"], 0)

        with self.SessionLocal() as db:
            txs = db.query(QuotaTransaction).filter_by(openid=self.current_openid, kind="feedback").all()
            self.assertEqual(len(txs), 0)

        cannot_accept = self.client.post(f"/api/v1/admin/feedback/{fid}/accept", headers=ADMIN_HEADERS)
        self.assertEqual(cannot_accept.status_code, 409)


if __name__ == "__main__":
    unittest.main()

"""Tests for user feedback submission and admin acceptance (+10 min quota)."""
import io
import os
import sys
import tempfile
import unittest
from pathlib import Path

from fastapi import FastAPI
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

os.environ.setdefault("DATABASE_URL", "sqlite://")

import app.models  # noqa: F401,E402
from app.database import Base, get_db  # noqa: E402
from app.config import get_settings  # noqa: E402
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

    def test_feedback_image_upload_multiturn_dialogue_unread_and_custom_reward(self):
        # 1. Create a real tiny PNG in memory and test local storage in temp dir
        buf = io.BytesIO()
        Image.new("RGB", (24, 24), (200, 90, 50)).save(buf, format="PNG")
        png_bytes = buf.getvalue()

        with tempfile.TemporaryDirectory() as tmpdir:
            settings = get_settings()
            old_dir = settings.DAILY_IMAGE_DIR
            settings.DAILY_IMAGE_DIR = tmpdir
            try:
                bad_img = self.client.post(
                    "/api/v1/feedback/images",
                    files={"file": ("not_img.txt", b"hello world", "text/plain")},
                )
                self.assertEqual(bad_img.status_code, 422)

                up = self.client.post(
                    "/api/v1/feedback/images",
                    files={"file": ("shot.png", png_bytes, "image/png")},
                )
                self.assertEqual(up.status_code, 201)
                up_data = up.json()
                self.assertRegex(up_data["filename"], r"^fb_[a-f0-9]{32}\.webp$")

                # Fetch served image & verify path-traversal blocked
                img_resp = self.client.get(up_data["url"])
                self.assertEqual(img_resp.status_code, 200)
                self.assertEqual(img_resp.headers["content-type"], "image/webp")
                bad_fetch = self.client.get("/api/v1/feedback/images/../../etc/passwd")
                self.assertIn(bad_fetch.status_code, (404,))

                # Image-only initial feedback works
                created = self.client.post(
                    "/api/v1/feedback",
                    json={"content": "", "image_paths": [up_data["filename"]]},
                )
                self.assertEqual(created.status_code, 201)
                fid = created.json()["id"]
                self.assertEqual(created.json()["image_urls"], [up_data["url"]])
                self.assertEqual(created.json()["admin_unread_count"], 1)

                # Initially user unread is 0
                unread0 = self.client.get("/api/v1/feedback/unread").json()
                self.assertEqual(unread0["unread_count"], 0)

                # Admin replies in dialogue (thread stays pending)
                admin_img = self.client.post(
                    "/api/v1/admin/feedback/images",
                    files={"file": ("reply.png", png_bytes, "image/png")},
                    headers=ADMIN_HEADERS,
                )
                self.assertEqual(admin_img.status_code, 201)

                reply1 = self.client.post(
                    f"/api/v1/admin/feedback/{fid}/messages",
                    json={
                        "content": "感谢截图，能确认下是在 iOS 还是浏览器复现的吗？",
                        "image_paths": [admin_img.json()["filename"]],
                    },
                    headers=ADMIN_HEADERS,
                )
                self.assertEqual(reply1.status_code, 201)
                r1_data = reply1.json()
                self.assertEqual(r1_data["status"], "pending")
                self.assertEqual(r1_data["user_unread_count"], 1)
                self.assertEqual(r1_data["admin_unread_count"], 0)
                self.assertEqual(len(r1_data["messages"]), 1)

                # User opens app -> unread notification shows reply
                unread1 = self.client.get("/api/v1/feedback/unread").json()
                self.assertEqual(unread1["unread_count"], 1)
                self.assertEqual(unread1["latest_feedback_id"], fid)
                self.assertIn("iOS", unread1["latest_preview"])

                # User marks read -> unread clears
                marked = self.client.post(f"/api/v1/feedback/{fid}/read")
                self.assertEqual(marked.status_code, 200)
                self.assertEqual(marked.json()["unread_count"], 0)

                # User sends follow-up reply
                follow = self.client.post(
                    f"/api/v1/feedback/{fid}/messages",
                    json={"content": "是在 Safari 浏览器里点弹窗复现的"},
                )
                self.assertEqual(follow.status_code, 201)
                self.assertEqual(follow.json()["admin_unread_count"], 1)
                self.assertEqual(len(follow.json()["messages"]), 2)

                # Admin accepts with custom 15 minutes
                accepted = self.client.post(
                    f"/api/v1/admin/feedback/{fid}/accept",
                    json={"note": "已定位修复，额外赠送 15 分钟！", "reward_minutes": 15},
                    headers=ADMIN_HEADERS,
                )
                self.assertEqual(accepted.status_code, 200)
                acc = accepted.json()
                self.assertEqual(acc["added_seconds"], 900)
                self.assertEqual(acc["item"]["reward_seconds"], 900)
                self.assertEqual(acc["item"]["user_unread_count"], 1)
                self.assertEqual(len(acc["item"]["messages"]), 3)

                # Further user reply after thread closes returns 409
                closed_reply = self.client.post(
                    f"/api/v1/feedback/{fid}/messages",
                    json={"content": "再补充一条"},
                )
                self.assertEqual(closed_reply.status_code, 409)
            finally:
                settings.DAILY_IMAGE_DIR = old_dir

    def test_admin_feedback_summary_tracks_pending_and_unread_counts(self):
        self.assertEqual(
            self.client.get("/api/v1/admin/feedback/summary", headers={"X-API-Key": "wrong"}).status_code,
            403,
        )
        res0 = self.client.get("/api/v1/admin/feedback/summary", headers=ADMIN_HEADERS)
        self.assertEqual(res0.status_code, 200)
        self.assertIn("no-store", res0.headers.get("cache-control", ""))
        self.assertEqual(res0.json(), {"pending_count": 0, "unread_admin_count": 0})

        f1 = self.client.post("/api/v1/feedback", json={"content": "第一条待处理意见反馈"}).json()["id"]
        f2 = self.client.post("/api/v1/feedback", json={"content": "第二条待处理意见反馈"}).json()["id"]
        res1 = self.client.get("/api/v1/admin/feedback/summary", headers=ADMIN_HEADERS).json()
        self.assertEqual(res1, {"pending_count": 2, "unread_admin_count": 2})

        # Admin replies to f1 -> unread drops to 1 while both remain pending
        self.client.post(
            f"/api/v1/admin/feedback/{f1}/messages",
            json={"content": "我们已收到，正在跟进"},
            headers=ADMIN_HEADERS,
        )
        res2 = self.client.get("/api/v1/admin/feedback/summary", headers=ADMIN_HEADERS).json()
        self.assertEqual(res2, {"pending_count": 2, "unread_admin_count": 1})

        # User sends a follow-up on f1 -> unread returns to 2
        self.client.post(
            f"/api/v1/feedback/{f1}/messages",
            json={"content": "补充一下是在 iOS 复现的"},
        )
        res3 = self.client.get("/api/v1/admin/feedback/summary", headers=ADMIN_HEADERS).json()
        self.assertEqual(res3, {"pending_count": 2, "unread_admin_count": 2})

        # Accept f1 and reject f2 -> both counts return to 0
        self.client.post(f"/api/v1/admin/feedback/{f1}/accept", json={}, headers=ADMIN_HEADERS)
        self.client.post(f"/api/v1/admin/feedback/{f2}/reject", json={}, headers=ADMIN_HEADERS)
        res4 = self.client.get("/api/v1/admin/feedback/summary", headers=ADMIN_HEADERS).json()
        self.assertEqual(res4, {"pending_count": 0, "unread_admin_count": 0})


if __name__ == "__main__":
    unittest.main()

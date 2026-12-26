"""对话额度系统测试：懒发放 / 402 预检 / 结算三分支 / 幂等 / 兑换 / 限频 / 管理端。

全部 mock ElevenLabs（app.utils.quota.fetch_conversation_detail / conversation._request_conversation_token），
不产生真实外呼与扣费。fixture 风格对齐 test_conversation.py / test_admin_users.py。
"""
import re
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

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
from app.models.app_setting import AppSetting
from app.models.quota import ConversationSession, QuotaTransaction, RedeemCode, UserQuota
from app.models.user import User
from app.routers import admin, conversation
from app.routers import quota as quota_router
from app.routers.auth import get_current_user
from app.utils import quota as quota_utils
from app.utils import ratelimit

ADMIN_KEY = {"X-API-Key": "change-me-in-production"}
OPENID = "quota-user"


class QuotaTestBase(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine(
            "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
        )
        self.SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=self.engine)
        Base.metadata.create_all(bind=self.engine)
        ratelimit._buckets.clear()

        self.current_openid = OPENID
        db = self.SessionLocal()
        db.add(User(openid=OPENID))
        db.add(User(openid="other-user"))
        db.commit()
        db.close()

        app = FastAPI()
        app.include_router(conversation.router, prefix="/api/v1/conversation")
        app.include_router(quota_router.router, prefix="/api/v1/quota")
        app.include_router(admin.router, prefix="/api/v1/admin")

        def override_get_db():
            db = self.SessionLocal()
            try:
                yield db
            finally:
                db.close()

        app.dependency_overrides[get_db] = override_get_db
        app.dependency_overrides[get_current_user] = lambda: User(openid=self.current_openid)
        self.app = app
        self.client = TestClient(app)

        # 额度服务与对话路由读到的 settings（不依赖真实 .env）
        patch.object(
            quota_utils, "get_settings",
            return_value=SimpleNamespace(CONVERSATION_GIFT_MINUTES=15),
        ).start()
        patch.object(
            conversation, "get_settings",
            return_value=SimpleNamespace(
                ELEVENLABS_API_KEY="secret-key",
                ELEVENLABS_AGENT_ID="agent-123",
                ELEVENLABS_API_BASE="https://api.elevenlabs.io",
                CONVERSATION_MIN_START_SECONDS=60,
            ),
        ).start()
        self.addCleanup(patch.stopall)

    # ---- 工具方法 ----

    def _seed_session(self, conversation_id, status="pending", openid=OPENID):
        db = self.SessionLocal()
        db.add(ConversationSession(openid=openid, conversation_id=conversation_id, status=status))
        db.commit()
        db.close()

    def _set_balance(self, balance, openid=OPENID):
        """先懒发放建行，再直接改余额（模拟已消耗状态）。"""
        self.client.get("/api/v1/quota/me")
        db = self.SessionLocal()
        quota = db.query(UserQuota).filter_by(openid=openid).first()
        quota.balance_seconds = balance
        db.commit()
        db.close()

    def _transactions(self, openid=OPENID, kind=None, conversation_id=None):
        db = self.SessionLocal()
        query = db.query(QuotaTransaction).filter(QuotaTransaction.openid == openid)
        if kind:
            query = query.filter(QuotaTransaction.kind == kind)
        if conversation_id:
            query = query.filter(QuotaTransaction.conversation_id == conversation_id)
        rows = query.order_by(QuotaTransaction.id).all()
        result = [
            {
                "kind": t.kind, "amount_seconds": t.amount_seconds,
                "balance_after": t.balance_after, "conversation_id": t.conversation_id,
                "verified": t.verified, "note": t.note,
            }
            for t in rows
        ]
        db.close()
        return result

    def _get_session_row(self, conversation_id):
        db = self.SessionLocal()
        row = db.query(ConversationSession).filter_by(conversation_id=conversation_id).first()
        snapshot = row and {
            "status": row.status,
            "client_duration_seconds": row.client_duration_seconds,
            "server_duration_seconds": row.server_duration_seconds,
            "credits_cost": row.credits_cost,
            "cost_fiat": row.cost_fiat,
            "settled_at": row.settled_at,
        }
        db.close()
        return snapshot

    def _settle(self, conversation_id, client_duration=None, detail=...):
        """POST session-end，detail=... 表示不重新指定 fetch mock（由调用方 patch）。"""
        payload = {"conversation_id": conversation_id}
        if client_duration is not None:
            payload["client_duration_seconds"] = client_duration
        return self.client.post("/api/v1/conversation/session-end", json=payload)


class QuotaGrantTest(QuotaTestBase):
    def test_lazy_grant_is_idempotent(self):
        first = self.client.get("/api/v1/quota/me")
        second = self.client.get("/api/v1/quota/me")

        for resp in (first, second):
            self.assertEqual(resp.status_code, 200)
            body = resp.json()
            self.assertEqual(body["balance_seconds"], 900)
            self.assertEqual(body["gifted_seconds"], 900)
            self.assertEqual(body["consumed_seconds"], 0)
            self.assertEqual(body["gift_minutes"], 15)

        grants = self._transactions(kind="grant")
        self.assertEqual(len(grants), 1)
        self.assertEqual(grants[0]["amount_seconds"], 900)
        self.assertEqual(grants[0]["balance_after"], 900)
        # 流水随 /me 返回（最近 10 条）
        self.assertEqual(len(second.json()["transactions"]), 1)
        self.assertEqual(second.json()["transactions"][0]["kind"], "grant")

    def test_gift_minutes_db_setting_overrides_default(self):
        db = self.SessionLocal()
        db.add(AppSetting(key="conversation_gift_minutes", value="20"))
        db.commit()
        db.close()

        body = self.client.get("/api/v1/quota/me").json()
        self.assertEqual(body["balance_seconds"], 1200)
        self.assertEqual(body["gift_minutes"], 20)


class TokenPreflightTest(QuotaTestBase):
    def test_insufficient_balance_returns_402(self):
        self._set_balance(30)
        request_token = AsyncMock()
        with patch.object(conversation, "_request_conversation_token", request_token):
            resp = self.client.get("/api/v1/conversation/token")

        self.assertEqual(resp.status_code, 402)
        self.assertEqual(resp.headers["cache-control"], "no-store")
        self.assertEqual(resp.json()["detail"], {
            "message": "对话额度不足，请使用兑换码兑换后再试",
            "code": "quota_exhausted",
            "balance_seconds": 30,
        })
        request_token.assert_not_awaited()

    def test_token_includes_balance_and_dynamic_session_limit(self):
        self._set_balance(300)
        upstream = AsyncMock(return_value={"token": "t", "conversation_id": "conv-limit"})
        with patch.object(conversation, "_request_conversation_token", upstream):
            resp = self.client.get("/api/v1/conversation/token")

        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["balance_seconds"], 300)
        # 本次上限 = min(600, max(60, 余额))
        self.assertEqual(body["session_limit_seconds"], 300)

    def test_token_rate_limited_after_10_per_minute(self):
        calls = {"n": 0}

        async def fake_token(*args):
            calls["n"] += 1
            return {"token": "t", "conversation_id": f"conv-rl-{calls['n']}"}

        with patch.object(conversation, "_request_conversation_token", side_effect=fake_token):
            for i in range(10):
                self.assertEqual(self.client.get("/api/v1/conversation/token").status_code, 200)
                # End each admitted call before retrying; admission is now serialized per user.
                with patch("app.utils.quota.fetch_conversation_detail", AsyncMock(return_value=None)):
                    self.client.post("/api/v1/conversation/session-end", json={
                        "conversation_id": f"conv-rl-{i + 1}", "client_duration_seconds": 0})
            limited = self.client.get("/api/v1/conversation/token")

        self.assertEqual(limited.status_code, 429)
        self.assertEqual(limited.headers["cache-control"], "no-store")


class SettleSessionTest(QuotaTestBase):
    def test_server_verified_deduction(self):
        self.client.get("/api/v1/quota/me")  # 懒发放 900
        self._seed_session("conv-v1")
        detail = AsyncMock(return_value={
            "call_duration_secs": 120.4, "cost": 963, "cost_fiat": 0.0192,
        })
        with patch.object(quota_utils, "fetch_conversation_detail", detail):
            resp = self._settle("conv-v1", client_duration=300)

        self.assertEqual(resp.status_code, 200)
        # 权威时长取整扣减，客户端上报只作记录不作依据
        self.assertEqual(resp.json(), {
            "consumed_seconds": 120, "verified": True, "balance_seconds": 780,
        })
        txns = self._transactions(kind="consume", conversation_id="conv-v1")
        self.assertEqual(len(txns), 1)
        self.assertEqual(txns[0]["amount_seconds"], -120)
        self.assertEqual(txns[0]["balance_after"], 780)
        self.assertTrue(txns[0]["verified"])
        row = self._get_session_row("conv-v1")
        self.assertEqual(row["status"], "settled")
        self.assertEqual(row["server_duration_seconds"], 120)
        self.assertEqual(row["client_duration_seconds"], 300)
        self.assertEqual(row["credits_cost"], 963)
        self.assertAlmostEqual(row["cost_fiat"], 0.0192)
        self.assertIsNotNone(row["settled_at"])

    def test_server_unavailable_falls_back_to_client_unverified(self):
        self.client.get("/api/v1/quota/me")
        self._seed_session("conv-u1")
        with patch.object(quota_utils, "fetch_conversation_detail", AsyncMock(return_value=None)):
            resp = self._settle("conv-u1", client_duration=200)

        self.assertEqual(resp.json(), {
            "consumed_seconds": 200, "verified": False, "balance_seconds": 700,
        })
        txns = self._transactions(kind="consume", conversation_id="conv-u1")
        self.assertFalse(txns[0]["verified"])
        self.assertIn("暂扣", txns[0]["note"])
        self.assertEqual(self._get_session_row("conv-u1")["status"], "settled_unverified")

    def test_client_duration_clamped_to_660(self):
        self.client.get("/api/v1/quota/me")
        self._seed_session("conv-clamp")
        with patch.object(quota_utils, "fetch_conversation_detail", AsyncMock(return_value=None)):
            resp = self._settle("conv-clamp", client_duration=5000)

        self.assertEqual(resp.json()["consumed_seconds"], 660)
        self.assertEqual(resp.json()["balance_seconds"], 240)

    def test_no_server_no_client_keeps_pending(self):
        self.client.get("/api/v1/quota/me")
        self._seed_session("conv-p1")
        with patch.object(quota_utils, "fetch_conversation_detail", AsyncMock(return_value=None)):
            resp = self._settle("conv-p1")

        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json(), {
            "consumed_seconds": 0, "verified": False, "balance_seconds": 900,
        })
        self.assertEqual(self._get_session_row("conv-p1")["status"], "pending")
        self.assertEqual(self._transactions(kind="consume", conversation_id="conv-p1"), [])

    def test_deduction_clamped_to_zero_balance_with_note(self):
        self._set_balance(100)
        self._seed_session("conv-over")
        detail = AsyncMock(return_value={"call_duration_secs": 300})
        with patch.object(quota_utils, "fetch_conversation_detail", detail):
            resp = self._settle("conv-over", client_duration=300)

        self.assertEqual(resp.json()["consumed_seconds"], 100)
        self.assertEqual(resp.json()["balance_seconds"], 0)
        txn = self._transactions(kind="consume", conversation_id="conv-over")[0]
        self.assertEqual(txn["amount_seconds"], -100)
        self.assertIn("超出余额 200 秒未扣", txn["note"])

    def test_repeat_session_end_is_idempotent(self):
        self.client.get("/api/v1/quota/me")
        self._seed_session("conv-idem")
        detail = AsyncMock(return_value={"call_duration_secs": 120})
        with patch.object(quota_utils, "fetch_conversation_detail", detail):
            first = self._settle("conv-idem", client_duration=120)
            second = self._settle("conv-idem", client_duration=400)

        self.assertEqual(first.json(), second.json())
        self.assertEqual(second.json()["consumed_seconds"], 120)
        self.assertEqual(len(self._transactions(kind="consume", conversation_id="conv-idem")), 1)
        # 幂等重放不再调上游
        self.assertEqual(detail.await_count, 1)

    def test_unverified_session_corrected_by_later_server_data(self):
        self.client.get("/api/v1/quota/me")
        self._seed_session("conv-fix")
        with patch.object(quota_utils, "fetch_conversation_detail", AsyncMock(return_value=None)):
            self._settle("conv-fix", client_duration=200)
        detail = AsyncMock(return_value={"call_duration_secs": 150})
        with patch.object(quota_utils, "fetch_conversation_detail", detail):
            resp = self._settle("conv-fix", client_duration=200)

        # 暂扣 200 → 权威 150：多退 50
        self.assertEqual(resp.json(), {
            "consumed_seconds": 150, "verified": True, "balance_seconds": 750,
        })
        adjusts = self._transactions(kind="adjust", conversation_id="conv-fix")
        self.assertEqual(len(adjusts), 1)
        self.assertEqual(adjusts[0]["amount_seconds"], 50)
        self.assertEqual(self._get_session_row("conv-fix")["status"], "settled")

    def test_cross_user_conversation_id_rejected(self):
        self.client.get("/api/v1/quota/me")
        self._seed_session("conv-x")
        self.current_openid = "other-user"
        with patch.object(quota_utils, "fetch_conversation_detail", AsyncMock()) as detail:
            resp = self._settle("conv-x", client_duration=100)
            missing = self._settle("conv-unknown", client_duration=100)

        # 不属于当前用户与不存在统一 403（防探测），且不触达上游
        self.assertEqual(resp.status_code, 403)
        self.assertEqual(missing.status_code, 403)
        detail.assert_not_awaited()
        self.assertEqual(self._get_session_row("conv-x")["status"], "pending")


class RedeemTest(QuotaTestBase):
    def _seed_code(self, code="ES-ABCDEFGHJK", minutes=30, batch="b1"):
        db = self.SessionLocal()
        db.add(RedeemCode(code=code, minutes=minutes, batch=batch))
        db.commit()
        db.close()

    def test_redeem_success_adds_1800_seconds(self):
        self._seed_code()
        # 小写+空格 → 归一化后命中
        resp = self.client.post("/api/v1/quota/redeem", json={"code": " es-abcdefghjk "})

        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json(), {"balance_seconds": 2700, "added_seconds": 1800})
        txns = self._transactions(kind="redeem")
        self.assertEqual(txns[0]["amount_seconds"], 1800)
        self.assertEqual(txns[0]["balance_after"], 2700)
        self.assertIn("b1", txns[0]["note"])
        db = self.SessionLocal()
        row = db.query(RedeemCode).filter_by(code="ES-ABCDEFGHJK").first()
        self.assertEqual(row.used_by, OPENID)
        self.assertIsNotNone(row.used_at)
        quota = db.query(UserQuota).filter_by(openid=OPENID).first()
        self.assertEqual(quota.gifted_seconds, 900 + 1800)  # 兑换计入累计赠送
        db.close()

    def test_redeem_duplicate_rejected_with_uniform_message(self):
        self._seed_code()
        self.client.post("/api/v1/quota/redeem", json={"code": "ES-ABCDEFGHJK"})
        second = self.client.post("/api/v1/quota/redeem", json={"code": "ES-ABCDEFGHJK"})

        self.assertEqual(second.status_code, 400)
        self.assertEqual(second.json()["detail"], "兑换码无效或已被使用")

    def test_redeem_invalid_code_rejected_with_uniform_message(self):
        resp = self.client.post("/api/v1/quota/redeem", json={"code": "ES-NOPENOPE"})

        self.assertEqual(resp.status_code, 400)
        # 与「已使用」同文案，防枚举探测
        self.assertEqual(resp.json()["detail"], "兑换码无效或已被使用")
        self.assertEqual(self._transactions(kind="redeem"), [])

    def test_redeem_rate_limited_to_5_per_minute(self):
        codes = []
        for i in range(6):
            codes.append(self.client.post("/api/v1/quota/redeem", json={"code": "ES-INVALID00"}))

        self.assertEqual([c.status_code for c in codes[:5]], [400] * 5)
        self.assertEqual(codes[5].status_code, 429)


class AdminRedeemCodeTest(QuotaTestBase):
    def test_generate_codes_count_minutes_and_format(self):
        resp = self.client.post(
            "/api/v1/admin/redeem-codes",
            json={"count": 3, "minutes": 30, "batch": "beta-1", "note": "内测"},
            headers=ADMIN_KEY,
        )

        self.assertEqual(resp.status_code, 200, resp.text)
        body = resp.json()
        self.assertEqual(body["count"], 3)
        self.assertEqual(len(body["codes"]), 3)
        pattern = re.compile(r"^ES-[A-Z2-9]{10}$")  # 去掉 0/O/1/I 后的 32 字符集
        plaintext = [c["code"] for c in body["codes"]]
        for code in plaintext:
            self.assertRegex(code, pattern)
        self.assertEqual(len(set(plaintext)), 3)
        for c in body["codes"]:
            self.assertEqual(c["minutes"], 30)
            self.assertEqual(c["batch"], "beta-1")
        db = self.SessionLocal()
        rows = db.query(RedeemCode).all()
        self.assertEqual(len(rows), 3)
        self.assertTrue(all(r.minutes == 30 and r.batch == "beta-1" for r in rows))
        db.close()

    def test_generate_rejects_out_of_range(self):
        for payload in ({"count": 0, "minutes": 30}, {"count": 201, "minutes": 30},
                        {"count": 1, "minutes": 0}, {"count": 1, "minutes": 601}):
            resp = self.client.post("/api/v1/admin/redeem-codes", json=payload, headers=ADMIN_KEY)
            self.assertEqual(resp.status_code, 422, payload)

    def test_list_masks_codes_and_shows_usage(self):
        gen = self.client.post(
            "/api/v1/admin/redeem-codes",
            json={"count": 1, "minutes": 10},
            headers=ADMIN_KEY,
        ).json()
        code = gen["codes"][0]["code"]
        self.client.post("/api/v1/quota/redeem", json={"code": code})

        resp = self.client.get("/api/v1/admin/redeem-codes?page=1&size=20", headers=ADMIN_KEY)
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["total"], 1)
        item = body["items"][0]
        self.assertEqual(item["code_masked"], f"ES-****-{code[-4:]}")
        self.assertRegex(item["delete_ref"], rf"^{code[-4:]}-[a-f0-9]{{32}}$")
        self.assertNotIn(code, resp.text)  # 明文只出现在生成响应
        self.assertEqual(item["minutes"], 10)
        self.assertEqual(item["used_by"], OPENID)
        self.assertIsNotNone(item["used_at"])

    def test_delete_unused_code_succeeds_with_opaque_reference(self):
        gen = self.client.post(
            "/api/v1/admin/redeem-codes",
            json={"count": 1, "minutes": 10},
            headers=ADMIN_KEY,
        ).json()
        code = gen["codes"][0]["code"]
        item = self.client.get(
            "/api/v1/admin/redeem-codes?page=1&size=20",
            headers=ADMIN_KEY,
        ).json()["items"][0]
        self.assertNotIn(code, item["delete_ref"])

        resp = self.client.delete(
            f"/api/v1/admin/redeem-codes/{item['delete_ref']}",
            headers=ADMIN_KEY,
        )
        self.assertEqual(resp.status_code, 200, resp.text)
        self.assertEqual(resp.json()["status"], "ok")
        db = self.SessionLocal()
        self.assertIsNone(db.query(RedeemCode).filter_by(code=code).first())
        db.close()

    def test_delete_used_code_is_rejected_and_record_is_kept(self):
        gen = self.client.post(
            "/api/v1/admin/redeem-codes",
            json={"count": 1, "minutes": 10},
            headers=ADMIN_KEY,
        ).json()
        code = gen["codes"][0]["code"]
        self.client.post("/api/v1/quota/redeem", json={"code": code})
        item = self.client.get(
            "/api/v1/admin/redeem-codes?page=1&size=20",
            headers=ADMIN_KEY,
        ).json()["items"][0]

        resp = self.client.delete(
            f"/api/v1/admin/redeem-codes/{item['delete_ref']}",
            headers=ADMIN_KEY,
        )
        self.assertEqual(resp.status_code, 409)
        self.assertEqual(resp.json()["detail"], "已使用的兑换码不可删除")
        db = self.SessionLocal()
        self.assertIsNotNone(db.query(RedeemCode).filter_by(code=code).first())
        db.close()

    def test_delete_unknown_code_is_404(self):
        resp = self.client.delete(
            "/api/v1/admin/redeem-codes/BBBB-0123456789abcdef0123456789abcdef",
            headers=ADMIN_KEY,
        )
        self.assertEqual(resp.status_code, 404)

    def test_endpoints_require_admin_key(self):
        self.assertEqual(self.client.post("/api/v1/admin/redeem-codes",
                                          json={"count": 1, "minutes": 10}).status_code, 422)
        wrong = {"X-API-Key": "wrong"}
        self.assertEqual(self.client.get("/api/v1/admin/redeem-codes", headers=wrong).status_code, 403)
        self.assertEqual(
            self.client.post("/api/v1/admin/redeem-codes",
                             json={"count": 1, "minutes": 10}, headers=wrong).status_code, 403)
        self.assertEqual(
            self.client.delete(
                "/api/v1/admin/redeem-codes/BBBB-0123456789abcdef0123456789abcdef",
                headers=wrong,
            ).status_code,
            403,
        )


if __name__ == "__main__":
    unittest.main()

"""User exception persistence, retention, privacy, collection and admin APIs."""
import asyncio
import json
import queue
import sys
import time
import unittest
from contextlib import asynccontextmanager
from datetime import datetime, timedelta
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

from fastapi import Depends, FastAPI, HTTPException
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import app.models  # noqa: F401
from app.database import Base, get_db
from app.middleware.user_exception import user_exception_middleware
from app.models.user import User
from app.models.user_exception import UserExceptionLog
from app.routers import admin, auth, sms_auth, user_exceptions
from app.routers.auth import get_current_user
from app.utils import ratelimit
from app.utils.user_exception_events import (
    UserExceptionEvent,
    new_event_id,
    qwen_definition,
)
from app.utils.user_exceptions import (
    cleanup_expired_user_exceptions,
    enqueue_user_exception,
    get_collector_health,
    reset_user_exception_state_for_tests,
    retention_cutoff,
    start_user_exception_worker,
    stop_user_exception_worker,
)
from app.utils.user_identity import identity_from_openid, identity_from_preauth_phone

ADMIN = {"X-API-Key": "change-me-in-production"}


class UserExceptionsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        cls.SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=cls.engine)
        Base.metadata.create_all(bind=cls.engine)
        cls.session_patch = patch("app.utils.user_exceptions.SessionLocal", cls.SessionLocal)
        cls.session_patch.start()

        @asynccontextmanager
        async def lifespan(_app):
            task = start_user_exception_worker()
            try:
                yield
            finally:
                await stop_user_exception_worker()
                await asyncio.gather(task, return_exceptions=True)

        app = FastAPI(lifespan=lifespan)
        app.middleware("http")(user_exception_middleware)
        app.include_router(admin.router, prefix="/api/v1/admin")
        app.include_router(auth.router, prefix="/api/v1/auth")
        app.include_router(sms_auth.router, prefix="/api/v1/auth")
        app.include_router(user_exceptions.router, prefix="/api/v1/user-exceptions")

        @app.get("/api/v1/test/missing")
        async def missing():
            raise HTTPException(status_code=404, detail="not found")

        @app.get("/api/v1/test/crash")
        async def crash():
            raise RuntimeError("secret message must not persist")

        @app.get("/api/v1/test/current")
        async def current(user: User = Depends(get_current_user)):
            return {"openid": user.openid}

        @app.get("/api/v1/health")
        async def health():
            return {"status": "ok"}

        def database():
            db = cls.SessionLocal()
            try:
                yield db
            finally:
                db.close()

        app.dependency_overrides[get_db] = database
        cls.app = app
        cls.client = TestClient(app, raise_server_exceptions=False)
        cls.client.__enter__()

    @classmethod
    def tearDownClass(cls):
        cls.client.__exit__(None, None, None)
        cls.session_patch.stop()
        cls.engine.dispose()

    def setUp(self):
        self.client.app.dependency_overrides[get_current_user] = lambda: User(
            openid="sms:18162628678",
        )
        with self.SessionLocal() as db:
            db.query(UserExceptionLog).delete()
            db.query(User).delete()
            db.add(User(openid="sms:18162628678"))
            db.commit()
        reset_user_exception_state_for_tests()
        ratelimit._buckets.clear()

    def _wait_for_rows(self, count=1):
        for _ in range(100):
            with self.SessionLocal() as db:
                rows = db.query(UserExceptionLog).all()
                if len(rows) >= count:
                    return rows
            self.client.get("/api/v1/health")
            time.sleep(0.02)
        from app.utils import user_exceptions as service
        worker = service._worker_task
        self.fail(
            f"exception rows were not persisted: {get_collector_health()} "
            f"worker={worker!r} done={worker.done() if worker else None} "
            f"cancelled={worker.cancelled() if worker else None}",
        )

    def test_generic_failure_is_classified_and_uses_request_id(self):
        response = self.client.get("/api/v1/test/missing?secret=do-not-store")
        self.assertEqual(response.status_code, 404)
        self.assertTrue(response.headers["X-Request-ID"])
        row = self._wait_for_rows()[0]
        self.assertEqual(row.kind, "business")
        self.assertEqual(row.severity, "info")
        self.assertEqual(row.error_code, "server.request.not_found")
        self.assertEqual(row.route, "/api/v1/test/missing")
        self.assertEqual(row.request_id, response.headers["X-Request-ID"])
        self.assertNotIn("secret", json.dumps(row.__dict__, default=str))

    def test_unhandled_failure_is_system_and_does_not_store_message(self):
        response = self.client.get("/api/v1/test/crash")
        self.assertEqual(response.status_code, 500)
        row = self._wait_for_rows()[0]
        self.assertEqual(row.kind, "system")
        self.assertEqual(row.error_code, "server.request.unhandled_exception")
        self.assertNotIn("secret message", json.dumps(row.__dict__, default=str))

    def test_preauth_phone_is_masked_and_not_linked_to_user(self):
        response = self.client.post(
            "/api/v1/auth/sms/send",
            json={"phone": "12345"},
        )
        self.assertEqual(response.status_code, 400)
        row = self._wait_for_rows()[0]
        self.assertFalse(row.authenticated)
        self.assertIsNone(row.user_id)
        self.assertIsNone(row.phone)
        self.assertEqual(row.error_code, "auth.sms.invalid_phone")

    def test_rate_limited_sms_keeps_masked_preauth_snapshot(self):
        ratelimit._buckets["sms-send:testclient"] = (10, time.monotonic() + 60)
        response = self.client.post(
            "/api/v1/auth/sms/send",
            json={"phone": "18162628678"},
        )
        self.assertEqual(response.status_code, 429)
        row = self._wait_for_rows()[0]
        self.assertFalse(row.authenticated)
        self.assertIsNone(row.user_id)
        self.assertIsNone(row.phone)
        self.assertEqual(row.account_type, "sms")
        self.assertEqual(row.account_label, "sms:181****8678")
        self.assertEqual(row.error_code, "server.request.rate_limited")

    def test_admin_and_health_and_report_paths_do_not_recursively_log(self):
        self.assertEqual(self.client.get("/api/v1/admin/user-exceptions").status_code, 422)
        self.client.get("/api/v1/health")
        with self.SessionLocal() as db:
            self.assertEqual(db.query(UserExceptionLog).count(), 0)

    def test_browser_batch_is_fixed_code_private_and_idempotent(self):
        event_id = str(uuid4())
        payload = {
            "events": [{
                "event_id": event_id,
                "code": "browser.page.unhandled_exception",
                "page": "/conversation?token=secret#fragment",
                "error_name": "TypeError",
                "frames": [{
                    "file": "https://easyspeak.example/assets/app.js?token=secret",
                    "line": 12,
                    "column": 4,
                }],
                "details": {"stage": "render"},
            }],
        }
        first = self.client.post("/api/v1/user-exceptions/client", json=payload)
        second = self.client.post("/api/v1/user-exceptions/client", json=payload)
        self.assertEqual(first.status_code, 202, first.text)
        self.assertEqual(second.status_code, 202, second.text)
        row = self._wait_for_rows()[0]
        self.assertEqual(row.source, "browser")
        self.assertEqual(row.route, "/conversation")
        self.assertEqual(row.account_type, "sms")
        self.assertEqual(row.phone, "18162628678")
        metadata = json.loads(row.metadata_json)
        self.assertEqual(metadata["frames"][0]["file"], "/assets/app.js")
        self.assertNotIn("secret", row.metadata_json)
        with self.SessionLocal() as db:
            self.assertEqual(db.query(UserExceptionLog).count(), 1)

    def test_browser_rejects_unknown_code_and_unknown_detail(self):
        bad_code = self.client.post("/api/v1/user-exceptions/client", json={
            "events": [{
                "event_id": str(uuid4()),
                "code": "arbitrary.browser.error",
                "page": "/",
            }],
        })
        bad_detail = self.client.post("/api/v1/user-exceptions/client", json={
            "events": [{
                "event_id": str(uuid4()),
                "code": "browser.page.unhandled_exception",
                "page": "/",
                "details": {"message": "secret"},
            }],
        })
        too_many_details = self.client.post("/api/v1/user-exceptions/client", json={
            "events": [{
                "event_id": str(uuid4()),
                "code": "browser.page.unhandled_exception",
                "page": "/",
                "details": {f"k{i}": i for i in range(25)},
            }],
        })
        self.assertEqual(bad_code.status_code, 422)
        self.assertEqual(bad_detail.status_code, 422)
        self.assertEqual(too_many_details.status_code, 422)

    def test_browser_accepts_new_codes_diagnostic_keys_and_summary_grouping(self):
        now = datetime.utcnow()
        payload = {
            "events": [
                {
                    "event_id": str(uuid4()),
                    "code": "browser.audio.device_muted",
                    "page": "/learn/1/phrase",
                    "details": {
                        "stage": "tts_play",
                        "audio_kind": "tts",
                        "online": False,
                        "connection_type": "4g",
                        "device_muted": True,
                        "audio_ctx_state": "suspended",
                        "visibility": "visible",
                        "native_platform": "ios",
                        "client_version": "0.28.10",
                        "sfx_name": "correct",
                        "media_error_code": 4,
                        "media_network_state": 3,
                        "media_ready_state": 0,
                        "error_hint": "decode failed",
                        "elapsed_ms": 120,
                        "learn_type": "phrase",
                        "content_id": 1,
                    },
                },
                {
                    "event_id": str(uuid4()),
                    "code": "browser.learn.session_load_failed",
                    "page": "/learn/1/phrase",
                    "details": {"stage": "init", "learn_type": "phrase", "content_id": 1},
                },
                {
                    "event_id": str(uuid4()),
                    "code": "browser.learn.report_save_failed",
                    "page": "/learn/1/phrase",
                    "details": {"stage": "save_session", "learn_type": "phrase", "content_id": 1},
                },
                {
                    "event_id": str(uuid4()),
                    "code": "browser.learn.draft_sync_failed",
                    "page": "/learn/1/phrase",
                    "details": {"stage": "draft_sync", "learn_type": "phrase", "content_id": 1},
                },
            ],
        }
        resp = self.client.post("/api/v1/user-exceptions/client", json=payload)
        self.assertEqual(resp.status_code, 202, resp.text)
        self.assertEqual(resp.json()["accepted"], 4)
        rows = self._wait_for_rows(4)
        muted_row = next(r for r in rows if r.error_code == "browser.audio.device_muted")
        muted_meta = json.loads(muted_row.metadata_json)
        self.assertEqual(muted_meta["connection_type"], "4g")
        self.assertEqual(muted_meta["client_version"], "0.28.10")
        self.assertFalse(muted_meta["online"])

        with self.SessionLocal() as db:
            db.add(UserExceptionLog(
                event_id="sfx-ios-1",
                occurred_at=now - timedelta(minutes=1),
                received_at=now,
                user_id="email:u2",
                authenticated=True,
                account_type="other",
                account_label="email:u2",
                source="browser",
                module="audio",
                kind="system",
                severity="warning",
                error_code="browser.audio.playback_failed",
                reason="浏览器音频播放失败",
                metadata_json=json.dumps({
                    "stage": "ios_sfx_decode",
                    "online": True,
                    "device_muted": False,
                    "native_platform": "ios",
                    "client_version": "0.28.9",
                }),
            ))
            db.commit()

        summary_resp = self.client.get("/api/v1/admin/user-exceptions/summary", params={"days": 7}, headers=ADMIN)
        self.assertEqual(summary_resp.status_code, 200, summary_resp.text)
        summary = summary_resp.json()
        self.assertEqual(summary["total_events"], 5)
        groups = {(g["error_code"], g["stage"]): g for g in summary["groups"]}
        self.assertIn(("browser.audio.device_muted", "tts_play"), groups)
        muted_grp = groups[("browser.audio.device_muted", "tts_play")]
        self.assertEqual(muted_grp["count"], 1)
        self.assertEqual(muted_grp["users"], 1)
        self.assertEqual(muted_grp["context"]["offline"], 1)
        self.assertEqual(muted_grp["context"]["muted"], 1)
        self.assertEqual(muted_grp["context"]["platforms"], {"ios": 1})
        self.assertEqual(muted_grp["context"]["versions"], ["0.28.10"])
        self.assertIn(("browser.audio.playback_failed", "ios_sfx_decode"), groups)

    def test_admin_list_defaults_filters_counts_details_and_auth(self):
        now = datetime.utcnow()
        with self.SessionLocal() as db:
            db.add_all([
                UserExceptionLog(
                    event_id="system-recent",
                    occurred_at=now - timedelta(hours=1),
                    received_at=now,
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
                    session_id=str(uuid4()),
                    metadata_json=json.dumps({"phase": "active", "message": "secret"}),
                ),
                UserExceptionLog(
                    event_id="business-old",
                    occurred_at=now - timedelta(days=8),
                    received_at=now,
                    user_id="web_owner",
                    authenticated=True,
                    account_type="web",
                    account_label="web_owner",
                    source="browser",
                    module="page",
                    kind="business",
                    severity="info",
                    error_code="server.request.invalid_input",
                    reason="请求参数校验未通过",
                    metadata_json="{}",
                ),
            ])
            db.commit()

        default = self.client.get("/api/v1/admin/user-exceptions", headers=ADMIN)
        self.assertEqual(default.status_code, 200, default.text)
        body = default.json()
        self.assertEqual(body["total"], 1)
        self.assertEqual(body["system_count"], 1)
        self.assertEqual(body["business_count"], 0)
        self.assertEqual(body["items"][0]["event_id"], "system-recent")
        self.assertEqual(body["items"][0]["phone"], "18162628678")

        filtered = self.client.get(
            "/api/v1/admin/user-exceptions",
            params={"days": 30, "kind": "business", "source": "browser", "q": "web_owner"},
            headers=ADMIN,
        )
        self.assertEqual(filtered.status_code, 200, filtered.text)
        self.assertEqual(filtered.json()["items"][0]["event_id"], "business-old")

        detail = self.client.get(
            "/api/v1/admin/user-exceptions/system-recent",
            headers=ADMIN,
        )
        self.assertEqual(detail.status_code, 200, detail.text)
        self.assertEqual(detail.json()["metadata"], {"phase": "active"})
        self.assertNotIn("secret", detail.text)
        self.assertEqual(
            self.client.get("/api/v1/admin/user-exceptions/system-recent").status_code,
            422,
        )
        self.assertEqual(
            self.client.get(
                "/api/v1/admin/user-exceptions/system-recent",
                headers={"X-API-Key": "wrong"},
            ).status_code,
            403,
        )

    def test_retention_cutoff_hides_and_deletes_expired_rows(self):
        now = datetime.utcnow()
        with self.SessionLocal() as db:
            db.add(UserExceptionLog(
                event_id="expired",
                occurred_at=retention_cutoff(now) - timedelta(seconds=1),
                received_at=now,
                authenticated=False,
                account_type="anonymous",
                account_label="未登录",
                source="server",
                module="api",
                kind="system",
                severity="error",
                error_code="server.request.unhandled_exception",
                reason="服务端发生未捕获异常",
                metadata_json="{}",
            ))
            db.commit()
        listing = self.client.get("/api/v1/admin/user-exceptions", params={"days": 30}, headers=ADMIN)
        health = self.client.get("/api/v1/admin/user-exceptions/health", headers=ADMIN)
        self.assertEqual(listing.json()["total"], 0)
        self.assertEqual(health.json()["retained"], 0)
        self.assertEqual(
            self.client.get("/api/v1/admin/user-exceptions/expired", headers=ADMIN).status_code,
            404,
        )
        self.assertEqual(cleanup_expired_user_exceptions(), 1)

    def test_health_exposes_queue_degradation_without_blocking(self):
        from app.utils import user_exceptions as service

        old_queue = service._queue
        try:
            service._queue = queue.Queue(maxsize=1)
            service._queue.put_nowait({"occupied": True})
            event = UserExceptionEvent(
                event_id=new_event_id(),
                occurred_at=datetime.utcnow(),
                identity=identity_from_openid("sms:18162628678"),
                source="server",
                definition=qwen_definition("Output overload"),
            )
            self.assertFalse(enqueue_user_exception(event))
            health = get_collector_health()
            self.assertEqual(health["status"], "degraded")
            self.assertEqual(health["dropped_count"], 1)
        finally:
            service._queue = old_queue

    def test_identity_helpers_mask_preauth_phone_and_keep_sms_full_for_admin(self):
        preauth = identity_from_preauth_phone("18162628678")
        self.assertFalse(preauth.authenticated)
        self.assertIsNone(preauth.user_id)
        self.assertIsNone(preauth.phone)
        self.assertEqual(preauth.account_label, "sms:181****8678")
        authenticated = identity_from_openid("sms:18162628678")
        self.assertTrue(authenticated.authenticated)
        self.assertEqual(authenticated.phone, "18162628678")


if __name__ == "__main__":
    unittest.main()

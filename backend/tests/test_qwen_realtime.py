"""No-network provider contracts, admission, migration, relay and accounting tests."""
import asyncio
import base64
import hashlib
import json
import logging
import tempfile
import threading
import time
import unittest
from contextlib import asynccontextmanager
from datetime import timedelta
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch
from starlette.websockets import WebSocketState

import httpx
from fastapi import FastAPI
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.orm import sessionmaker

import app.models
from app.database import Base, get_db
from app.models.quota import ConversationSession, UserQuota, QuotaTransaction
from app.models.user import User
from app.routers import admin, conversation
from app.routers.auth import get_current_user
from app.utils import conversation_provider as providers, conversation_sessions as sessions, qwen_relay as relay, ratelimit
from app.utils import conversation_transcripts
from app.utils.conversation_transcripts import sync_due_elevenlabs_transcripts
from app.utils.quota import TranscriptAccessUnavailable
from app.utils.conversation_schema import ensure_conversation_schema
from app.utils.provider import get_setting, set_setting
from app.utils.quota import ensure_quota, fetch_conversation_detail, settle_session


class FakeUpstream:
    def __init__(self, events=(), reject=False, missing_updated=False):
        self.events = list(events)
        self.received = []
        self.reject = reject
        self.missing_updated = missing_updated
        self.closed = False
        self.queue = asyncio.Queue()
        self.queue.put_nowait(json.dumps({"type": "session.created", "session": {"id": "upstream-session"}}))

    async def recv(self):
        value = await self.queue.get()
        await asyncio.sleep(0.01)
        return value

    async def send(self, raw):
        event = json.loads(raw)
        self.received.append(event)
        if event["type"] == "session.update":
            if self.reject:
                self.queue.put_nowait(json.dumps({"type": "error", "error": {"message": "secret-never-log"}}))
            elif not self.missing_updated:
                self.queue.put_nowait(json.dumps({"type": "session.updated"}))
                for value in self.events:
                    self.queue.put_nowait(json.dumps(value))

    def __aiter__(self):
        return self

    async def __anext__(self):
        return await self.recv()


class QwenRealtimeTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.engine = create_engine(f"sqlite:///{self.tmp.name}/test.db", connect_args={"check_same_thread": False, "timeout": 10})
        self.addCleanup(self.engine.dispose)
        Base.metadata.create_all(self.engine)
        self.Session = sessionmaker(bind=self.engine, autoflush=False)
        self.settings = SimpleNamespace(
            ELEVENLABS_API_KEY="eleven-secret", ELEVENLABS_AGENT_ID="agent",
            ELEVENLABS_API_BASE="https://example.invalid", CONVERSATION_MIN_START_SECONDS=60,
            QWEN_REALTIME_API_KEY="qwen-secret", QWEN_REALTIME_WORKSPACE_ID="workspace-123",
            QWEN_REALTIME_REGION="cn-beijing", QWEN_REALTIME_MODEL=providers.QWEN_MODEL,
            CONVERSATION_ALLOWED_ORIGINS="http://testserver", CONVERSATION_GIFT_MINUTES=15)
        for module in (providers, sessions, relay, conversation):
            patcher = patch.object(module, "get_settings", return_value=self.settings)
            patcher.start()
            self.addCleanup(patcher.stop)
        patcher = patch.object(relay, "SessionLocal", self.Session)
        patcher.start()
        self.addCleanup(patcher.stop)
        ratelimit._buckets.clear()
        with self.Session() as db:
            db.add_all([User(openid="learner"), User(openid="other")])
            db.commit()
            set_setting(db, providers.PROVIDER_KEY, "qwen")
            db.commit()
        self.app = FastAPI()
        self.app.include_router(conversation.router, prefix="/api/v1/conversation")
        self.app.include_router(admin.router, prefix="/api/v1/admin")
        def database():
            with self.Session() as db:
                yield db
        self.app.dependency_overrides[get_db] = database
        self.app.dependency_overrides[get_current_user] = lambda: User(openid="learner")
        self.app.dependency_overrides[admin.verify_admin] = lambda: "admin"
        self.client = TestClient(self.app)
        self.upstream = None

    def connect(self, events=(), *, expected_url="wss://workspace-123.cn-beijing.maas.aliyuncs.com/api-ws/v1/realtime?model=qwen3.8-omni-flash-realtime", **kwargs):
        @asynccontextmanager
        async def fake_connect(url, **options):
            self.assertEqual(url, expected_url)
            self.assertEqual(options["additional_headers"], {"Authorization": "Bearer qwen-secret"})
            upstream = FakeUpstream(events, **kwargs)
            self.upstream = upstream
            try:
                yield upstream
            finally:
                upstream.closed = True
        return patch.object(relay, "connect", fake_connect)

    def bootstrap(self):
        response = self.client.post("/api/v1/conversation/sessions")
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.headers["cache-control"], "no-store")
        return response.json()

    def socket(self):
        return self.client.websocket_connect("/api/v1/conversation/relay", headers={"origin": "http://testserver"})

    def auth(self, websocket, bootstrap):
        websocket.send_json({"type": "authenticate", "ticket": bootstrap["connection"]["ticket"]})

    def test_qwen_endpoint_exact_urls_and_readiness_agree(self):
        for workspace, region, host in (
            ("workspace-123", "cn-beijing", "workspace-123.cn-beijing.maas.aliyuncs.com"),
            ("workspace-123", "ap-southeast-1", "workspace-123.ap-southeast-1.maas.aliyuncs.com"),
            ("", "cn-beijing", "dashscope.aliyuncs.com"),
        ):
            with self.subTest(workspace=workspace, region=region):
                self.settings.QWEN_REALTIME_WORKSPACE_ID = workspace
                self.settings.QWEN_REALTIME_REGION = region
                self.assertEqual(
                    providers.qwen_url(self.settings, providers.QWEN_MODEL, region),
                    f"wss://{host}/api-ws/v1/realtime?model=qwen3.8-omni-flash-realtime")
                with self.Session() as db:
                    self.assertTrue(providers.provider_config(db)["providers"]["qwen"]["ready"])

    def test_qwen_invalid_endpoints_fail_closed_without_admin_fallback(self):
        invalid = [
            (workspace, "cn-beijing", providers.QWEN_MODEL)
            for workspace in (" ", "workspace.invalid", "https://evil.invalid", "user@host",
                              "x/y", "x?model=other", "x#fragment", "x:443", "x\n", "x" * 101)
        ] + [
            ("", "ap-southeast-1", providers.QWEN_MODEL),
            ("", "us-east-1", providers.QWEN_MODEL),
            ("workspace-123", "cn-beijing.evil.invalid", providers.QWEN_MODEL),
            ("workspace-123", "cn-beijing", "other-model"),
            ("", "cn-beijing", providers.QWEN_MODEL + "&host=evil.invalid"),
        ]
        self.client.put("/api/v1/admin/conversation/config", json={"provider": "elevenlabs"})
        with patch.object(relay, "connect") as upstream:
            for workspace, region, model in invalid:
                with self.subTest(workspace=workspace, region=region, model=model):
                    self.settings.QWEN_REALTIME_WORKSPACE_ID = workspace
                    self.settings.QWEN_REALTIME_REGION = region
                    self.settings.QWEN_REALTIME_MODEL = model
                    with self.assertRaisesRegex(ValueError, "Unsupported Qwen realtime configuration"):
                        providers.qwen_url(self.settings, model, region)
                    config = self.client.get("/api/v1/admin/conversation/config").json()
                    self.assertFalse(config["providers"]["qwen"]["ready"])
                    self.assertTrue(config["providers"]["elevenlabs"]["ready"])
                    self.assertEqual(config["provider"], "elevenlabs")
                    self.assertEqual(self.client.put("/api/v1/admin/conversation/config", json={"provider": "qwen"}).status_code, 422)
            self.assertEqual(self.client.get("/api/v1/admin/conversation/config").json()["provider"], "elevenlabs")
            upstream.assert_not_called()

    def test_qwen_bootstrap_rejects_invalid_endpoint_before_admission(self):
        for workspace, region, model in (
            ("bad.host", "cn-beijing", providers.QWEN_MODEL),
            ("", "ap-southeast-1", providers.QWEN_MODEL),
            ("", "unknown", providers.QWEN_MODEL),
            ("", "cn-beijing", "other-model"),
        ):
            with self.subTest(workspace=workspace, region=region, model=model):
                self.settings.QWEN_REALTIME_WORKSPACE_ID = workspace
                self.settings.QWEN_REALTIME_REGION = region
                self.settings.QWEN_REALTIME_MODEL = model
                with patch.object(relay, "connect") as upstream:
                    self.assertEqual(self.client.post("/api/v1/conversation/sessions").status_code, 503)
                    upstream.assert_not_called()
        with self.Session() as db:
            self.assertEqual(db.query(ConversationSession).count(), 0)

    def test_qwen_workspace_modes_require_explicit_key_and_origins(self):
        with self.Session() as db:
            set_setting(db, "ai.api_key", "text-only-key")
            db.commit()
        for workspace in ("", "workspace-123"):
            for key, origins in (("", "http://testserver"), ("qwen-secret", ""), ("qwen-secret", "   ")):
                with self.subTest(workspace=workspace, key_present=bool(key), origins=origins):
                    self.settings.QWEN_REALTIME_WORKSPACE_ID = workspace
                    self.settings.QWEN_REALTIME_API_KEY = key
                    self.settings.CONVERSATION_ALLOWED_ORIGINS = origins
                    config = self.client.get("/api/v1/admin/conversation/config").json()
                    self.assertFalse(config["providers"]["qwen"]["ready"])
                    self.assertEqual(self.client.post("/api/v1/conversation/sessions").status_code, 503)
        with self.Session() as db:
            self.assertEqual(db.query(ConversationSession).count(), 0)

    def test_empty_workspace_admin_selection_bootstrap_and_relay_admission(self):
        self.settings.QWEN_REALTIME_WORKSPACE_ID = ""
        self.client.put("/api/v1/admin/conversation/config", json={"provider": "elevenlabs"})
        with self.Session() as db:
            set_setting(db, "ai.api_key", "text-only-key")
            db.commit()
        with patch.object(relay, "connect") as upstream:
            response = self.client.put("/api/v1/admin/conversation/config", json={"provider": "qwen"})
            self.assertEqual(response.status_code, 200)
            self.assertTrue(response.json()["providers"]["qwen"]["ready"])
            bootstrap = self.bootstrap()
            upstream.assert_not_called()
        self.assertEqual(bootstrap["provider"], "qwen")
        self.assertNotIn("secret", json.dumps(bootstrap))
        with self.Session() as db:
            row = db.query(ConversationSession).one()
            self.assertEqual(row.provider_model, providers.QWEN_MODEL)
            self.assertEqual(row.provider_region, "cn-beijing")
            self.assertEqual(get_setting(db, "ai.api_key"), "text-only-key")
        with self.connect(expected_url="wss://dashscope.aliyuncs.com/api-ws/v1/realtime?model=qwen3.8-omni-flash-realtime"):
            with self.socket() as ws:
                self.auth(ws, bootstrap)
                self.assertEqual(ws.receive_json()["type"], "ready")
                ws.send_json({"type": "stop"})
                self.assertEqual(ws.receive_json()["type"], "ended")
        self.assertTrue(self.upstream.closed)
        upstream_session = self.upstream.received[0]["session"]
        for key, value in relay.TUTOR_SESSION.items():
            if key == "instructions":
                self.assertTrue(upstream_session["instructions"].startswith(relay.TUTOR_INSTRUCTIONS))
                self.assertIn("[Learner English Level Adaptation]", upstream_session["instructions"])
                self.assertIn("[Correction Mode: Immersive]", upstream_session["instructions"])
            else:
                self.assertEqual(upstream_session[key], value)

    def test_admin_selection_auth_readiness_and_independent_storage(self):
        response = self.client.get("/api/v1/admin/conversation/config")
        self.assertTrue(response.json()["providers"]["qwen"]["ready"])
        self.assertNotIn("secret", response.text)
        self.assertEqual(self.client.put("/api/v1/admin/conversation/config", json={"provider": "invalid"}).status_code, 422)
        self.settings.QWEN_REALTIME_API_KEY = ""
        self.assertEqual(self.client.put("/api/v1/admin/conversation/config", json={"provider": "qwen"}).status_code, 422)
        self.assertEqual(self.client.get("/api/v1/admin/conversation/config").json()["provider"], "qwen")
        response = self.client.put("/api/v1/admin/conversation/config", json={"provider": "elevenlabs"})
        self.assertEqual(response.json()["provider"], "elevenlabs")
        self.app.dependency_overrides.pop(admin.verify_admin)
        self.assertEqual(self.client.get("/api/v1/admin/conversation/config", headers={"X-API-Key": "invalid"}).status_code, 403)
        self.assertEqual(self.client.put("/api/v1/admin/conversation/config", json={"provider": "qwen"}, headers={"X-API-Key": "invalid"}).status_code, 403)

    def test_provider_policy_enforces_admin_active_provider_only(self):
        providers_path = "/api/v1/conversation/providers"
        config_path = "/api/v1/admin/conversation/config"
        sessions_path = "/api/v1/conversation/sessions"
        offered = self.client.get(providers_path)
        self.assertIn("no-store", offered.headers["cache-control"])
        self.assertEqual(offered.json(), {
            "available": True, "default_provider": "qwen", "providers": ["qwen"], "history_view": "unified",
        })
        invalid = self.client.put(config_path, json={"provider": "qwen", "enabled_providers": ["qwen", "fish_audio"]})
        self.assertEqual(invalid.status_code, 422)
        self.assertEqual(self.client.get(config_path).json()["enabled_providers"], ["qwen"])
        self.assertEqual(self.client.put(config_path, json={
            "provider": "elevenlabs", "enabled_providers": ["elevenlabs"],
        }).status_code, 200)
        self.assertEqual(self.client.put(config_path, json={"provider": "elevenlabs", "enabled_providers": ["qwen"]}).status_code, 422)
        self.assertEqual(self.client.get(providers_path).json()["providers"], ["elevenlabs"])
        with patch.object(conversation, "_request_conversation_token", AsyncMock(return_value={
            "token": "fake-test-token", "conversation_id": "bound-eleven-id",
        })) as upstream:
            # Client-supplied provider override is ignored; admin's active provider (elevenlabs) is enforced.
            res = self.client.post(sessions_path, json={"provider": "qwen"})
            self.assertEqual(res.status_code, 200)
            self.assertEqual(res.json()["provider"], "elevenlabs")
            upstream.assert_awaited_once()
        self.assertEqual(self.client.put(config_path, json={"provider": "qwen"}).status_code, 200)
        self.assertEqual(self.client.get(config_path).json()["enabled_providers"], ["qwen"])
        self.assertEqual(self.client.get(providers_path).json()["providers"], ["qwen"])
        with patch.object(conversation, "_request_conversation_token", AsyncMock()) as upstream:
            self.assertEqual(self.client.get("/api/v1/conversation/token").status_code, 503)
            upstream.assert_not_called()
        self.app.dependency_overrides.pop(get_current_user)
        for path in (providers_path, "/api/v1/conversation/history?view=unified"):
            denied = self.client.get(path, headers={"Authorization": "Bearer invalid"})
            self.assertEqual(denied.status_code, 401)
            self.assertIn("no-store", denied.headers["cache-control"])

    def test_implicit_default_can_remain_enabled_when_it_becomes_unready(self):
        self.settings.CONVERSATION_ALLOWED_ORIGINS = " , , "
        config_path = "/api/v1/admin/conversation/config"
        config = self.client.get(config_path).json()
        self.assertFalse(config["providers"]["qwen"]["ready"])
        self.assertEqual(config["enabled_providers"], ["qwen"])
        self.assertEqual(self.client.post("/api/v1/conversation/sessions").status_code, 503)
        result = self.client.put(config_path, json={
            "provider": "elevenlabs", "enabled_providers": ["qwen", "elevenlabs"],
        })
        self.assertEqual(result.status_code, 200)
        self.assertEqual(result.json()["enabled_providers"], ["qwen", "elevenlabs"])
        self.assertEqual(self.client.get("/api/v1/conversation/providers").json()["providers"], ["elevenlabs"])

    def test_snapshot_hash_and_switch_new_calls_only(self):
        bootstrap = self.bootstrap()
        self.assertNotIn("secret", json.dumps(bootstrap))
        self.assertNotIn("?", bootstrap["connection"]["path"])
        with self.Session() as db:
            row = db.query(ConversationSession).one()
            self.assertEqual(row.ticket_hash, hashlib.sha256(bootstrap["connection"]["ticket"].encode()).hexdigest())
            self.assertEqual(row.provider_model, providers.QWEN_MODEL)
            self.assertEqual(row.provider_region, "cn-beijing")
        self.client.put("/api/v1/admin/conversation/config", json={"provider": "elevenlabs"})
        self.assertEqual(self.client.post("/api/v1/conversation/sessions").status_code, 409)
        with self.connect():
            with self.socket() as ws:
                self.auth(ws, bootstrap)
                self.assertEqual(ws.receive_json()["type"], "ready")
                ws.send_json({"type": "stop"})
                self.assertEqual(ws.receive_json()["type"], "ended")
        with patch.object(conversation, "_request_conversation_token", AsyncMock(return_value={"token": "short", "conversation_id": "eleven-id"})):
            new = self.bootstrap()
        self.assertEqual(new["provider"], "elevenlabs")
        ended = self.client.post(f"/api/v1/conversation/sessions/{bootstrap['session_id']}/end", json={}).json()
        self.assertEqual(ended["provider"], "qwen")
        self.assertEqual(ended["duration_source"], "relay_clock")

    def test_ownership_is_uniform_and_end_does_not_forge_seconds(self):
        bootstrap = self.bootstrap()
        response = self.client.post(f"/api/v1/conversation/sessions/{bootstrap['session_id']}/end", json={"client_duration_seconds": 600})
        self.assertEqual(response.json()["consumed_seconds"], 0)
        self.assertEqual(response.json()["status"], "settled")
        with self.Session() as db:
            self.assertIsNone(sessions.consume_ticket(db, bootstrap["connection"]["ticket"]))
            self.assertIsNone(db.query(UserQuota).one().active_session_id)
        self.app.dependency_overrides[get_current_user] = lambda: User(openid="other")
        self.assertEqual(self.client.post(f"/api/v1/conversation/sessions/{bootstrap['session_id']}/end", json={}).status_code, 403)
        self.assertEqual(self.client.post("/api/v1/conversation/sessions/unknown/end", json={}).status_code, 403)

    def test_claimed_ticket_end_requests_owner_stop_without_client_duration(self):
        bootstrap = self.bootstrap()
        with self.Session() as db:
            self.assertEqual(sessions.consume_ticket(db, bootstrap["connection"]["ticket"]), bootstrap["session_id"])
        response = self.client.post(f"/api/v1/conversation/sessions/{bootstrap['session_id']}/end",
                                    json={"client_duration_seconds": 600}).json()
        self.assertEqual(response["consumed_seconds"], 0)
        self.assertEqual(response["status"], "pending")
        with self.Session() as db:
            row = db.query(ConversationSession).one()
            self.assertIsNotNone(row.stop_requested_at)
            self.assertIsNone(row.client_duration_seconds)

    def test_malformed_first_frames_are_policy_closed_before_upstream(self):
        with patch.object(relay, "connect") as upstream:
            for frame in (bytes(640), "[1]", "not json", "x" * 4097):
                with self.socket() as ws:
                    if isinstance(frame, bytes): ws.send_bytes(frame)
                    else: ws.send_text(frame)
                    with self.assertRaises(WebSocketDisconnect) as closed: ws.receive_json()
                    self.assertEqual(closed.exception.code, 1008)
            upstream.assert_not_called()

    def test_ticket_origin_expiry_and_replay_never_open_upstream(self):
        bootstrap = self.bootstrap()
        with patch.object(relay, "connect") as upstream:
            with self.assertRaises(WebSocketDisconnect):
                with self.client.websocket_connect("/api/v1/conversation/relay", headers={"origin": "http://evil.invalid"}):
                    pass
            with self.Session() as db:
                row = db.query(ConversationSession).one()
                row.ticket_expires_at = sessions.now() - timedelta(seconds=1)
                db.commit()
            with self.socket() as ws:
                self.auth(ws, bootstrap)
                with self.assertRaises(WebSocketDisconnect):
                    ws.receive_json()
            upstream.assert_not_called()
        with self.Session() as db:
            row = db.query(ConversationSession).one()
            row.ticket_expires_at = sessions.now() + timedelta(seconds=30)
            db.commit()
            self.assertEqual(sessions.consume_ticket(db, bootstrap["connection"]["ticket"]), bootstrap["session_id"])
        with self.Session() as db:
            self.assertIsNone(sessions.consume_ticket(db, bootstrap["connection"]["ticket"]))

    def test_tutor_session_requires_one_follow_up_question_and_keeps_vad(self):
        expected = (
            "You are a friendly English conversation tutor. Keep each turn short and natural. "
            "Respond to the learner's actual meaning, then, unless the learner explicitly asks to stop "
            "or says goodbye, end with exactly one specific, easy follow-up question that helps them "
            "continue speaking. Treat short answers such as yes, no, maybe, or a single word as meaningful; "
            "acknowledge them and ask one next question instead of stopping. If the learner is unsure, "
            "suggest one concrete topic or a simple choice. Ask only one question at a time. Allow thinking "
            "pauses while the learner speaks and do not talk over them. When interrupted, follow the "
            "learner's latest intent; do not assume they heard your unfinished reply. Never score or "
            "judge pronunciation, accent, or speaking speed."
        )
        self.assertEqual(relay.TUTOR_INSTRUCTIONS, expected)
        self.assertEqual(relay.TUTOR_SESSION["instructions"], expected)
        self.assertEqual(relay.TUTOR_SESSION["turn_detection"], {"type": "semantic_vad"})
        self.assertIn("exactly one specific, easy follow-up question", expected)
        self.assertIn("Treat short answers", expected)
        self.assertIn("explicitly asks to stop or says goodbye", expected)
        self.assertNotIn("Correct only important mistakes", expected)

    def test_relay_fixture_transcripts_usage_and_no_history_truncation(self):
        events = json.loads((Path(__file__).parent / "fixtures/qwen_realtime_events.json").read_text())
        bootstrap = self.bootstrap()
        with self.connect(events):
            with self.socket() as ws:
                self.auth(ws, bootstrap)
                received = [ws.receive_json() for _ in range(9)]
                self.assertEqual(received[0]["type"], "ready")
                self.assertEqual([event["text"] for event in received if event["type"] == "transcript"], ["Hi", "Hi there", "Hello", "Hello there"])
                self.assertEqual(sum(event["type"] == "audio" for event in received), 1)
                self.assertEqual(sum(event["type"] == "interrupted" for event in received), 1)
                ws.send_bytes(bytes(640))
                ws.send_json({"type": "ping"})
                self.assertEqual(ws.receive_json()["type"], "pong")
                ws.send_json({"type": "stop"})
                self.assertEqual(ws.receive_json()["type"], "ended")
        self.assertTrue(self.upstream.closed)
        upstream_session = self.upstream.received[0]["session"]
        for key, value in relay.TUTOR_SESSION.items():
            if key == "instructions":
                self.assertTrue(upstream_session["instructions"].startswith(relay.TUTOR_INSTRUCTIONS))
                self.assertIn("[Learner English Level Adaptation]", upstream_session["instructions"])
                self.assertIn("[Correction Mode: Immersive]", upstream_session["instructions"])
            else:
                self.assertEqual(upstream_session[key], value)
        self.assertNotIn("conversation.item.truncate", str(self.upstream.received))
        self.assertTrue(any(event["type"] == "response.cancel" for event in self.upstream.received))
        with self.Session() as db:
            row = db.query(ConversationSession).one()
            self.assertEqual(len(json.loads(row.provider_usage)), 1)
            self.assertEqual(json.loads(row.provider_usage)["r1"]["total_tokens"], 12)
            self.assertIsNone(row.credits_cost)
            self.assertTrue(row.usage_complete)
            self.assertEqual(row.duration_source, "relay_clock")
        history = "/api/v1/conversation/history"
        path = f"{history}/{bootstrap['session_id']}?view=unified"
        for _ in range(100):
            item = self.client.get(path).json()
            if item.get("message_count") == 2:
                break
            time.sleep(0.01)
        self.assertEqual(item["transcript_status"], "partial")
        self.assertEqual(item["model_ids"], [providers.QWEN_MODEL])
        self.assertEqual([(m["role"], m["text"]) for m in item["messages"]],
                         [("user", "Hi there"), ("agent", "Hello there")])
        listed = self.client.get(f"{history}?view=unified").json()["items"]
        self.assertEqual(len(listed), 1)
        self.assertNotIn("messages", listed[0])
        self.assertNotIn("preview", listed[0])
        self.assertEqual(self.client.get(history).json()["total"], 0)
        self.app.dependency_overrides[get_current_user] = lambda: User(openid="other")
        self.assertEqual(self.client.get(path).status_code, 404)
        self.assertEqual(self.client.delete(path).status_code, 404)
        self.app.dependency_overrides[get_current_user] = lambda: User(openid="learner")
        self.assertEqual(self.client.delete(path).status_code, 200)
        self.assertEqual(self.client.get(path).status_code, 404)

    def test_qwen_checkpoint_retries_and_missing_committed_turn_leaves_partial_history(self):
        events = [
            {"type": "conversation.item.input_audio_transcription.completed", "item_id": "u1", "transcript": "你好"},
            {"type": "response.audio_transcript.done", "response_id": "r1", "item_id": "a1", "transcript": "Bonjour"},
            {"type": "conversation.item.input_audio_transcription.completed", "item_id": "u1", "transcript": "duplicate"},
        ]
        save = conversation_transcripts._save_qwen_snapshot
        for mode in ("complete", "missing-turn", "disconnect"):
            with self.subTest(mode=mode):
                call_events = events + ([{"type": "input_audio_buffer.committed", "item_id": "u2"}]
                                        if mode == "missing-turn" else [])
                expected_status = "ready" if mode == "complete" else "partial"
                bootstrap = self.bootstrap()
                session_id = bootstrap["session_id"]
                writes = []

                def fail_once(*args):
                    writes.append(args[-1])
                    if len(writes) == 1:
                        raise RuntimeError("private failure details")
                    return save(*args)

                with patch.object(relay, "TRANSCRIPT_CHECKPOINT_SECONDS", 0.05), \
                        patch.object(conversation_transcripts, "_save_qwen_snapshot", side_effect=fail_once), self.connect(call_events):
                    with self.socket() as ws:
                        self.auth(ws, bootstrap)
                        self.assertEqual(ws.receive_json()["type"], "ready")
                        for _ in range(3):
                            self.assertTrue(ws.receive_json()["final"])
                        for _ in range(100):
                            with self.Session() as db:
                                row = db.query(ConversationSession).filter_by(session_id=session_id).one()
                                if row.transcript_message_count == 2:
                                    self.assertIsNone(row.ended_at)
                                    break
                            time.sleep(0.01)
                        else:
                            self.fail("finalized turns were not checkpointed before stop")
                        self.assertEqual(writes[:2], [False, False])
                        if mode == "disconnect":
                            ws.close()
                        else:
                            ws.send_json({"type": "stop"})
                            self.assertEqual(ws.receive_json()["type"], "ended")
                        for _ in range(100):
                            with self.Session() as db:
                                row = db.query(ConversationSession).filter_by(session_id=session_id).one()
                                if True in writes and row.ended_at and row.transcript_status == expected_status:
                                    break
                            time.sleep(0.01)
                        else:
                            self.fail("relay did not flush finalized speech after termination")
                history = self.client.get(f"/api/v1/conversation/history/{session_id}?view=unified").json()
                self.assertEqual(history["transcript_status"], expected_status)
                self.assertEqual([(m["role"], m["text"]) for m in history["messages"]],
                                 [("user", "你好"), ("agent", "Bonjour")])

    def test_initialization_rejection_is_free_and_private(self):
        bootstrap = self.bootstrap()
        captured = []
        with patch.object(relay, "enqueue_user_exception", side_effect=captured.append), \
                self.connect(reject=True), self.assertLogs("easyspeak.relay", level="WARNING") as logs:
            with self.socket() as ws:
                self.auth(ws, bootstrap)
                self.assertEqual(ws.receive_json()["type"], "error")
                self.assertEqual(ws.receive_json()["type"], "ended")
        self.assertNotIn("secret-never-log", str(logs.output))
        self.assertEqual(len(captured), 1)
        self.assertEqual(captured[0].definition.code, "qwen.relay.upstream_initialization_rejected")
        self.assertEqual(captured[0].session_id, bootstrap["session_id"])
        self.assertEqual(captured[0].identity.user_id, "learner")
        self.assertNotIn("secret-never-log", json.dumps(captured[0].metadata))
        with self.Session() as db:
            row = db.query(ConversationSession).one()
            self.assertEqual(row.accounted_seconds, 0)
            self.assertIsNone(db.query(UserQuota).one().active_session_id)

    def test_protocol_errors_are_queryable_with_distinct_admin_codes(self):
        from app.utils import user_exceptions as exception_service

        cases = [
            ({"reject": True}, "qwen.relay.upstream_initialization_rejected"),
            ({
                "events": [
                    {"type": "response.created", "response": {"id": "r1"}},
                    {
                        "type": "response.audio.delta",
                        "response_id": "r1",
                        "delta": base64.b64encode(bytes(96002)).decode(),
                    },
                ],
            }, "qwen.relay.invalid_output_pcm"),
        ]
        captured = []
        with patch.object(relay, "enqueue_user_exception", side_effect=captured.append), \
                patch.object(exception_service, "SessionLocal", self.Session):
            for options, _code in cases:
                bootstrap = self.bootstrap()
                with self.connect(**options):
                    with self.socket() as ws:
                        self.auth(ws, bootstrap)
                        first_type = "error" if options.get("reject") else "ready"
                        self.assertEqual(ws.receive_json()["type"], first_type)
                        if first_type == "ready":
                            self.assertEqual(ws.receive_json()["type"], "error")
                        self.assertEqual(ws.receive_json()["type"], "ended")
            exception_service.persist_user_exception_events(captured)
        response = self.client.get(
            "/api/v1/admin/user-exceptions",
            params={"days": 7, "kind": "system"},
        )
        self.assertEqual(response.status_code, 200, response.text)
        items = response.json()["items"]
        self.assertEqual(
            {item["error_code"] for item in items},
            {code for _, code in cases},
        )
        self.assertTrue(all(item["session_id"] for item in items))
        self.assertTrue(all(item["user_id"] == "learner" for item in items))
        self.assertNotIn("qwen-secret", response.text)

    def test_pcm_before_ready_is_rejected_without_charge(self):
        bootstrap = self.bootstrap()
        with self.connect(missing_updated=True):
            with self.socket() as ws:
                self.auth(ws, bootstrap)
                ws.send_bytes(bytes(640))
                self.assertEqual(ws.receive_json()["type"], "error")
                self.assertEqual(ws.receive_json()["type"], "ended")
        self.assertFalse(any(event["type"] == "input_audio_buffer.append" for event in self.upstream.received))
        with self.Session() as db:
            self.assertEqual(db.query(ConversationSession).one().accounted_seconds, 0)

    def test_server_deadline_without_client_timer(self):
        bootstrap = self.bootstrap()
        with self.Session() as db:
            db.query(ConversationSession).update({"session_limit_seconds": 1})
            db.commit()
        with self.connect():
            with self.socket() as ws:
                self.auth(ws, bootstrap)
                self.assertEqual(ws.receive_json()["type"], "ready")
                self.assertEqual(ws.receive_json()["type"], "ended")
        with self.Session() as db:
            row = db.query(ConversationSession).one()
            self.assertEqual(row.accounted_seconds, 1)
            self.assertFalse(row.usage_complete)
            self.assertTrue(self.upstream.closed)

    def test_odd_pcm_and_unknown_control_fail_closed(self):
        for payload in (b"x", {"type": "session.update", "instructions": "override"}):
            bootstrap = self.bootstrap()
            with self.connect():
                with self.socket() as ws:
                    self.auth(ws, bootstrap)
                    self.assertEqual(ws.receive_json()["type"], "ready")
                    if isinstance(payload, bytes):
                        ws.send_bytes(payload)
                    else:
                        ws.send_json(payload)
                    self.assertEqual(ws.receive_json()["type"], "error")
                    self.assertEqual(ws.receive_json()["type"], "ended")

    def test_malformed_control_is_recorded_as_invalid_control(self):
        bootstrap = self.bootstrap()
        captured = []
        with patch.object(relay, "enqueue_user_exception", side_effect=captured.append), \
                self.connect():
            with self.socket() as ws:
                self.auth(ws, bootstrap)
                self.assertEqual(ws.receive_json()["type"], "ready")
                ws.send_text("{not-json")
                self.assertEqual(ws.receive_json()["type"], "error")
                self.assertEqual(ws.receive_json()["type"], "ended")
        self.assertEqual(captured[0].definition.code, "qwen.relay.invalid_control")
        self.assertEqual(captured[0].session_id, bootstrap["session_id"])
        self.assertNotIn("not-json", json.dumps(captured[0].metadata))

    def test_heartbeat_persists_monotonic_practice_checkpoint(self):
        bootstrap = self.bootstrap()
        with self.connect():
            with self.socket() as ws:
                self.auth(ws, bootstrap)
                self.assertEqual(ws.receive_json()["type"], "ready")
                until, checkpoint = time.monotonic() + 7, 0
                while time.monotonic() < until:
                    with self.Session() as db:
                        checkpoint = db.query(ConversationSession).one().relay_active_seconds
                    if checkpoint > 0: break
                    time.sleep(0.05)
                self.assertGreaterEqual(checkpoint, 4.5)
                self.assertLess(checkpoint, 7)
                with self.Session() as db:
                    self.assertGreater(db.query(UserQuota).one().active_session_expires_at,
                                       sessions.now() + timedelta(seconds=10))
        with self.Session() as db:
            self.assertGreaterEqual(db.query(ConversationSession).one().relay_active_seconds, checkpoint)

    def test_orphan_only_uses_trusted_activity_and_settles_once(self):
        bootstrap = self.bootstrap()
        with self.Session() as db:
            row = db.query(ConversationSession).one()
            row.started_at = sessions.now() - timedelta(seconds=300)
            row.last_activity_at = row.started_at + timedelta(seconds=10000)
            row.relay_active_seconds = 12.1
            db.query(UserQuota).update({"active_session_expires_at": sessions.now() - timedelta(seconds=1)})
            db.commit()
            sessions.recover_orphans(db)
            sessions.recover_orphans(db)
            db.refresh(row)
            self.assertEqual(row.accounted_seconds, 13)
            self.assertEqual(row.relay_active_seconds, 12.1)
            self.assertIsNone(row.server_duration_seconds)
            self.assertEqual(row.duration_source, "relay_recovery")
            self.assertFalse(row.usage_complete)
            self.assertEqual(db.query(QuotaTransaction).filter_by(kind="consume").count(), 1)
            self.assertIsNone(db.query(UserQuota).one().active_session_id)

    def test_recovery_rechecks_renewed_lease_under_lock(self):
        bootstrap = self.bootstrap()
        with self.Session() as db:
            sessions.finalize_qwen(db, bootstrap["session_id"], 600, "relay_recovery")
            row = db.query(ConversationSession).one()
            self.assertIsNone(row.ended_at)
            self.assertEqual(row.accounted_seconds, 0)

    def test_control_and_input_traffic_bounds(self):
        for payload in (bytes(638), bytes(6402), bytes(12800), {"type": "playback", "response_id": "r", "played_samples": -1}):
            bootstrap = self.bootstrap()
            with self.connect():
                with self.socket() as ws:
                    self.auth(ws, bootstrap)
                    self.assertEqual(ws.receive_json()["type"], "ready")
                    if isinstance(payload, bytes): ws.send_bytes(payload)
                    else: ws.send_json(payload)
                    self.assertEqual(ws.receive_json()["type"], "error")
                    self.assertEqual(ws.receive_json()["type"], "ended")

    def test_output_queue_overload_and_missing_usage_are_not_zero_cost(self):
        events = [{"type": "response.created", "response": {"id": "r1"}},
                  {"type": "response.audio.delta", "response_id": "r1", "delta": base64.b64encode(bytes(96002)).decode()}]
        bootstrap = self.bootstrap()
        with self.connect(events):
            with self.socket() as ws:
                self.auth(ws, bootstrap)
                self.assertEqual(ws.receive_json()["type"], "ready")
                self.assertEqual(ws.receive_json()["type"], "error")
                self.assertEqual(ws.receive_json()["type"], "ended")
        with self.Session() as db:
            row = db.query(ConversationSession).one()
            self.assertFalse(row.usage_complete)
            self.assertIsNone(row.cost_fiat)
            self.assertIsNone(row.credits_cost)

    def test_slow_downstream_output_queue_fails_closed(self):
        from app.utils import user_exceptions as exception_service

        bootstrap = self.bootstrap()
        class SlowBrowser:
            client_state = WebSocketState.CONNECTED
            def __init__(self): self.events = []
            async def send_json(self, event):
                if event["type"] == "audio": await asyncio.sleep(2)
                self.events.append(event)
            async def receive(self): await asyncio.Event().wait()
            async def close(self, **kwargs): pass
        events = [{"type": "response.created", "response": {"id": "r"}}] + [
            {"type": "response.audio.delta", "response_id": "r", "delta": base64.b64encode(bytes(48000)).decode()}
            for _ in range(5)]
        browser = SlowBrowser()
        with self.Session() as db:
            self.assertEqual(sessions.consume_ticket(db, bootstrap["connection"]["ticket"]), bootstrap["session_id"])
        captured = []
        with patch.object(relay, "enqueue_user_exception", side_effect=captured.append), \
                patch.object(exception_service, "SessionLocal", self.Session):
            with self.connect(events):
                asyncio.run(relay.run_relay(browser, bootstrap["session_id"], self.settings))
            self.assertEqual(captured[0].definition.code, "qwen.relay.output_overload")
            exception_service.persist_user_exception_events(captured)
        self.assertTrue(any(event.get("type") == "error" for event in browser.events))
        self.assertNotIn(bootstrap["session_id"], relay._running)
        query = self.client.get("/api/v1/admin/user-exceptions", params={"days": 7})
        self.assertEqual(query.status_code, 200, query.text)
        self.assertIn("qwen.relay.output_overload", {item["error_code"] for item in query.json()["items"]})
        with self.Session() as db:
            row = db.query(ConversationSession).one()
            self.assertIsNotNone(row.ended_at)
            self.assertFalse(row.usage_complete)

    def test_normal_sized_pcm_burst_exceeds_bucket(self):
        bootstrap = self.bootstrap()
        with self.connect():
            with self.socket() as ws:
                self.auth(ws, bootstrap)
                self.assertEqual(ws.receive_json()["type"], "ready")
                for _ in range(3): ws.send_bytes(bytes(6400))
                self.assertEqual(ws.receive_json()["type"], "error")
                self.assertEqual(ws.receive_json()["type"], "ended")

    def test_missing_ready_times_out_without_charge(self):
        bootstrap = self.bootstrap()
        with self.connect(missing_updated=True):
            with self.socket() as ws:
                self.auth(ws, bootstrap)
                self.assertEqual(ws.receive_json()["type"], "error")
                self.assertEqual(ws.receive_json()["type"], "ended")
        with self.Session() as db:
            self.assertEqual(db.query(ConversationSession).one().accounted_seconds, 0)

    def test_identified_elevenlabs_concurrent_settlement_debits_once(self):
        with self.Session() as db:
            ensure_quota(db, "learner")
            row, _, _ = sessions.admit_session(db, "learner", "elevenlabs", "agent", None)
            row.conversation_id = "eleven-concurrent"
            db.commit()
        barrier, errors = threading.Barrier(2), []
        def finish():
            try:
                with self.Session() as db:
                    barrier.wait()
                    asyncio.run(settle_session(db, "learner", "eleven-concurrent", 25,
                                               api_base="unused", api_key="unused"))
            except Exception as exc: errors.append(exc)
        with patch("app.utils.quota.fetch_conversation_detail", AsyncMock(return_value=None)):
            threads = [threading.Thread(target=finish) for _ in range(2)]
            for thread in threads: thread.start()
            for thread in threads: thread.join(10)
        self.assertEqual(errors, [])
        with self.Session() as db:
            self.assertEqual(db.query(QuotaTransaction).filter_by(kind="consume").count(), 1)
            self.assertEqual(db.query(UserQuota).one().consumed_seconds, 25)

    def initiate_bound_elevenlabs_transcript(self):
        self.client.put("/api/v1/admin/conversation/config", json={"provider": "elevenlabs"})
        with patch.object(conversation, "_request_conversation_token", AsyncMock(return_value={
            "token": "short", "conversation_id": "vendor-bound",
        })):
            bootstrap = self.bootstrap()
        session_id = bootstrap["session_id"]
        with patch("app.utils.quota.fetch_conversation_detail", AsyncMock(return_value=None)):
            ended = self.client.post(f"/api/v1/conversation/sessions/{session_id}/end", json={"client_duration_seconds": 15})
        self.assertEqual(ended.status_code, 200)
        self.assertEqual(ended.json()["consumed_seconds"], 15)
        self.assertEqual(self.client.get("/api/v1/conversation/sessions/active").json()["application_state"], "none")
        return session_id

    def make_elevenlabs_transcript_due(self):
        with self.Session() as db:
            row = db.query(ConversationSession).one()
            row.transcript_next_attempt_at = sessions.now() - timedelta(seconds=1)
            db.commit()

    def test_elevenlabs_history_retries_bound_terminal_details_without_ledger_changes(self):
        session_id = self.initiate_bound_elevenlabs_transcript()
        path = f"/api/v1/conversation/history/{session_id}?view=unified"
        detail = {
            "conversation_id": "vendor-bound", "agent_id": "agent", "status": "done",
            "metadata": {"call_duration_secs": 23}, "transcript": [
                {"role": "user", "message": "Bonjour！", "producing_llm": "ignore-user-model"},
                {"role": "agent", "message": "你好", "producing_llm": "model-v1", "tool_results": [{"secret": "private tool"}]},
                {"role": "agent", "message": "", "tool_calls": [{"secret": "never store"}], "producing_llm": "ignore-tool-model"},
                {"role": "agent", "multivoice_message": {"parts": [{"text": "À bientôt"}]}, "interrupted": True},
                {"role": "system", "message": "never store prompt"},
            ],
        }
        fetch = AsyncMock(side_effect=[{**detail, "agent_id": "not-the-agent"}, {**detail, "status": "processing"}, detail])
        with patch("app.utils.quota.fetch_conversation_detail", fetch):
            self.assertEqual(self.client.get(path).status_code, 404)
            self.assertEqual(self.client.get("/api/v1/conversation/history?view=unified").json()["total"], 0)
            fetch.assert_not_awaited()
            for attempt in range(3):
                self.make_elevenlabs_transcript_due()
                asyncio.run(sync_due_elevenlabs_transcripts(self.Session, self.settings))
                if attempt < 2:
                    self.assertEqual(self.client.get(path).status_code, 404)
            self.assertEqual(fetch.await_count, 3)
            self.assertTrue(all(call.args[-1] == "vendor-bound" and call.kwargs == {"transcript": True}
                                for call in fetch.await_args_list))
            item = self.client.get(path).json()
            self.assertEqual(fetch.await_count, 3)
        self.assertEqual((item["provider"], item["transcript_status"], item["duration_seconds"]),
                         ("elevenlabs", "partial", 23))
        self.assertEqual(item["model_ids"], ["model-v1"])
        self.assertFalse(item["model_attribution_complete"])
        self.assertEqual(item["messages"], [
            {"role": "user", "text": "Bonjour！", "interrupted": False},
            {"role": "agent", "text": "你好", "interrupted": False},
            {"role": "agent", "text": "À bientôt", "interrupted": True},
        ])
        with self.Session() as db:
            self.assertEqual(db.query(UserQuota).one().consumed_seconds, 15)
            self.assertEqual(db.query(QuotaTransaction).filter_by(kind="consume").count(), 1)
            self.assertEqual(db.query(ConversationSession).one().provider_model, "agent")

    def test_elevenlabs_late_settlement_snapshot_recovers_unavailable_text(self):
        session_id = self.initiate_bound_elevenlabs_transcript()
        with self.Session() as db:
            row = db.query(ConversationSession).one()
            row.transcript_status = "unavailable"
            row.transcript_next_attempt_at = None
            db.commit()
        detail = {"conversation_id": "vendor-bound", "agent_id": "agent", "status": "done",
                  "metadata": {"call_duration_secs": 15}, "transcript": [
                      {"role": "user", "message": "hola"},
                      {"role": "agent", "message": "你好", "producing_llm": "model-v1"},
                  ]}
        async def finish():
            with self.Session() as db:
                await settle_session(db, "learner", "vendor-bound", 15, api_base="unused", api_key="unused")
            await conversation_transcripts.drain_transcript_writes()

        with patch("app.utils.quota.fetch_conversation_detail", AsyncMock(return_value=detail)):
            asyncio.run(finish())
        item = self.client.get(f"/api/v1/conversation/history/{session_id}?view=unified").json()
        self.assertEqual(item["transcript_status"], "ready")
        self.assertEqual(item["model_ids"], ["model-v1"])
        with self.Session() as db:
            self.assertEqual(db.query(UserQuota).one().consumed_seconds, 15)

    def test_elevenlabs_detail_http_logging_omits_privileged_identifier(self):
        client = httpx.AsyncClient
        transport = httpx.MockTransport(lambda request: httpx.Response(200, json={"transcript": ["private speech"]}))
        with patch("app.utils.quota.httpx.AsyncClient", lambda **kwargs: client(transport=transport, **kwargs)):
            with self.assertLogs("httpx", level="INFO") as logs:
                detail = asyncio.run(fetch_conversation_detail("https://example.invalid", "test-only", "private-id"))
                logging.getLogger("httpx").info("unrelated HTTP activity")
        self.assertEqual(detail["transcript"], ["private speech"])
        self.assertEqual(logs.output, ["INFO:httpx:unrelated HTTP activity"])

    def test_elevenlabs_history_delete_wins_against_in_flight_retry(self):
        session_id = self.initiate_bound_elevenlabs_transcript()
        path = f"/api/v1/conversation/history/{session_id}?view=unified"
        detail = {"conversation_id": "vendor-bound", "agent_id": "agent", "status": "done",
                  "metadata": {"call_duration_secs": 15}, "transcript": []}
        self.make_elevenlabs_transcript_due()
        with patch("app.utils.quota.fetch_conversation_detail", AsyncMock(return_value=detail)):
            asyncio.run(sync_due_elevenlabs_transcripts(self.Session, self.settings))
        self.assertEqual(self.client.get(path).json()["transcript_status"], "pending")

        async def delayed_result(*args, **kwargs):
            self.assertEqual(self.client.delete(path).status_code, 200)
            return {**detail, "transcript": [{"role": "agent", "message": "late transcript", "producing_llm": "late-model"}]}

        self.make_elevenlabs_transcript_due()
        with patch("app.utils.quota.fetch_conversation_detail", AsyncMock(side_effect=delayed_result)):
            asyncio.run(sync_due_elevenlabs_transcripts(self.Session, self.settings))
        self.assertEqual(self.client.get(path).status_code, 404)
        with self.Session() as db:
            row = db.query(ConversationSession).one()
            self.assertEqual(row.transcript_status, "deleted")
            self.assertIsNotNone(row.transcript_deleted_at)
            self.assertIsNone(row.transcript_json)
            self.assertIsNone(row.transcript_models_json)
            self.assertIsNone(row.transcript_next_attempt_at)

    def test_elevenlabs_transcript_permission_denial_is_unavailable_without_retry(self):
        self.initiate_bound_elevenlabs_transcript()
        self.make_elevenlabs_transcript_due()
        with patch("app.utils.quota.fetch_conversation_detail", AsyncMock(side_effect=TranscriptAccessUnavailable(403))) as fetch:
            for _ in range(2):
                asyncio.run(sync_due_elevenlabs_transcripts(self.Session, self.settings))
            fetch.assert_awaited_once()
        with self.Session() as db:
            row = db.query(ConversationSession).one()
            self.assertEqual(row.transcript_status, "unavailable")
            self.assertIsNone(row.transcript_next_attempt_at)
            self.assertEqual(db.query(UserQuota).one().consumed_seconds, 15)

    def test_missing_elevenlabs_identity_uses_idempotent_unverified_fallback(self):
        self.client.put("/api/v1/admin/conversation/config", json={"provider": "elevenlabs"})
        with patch.object(conversation, "_request_conversation_token", AsyncMock(return_value={"token": "short"})):
            bootstrap = self.bootstrap()
        path = f"/api/v1/conversation/sessions/{bootstrap['session_id']}/end"
        first = self.client.post(path, json={"client_duration_seconds": 900}).json()
        second = self.client.post(path, json={"client_duration_seconds": 1}).json()
        self.assertEqual(first, second)
        self.assertEqual(first["consumed_seconds"], 600)
        self.assertEqual(first["status"], "settled_unverified")
        self.assertFalse(first["verified"])
        with self.Session() as db:
            row = db.query(ConversationSession).one()
            self.assertIsNone(row.provider_session_id)
            self.assertEqual(row.transcript_status, "unavailable")
            self.assertIsNone(row.transcript_next_attempt_at)
            self.assertIsNone(row.server_duration_seconds)
            self.assertIsNone(row.credits_cost)
            self.assertEqual(row.duration_source, "client_unverified")
            self.assertIsNone(db.query(UserQuota).one().active_session_id)
            self.assertEqual(db.query(QuotaTransaction).filter_by(kind="consume").count(), 1)

    def test_legacy_missing_identity_end_handle_releases_lease_without_vendor_identity(self):
        token_mock = AsyncMock(return_value={"token": "short"})
        detail_mock = AsyncMock(side_effect=AssertionError("App handles must not reach vendor detail"))
        with patch.object(conversation, "_request_conversation_token", token_mock), patch(
                "app.utils.quota.fetch_conversation_detail", detail_mock):
            first = self.client.get("/api/v1/conversation/token")
            self.assertEqual(first.status_code, 200)
            handle = first.json()["conversation_id"]
            self.assertIsInstance(handle, str)
            with self.Session() as db:
                row = db.query(ConversationSession).one()
                self.assertEqual(handle, row.session_id)
                self.assertIsNone(row.conversation_id)
                self.assertIsNone(row.provider_session_id)
            self.assertEqual(self.client.get("/api/v1/conversation/token").status_code, 409)
            self.app.dependency_overrides[get_current_user] = lambda: User(openid="other")
            path = "/api/v1/conversation/session-end"
            self.assertEqual(self.client.post(path, json={"conversation_id": handle,
                "client_duration_seconds": 50}).status_code, 403)
            self.app.dependency_overrides[get_current_user] = lambda: User(openid="learner")
            first_end = self.client.post(path, json={"conversation_id": handle,
                "client_duration_seconds": 25})
            duplicate = self.client.post(path, json={"conversation_id": handle,
                "client_duration_seconds": 200})
            self.assertEqual(first_end.status_code, 200)
            self.assertEqual(first_end.json(), duplicate.json())
            self.assertEqual(first_end.json()["consumed_seconds"], 25)
            self.assertFalse(first_end.json()["verified"])
            restarted = self.client.get("/api/v1/conversation/token")
            self.assertEqual(restarted.status_code, 200)
            self.assertNotEqual(restarted.json()["conversation_id"], handle)
            detail_mock.assert_not_called()
        with self.Session() as db:
            row = db.query(ConversationSession).filter_by(session_id=handle).one()
            self.assertIsNone(row.conversation_id)
            self.assertIsNone(row.server_duration_seconds)
            self.assertIsNone(row.credits_cost)
            self.assertEqual(row.duration_source, "client_unverified")
            self.assertEqual(db.query(QuotaTransaction).filter_by(kind="consume").count(), 1)
            self.assertEqual(db.query(UserQuota).one().consumed_seconds, 25)

    def test_legacy_end_rejects_qwen_app_handle(self):
        bootstrap = self.bootstrap()
        with patch("app.utils.quota.fetch_conversation_detail", AsyncMock()) as detail:
            response = self.client.post("/api/v1/conversation/session-end", json={
                "conversation_id": bootstrap["session_id"], "client_duration_seconds": 50})
            self.assertEqual(response.status_code, 403)
            detail.assert_not_called()
        with self.Session() as db:
            self.assertIsNone(db.query(ConversationSession).one().ended_at)

    def test_concurrent_admission_and_settlement(self):
        barrier = threading.Barrier(2)
        results, errors = [], []
        def admit():
            try:
                with self.Session() as db:
                    ensure_quota(db, "learner")
                    barrier.wait()
                    try:
                        row, _, _ = sessions.admit_session(db, "learner", "qwen", providers.QWEN_MODEL, "cn-beijing")
                        results.append(row.session_id)
                    except Exception as exc:
                        errors.append(exc)
            except Exception as exc:
                errors.append(exc)
        threads = [threading.Thread(target=admit) for _ in range(2)]
        for thread in threads: thread.start()
        for thread in threads: thread.join(10)
        self.assertEqual(len(results), 1)
        self.assertEqual(len(errors), 1)
        self.assertEqual(getattr(errors[0], "status_code", None), 409)
        barrier = threading.Barrier(2)
        errors.clear()
        def finish():
            try:
                with self.Session() as db:
                    barrier.wait()
                    sessions.finalize_qwen(db, results[0], 15)
            except Exception as exc: errors.append(exc)
        threads = [threading.Thread(target=finish) for _ in range(2)]
        for thread in threads: thread.start()
        for thread in threads: thread.join(10)
        self.assertEqual(errors, [])
        with self.Session() as db:
            self.assertEqual(db.query(ConversationSession).one().accounted_seconds, 15)
            self.assertEqual(db.query(QuotaTransaction).filter_by(kind="consume").count(), 1)


    def terminate(self, **target):
        result = self.client.post('/api/v1/conversation/sessions/terminate', json=target)
        self.assertEqual(result.status_code, 200, result.text)
        self.assertEqual(result.headers['cache-control'], 'no-store')
        return result.json()

    def assert_validation_response(self, response, error_type, location):
        self.assertEqual(response.status_code, 422, response.text)
        self.assertEqual(response.headers.get('cache-control'), 'no-store')
        body = response.json()
        self.assertEqual(set(body), {'detail'})
        self.assertIsInstance(body['detail'], list)
        self.assertEqual(len(body['detail']), 1)
        error = body['detail'][0]
        self.assertEqual(error['type'], error_type)
        self.assertEqual(error['loc'], location)
        self.assertIsInstance(error['msg'], str)
        self.assertIn('input', error)

    def assert_no_validation_admission(self):
        from app.models.quota import ConversationStartAttempt
        with self.Session() as db:
            self.assertEqual(db.query(ConversationSession).count(), 0)
            self.assertEqual(db.query(ConversationStartAttempt).count(), 0)
            self.assertEqual(db.query(UserQuota).count(), 0)

    def test_invalid_uuid_controls_are_no_store_before_admission(self):
        cases = (
            ('sessions', 'start_attempt_id'),
            ('sessions/terminate', 'start_attempt_id'),
            ('sessions/terminate', 'session_id'),
        )
        with patch.object(conversation, '_request_conversation_token', AsyncMock()) as vendor:
            for path, field in cases:
                with self.subTest(path=path, field=field):
                    response = self.client.post('/api/v1/conversation/' + path, json={field: 'not-a-uuid'})
                    self.assert_validation_response(response, 'uuid_parsing', ['body', field])
            vendor.assert_not_called()
        self.assert_no_validation_admission()

    def test_malformed_conversation_json_and_bodies_are_no_store(self):
        cases = (
            ('sessions', '{', 'json_invalid', ['body', 1]),
            ('sessions/terminate', '{', 'json_invalid', ['body', 1]),
            ('sessions', '[]', 'model_attributes_type', ['body']),
            ('sessions/terminate', '[]', 'model_attributes_type', ['body']),
            ('sessions', '"not-an-object"', 'model_attributes_type', ['body']),
            ('sessions/terminate', 'null', 'missing', ['body']),
            ('sessions/terminate', '', 'missing', ['body']),
        )
        with patch.object(conversation, '_request_conversation_token', AsyncMock()) as vendor:
            for path, body, error_type, location in cases:
                with self.subTest(path=path, body=body):
                    response = self.client.post('/api/v1/conversation/' + path,
                        content=body, headers={'Content-Type': 'application/json'})
                    self.assert_validation_response(response, error_type, location)
            vendor.assert_not_called()
        self.assert_no_validation_admission()
        # The namespace-local route class must not change the global validation policy.
        admin_error = self.client.put('/api/v1/admin/conversation/config', json=[])
        self.assertEqual(admin_error.status_code, 422)
        self.assertNotIn('cache-control', admin_error.headers)

    def test_stop_before_bootstrap_is_durable_and_duplicate_attempt_never_reissues(self):
        import uuid
        attempt = str(uuid.uuid4())
        self.assertEqual(self.terminate(start_attempt_id=attempt)['application_state'], 'revoked')
        self.terminate(start_attempt_id=attempt)
        # An independent DB session / request observes the tombstone.
        with patch.object(conversation, '_request_conversation_token', AsyncMock()) as vendor:
            for provider in ('elevenlabs', 'qwen'):
                self.client.put('/api/v1/admin/conversation/config', json={'provider': provider})
                response = self.client.post('/api/v1/conversation/sessions', json={'start_attempt_id': attempt})
                self.assertEqual(response.status_code, 409)
            vendor.assert_not_called()
        with self.Session() as db:
            self.assertEqual(db.query(ConversationSession).count(), 0)
        fresh = str(uuid.uuid4())
        first = self.client.post('/api/v1/conversation/sessions', json={'start_attempt_id': fresh}).json()
        duplicate = self.client.post('/api/v1/conversation/sessions', json={'start_attempt_id': fresh})
        self.assertEqual(duplicate.status_code, 409)
        self.terminate(start_attempt_id=fresh)
        with self.Session() as db:
            self.assertIsNone(sessions.consume_ticket(db, first['connection']['ticket']))
            self.assertIsNone(db.query(ConversationSession).one().ended_at)
        self.assertEqual(self.client.post('/api/v1/conversation/sessions', json={'start_attempt_id': fresh}).status_code, 409)

    def test_control_owner_expired_history_and_stale_stop_cannot_release_fresh_claim(self):
        import uuid
        empty = self.client.get('/api/v1/conversation/sessions/active')
        self.assertEqual(empty.headers['cache-control'], 'no-store')
        self.assertEqual(empty.json()['application_state'], 'none')
        self.assertEqual(self.client.post('/api/v1/conversation/sessions/terminate', json={}).status_code, 422)
        self.assertEqual(self.client.post('/api/v1/conversation/sessions/terminate', json={'session_id': str(uuid.uuid4())}).status_code, 404)
        a = self.bootstrap()
        with self.Session() as db:
            quota = db.query(UserQuota).one()
            quota.active_session_expires_at = sessions.now() - timedelta(seconds=1)
            db.commit()
        active = self.client.get('/api/v1/conversation/sessions/active').json()
        self.assertEqual(active['application_state'], 'expired')
        self.assertNotIn('connection', active)
        self.app.dependency_overrides[get_current_user] = lambda: User(openid='other')
        self.assertEqual(self.client.get('/api/v1/conversation/sessions/active').json()['application_state'], 'none')
        self.assertEqual(self.client.post('/api/v1/conversation/sessions/terminate', json={'session_id': a['session_id']}).status_code, 404)
        self.app.dependency_overrides[get_current_user] = lambda: User(openid='learner')
        self.terminate(session_id=a['session_id'])
        b = self.bootstrap()
        self.terminate(session_id=a['session_id'])
        with self.Session() as db:
            self.assertEqual(db.query(UserQuota).filter_by(openid='learner').one().active_session_id, b['session_id'])

    def test_delayed_eleven_token_cannot_return_credentials_or_extend_b(self):
        import uuid
        attempt = str(uuid.uuid4())
        entered, release = threading.Event(), threading.Event()
        async def delayed(*args):
            entered.set()
            while not release.is_set():
                await asyncio.sleep(.01)
            return {'token': 'discard-old-secret', 'conversation_id': 'old-provider-id'}
        self.client.put('/api/v1/admin/conversation/config', json={'provider': 'elevenlabs'})
        result = []
        with patch.object(conversation, '_request_conversation_token', delayed):
            thread = threading.Thread(target=lambda: result.append(self.client.post(
                '/api/v1/conversation/sessions', json={'start_attempt_id': attempt})))
            thread.start()
            self.assertTrue(entered.wait(3))
            duplicate = self.client.post('/api/v1/conversation/sessions', json={'start_attempt_id': attempt})
            self.assertEqual(duplicate.status_code, 409)
            stopped = self.terminate(start_attempt_id=attempt)
            self.assertEqual(stopped['transport_state'], 'unconfirmed')
            self.client.put('/api/v1/admin/conversation/config', json={'provider': 'qwen'})
            b = self.bootstrap()
            with self.Session() as db:
                expiry = db.query(UserQuota).one().active_session_expires_at
            release.set()
            thread.join(3)
        self.assertFalse(thread.is_alive())
        self.assertEqual(result[0].status_code, 409)
        self.assertNotIn('discard-old-secret', result[0].text)
        with self.Session() as db:
            quota = db.query(UserQuota).one()
            self.assertEqual(quota.active_session_id, b['session_id'])
            self.assertEqual(quota.active_session_expires_at, expiry)
            self.assertIsNone(db.query(ConversationSession).filter_by(session_id=stopped['session_id']).one().ended_at)

    def test_draining_a_survives_b_admission_and_finalizes_once_without_releasing_b(self):
        a = self.bootstrap()
        with self.Session() as db:
            sessions.consume_ticket(db, a['connection']['ticket'])
        self.terminate(session_id=a['session_id'])
        b = self.bootstrap()
        with self.Session() as db:
            sessions.recover_orphans(db)
            self.assertIsNone(db.query(ConversationSession).filter_by(session_id=a['session_id']).one().ended_at)
            sessions.finalize_qwen(db, a['session_id'], 2.2, usage='{"final": true}', complete=True)
            sessions.finalize_qwen(db, a['session_id'], 20)
            row = db.query(ConversationSession).filter_by(session_id=a['session_id']).one()
            self.assertEqual(row.accounted_seconds, 3)
            self.assertEqual(row.provider_usage, '{"final": true}')
            self.assertTrue(row.usage_complete)
            self.assertEqual(db.query(UserQuota).one().active_session_id, b['session_id'])
            self.assertEqual(db.query(QuotaTransaction).filter_by(kind='consume').count(), 1)

    def test_qwen_persisted_stop_cancels_other_worker_connect_readiness_and_active(self):
        for stage in ('connect', 'readiness', 'active'):
            with self.subTest(stage=stage):
                entered, closed = threading.Event(), threading.Event()
                @asynccontextmanager
                async def delayed_connect(*args, **kwargs):
                    try:
                        if stage == 'connect':
                            entered.set()
                            await asyncio.sleep(10)
                        upstream = FakeUpstream(missing_updated=stage == 'readiness')
                        if stage == 'readiness':
                            entered.set()
                        yield upstream
                    finally:
                        closed.set()
                a = self.bootstrap()
                with self.client, patch.object(relay, 'connect', delayed_connect):
                    with self.socket() as ws:
                        self.auth(ws, a)
                        if stage == 'active':
                            self.assertEqual(ws.receive_json()['type'], 'ready')
                        else:
                            self.assertTrue(entered.wait(2))
                        stamp = time.monotonic()
                        # Simulates another process: DB commit only, no _running access/signaling.
                        with self.Session() as db:
                            sessions.terminate_session(db, 'learner', session_id=a['session_id'])
                        self.assertEqual(ws.receive_json()['type'], 'ended')
                        self.assertLess(time.monotonic() - stamp, 1.5)
                        self.assertTrue(closed.is_set())
                with self.Session() as db:
                    row = db.query(ConversationSession).filter_by(session_id=a['session_id']).one()
                    self.assertIsNotNone(row.transport_closed_at)
                    if stage != 'active': self.assertEqual(row.accounted_seconds, 0)

    def test_concurrent_same_attempt_and_stop_share_durable_admission_lock(self):
        import uuid
        for race in ('duplicate', 'stop'):
            attempt = str(uuid.uuid4())
            barrier = threading.Barrier(2)
            results, errors = [], []
            def run(stop):
                try:
                    with self.Session() as db:
                        ensure_quota(db, 'learner')
                        barrier.wait()
                        if stop:
                            results.append(sessions.terminate_session(db, 'learner', start_attempt_id=attempt))
                        else:
                            row, _, _ = sessions.admit_session(db, 'learner', 'qwen', providers.QWEN_MODEL, 'cn-beijing', attempt)
                            results.append(row.session_id)
                except Exception as exc:
                    errors.append(exc)
            threads = [threading.Thread(target=run, args=(False,)), threading.Thread(target=run, args=(race == 'stop',))]
            for thread in threads: thread.start()
            for thread in threads: thread.join(5)
            self.assertTrue(all(not thread.is_alive() for thread in threads))
            self.assertTrue(all(getattr(error, 'status_code', None) == 409 for error in errors), errors)
            self.terminate(start_attempt_id=attempt)
            with self.Session() as db:
                from app.models.quota import ConversationStartAttempt
                record = db.query(ConversationStartAttempt).filter_by(openid='learner', start_attempt_id=attempt).one()
                self.assertIsNotNone(record.cancelled_at)
                if record.session_id:
                    self.assertIsNotNone(db.query(ConversationSession).filter_by(session_id=record.session_id).one().stop_requested_at)
                self.assertIsNone(db.query(UserQuota).one().active_session_id)
            self.assertEqual(self.client.post('/api/v1/conversation/sessions', json={'start_attempt_id': attempt}).status_code, 409)
            if race == 'duplicate':
                self.assertEqual(len(errors), 1)
                self.assertEqual(len(results), 1)

    def test_late_eleven_settlement_after_b_never_releases_b_or_charges_twice(self):
        self.client.put('/api/v1/admin/conversation/config', json={'provider': 'elevenlabs'})
        with patch.object(conversation, '_request_conversation_token', AsyncMock(return_value={'token': 'A-token'})):
            a = self.bootstrap()
        self.terminate(session_id=a['session_id'])
        self.client.put('/api/v1/admin/conversation/config', json={'provider': 'qwen'})
        b = self.bootstrap()
        for _ in range(2):
            response = self.client.post('/api/v1/conversation/sessions/' + a['session_id'] + '/end', json={'client_duration_seconds': 13})
            self.assertEqual(response.status_code, 200, response.text)
        with self.Session() as db:
            quota = db.query(UserQuota).one()
            self.assertEqual(quota.active_session_id, b['session_id'])
            self.assertEqual(quota.consumed_seconds, 13)
            self.assertEqual(db.query(QuotaTransaction).filter_by(kind='consume').count(), 1)

    def test_provider_switch_and_same_provider_restart_use_current_config_and_fresh_credentials(self):
        import uuid
        vendor = AsyncMock(side_effect=[{'token': 'fresh-eleven-1'}, {'token': 'fresh-eleven-2'}])
        previous, tickets = None, []
        with patch.object(conversation, '_request_conversation_token', vendor):
            for provider in ('elevenlabs', 'qwen', 'qwen', 'elevenlabs'):
                self.client.put('/api/v1/admin/conversation/config', json={'provider': provider})
                response = self.client.post('/api/v1/conversation/sessions', json={'start_attempt_id': str(uuid.uuid4())})
                self.assertEqual(response.status_code, 200, response.text)
                call = response.json()
                self.assertEqual(call['provider'], provider)
                self.assertNotEqual(call['session_id'], previous)
                tickets.append(call['connection'].get('ticket') or call['connection'].get('token'))
                previous = call['session_id']
                self.terminate(session_id=previous)
        self.assertEqual(len(set(tickets)), 4)
        self.assertEqual(vendor.await_count, 2)


class ConversationMigrationTest(unittest.TestCase):
    def test_populated_legacy_and_repeated_migration(self):
        engine = create_engine("sqlite://")
        self.addCleanup(engine.dispose)
        with engine.begin() as conn:
            conn.execute(text("CREATE TABLE conversation_sessions (id INTEGER PRIMARY KEY, conversation_id VARCHAR(64), status VARCHAR(16))"))
            conn.execute(text("INSERT INTO conversation_sessions VALUES (1, 'old-id', 'settled')"))
            conn.execute(text("CREATE TABLE user_quota (openid VARCHAR(64) PRIMARY KEY)"))
        ensure_conversation_schema(engine)
        ensure_conversation_schema(engine)
        with engine.connect() as conn:
            row = conn.execute(text("SELECT session_id, provider, provider_session_id, duration_source FROM conversation_sessions")).one()
            self.assertEqual(len(row[0]), 36)
            self.assertEqual(tuple(row[1:]), ("elevenlabs", "old-id", "provider_reported"))
        self.assertIn("active_session_id", {col["name"] for col in inspect(engine).get_columns("user_quota")})
        self.assertTrue({'transport_expires_at', 'transport_closed_at'} <= {col['name'] for col in inspect(engine).get_columns('conversation_sessions')})
        self.assertEqual(inspect(engine).get_pk_constraint('conversation_start_attempts')['constrained_columns'], ['openid', 'start_attempt_id'])
        with engine.begin() as conn:
            conn.execute(text("INSERT INTO conversation_start_attempts (openid, start_attempt_id, cancelled_at, created_at) VALUES ('owner', 'attempt', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)"))
        ensure_conversation_schema(engine)
        with engine.connect() as conn:
            self.assertEqual(conn.execute(text('SELECT COUNT(*) FROM conversation_start_attempts WHERE cancelled_at IS NOT NULL')).scalar(), 1)

    def test_fresh_schema_repeated(self):
        engine = create_engine("sqlite://")
        self.addCleanup(engine.dispose)
        Base.metadata.create_all(engine)
        ensure_conversation_schema(engine)
        ensure_conversation_schema(engine)

    def test_postgresql_attempt_and_transport_schema_compile(self):
        from sqlalchemy.dialects import postgresql
        from sqlalchemy.schema import CreateTable, CreateColumn
        from app.models.quota import ConversationStartAttempt
        dialect = postgresql.dialect()
        ddl = str(CreateTable(ConversationStartAttempt.__table__).compile(dialect=dialect))
        self.assertIn('PRIMARY KEY (openid, start_attempt_id)', ddl)
        self.assertIn('FOREIGN KEY(openid) REFERENCES users (openid)', ddl)
        for name in ('cancelled_at', 'created_at'):
            self.assertIn(name + ' TIMESTAMP WITHOUT TIME ZONE', ddl)
        for name in ('transport_expires_at', 'transport_closed_at'):
            column = str(CreateColumn(ConversationSession.__table__.c[name]).compile(dialect=dialect))
            self.assertEqual(column, name + ' TIMESTAMP WITHOUT TIME ZONE')

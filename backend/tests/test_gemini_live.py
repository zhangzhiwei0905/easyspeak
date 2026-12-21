"""No-network Gemini Live provider contracts, admission, relay, transcripts, and accounting tests."""
import asyncio
import base64
import json
import tempfile
import unittest
from contextlib import asynccontextmanager
from types import SimpleNamespace
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

import app.models
from app.database import Base, get_db
from app.models.quota import ConversationSession, UserQuota
from app.models.user import User
from app.routers import admin, conversation
from app.routers.auth import get_current_user
from app.utils import (
    conversation_policy,
    conversation_provider as providers,
    conversation_sessions as sessions,
    gemini_relay,
    qwen_relay,
    ratelimit,
)
from app.utils.provider import set_setting


class FakeGeminiUpstream:
    def __init__(self, *, reject_setup=False, missing_setup=False, on_realtime=None, opening_events=()):
        self.received = []
        self.reject_setup = reject_setup
        self.missing_setup = missing_setup
        self.on_realtime = on_realtime
        self.opening_events = list(opening_events)
        self.realtime_count = 0
        self.closed = False
        self.queue = asyncio.Queue()

    async def recv(self):
        value = await self.queue.get()
        await asyncio.sleep(0.01)
        return value

    async def send(self, raw):
        event = json.loads(raw)
        self.received.append(event)
        if "setup" in event:
            if self.reject_setup:
                self.queue.put_nowait(json.dumps({"error": {"message": "secret-api-key-never-log"}}))
            elif not self.missing_setup:
                # Google BidiGenerateContent often sends binary UTF-8 WebSocket frames.
                self.queue.put_nowait(json.dumps({"setupComplete": {}}).encode("utf-8"))
        elif "clientContent" in event:
            for item in self.opening_events:
                self.queue.put_nowait(item if isinstance(item, (str, bytes)) else json.dumps(item))
        elif "realtimeInput" in event:
            self.realtime_count += 1
            if self.on_realtime:
                for item in self.on_realtime(self.realtime_count, event):
                    self.queue.put_nowait(item if isinstance(item, (str, bytes)) else json.dumps(item))

    def __aiter__(self):
        return self

    async def __anext__(self):
        return await self.recv()


class GeminiLiveTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.engine = create_engine(
            f"sqlite:///{self.tmp.name}/test.db",
            connect_args={"check_same_thread": False, "timeout": 10},
        )
        self.addCleanup(self.engine.dispose)
        Base.metadata.create_all(self.engine)
        self.Session = sessionmaker(bind=self.engine, autoflush=False)
        self.settings = SimpleNamespace(
            APP_VERSION="0.27.4",
            ELEVENLABS_API_KEY="eleven-secret",
            ELEVENLABS_AGENT_ID="agent",
            ELEVENLABS_API_BASE="https://example.invalid",
            QWEN_REALTIME_API_KEY="qwen-secret",
            QWEN_REALTIME_WORKSPACE_ID="workspace-123",
            QWEN_REALTIME_REGION="cn-beijing",
            QWEN_REALTIME_MODEL=providers.QWEN_MODEL,
            GEMINI_API_KEY="gemini-secret-key",
            GEMINI_LIVE_MODEL="gemini-live-1",
            GEMINI_LIVE_VOICE="Aoede",
            GEMINI_LIVE_API_VERSION="v1beta",
            GEMINI_LIVE_THINKING_LEVEL="minimal",
            GEMINI_PROXY="",
            CONVERSATION_ALLOWED_ORIGINS="http://testserver",
            CONVERSATION_MIN_START_SECONDS=60,
            CONVERSATION_GIFT_MINUTES=15,
        )
        for module in (providers, sessions, qwen_relay, gemini_relay, conversation):
            patcher = patch.object(module, "get_settings", return_value=self.settings)
            patcher.start()
            self.addCleanup(patcher.stop)
        for module in (qwen_relay, gemini_relay):
            patcher = patch.object(module, "SessionLocal", self.Session)
            patcher.start()
            self.addCleanup(patcher.stop)
        ratelimit._buckets.clear()
        with self.Session() as db:
            db.add_all([User(openid="learner"), User(openid="other")])
            set_setting(db, providers.PROVIDER_KEY, "gemini")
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

    def connect(self, *, expected_proxy=None, **kwargs):
        expected_url = (
            "wss://generativelanguage.googleapis.com/ws/"
            f"google.ai.generativelanguage.{self.settings.GEMINI_LIVE_API_VERSION}.GenerativeService.BidiGenerateContent"
        )

        @asynccontextmanager
        async def fake_connect(url, **options):
            self.assertEqual(url, expected_url)
            self.assertNotIn("gemini-secret-key", url)
            self.assertEqual(options["additional_headers"], {"x-goog-api-key": "gemini-secret-key"})
            self.assertEqual(options["proxy"], expected_proxy)
            upstream = FakeGeminiUpstream(**kwargs)
            self.upstream = upstream
            try:
                yield upstream
            finally:
                upstream.closed = True

        return patch.object(gemini_relay, "connect", fake_connect)

    def bootstrap(self):
        response = self.client.post("/api/v1/conversation/sessions")
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.headers["cache-control"], "no-store")
        return response.json()

    def socket(self):
        return self.client.websocket_connect("/api/v1/conversation/relay", headers={"origin": "http://testserver"})

    def test_gemini_readiness_validation_and_legacy_settings_compatibility(self):
        with self.Session() as db:
            config = providers.provider_config(db)
            self.assertTrue(config["providers"]["gemini"]["ready"])
            self.assertEqual(config["providers"]["gemini"]["model"], "gemini-live-1")
            self.assertIsNone(config["providers"]["gemini"]["region"])

        for raw_level, expected_level in (("minimal", "minimal"), ("LOW", "low"), ("", None)):
            self.settings.GEMINI_LIVE_THINKING_LEVEL = raw_level
            self.assertEqual(providers.gemini_thinking_level(self.settings), expected_level)
            self.assertTrue(providers.gemini_url(self.settings).endswith("BidiGenerateContent"))
        self.settings.GEMINI_LIVE_THINKING_LEVEL = "minimal"

        self.settings.GEMINI_PROXY = "http://host.docker.internal:7890"
        self.assertEqual(providers.gemini_proxy(self.settings), "http://host.docker.internal:7890")
        self.assertTrue(
            providers.gemini_url(self.settings).endswith(
                "google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent"
            )
        )

        invalid_cases = [
            {"GEMINI_API_KEY": ""},
            {"GEMINI_LIVE_MODEL": "gpt-4o"},
            {"GEMINI_LIVE_MODEL": "gemini-3.8-live?key=evil"},
            {"GEMINI_LIVE_VOICE": "bad voice!"},
            {"GEMINI_LIVE_API_VERSION": "v1"},
            {"GEMINI_LIVE_THINKING_LEVEL": "turbo"},
            {"CONVERSATION_ALLOWED_ORIGINS": "   "},
            {"GEMINI_PROXY": "socks5://127.0.0.1:7890/path"},
            {"GEMINI_PROXY": "http://host.docker.internal:7890/bad"},
            {"GEMINI_PROXY": "not-a-url"},
        ]
        for overrides in invalid_cases:
            with self.subTest(overrides=overrides):
                snapshot = SimpleNamespace(**vars(self.settings))
                for key, value in overrides.items():
                    setattr(snapshot, key, value)
                with self.assertRaises(ValueError):
                    providers.gemini_url(snapshot)

        # Legacy SimpleNamespace settings objects without GEMINI_* fields stay unready cleanly.
        legacy = SimpleNamespace(
            ELEVENLABS_API_KEY="k",
            ELEVENLABS_AGENT_ID="a",
            QWEN_REALTIME_API_KEY="q",
            QWEN_REALTIME_WORKSPACE_ID="",
            QWEN_REALTIME_REGION="cn-beijing",
            QWEN_REALTIME_MODEL=providers.QWEN_MODEL,
            CONVERSATION_ALLOWED_ORIGINS="http://testserver",
        )
        with patch.object(providers, "get_settings", return_value=legacy):
            with self.Session() as db:
                cfg = providers.provider_config(db)
                self.assertFalse(cfg["providers"]["gemini"]["ready"])

    def test_admin_switch_bootstrap_and_no_secret_leak(self):
        self.client.put("/api/v1/admin/conversation/config", json={"provider": "elevenlabs"})
        self.settings.GEMINI_API_KEY = ""
        self.assertEqual(
            self.client.put("/api/v1/admin/conversation/config", json={"provider": "gemini"}).status_code,
            422,
        )

        self.settings.GEMINI_API_KEY = "gemini-secret-key"
        with patch.object(gemini_relay, "connect") as upstream:
            put_res = self.client.put("/api/v1/admin/conversation/config", json={"provider": "gemini"})
            self.assertEqual(put_res.status_code, 200)
            self.assertEqual(put_res.json()["provider"], "gemini")
            self.assertTrue(put_res.json()["providers"]["gemini"]["ready"])
            bootstrap = self.bootstrap()
            upstream.assert_not_called()

        self.assertEqual(bootstrap["provider"], "gemini")
        self.assertEqual(bootstrap["connection"]["type"], "gemini_relay")
        self.assertEqual(bootstrap["connection"]["path"], "/api/v1/conversation/relay")
        self.assertNotIn("gemini-secret-key", json.dumps(bootstrap))
        with self.Session() as db:
            row = db.query(ConversationSession).one()
            self.assertEqual(row.provider, "gemini")
            self.assertEqual(row.provider_model, "gemini-live-1")

    def test_gemini_relay_audio_chunk_split_transcripts_barge_in_usage_and_go_away(self):
        self.settings.GEMINI_PROXY = "http://host.docker.internal:7890"
        large_pcm = b"\x01\x02" * 30_000  # 60,000 bytes -> must split into 48,000 + 12,000 byte chunks.

        def on_realtime(count, _event):
            if count == 1:
                return [
                    json.dumps({
                        "serverContent": {
                            "inputTranscription": {"text": "Hello "},
                        }
                    }).encode("utf-8"),
                    {
                        "serverContent": {
                            "inputTranscription": {"text": "Gemini!", "finished": True},
                        }
                    },
                    {
                        "serverContent": {
                            "modelTurn": {
                                "parts": [
                                    {"thought": True, "text": "Internal reasoning should never surface"},
                                    {
                                        "inlineData": {
                                            "mimeType": "audio/pcm;rate=24000",
                                            "data": base64.b64encode(large_pcm).decode("ascii"),
                                        }
                                    },
                                ]
                            },
                            "outputTranscription": {"text": "Hi there! "},
                        }
                    },
                    {
                        "serverContent": {
                            "outputTranscription": {"text": "What did you eat today?", "finished": True},
                            "turnComplete": True,
                        },
                        "usageMetadata": {"totalTokenCount": 420},
                    },
                ]
            if count == 2:
                return [
                    {
                        "serverContent": {
                            "outputTranscription": {"text": "Let me explain"},
                        }
                    },
                    {
                        "serverContent": {
                            "interrupted": True,
                        }
                    },
                    {"goAway": {"timeLeft": "0s"}},
                ]
            return []

        bootstrap = self.bootstrap()
        received = []
        with self.connect(expected_proxy="http://host.docker.internal:7890", on_realtime=on_realtime):
            with self.socket() as ws:
                ws.send_json({"type": "authenticate", "ticket": bootstrap["connection"]["ticket"]})
                ready_msg = ws.receive_json()
                self.assertEqual(ready_msg["type"], "ready")
                ws.send_bytes(b"\x00\x01" * 320)
                ws.send_bytes(b"\x00\x02" * 320)
                while True:
                    msg = ws.receive_json()
                    received.append(msg)
                    if msg["type"] == "ended":
                        break

        # Verify setup + opening greeting + realtimeInput.audio payload sent to Gemini.
        self.assertEqual(self.upstream.received[0]["setup"]["model"], "models/gemini-live-1")
        self.assertEqual(
            self.upstream.received[0]["setup"]["generationConfig"]["speechConfig"]["voiceConfig"]["prebuiltVoiceConfig"]["voiceName"],
            "Aoede",
        )
        self.assertEqual(
            self.upstream.received[0]["setup"]["generationConfig"]["thinkingConfig"],
            {"thinkingLevel": "minimal"},
        )
        self.assertIn("inputAudioTranscription", self.upstream.received[0]["setup"])
        self.assertIn("outputAudioTranscription", self.upstream.received[0]["setup"])
        self.assertEqual(
            self.upstream.received[0]["setup"]["realtimeInputConfig"]["automaticActivityDetection"],
            gemini_relay.GEMINI_AUTOMATIC_ACTIVITY_DETECTION,
        )
        self.assertEqual(
            self.upstream.received[1]["clientContent"]["turns"][0]["parts"][0]["text"],
            conversation_policy.OPENING_BY_TIER["intermediate"],
        )
        self.assertEqual(self.upstream.received[2]["realtimeInput"]["audio"]["mimeType"], "audio/pcm;rate=16000")

        # Verify split PCM audio chunks, transcripts (no thought leakage), interruption, and usage.
        audio_msgs = [m for m in received if m["type"] == "audio"]
        self.assertEqual(len(audio_msgs), 2)
        self.assertEqual(len(base64.b64decode(audio_msgs[0]["audio"])), 48_000)
        self.assertEqual(len(base64.b64decode(audio_msgs[1]["audio"])), 12_000)

        transcript_msgs = [m for m in received if m["type"] == "transcript"]
        self.assertFalse(any("Internal reasoning" in m["text"] for m in transcript_msgs))
        self.assertTrue(any(m["role"] == "user" and m["text"] == "Hello Gemini!" and m["final"] for m in transcript_msgs))
        self.assertTrue(any(m["role"] == "agent" and m["text"] == "Hi there! What did you eat today?" and m["final"] for m in transcript_msgs))
        self.assertTrue(any(m["type"] == "interrupted" and m["epoch"] == 1 for m in received))
        self.assertTrue(any(m["type"] == "usage" for m in received))

        # Verify DB settlement, unified history, and delete tombstone.
        with self.Session() as db:
            row = db.query(ConversationSession).filter_by(session_id=bootstrap["session_id"]).one()
            self.assertEqual(row.provider, "gemini")
            self.assertEqual(row.status, "settled")
            self.assertEqual(row.duration_source, "relay_clock")
            self.assertIn("420", row.provider_usage or "")

        history_list = self.client.get("/api/v1/conversation/history?view=unified")
        self.assertEqual(history_list.status_code, 200)
        items = history_list.json()["items"]
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]["provider"], "gemini")
        self.assertEqual(items[0]["model_ids"], ["gemini-live-1"])

        detail = self.client.get(f"/api/v1/conversation/history/{bootstrap['session_id']}?view=unified")
        self.assertEqual(detail.status_code, 200)
        msgs = detail.json()["messages"]
        self.assertEqual(msgs[0], {"role": "user", "text": "Hello Gemini!", "interrupted": False})
        self.assertEqual(msgs[1], {"role": "agent", "text": "Hi there! What did you eat today?", "interrupted": False})
        self.assertEqual(msgs[2], {"role": "agent", "text": "Let me explain", "interrupted": True})

        deleted = self.client.delete(f"/api/v1/conversation/history/{bootstrap['session_id']}?view=unified")
        self.assertEqual(deleted.status_code, 200)
        self.assertEqual(self.client.get(f"/api/v1/conversation/history/{bootstrap['session_id']}?view=unified").status_code, 404)

    def test_gemini_unused_ticket_end_orphan_recovery_and_setup_rejection(self):
        # Unused ticket ended via REST settles immediately with 0s.
        b1 = self.bootstrap()
        end_res = self.client.post(f"/api/v1/conversation/sessions/{b1['session_id']}/end", json={})
        self.assertEqual(end_res.status_code, 200)
        self.assertEqual(end_res.json()["status"], "settled")
        self.assertEqual(end_res.json()["consumed_seconds"], 0)

        # Setup error logs sanitized GEMINI_EVENTS without exposing secret key.
        # Empty GEMINI_LIVE_THINKING_LEVEL omits thinkingConfig for older models.
        self.settings.GEMINI_LIVE_THINKING_LEVEL = ""
        b2 = self.bootstrap()
        with self.connect(reject_setup=True):
            with self.socket() as ws:
                ws.send_json({"type": "authenticate", "ticket": b2["connection"]["ticket"]})
                err_msg = ws.receive_json()
                self.assertEqual(err_msg["type"], "error")
                ended_msg = ws.receive_json()
                self.assertEqual(ended_msg["type"], "ended")
        self.assertNotIn("thinkingConfig", self.upstream.received[0]["setup"]["generationConfig"])
        self.settings.GEMINI_LIVE_THINKING_LEVEL = "minimal"

        # Orphan recovery recovers expired Gemini relay session.
        b3 = self.bootstrap()
        with self.Session() as db:
            row = db.query(ConversationSession).filter_by(session_id=b3["session_id"]).one()
            row.relay_active_seconds = 12.4
            row.transport_expires_at = sessions.now() - sessions.timedelta(seconds=5)
            quota = db.query(UserQuota).filter_by(openid="learner").one()
            quota.active_session_expires_at = sessions.now() - sessions.timedelta(seconds=5)
            db.commit()
            sessions.recover_orphans(db)
            db.refresh(row)
            self.assertEqual(row.status, "settled_unverified")
            self.assertEqual(row.duration_source, "relay_recovery")
            self.assertEqual(row.accounted_seconds, 13)

    def test_gemini_absorbs_mobile_jitter_burst_and_rejects_excessive_flood(self):
        # 1.2s of back-to-back 20ms frames (60 * 640 = 38,400 bytes) simulating mobile/proxy jitter must succeed
        # without triggering input_overload, and coalesce upstream chunks cleanly.
        b_ok = self.bootstrap()
        with self.connect():
            with self.socket() as ws:
                ws.send_json({"type": "authenticate", "ticket": b_ok["connection"]["ticket"]})
                self.assertEqual(ws.receive_json()["type"], "ready")
                for _ in range(60):
                    ws.send_bytes(b"\x01\x00" * 320)
                ws.send_json({"type": "ping"})
                msg = ws.receive_json()
                while msg["type"] != "pong":
                    self.assertNotEqual(msg["type"], "error")
                    msg = ws.receive_json()
                ws.send_json({"type": "stop"})
                end_msg = ws.receive_json()
                while end_msg["type"] != "ended":
                    self.assertNotEqual(end_msg["type"], "error")
                    end_msg = ws.receive_json()

        total_forwarded = sum(
            len(base64.b64decode(item["realtimeInput"]["audio"]["data"]))
            for item in self.upstream.received
            if "realtimeInput" in item
        )
        self.assertEqual(total_forwarded, 60 * 640)

        # Flood exceeding 3s burst cap (>96,000 bytes instant dump) must still be rejected cleanly.
        b_flood = self.bootstrap()
        with self.connect():
            with self.socket() as ws:
                ws.send_json({"type": "authenticate", "ticket": b_flood["connection"]["ticket"]})
                self.assertEqual(ws.receive_json()["type"], "ready")
                for _ in range(7):
                    ws.send_bytes(bytes(19_200))
                self.assertEqual(ws.receive_json()["type"], "error")
                self.assertEqual(ws.receive_json()["type"], "ended")


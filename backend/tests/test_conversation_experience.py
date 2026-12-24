"""Tests for conversation preferences, policy snapshots, interrupts, hints, translations, wrap-up, diagnostics, and recap."""
import asyncio
import base64
from contextlib import asynccontextmanager
from datetime import datetime, timedelta
import json
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, patch
import uuid

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import app.models  # noqa: F401
from app.database import Base, get_db
from app.models.conversation_experience import (
    ConversationRecap,
    ConversationTranslation,
    UserConversationPreference,
)
from app.models.quota import ConversationSession, UserQuota
from app.models.user import User
from app.routers import admin, conversation
from app.routers.auth import get_current_user
from app.utils import (
    conversation_hints,
    conversation_policy,
    conversation_provider as providers,
    conversation_recap,
    conversation_sessions as sessions,
    conversation_wrap,
    fish_audio,
    gemini_relay,
    qwen_relay,
    quota as quota_utils,
    ratelimit,
)
from app.utils.provider import set_setting


class _FakeQwenUpstream:
    def __init__(self, events=()):
        self.events = list(events)
        self.received = []
        self.closed = False
        self.queue = asyncio.Queue()
        self.queue.put_nowait(json.dumps({"type": "session.created", "session": {"id": "upstream-session"}}))

    async def recv(self):
        value = await self.queue.get()
        await asyncio.sleep(0.01)
        return value

    async def send(self, payload):
        event = json.loads(payload)
        self.received.append(event)
        if event.get("type") == "session.update":
            self.queue.put_nowait(json.dumps({"type": "session.updated"}))
            for item in self.events:
                self.queue.put_nowait(json.dumps(item))

    def __aiter__(self):
        return self

    async def __anext__(self):
        return await self.recv()


class _FakeGeminiUpstream:
    def __init__(self, opening_events=()):
        self.opening_events = list(opening_events)
        self.received = []
        self.closed = False
        self.queue = asyncio.Queue()

    async def recv(self):
        value = await self.queue.get()
        await asyncio.sleep(0.01)
        return value

    async def send(self, payload):
        event = json.loads(payload)
        self.received.append(event)
        if "setup" in event:
            self.queue.put_nowait(json.dumps({"setupComplete": {}}))
            for item in self.opening_events:
                self.queue.put_nowait(json.dumps(item))

    def __aiter__(self):
        return self

    async def __anext__(self):
        return await self.recv()


class ConversationExperienceTest(unittest.TestCase):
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
            APP_VERSION="0.28.4",
            ELEVENLABS_API_KEY="eleven-secret",
            ELEVENLABS_AGENT_ID="agent-1",
            ELEVENLABS_API_BASE="https://api.elevenlabs.io",
            ELEVENLABS_PROXY="",
            ELEVENLABS_STT_MODEL="scribe_v3",
            ELEVENLABS_TTS_MODEL="eleven_multilingual_v2",
            ELEVENLABS_TTS_VOICE_ID="voice-1",
            QWEN_REALTIME_API_KEY="qwen-secret",
            QWEN_REALTIME_WORKSPACE_ID="workspace-123",
            QWEN_REALTIME_REGION="cn-beijing",
            QWEN_REALTIME_MODEL=providers.QWEN_MODEL,
            GEMINI_API_KEY="gemini-secret",
            GEMINI_LIVE_MODEL="gemini-live-1",
            GEMINI_LIVE_VOICE="Aoede",
            GEMINI_LIVE_API_VERSION="v1beta",
            GEMINI_LIVE_THINKING_LEVEL="minimal",
            GEMINI_PROXY="",
            FISH_API_KEY="fish-secret",
            FISH_AGENT_ID="fish-agent-1",
            FISH_AGENT_ENGINE="live3",
            FISH_AGENT_API_BASE="https://api.fish.audio",
            CONVERSATION_ALLOWED_ORIGINS="http://testserver",
            CONVERSATION_MIN_START_SECONDS=60,
            CONVERSATION_GIFT_MINUTES=15,
        )
        for mod in (providers, sessions, qwen_relay, gemini_relay, fish_audio, conversation):
            p = patch.object(mod, "get_settings", return_value=self.settings)
            p.start()
            self.addCleanup(p.stop)
        for mod in (qwen_relay, gemini_relay, conversation_recap):
            p = patch.object(mod, "SessionLocal", self.Session)
            p.start()
            self.addCleanup(p.stop)

        ratelimit._buckets.clear()
        conversation_hints.HINTS.clear()
        conversation_recap._recap_tasks.clear()
        qwen_relay._running.clear()
        qwen_relay._pending.clear()
        gemini_relay._running.clear()

        with self.Session() as db:
            db.add(User(openid="learner"))
            db.add(UserQuota(openid="learner", balance_seconds=900, consumed_seconds=0, gifted_seconds=900))
            set_setting(db, providers.PROVIDER_KEY, "qwen")
            db.commit()

        self.app = FastAPI()
        self.app.include_router(conversation.router, prefix="/api/v1/conversation")
        self.app.include_router(admin.router, prefix="/api/v1/admin")

        def database():
            with self.Session() as db:
                yield db

        self.current_openid = "learner"
        self.app.dependency_overrides[get_db] = database
        self.app.dependency_overrides[get_current_user] = lambda: User(openid=self.current_openid)
        self.app.dependency_overrides[admin.verify_admin] = lambda: "admin"
        self.client = TestClient(self.app)

    def _set_provider(self, provider: str):
        with self.Session() as db:
            set_setting(db, providers.PROVIDER_KEY, provider)
            db.commit()

    def _connect_qwen(self, events=()):
        holder = {}

        @asynccontextmanager
        async def fake_connect(url, **options):
            upstream = _FakeQwenUpstream(events)
            holder["upstream"] = upstream
            try:
                yield upstream
            finally:
                upstream.closed = True

        return patch.object(qwen_relay, "connect", fake_connect), holder

    def _connect_gemini(self, events=()):
        holder = {}

        @asynccontextmanager
        async def fake_connect(url, **options):
            upstream = _FakeGeminiUpstream(events)
            holder["upstream"] = upstream
            try:
                yield upstream
            finally:
                upstream.closed = True

        return patch.object(gemini_relay, "connect", fake_connect), holder

    def test_preferences_defaults_validation_and_persistence(self):
        res = self.client.get("/api/v1/conversation/preferences")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json(), {
            "correction_mode": "immersive",
            "show_translation_toggle": True,
            "translation_enabled": False,
        })

        self.assertEqual(self.client.put("/api/v1/conversation/preferences", json={}).status_code, 422)
        self.assertEqual(
            self.client.put("/api/v1/conversation/preferences", json={"correction_mode": None}).status_code,
            422,
        )
        self.assertEqual(
            self.client.put("/api/v1/conversation/preferences", json={"correction_mode": "strict"}).status_code,
            422,
        )
        self.assertEqual(
            self.client.put("/api/v1/conversation/preferences", json={"unknown_key": True}).status_code,
            422,
        )

        updated = self.client.put(
            "/api/v1/conversation/preferences",
            json={"correction_mode": "coach", "translation_enabled": True},
        )
        self.assertEqual(updated.status_code, 200)
        self.assertEqual(updated.json(), {
            "correction_mode": "coach",
            "show_translation_toggle": True,
            "translation_enabled": True,
        })
        self.assertEqual(self.client.get("/api/v1/conversation/preferences").json()["correction_mode"], "coach")

    def test_policy_snapshot_frozen_across_providers_and_relays(self):
        # 1. Coach preference freezes into Qwen session; later preference switch does not mutate it.
        self.client.put("/api/v1/conversation/preferences", json={"correction_mode": "coach"})
        b_qwen = self.client.post("/api/v1/conversation/sessions", json={"start_attempt_id": str(uuid.uuid4())}).json()
        self.assertEqual(b_qwen["correction_mode"], "coach")
        self.assertEqual(b_qwen["policy_version"], conversation_policy.POLICY_VERSION)
        self.assertEqual(b_qwen["session_features"]["correction_mode"], "coach")
        self.assertTrue(b_qwen["session_features"]["supports_interrupt"])
        self.assertTrue(b_qwen["session_features"]["server_managed_wrap"])

        self.client.put("/api/v1/conversation/preferences", json={"correction_mode": "immersive"})
        with self.Session() as db:
            row = db.query(ConversationSession).filter_by(session_id=b_qwen["session_id"]).one()
            snap = conversation_policy.parse_policy_snapshot(row.policy_snapshot_json)
            self.assertEqual(snap["correction_mode"], "coach")
            self.assertIn("[Correction Mode: Real-time Coach]", snap["system_prompt"])

        patch_ctx, holder = self._connect_qwen()
        with patch_ctx:
            with self.client.websocket_connect(
                "/api/v1/conversation/relay", headers={"origin": "http://testserver"}
            ) as ws:
                ws.send_json({"type": "authenticate", "ticket": b_qwen["connection"]["ticket"]})
                self.assertEqual(ws.receive_json()["type"], "ready")
                ws.send_json({"type": "stop"})
                self.assertEqual(ws.receive_json()["type"], "ended")
        upstream_instructions = holder["upstream"].received[0]["session"]["instructions"]
        self.assertIn("[Correction Mode: Real-time Coach]", upstream_instructions)
        self.assertEqual(len(holder["upstream"].received), 1)

        # 2. Gemini reads frozen policy snapshot.
        self._set_provider("gemini")
        b_gemini = self.client.post("/api/v1/conversation/sessions", json={"start_attempt_id": str(uuid.uuid4())}).json()
        self.assertEqual(b_gemini["correction_mode"], "immersive")
        g_patch, g_holder = self._connect_gemini()
        with g_patch:
            with self.client.websocket_connect(
                "/api/v1/conversation/relay", headers={"origin": "http://testserver"}
            ) as ws:
                ws.send_json({"type": "authenticate", "ticket": b_gemini["connection"]["ticket"]})
                self.assertEqual(ws.receive_json()["type"], "ready")
                ws.send_json({"type": "stop"})
                self.assertEqual(ws.receive_json()["type"], "ended")
        g_setup_prompt = g_holder["upstream"].received[0]["setup"]["systemInstruction"]["parts"][0]["text"]
        self.assertIn("[Correction Mode: Immersive]", g_setup_prompt)

        # 3. Fish passes frozen system_prompt + first_message_prompt to create_agent_session.
        self._set_provider("fish_audio")
        fish_token = {
            "session_id": "fish-s1",
            "expires_at": "2099-01-01T00:00:00Z",
            "max_duration_seconds": 600,
            "transport": "livekit",
            "livekit_url": "wss://lk.example",
            "token": "lk-token",
        }
        create_mock = AsyncMock(return_value=fish_token)
        with patch.object(fish_audio, "create_agent_session", create_mock), \
                patch.object(fish_audio, "end_agent_session", AsyncMock(return_value=204)):
            res = self.client.post("/api/v1/conversation/sessions", json={"start_attempt_id": str(uuid.uuid4())})
        self.assertEqual(res.status_code, 200)
        self.assertIn("[Correction Mode: Immersive]", create_mock.await_args.kwargs["system_prompt"])
        self.assertIn("CEFR B1-B2", create_mock.await_args.kwargs["first_message_prompt"])
        self.client.post("/api/v1/conversation/sessions/terminate", json={"session_id": res.json()["session_id"]})

        # 4. ElevenLabs returns overrides.agent.prompt without leaking keys.
        self._set_provider("elevenlabs")
        token_resp = {"token": "eleven-client-token", "conversation_id": "conv-el-1"}
        with patch.object(conversation, "_request_conversation_token", AsyncMock(return_value=token_resp)):
            el_res = self.client.post("/api/v1/conversation/sessions", json={"start_attempt_id": str(uuid.uuid4())})
        self.assertEqual(el_res.status_code, 200)
        el_json = el_res.json()
        self.assertFalse(el_json["session_features"]["supports_interrupt"])
        self.assertFalse(el_json["session_features"]["server_managed_wrap"])
        self.assertIn("[Correction Mode: Immersive]", el_json["connection"]["overrides"]["agent"]["prompt"]["prompt"])
        self.assertNotIn("eleven-secret", el_res.text)

    def test_explicit_interrupt_in_qwen_and_gemini_relays(self):
        # Qwen explicit interrupt cancels active_response, bumps epoch, emits interrupted.
        b_q = self.client.post("/api/v1/conversation/sessions", json={"start_attempt_id": str(uuid.uuid4())}).json()
        q_patch, q_holder = self._connect_qwen(events=[
            {"type": "response.created", "response": {"id": "resp-q1"}},
            {"type": "response.audio.delta", "response_id": "resp-q1", "item_id": "a1",
             "delta": base64.b64encode(b"\x01\x02" * 40).decode()},
        ])
        with q_patch:
            with self.client.websocket_connect(
                "/api/v1/conversation/relay", headers={"origin": "http://testserver"}
            ) as ws:
                ws.send_json({"type": "authenticate", "ticket": b_q["connection"]["ticket"]})
                self.assertEqual(ws.receive_json()["type"], "ready")
                self.assertEqual(ws.receive_json()["type"], "audio")
                ws.send_json({"type": "interrupt"})
                interrupted = ws.receive_json()
                self.assertEqual(interrupted, {"type": "interrupted", "epoch": 1})
                ws.send_json({"type": "stop"})
                self.assertEqual(ws.receive_json()["type"], "ended")
        self.assertTrue(any(ev.get("type") == "response.cancel" for ev in q_holder["upstream"].received))

        # Gemini explicit interrupt finalizes partial agent turn & bumps epoch.
        self._set_provider("gemini")
        b_g = self.client.post("/api/v1/conversation/sessions", json={"start_attempt_id": str(uuid.uuid4())}).json()
        g_patch, _ = self._connect_gemini(events=[
            {"serverContent": {"outputTranscription": {"text": "Sure let me", "finished": False}}},
        ])
        with g_patch:
            with self.client.websocket_connect(
                "/api/v1/conversation/relay", headers={"origin": "http://testserver"}
            ) as ws:
                ws.send_json({"type": "authenticate", "ticket": b_g["connection"]["ticket"]})
                self.assertEqual(ws.receive_json()["type"], "ready")
                self.assertEqual(ws.receive_json()["type"], "transcript")
                ws.send_json({"type": "interrupt"})
                seen = [ws.receive_json(), ws.receive_json()]
                self.assertTrue(any(ev.get("type") == "interrupted" and ev.get("epoch") == 1 for ev in seen))
                self.assertTrue(any(ev.get("type") == "transcript" and ev.get("final") is True for ev in seen))
                ws.send_json({"type": "stop"})
                self.assertEqual(ws.receive_json()["type"], "ended")

    def test_wrap_lead_connected_wrap_cue_and_filter(self):
        self.assertEqual(conversation_wrap.wrap_lead_seconds(30), 0)
        self.assertEqual(conversation_wrap.wrap_lead_seconds(60), 15)
        self.assertEqual(conversation_wrap.wrap_lead_seconds(120), 30)
        self.assertEqual(conversation_wrap.wrap_lead_seconds(240), 30)
        self.assertEqual(conversation_wrap.wrap_lead_seconds(300), 60)
        self.assertTrue(conversation_wrap.is_wrap_control_text(conversation_wrap.wrap_instruction(60)))
        self.assertFalse(conversation_wrap.is_wrap_control_text("Hello teacher"))

        # Fish client-managed wrap cue + time window enforcement.
        self._set_provider("fish_audio")
        fish_token = {
            "session_id": "fish-wrap",
            "expires_at": "2099-01-01T00:00:00Z",
            "max_duration_seconds": 600,
            "transport": "livekit",
            "livekit_url": "wss://lk.example",
            "token": "lk-token",
        }
        with patch.object(fish_audio, "create_agent_session", AsyncMock(return_value=fish_token)):
            created = self.client.post("/api/v1/conversation/sessions", json={"start_attempt_id": str(uuid.uuid4())}).json()
        sid = created["session_id"]

        # Before window: 409; once connected & inside window: returns instruction & idempotent already_sent=True.
        c1 = self.client.post(f"/api/v1/conversation/sessions/{sid}/connected")
        self.assertEqual(c1.status_code, 200)
        self.assertFalse(c1.json()["server_managed"])
        self.assertEqual(c1.json()["wrap_after_seconds"], 540)
        self.assertEqual(self.client.post(f"/api/v1/conversation/sessions/{sid}/wrap-cue").status_code, 409)

        with self.Session() as db:
            row = db.query(ConversationSession).filter_by(session_id=sid).one()
            row.voice_connected_at = sessions.now() - timedelta(seconds=545)
            db.commit()
        w1 = self.client.post(f"/api/v1/conversation/sessions/{sid}/wrap-cue").json()
        self.assertEqual(w1["source"], "client")
        self.assertFalse(w1["already_sent"])
        self.assertTrue(conversation_wrap.is_wrap_control_text(w1["instruction"]))
        w2 = self.client.post(f"/api/v1/conversation/sessions/{sid}/wrap-cue").json()
        self.assertTrue(w2["already_sent"])

        # Qwen server-managed wrap cue endpoint reports source='server'.
        with self.Session() as db:
            db.add(ConversationSession(
                session_id="q-wrap-1", openid="learner", provider="qwen",
                started_at=sessions.now(), voice_connected_at=sessions.now(),
                session_limit_seconds=600, status="live",
            ))
            db.commit()
        qw = self.client.post("/api/v1/conversation/sessions/q-wrap-1/wrap-cue")
        self.assertEqual(qw.status_code, 200)
        self.assertEqual(qw.json()["source"], "server")
        self.assertIsNone(qw.json()["instruction"])

    def test_hints_cache_refresh_and_fallback(self):
        created = self.client.post("/api/v1/conversation/sessions", json={"start_attempt_id": str(uuid.uuid4())}).json()
        sid = created["session_id"]

        # Bad anchor rejected with 422.
        bad = self.client.post(f"/api/v1/conversation/sessions/{sid}/hints", json={
            "anchor_message_id": "u-1",
            "recent_messages": [{"id": "u-1", "role": "user", "text": "Hi", "final": True}],
        })
        self.assertEqual(bad.status_code, 422)

        model_payload = json.dumps({"hints": [{
            "main": "I usually take a quick walk after lunch.",
            "zh": "午饭后我会出去散一会儿步",
            "chunks": ["usually take a quick walk", "after lunch"],
            "starter": "I usually...",
        }]})
        provider_cfg = SimpleNamespace(provider_name="openai", api_key="k", model="gpt-test")
        chat_mock = AsyncMock(return_value=model_payload)
        with patch("app.utils.provider.resolve_provider", return_value=provider_cfg), \
                patch("app.utils.provider.chat_completion", chat_mock):
            h1 = self.client.post(f"/api/v1/conversation/sessions/{sid}/hints", json={
                "anchor_message_id": "a-1",
                "recent_messages": [{"id": "a-1", "role": "agent", "text": "What do you do after lunch?", "final": True}],
                "want": 1,
            })
            h2 = self.client.post(f"/api/v1/conversation/sessions/{sid}/hints", json={
                "anchor_message_id": "a-1",
                "recent_messages": [{"id": "a-1", "role": "agent", "text": "What do you do after lunch?", "final": True}],
                "want": 1,
            })
        self.assertEqual(h1.status_code, 200)
        self.assertEqual(h1.json()["source"], "model")
        self.assertEqual(h1.json()["hints"][0]["main"], "I usually take a quick walk after lunch.")
        self.assertEqual(h2.json()["hints"], h1.json()["hints"])
        self.assertEqual(chat_mock.await_count, 1)

        # Provider error degrades gracefully to fallback without mutating transcript.
        with patch("app.utils.provider.resolve_provider", return_value=provider_cfg), \
                patch("app.utils.provider.chat_completion", AsyncMock(side_effect=RuntimeError("boom"))):
            h3 = self.client.post(f"/api/v1/conversation/sessions/{sid}/hints", json={
                "anchor_message_id": "a-1",
                "recent_messages": [{"id": "a-1", "role": "agent", "text": "What do you do after lunch?", "final": True}],
                "exclude_main": ["I usually take a quick walk after lunch."],
                "want": 1,
            })
        self.assertEqual(h3.status_code, 200)
        self.assertEqual(h3.json()["source"], "fallback")
        self.assertTrue(h3.json()["fallback_used"])
        self.assertNotEqual(h3.json()["hints"][0]["main"], "I usually take a quick walk after lunch.")

    def test_translations_batch_cache_too_long_and_partial_failure(self):
        created = self.client.post("/api/v1/conversation/sessions", json={"start_attempt_id": str(uuid.uuid4())}).json()
        sid = created["session_id"]

        dup = self.client.post(f"/api/v1/conversation/sessions/{sid}/translations", json={
            "target_lang": "zh-CN",
            "items": [
                {"message_id": "m1", "sequence": 0, "text": "Hello"},
                {"message_id": "m1", "sequence": 1, "text": "World"},
            ],
        })
        self.assertEqual(dup.status_code, 422)

        provider_cfg = SimpleNamespace(provider_name="openai", api_key="k", model="gpt-test")
        chat_mock = AsyncMock(return_value=json.dumps({"translations": {"0": "你今天过得怎么样？"}}))
        long_text = "word " * 260  # > 1200 chars normalized -> status == too_long without calling model
        with patch("app.utils.provider.resolve_provider", return_value=provider_cfg), \
                patch("app.utils.provider.chat_completion", chat_mock):
            t1 = self.client.post(f"/api/v1/conversation/sessions/{sid}/translations", json={
                "target_lang": "zh-CN",
                "items": [
                    {"message_id": "a1", "sequence": 0, "text": "How is your day going?"},
                    {"message_id": "a2", "sequence": 1, "text": "Wait, could you say more about that?"},
                    {"message_id": "a3", "sequence": 2, "text": long_text},
                ],
            })
            # Repeat ready item must hit DB cache with 0 additional model calls.
            t2 = self.client.post(f"/api/v1/conversation/sessions/{sid}/translations", json={
                "target_lang": "zh-CN",
                "items": [{"message_id": "a1-again", "sequence": 0, "text": "How is your day going?"}],
            })
        self.assertEqual(t1.status_code, 200)
        items_by_id = {item["message_id"]: item for item in t1.json()["items"]}
        self.assertEqual(items_by_id["a1"], {"message_id": "a1", "status": "ready", "translation": "你今天过得怎么样？"})
        self.assertEqual(items_by_id["a2"], {"message_id": "a2", "status": "failed"})
        self.assertEqual(items_by_id["a3"], {"message_id": "a3", "status": "too_long"})
        self.assertEqual(t2.json()["items"], [{"message_id": "a1-again", "status": "ready", "translation": "你今天过得怎么样？"}])
        self.assertEqual(chat_mock.await_count, 1)

    def test_translations_cached_items_bypass_rate_limit(self):
        from app.utils import ratelimit

        ratelimit._buckets.clear()
        created = self.client.post("/api/v1/conversation/sessions", json={"start_attempt_id": str(uuid.uuid4())}).json()
        sid = created["session_id"]

        provider_cfg = SimpleNamespace(provider_name="openai", api_key="k", model="gpt-test")
        chat_mock = AsyncMock(return_value=json.dumps({"translations": {"0": "早上好！"}}))
        with patch("app.utils.provider.resolve_provider", return_value=provider_cfg), \
                patch("app.utils.provider.chat_completion", chat_mock):
            seeded = self.client.post(f"/api/v1/conversation/sessions/{sid}/translations", json={
                "target_lang": "zh-CN",
                "items": [{"message_id": "a1", "sequence": 0, "text": "Good morning!"}],
            })
            self.assertEqual(seeded.status_code, 200)
            # Exhaust uncached rate limit for this user.
            with patch("app.utils.conversation_translations.rate_limited", return_value=True) as rl_mock:
                cached = self.client.post(f"/api/v1/conversation/sessions/{sid}/translations", json={
                    "target_lang": "zh-CN",
                    "items": [{"message_id": "a1-cached", "sequence": 0, "text": "Good morning!"}],
                })
                self.assertEqual(cached.status_code, 200)
                self.assertEqual(cached.json()["items"], [
                    {"message_id": "a1-cached", "status": "ready", "translation": "早上好！"},
                ])
                rl_mock.assert_not_called()

                uncached = self.client.post(f"/api/v1/conversation/sessions/{sid}/translations", json={
                    "target_lang": "zh-CN",
                    "items": [{"message_id": "a2", "sequence": 1, "text": "How are you today?"}],
                })
                self.assertEqual(uncached.status_code, 429)
        self.assertEqual(chat_mock.await_count, 1)
        ratelimit._buckets.clear()

    def test_audio_diagnostics_allowlist_size_and_storage(self):
        created = self.client.post("/api/v1/conversation/sessions", json={"start_attempt_id": str(uuid.uuid4())}).json()
        sid = created["session_id"]

        bad_key = self.client.post(
            f"/api/v1/conversation/sessions/{sid}/audio-diagnostics",
            json={"audio_trace_id": "trace-1", "raw_pcm": "AAAA"},
        )
        self.assertEqual(bad_key.status_code, 422)

        oversized = self.client.post(
            f"/api/v1/conversation/sessions/{sid}/audio-diagnostics",
            json={"audio_trace_id": "trace-1", "audio_session_refresh_reasons": ["r" * 4500]},
        )
        self.assertEqual(oversized.status_code, 413)

        ok = self.client.post(
            f"/api/v1/conversation/sessions/{sid}/audio-diagnostics",
            json={
                "audio_trace_id": "trace-1",
                "platform": "ios_native",
                "provider": "qwen",
                "gate_mode": "echo_safe",
                "route_before": "speaker",
                "route_after": "wired_headset",
                "voice_session_config_count": 1,
                "ai_playback_segments": 4,
                "gate_close_count": 4,
                "gate_blocked_audio_ms": 5200,
                "user_tap_interrupt_count": 1,
                "transcript_overlap_suspected": False,
                "audio_session_refresh_reasons": ["call_start"],
            },
        )
        self.assertEqual(ok.status_code, 200)
        with self.Session() as db:
            row = db.query(ConversationSession).filter_by(session_id=sid).one()
            stored = json.loads(row.audio_diagnostics_json)
            self.assertEqual(stored["gate_mode"], "echo_safe")
            self.assertEqual(stored["voice_session_config_count"], 1)

    def test_recap_tiers_shanghai_date_quote_verification_retry_and_delete_cascade(self):
        # 1. Classification across open_mic | light | full | coach.
        self.assertEqual(
            conversation_recap.classify_messages([{"role": "agent", "text": "Hi there!", "final": True}])["variant"],
            "open_mic",
        )
        self.assertEqual(
            conversation_recap.classify_messages([
                {"role": "agent", "text": "How are you?", "final": True},
                {"role": "user", "text": "Tired.", "final": True},
            ])["variant"],
            "light",
        )
        full_msgs = [
            {"role": "agent", "text": "What did you do today?", "final": True},
            {"role": "user", "text": "I walked by the river and drank iced coffee with my friend.", "final": True},
            {"role": "agent", "text": "Nice! What did you talk about?", "final": True},
            {"role": "user", "text": "We talked about weekend hiking plans.", "final": True},
        ]
        self.assertEqual(conversation_recap.classify_messages(full_msgs, "immersive")["variant"], "full")
        self.assertEqual(conversation_recap.classify_messages(full_msgs, "coach")["variant"], "coach")

        # 2. Shanghai date conversion & strict quote validation.
        session_obj = SimpleNamespace(
            started_at=datetime(2026, 12, 16, 20, 0, 0),  # 2026-12-17 04:00+08:00 in Asia/Shanghai
            ended_at=datetime(2026, 12, 16, 20, 5, 0),
            server_duration_seconds=300,
            relay_active_seconds=300,
            history_duration_seconds=300,
            mode="free",
            scenario_snapshot_json=None,
        )
        cls_coach = conversation_recap.classify_messages(full_msgs, "coach")
        validated_bad, err = conversation_recap.validate_model_payload(
            {
                "headline": {"en": "We talked about hiking.", "zh": "聊了徒步", "highlights": []},
                "expressions": [{"en": "weekend hiking plans", "zh": "周末徒步计划", "source_type": "transcript", "based_on": None}],
                "next_try": {"en": "I'd love to hike on Saturday.", "zh": "我周六想去徒步"},
                "coach": {"you_said": "Completely fabricated sentence not spoken", "better": "Better phrasing", "note": "说明"},
            },
            session=session_obj, messages=full_msgs, classification=cls_coach, evidence=[], corrections="coach",
        )
        self.assertIsNone(validated_bad)
        self.assertEqual(err, "coach_evidence_mismatch")

        validated_ok, err_ok = conversation_recap.validate_model_payload(
            {
                "headline": {"en": "I went for a walk by the river", "zh": "沿河散步更地道", "highlights": ["went for a walk"]},
                "expressions": [{"en": "weekend hiking plans", "zh": "周末徒步计划", "source_type": "transcript", "based_on": None}],
                "next_try": {"en": "I'd love to try that trail next weekend.", "zh": "下周末我也想试试那条路线"},
                "coach": {
                    "you_said": "I walked by the river and drank iced coffee with my friend.",
                    "better": "I went for a walk by the river and grabbed an iced coffee with a friend.",
                    "note": "grab an iced coffee 比 drank 更地道口语化。",
                },
            },
            session=session_obj, messages=full_msgs, classification=cls_coach, evidence=[], corrections="coach",
        )
        self.assertIsNone(err_ok)
        self.assertEqual(validated_ok["date"], "2026-12-17")
        self.assertEqual(validated_ok["variant"], "coach")

        # 3. End-to-end session recap + retry + unified history + delete cascade.
        policy_coach = conversation_policy.build_policy_snapshot(
            base_prompt="Tutor", learner_difficulty="intermediate", mode="free", correction_mode="coach",
        )
        sid_open = "open-mic-sess"
        sid_full = "full-coach-sess"
        with self.Session() as db:
            db.add(ConversationSession(
                session_id=sid_open, openid="learner", provider="qwen", provider_model="qwen-live",
                mode="free", status="settled", duration_source="relay_clock",
                started_at=datetime(2026, 12, 16, 10, 0, 0), ended_at=datetime(2026, 12, 16, 10, 1, 0),
                relay_active_seconds=45, server_duration_seconds=45, transcript_status="ready",
                transcript_message_count=1,
                transcript_json=json.dumps({"version": 1, "messages": [{"role": "agent", "text": "Hello!", "final": True}]}),
            ))
            db.add(ConversationSession(
                session_id=sid_full, openid="learner", provider="qwen", provider_model="qwen-live",
                mode="free", status="settled", duration_source="relay_clock",
                started_at=datetime(2026, 12, 16, 20, 0, 0), ended_at=datetime(2026, 12, 16, 20, 3, 0),
                relay_active_seconds=180, server_duration_seconds=180, transcript_status="ready",
                transcript_message_count=4,
                policy_snapshot_json=json.dumps(policy_coach),
                audio_diagnostics_json=json.dumps({"platform": "ios_native", "gate_mode": "echo_safe"}),
                transcript_json=json.dumps({"version": 1, "messages": full_msgs}),
            ))
            db.commit()

        # Recap requires ended session check; open_mic settles without calling chat_completion.
        with patch("app.utils.provider.chat_completion", AsyncMock()) as no_model:
            conversation_recap.ensure_recap_row(self.Session(), self.Session().query(ConversationSession).filter_by(session_id=sid_open).one())
            asyncio.run(conversation_recap.process_recap_row(sid_open, session_factory=self.Session))
            no_model.assert_not_awaited()
        open_res = self.client.get(f"/api/v1/conversation/sessions/{sid_open}/recap").json()
        self.assertEqual(open_res["status"], "ready")
        self.assertEqual(open_res["payload"]["variant"], "open_mic")
        self.assertEqual(open_res["payload"]["version"], 2)
        self.assertIsInstance(open_res["payload"]["headline"], dict)
        self.assertTrue(open_res["payload"]["headline"]["en"])

        # Fuzzy single-turn _locate_user_span accepts minor punctuation/filler omissions while rejecting agent quotes/fabrication.
        self.assertIsNotNone(
            conversation_recap._locate_user_span(full_msgs, "walked by river and drank iced coffee")
        )
        self.assertIsNone(
            conversation_recap._locate_user_span(full_msgs, "What did you do today?")
        )

        # Multi-upgrade v2 immersive/full payload with polished headline (no verbatim full-sentence lock).
        v2_full, v2_err = conversation_recap.validate_model_payload(
            {
                "summary_zh": "聊了沿河散步、买冰咖啡与周末徒步计划。",
                "headline": {"en": "Grabbing an iced coffee by the river is a great way to unwind.", "zh": "沿河喝杯冰咖啡是很好的放松方式。", "highlights": ["iced coffee"]},
                "upgrades": [
                    {"you_said": "I walked by the river and drank iced coffee with my friend.", "better": "I went for a walk by the river and grabbed an iced coffee with a friend.", "note": "用 grab a coffee 代替 drank 更口语。"},
                    {"you_said": "We talked about weekend hiking plans.", "better": "We chatted about our hiking plans for the weekend.", "note": "用 chat about 形容轻松闲聊更自然。"},
                ],
                "vocab": [{"term": "grab an iced coffee", "zh": "顺手买杯冰咖啡"}, {"term": "go for a walk", "zh": "出去散步"}],
                "next_try": {"en": "What trail are you planning to hike this weekend?", "zh": "这周末你打算去走哪条徒步路线？"},
            },
            session=session_obj, messages=full_msgs, classification=conversation_recap.classify_messages(full_msgs, "immersive"), evidence=[], corrections="immersive",
        )
        self.assertIsNone(v2_err)
        self.assertEqual(v2_full["version"], 2)
        self.assertEqual(len(v2_full["upgrades"]), 2)
        self.assertEqual(len(v2_full["vocab"]), 2)

        # Pre-seed failed coach recap, retry via API with mock model output.
        with self.Session() as db:
            db.add(ConversationRecap(
                session_id=sid_full, openid="learner", status="failed", error_code="provider_error",
                variant="coach", tier="full", transcript_revision=0, attempts=1,
            ))
            db.add(ConversationTranslation(
                openid="learner", session_id=sid_full, message_id="msg-0",
                source_hash="abc", target_lang="zh-CN", translated_text="你今天做了什么？",
            ))
            db.commit()

        provider_cfg = SimpleNamespace(provider_name="openai", api_key="k", model="gpt-test")
        model_recap = json.dumps({
            "headline": {"en": "I went for a walk by the river", "zh": "沿河散步更地道", "highlights": ["went for a walk"]},
            "expressions": [{"en": "weekend hiking plans", "zh": "周末徒步计划", "source_type": "transcript", "based_on": None}],
            "next_try": {"en": "I'd love to try that trail next weekend.", "zh": "下周末我也想试试那条路线"},
            "coach": {
                "you_said": "I walked by the river and drank iced coffee with my friend.",
                "better": "I went for a walk by the river and grabbed an iced coffee with a friend.",
                "note": "grab an iced coffee 更地道。",
            },
        })
        retry_res = self.client.post(f"/api/v1/conversation/sessions/{sid_full}/recap/retry")
        self.assertEqual(retry_res.status_code, 200)
        self.assertEqual(retry_res.json()["status"], "pending")

        with patch("app.utils.provider.resolve_provider", return_value=provider_cfg), \
                patch("app.utils.provider.chat_completion", AsyncMock(return_value=model_recap)):
            asyncio.run(conversation_recap.process_recap_row(sid_full, session_factory=self.Session))
        ready_res = self.client.get(f"/api/v1/conversation/sessions/{sid_full}/recap").json()
        self.assertEqual(ready_res["status"], "ready")
        self.assertEqual(ready_res["payload"]["variant"], "coach")
        self.assertEqual(ready_res["payload"]["date"], "2026-12-17")

        # Legacy payload_version=1 recaps are automatically reset to pending for v2 upgrade.
        with self.Session() as db:
            row_upgrade = db.query(ConversationRecap).filter_by(session_id=sid_full).one()
            row_upgrade.payload_version = 1
            row_upgrade.status = "ready"
            db.commit()
        conversation_recap.create_missing_recaps()
        with self.Session() as db:
            row_after = db.query(ConversationRecap).filter_by(session_id=sid_full).one()
            self.assertEqual(row_after.status, "pending")
            row_after.status = "ready"
            row_after.payload_version = 2
            db.commit()

        # Unified history exposes recap_status, recap_variant, and correction_mode.
        history = self.client.get("/api/v1/conversation/history?view=unified").json()["items"]
        by_id = {item["session_id"]: item for item in history}
        self.assertEqual(by_id[sid_full]["recap_status"], "ready")
        self.assertEqual(by_id[sid_full]["recap_variant"], "coach")
        self.assertEqual(by_id[sid_full]["correction_mode"], "coach")

        # Deleting history deletes recap, translations, and audio diagnostics atomically.
        del_res = self.client.delete(f"/api/v1/conversation/history/{sid_full}?view=unified")
        self.assertEqual(del_res.status_code, 200)
        with self.Session() as db:
            row = db.query(ConversationSession).filter_by(session_id=sid_full).one()
            self.assertIsNone(row.audio_diagnostics_json)
            self.assertEqual(row.transcript_status, "deleted")
            self.assertEqual(db.query(ConversationRecap).filter_by(session_id=sid_full).count(), 0)
            self.assertEqual(db.query(ConversationTranslation).filter_by(session_id=sid_full).count(), 0)
        self.assertEqual(self.client.get(f"/api/v1/conversation/sessions/{sid_full}/recap").status_code, 410)
        self.assertEqual(
            self.client.post(f"/api/v1/conversation/sessions/{sid_full}/audio-diagnostics", json={"platform": "ios_native"}).status_code,
            410,
        )


if __name__ == "__main__":
    unittest.main()

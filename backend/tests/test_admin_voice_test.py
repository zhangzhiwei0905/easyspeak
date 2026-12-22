"""Tests for Admin isolated voice testing sandbox and configurable Gemini system prompt."""
import asyncio
import json
import tempfile
import unittest
from contextlib import asynccontextmanager
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

import app.models  # noqa: F401
from app.database import Base, get_db
from app.models.quota import ConversationSession, UserQuota
from app.routers import admin, conversation
from app.utils import (
    admin_voice_test,
    conversation_provider as providers,
    fish_audio,
    gemini_relay,
    qwen_relay,
    ratelimit,
)
from app.utils.provider import set_setting


class FakeGeminiUpstream:
    def __init__(self):
        self.received = []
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
            self.queue.put_nowait(json.dumps({"setupComplete": {}}).encode("utf-8"))
        elif "clientContent" in event:
            self.queue.put_nowait(json.dumps({
                "serverContent": {
                    "outputTranscription": {"text": "Hello from test sandbox!", "finished": True},
                    "turnComplete": True,
                }
            }))

    def __aiter__(self):
        return self

    async def __anext__(self):
        return await self.recv()


class FakeQwenUpstream:
    def __init__(self):
        self.received = []
        self.closed = False
        self.queue = asyncio.Queue()
        self.queue.put_nowait(json.dumps({"type": "session.created", "session": {"id": "qwen-admin-test"}}))

    async def recv(self):
        value = await self.queue.get()
        await asyncio.sleep(0.01)
        return value

    async def send(self, raw):
        event = json.loads(raw)
        self.received.append(event)
        if event["type"] == "session.update":
            self.queue.put_nowait(json.dumps({"type": "session.updated"}))
            self.queue.put_nowait(json.dumps({
                "type": "response.audio_transcript.done",
                "response_id": "r-admin-1",
                "item_id": "a-admin-1",
                "transcript": "Qwen sandbox ready!",
            }))

    def __aiter__(self):
        return self

    async def __anext__(self):
        return await self.recv()


class AdminVoiceTestSuite(unittest.TestCase):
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
            APP_VERSION="0.27.5",
            ADMIN_API_KEY="admin-secret",
            ELEVENLABS_API_KEY="eleven-secret",
            ELEVENLABS_AGENT_ID="agent-1",
            ELEVENLABS_API_BASE="https://api.elevenlabs.invalid",
            QWEN_REALTIME_API_KEY="qwen-secret",
            QWEN_REALTIME_WORKSPACE_ID="workspace-123",
            QWEN_REALTIME_REGION="cn-beijing",
            QWEN_REALTIME_MODEL=providers.QWEN_MODEL,
            FISH_API_KEY="fish-secret",
            FISH_AGENT_ID="fish-agent-1",
            FISH_AGENT_API_BASE="https://api.fish.audio",
            FISH_AGENT_ENGINE="live3",
            FISH_PROXY="",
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
        for module in (providers, qwen_relay, gemini_relay, conversation, admin):
            patcher = patch.object(module, "get_settings", return_value=self.settings)
            patcher.start()
            self.addCleanup(patcher.stop)
        admin_settings_patcher = patch.object(admin, "settings", self.settings)
        admin_settings_patcher.start()
        self.addCleanup(admin_settings_patcher.stop)
        for module in (qwen_relay, gemini_relay):
            patcher = patch.object(module, "SessionLocal", self.Session)
            patcher.start()
            self.addCleanup(patcher.stop)
        ratelimit._buckets.clear()
        admin_voice_test.clear_admin_test_state()
        self.addCleanup(admin_voice_test.clear_admin_test_state)

        with self.Session() as db:
            set_setting(db, providers.PROVIDER_KEY, "elevenlabs")
            db.commit()

        self.app = FastAPI()
        self.app.include_router(conversation.router, prefix="/api/v1/conversation")
        self.app.include_router(admin.router, prefix="/api/v1/admin")

        def database():
            with self.Session() as db:
                yield db

        self.app.dependency_overrides[get_db] = database
        self.client = TestClient(self.app)
        self.headers = {"X-API-Key": "admin-secret"}

    def test_gemini_prompt_view_update_validation_and_reset(self):
        res = self.client.get("/api/v1/admin/conversation/config", headers=self.headers)
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertEqual(body["gemini_system_prompt"], providers.DEFAULT_GEMINI_SYSTEM_PROMPT)
        self.assertEqual(body["gemini_system_prompt_default"], providers.DEFAULT_GEMINI_SYSTEM_PROMPT)
        self.assertFalse(body["gemini_system_prompt_is_custom"])

        too_long = "x" * (providers.MAX_GEMINI_PROMPT_CHARS + 1)
        bad = self.client.put(
            "/api/v1/admin/conversation/gemini-prompt",
            headers=self.headers,
            json={"system_prompt": too_long},
        )
        self.assertEqual(bad.status_code, 422)

        custom_prompt = "You are a strict IELTS speaking examiner. Ask one concise question at a time."
        saved = self.client.put(
            "/api/v1/admin/conversation/gemini-prompt",
            headers=self.headers,
            json={"system_prompt": custom_prompt},
        )
        self.assertEqual(saved.status_code, 200)
        self.assertEqual(saved.json()["gemini_system_prompt"], custom_prompt)
        self.assertTrue(saved.json()["gemini_system_prompt_is_custom"])

        # Reset back to default via null
        reset = self.client.put(
            "/api/v1/admin/conversation/gemini-prompt",
            headers=self.headers,
            json={"system_prompt": None},
        )
        self.assertEqual(reset.status_code, 200)
        self.assertEqual(reset.json()["gemini_system_prompt"], providers.DEFAULT_GEMINI_SYSTEM_PROMPT)
        self.assertFalse(reset.json()["gemini_system_prompt_is_custom"])

    def test_admin_test_auth_and_unready_guard(self):
        self.assertEqual(
            self.client.post(
                "/api/v1/admin/conversation/test-sessions",
                headers={"X-API-Key": "wrong"},
                json={"provider": "gemini"},
            ).status_code,
            403,
        )
        self.settings.GEMINI_API_KEY = ""
        res = self.client.post(
            "/api/v1/admin/conversation/test-sessions",
            headers=self.headers,
            json={"provider": "gemini"},
        )
        self.assertEqual(res.status_code, 422)
        self.assertEqual(
            self.client.post(
                "/api/v1/admin/conversation/test-sessions/not-admin-id/end",
                headers=self.headers,
            ).status_code,
            404,
        )

    def test_gemini_admin_test_uses_draft_prompt_and_leaves_db_untouched(self):
        draft_prompt = "You are a travel English roleplay coach in Tokyo."
        with TestClient(self.app) as client:
            boot = client.post(
                "/api/v1/admin/conversation/test-sessions",
                headers=self.headers,
                json={"provider": "gemini", "system_prompt": draft_prompt},
            )
            self.assertEqual(boot.status_code, 200, boot.text)
            self.assertIn("no-store", boot.headers["cache-control"])
            payload = boot.json()
            self.assertTrue(payload["session_id"].startswith("admin-test-"))
            self.assertEqual(payload["provider"], "gemini")
            self.assertEqual(payload["session_limit_seconds"], 180)
            self.assertEqual(payload["connection"]["type"], "gemini_relay")

            holder = {}

            @asynccontextmanager
            async def fake_connect(_url, **_opts):
                fake_upstream = FakeGeminiUpstream()
                holder["upstream"] = fake_upstream
                try:
                    yield fake_upstream
                finally:
                    fake_upstream.closed = True

            with patch.object(gemini_relay, "connect", fake_connect):
                with client.websocket_connect("/api/v1/conversation/relay", headers={"origin": "http://testserver"}) as ws:
                    ws.send_json({"type": "authenticate", "ticket": payload["connection"]["ticket"]})
                    self.assertEqual(ws.receive_json()["type"], "ready")
                    msg = ws.receive_json()
                    self.assertEqual(msg["type"], "transcript")
                    self.assertEqual(msg["text"], "Hello from test sandbox!")
                    end_res = client.post(
                        f"/api/v1/admin/conversation/test-sessions/{payload['session_id']}/end",
                        headers=self.headers,
                    )
                    self.assertEqual(end_res.status_code, 200)
                    self.assertEqual(ws.receive_json()["type"], "ended")

            sent_instruction = holder["upstream"].received[0]["setup"]["systemInstruction"]["parts"][0]["text"]
            self.assertEqual(sent_instruction, draft_prompt)

        # Online provider stays elevenlabs and zero learner sessions/quotas were created.
        with self.Session() as db:
            self.assertEqual(providers.provider_config(db)["provider"], "elevenlabs")
            self.assertEqual(db.query(ConversationSession).count(), 0)
            self.assertEqual(db.query(UserQuota).count(), 0)

    def test_qwen_elevenlabs_fish_admin_tests_isolate_live_policy_and_quota(self):
        with TestClient(self.app) as client:
            # 1. Qwen relay test
            qwen_boot = client.post(
                "/api/v1/admin/conversation/test-sessions",
                headers=self.headers,
                json={"provider": "qwen"},
            ).json()
            self.assertEqual(qwen_boot["connection"]["type"], "qwen_relay")

            @asynccontextmanager
            async def fake_qwen_connect(_url, **_opts):
                fake_qwen = FakeQwenUpstream()
                try:
                    yield fake_qwen
                finally:
                    fake_qwen.closed = True

            with patch.object(qwen_relay, "connect", fake_qwen_connect):
                with client.websocket_connect("/api/v1/conversation/relay", headers={"origin": "http://testserver"}) as ws:
                    ws.send_json({"type": "authenticate", "ticket": qwen_boot["connection"]["ticket"]})
                    self.assertEqual(ws.receive_json()["type"], "ready")
                    self.assertEqual(ws.receive_json()["text"], "Qwen sandbox ready!")
                    ws.send_json({"type": "stop"})
                    self.assertEqual(ws.receive_json()["type"], "ended")

            # 2. ElevenLabs WebRTC test
            with patch.object(
                conversation,
                "_request_conversation_token",
                AsyncMock(return_value={"token": "eleven-admin-token", "conversation_id": "conv-admin"}),
            ) as eleven_mock:
                eleven_res = client.post(
                    "/api/v1/admin/conversation/test-sessions",
                    headers=self.headers,
                    json={"provider": "elevenlabs"},
                )
            self.assertEqual(eleven_res.status_code, 200)
            self.assertEqual(eleven_res.json()["connection"]["type"], "elevenlabs_webrtc")
            eleven_mock.assert_awaited_once()

            # 3. Fish Audio WebRTC test + remote end cleanup
            fish_token = {
                "session_id": "fish-upstream-admin-1",
                "expires_at": "2099-01-01T00:00:00Z",
                "max_duration_seconds": 600,
                "transport": "livekit",
                "livekit_url": "wss://livekit.example.invalid",
                "token": "lk-token",
            }
            with patch.object(fish_audio, "create_agent_session", AsyncMock(return_value=fish_token)):
                fish_res = client.post(
                    "/api/v1/admin/conversation/test-sessions",
                    headers=self.headers,
                    json={"provider": "fish_audio"},
                )
            self.assertEqual(fish_res.status_code, 200)
            fish_app_sid = fish_res.json()["session_id"]
            with patch.object(fish_audio, "end_agent_session", AsyncMock(return_value=204)) as end_mock:
                end_res = client.post(
                    f"/api/v1/admin/conversation/test-sessions/{fish_app_sid}/end",
                    headers=self.headers,
                )
            self.assertEqual(end_res.status_code, 200)
            end_mock.assert_awaited_once()

        with self.Session() as db:
            self.assertEqual(providers.provider_config(db)["provider"], "elevenlabs")
            self.assertEqual(db.query(ConversationSession).count(), 0)
            self.assertEqual(db.query(UserQuota).count(), 0)

    def test_full_conversation_prompts_crud_validation_and_duplex_test_default(self):
        from app.utils import conversation_prompts, gemini_duplex_relay

        self.settings.GEMINI_DUPLEX_MODEL = "gemini-live-duplex-1"
        self.settings.GEMINI_DUPLEX_VOICE = "Fola"
        self.settings.GEMINI_DUPLEX_LANGUAGE = "en-US"
        self.settings.GEMINI_DUPLEX_API_VERSION = "v1beta"
        self.settings.GEMINI_DUPLEX_THINKING_LEVEL = "low"

        res = self.client.get("/api/v1/admin/conversation/config", headers=self.headers)
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertEqual(body["gemini_duplex_system_prompt"], conversation_prompts.DEFAULT_GEMINI_DUPLEX_SYSTEM_PROMPT)
        self.assertEqual(body["gemini_duplex_system_prompt_default"], conversation_prompts.DEFAULT_GEMINI_DUPLEX_SYSTEM_PROMPT)
        self.assertFalse(body["gemini_duplex_system_prompt_is_custom"])
        prompts = body["prompts"]
        self.assertEqual(len(prompts), 15)
        self.assertEqual(prompts[0]["key"], "gemini_duplex_system_prompt")
        self.assertEqual(prompts[1]["key"], "gemini_system_prompt")

        # Empty update rejected
        self.assertEqual(
            self.client.put("/api/v1/admin/conversation/prompts", headers=self.headers, json={"prompts": {}}).status_code,
            422,
        )
        # Unknown key rejected atomically (no partial write)
        bad_key = self.client.put(
            "/api/v1/admin/conversation/prompts",
            headers=self.headers,
            json={"prompts": {"gemini_duplex_system_prompt": "Should not save", "unknown_prompt": "nope"}},
        )
        self.assertEqual(bad_key.status_code, 422)
        after_bad = self.client.get("/api/v1/admin/conversation/config", headers=self.headers).json()
        self.assertFalse(after_bad["gemini_duplex_system_prompt_is_custom"])

        # Oversized string rejected atomically
        too_long = "x" * (conversation_prompts.MAX_CONVERSATION_PROMPT_CHARS + 1)
        bad_len = self.client.put(
            "/api/v1/admin/conversation/prompts",
            headers=self.headers,
            json={"prompts": {"output_rules": "Should not save", "gemini_duplex_system_prompt": too_long}},
        )
        self.assertEqual(bad_len.status_code, 422)
        after_len = self.client.get("/api/v1/admin/conversation/config", headers=self.headers).json()
        output_item = next(item for item in after_len["prompts"] if item["key"] == "output_rules")
        self.assertFalse(output_item["is_custom"])

        # Batch save multiple prompts
        custom_duplex = "DUPLEX_CUSTOM_PROMPT: reply in 1 tiny sentence."
        custom_output = "[Output Rules]\nCUSTOM_OUTPUT_RULE: under 20 words."
        custom_topic_open = "Start '{theme_en}' at {cefr} with {literal_braces}."
        saved = self.client.put(
            "/api/v1/admin/conversation/prompts",
            headers=self.headers,
            json={"prompts": {
                "gemini_duplex_system_prompt": custom_duplex,
                "output_rules": custom_output,
                "opening_topic": custom_topic_open,
            }},
        )
        self.assertEqual(saved.status_code, 200, saved.text)
        saved_body = saved.json()
        self.assertEqual(saved_body["gemini_duplex_system_prompt"], custom_duplex)
        self.assertTrue(saved_body["gemini_duplex_system_prompt_is_custom"])
        by_key = {item["key"]: item for item in saved_body["prompts"]}
        self.assertEqual(by_key["output_rules"]["value"], custom_output)
        self.assertTrue(by_key["output_rules"]["is_custom"])
        self.assertEqual(by_key["opening_topic"]["value"], custom_topic_open)
        self.assertTrue(by_key["opening_topic"]["is_custom"])

        # Admin test-sessions for gemini_duplex without draft prompt uses saved duplex prompt (not gemini prompt)
        with (
            patch.object(gemini_duplex_relay, "get_settings", return_value=self.settings),
            patch.object(gemini_duplex_relay, "SessionLocal", self.Session),
        ):
            boot = self.client.post(
                "/api/v1/admin/conversation/test-sessions",
                headers=self.headers,
                json={"provider": "gemini_duplex"},
            )
            self.assertEqual(boot.status_code, 200, boot.text)
            ticket = boot.json()["connection"]["ticket"]
            entry = admin_voice_test.consume_admin_ticket(ticket)
            self.assertIsNotNone(entry)
            self.assertEqual(entry.system_prompt, custom_duplex)

        # Reset via null / blank string
        reset = self.client.put(
            "/api/v1/admin/conversation/prompts",
            headers=self.headers,
            json={"prompts": {"gemini_duplex_system_prompt": None, "output_rules": "   "}},
        )
        self.assertEqual(reset.status_code, 200, reset.text)
        reset_body = reset.json()
        self.assertFalse(reset_body["gemini_duplex_system_prompt_is_custom"])
        self.assertEqual(reset_body["gemini_duplex_system_prompt"], conversation_prompts.DEFAULT_GEMINI_DUPLEX_SYSTEM_PROMPT)
        reset_output = next(item for item in reset_body["prompts"] if item["key"] == "output_rules")
        self.assertFalse(reset_output["is_custom"])
        self.assertEqual(reset_output["value"], conversation_prompts.OUTPUT_RULES)

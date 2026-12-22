"""No-network tests for Gemini Live 1 default, Gemini Live Duplex 1 relay, and per-user routing."""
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
from app.config import Settings
from app.database import Base, get_db
from app.models.quota import ConversationSession, UserQuota
from app.models.user import User
from app.routers import admin, conversation
from app.routers.auth import get_current_user
from app.utils import (
    admin_voice_test,
    conversation_provider as providers,
    conversation_sessions as sessions,
    gemini_duplex_relay,
    gemini_relay,
    qwen_relay,
    ratelimit,
)
from app.utils.provider import set_setting


class FakeDuplexUpstream:
    def __init__(self, *, reject_create=False, immediate_audio=False):
        self.received = []
        self.reject_create = reject_create
        self.immediate_audio = immediate_audio
        self.queue = asyncio.Queue()

    async def recv(self):
        value = await self.queue.get()
        await asyncio.sleep(0.01)
        return value

    async def send(self, raw):
        event = json.loads(raw)
        self.received.append(event)
        ev_type = event.get("event_type")
        if ev_type == "interaction.create":
            if self.reject_create:
                self.queue.put_nowait(json.dumps({
                    "event_type": "error",
                    "error": {"code": "invalid_request", "message": "Thinking level unsupported"},
                }))
                return
            if not self.immediate_audio:
                self.queue.put_nowait(json.dumps({"event_type": "interaction.created", "id": "int_123"}))
            # Send step.* event (must be ignored safely)
            self.queue.put_nowait(json.dumps({"event_type": "step.delta", "data": {"ignored": True}}))
            # Send 24kHz PCM audio chunk
            pcm = (b"\x01\x00" * 1200)
            self.queue.put_nowait(json.dumps({
                "event_type": "output.audio.append",
                "mime_type": "audio/pcm;rate=24000",
                "data": base64.b64encode(pcm).decode("ascii"),
            }))
            # Send transcript start + interim + final delta + stop
            self.queue.put_nowait(json.dumps({
                "event_type": "transcript.start",
                "transcript_id": "tr-1",
                "source": "model",
            }))
            self.queue.put_nowait(json.dumps({
                "event_type": "output.transcript.delta",
                "transcript_id": "tr-1",
                "transcription_type": "interim",
                "text": "Hi",
            }))
            self.queue.put_nowait(json.dumps({
                "event_type": "output.transcript.delta",
                "transcript_id": "tr-1",
                "transcription_type": "final",
                "text": "Hi there! Ready to chat?",
            }))
            self.queue.put_nowait(json.dumps({
                "event_type": "output.transcript.stop",
                "transcript_id": "tr-1",
            }))
            self.queue.put_nowait(json.dumps({
                "event_type": "interaction.status_update",
                "status": "in_progress",
                "usage": {"audio_seconds": 3},
            }))

    def __aiter__(self):
        return self

    async def __anext__(self):
        return await self.recv()


class GeminiDuplexAndRoutingTest(unittest.TestCase):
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
            APP_VERSION="0.29.0",
            ADMIN_API_KEY="admin-secret",
            ELEVENLABS_API_KEY="eleven-secret",
            ELEVENLABS_AGENT_ID="agent",
            ELEVENLABS_API_BASE="https://example.invalid",
            QWEN_REALTIME_API_KEY="qwen-secret",
            QWEN_REALTIME_WORKSPACE_ID="workspace-123",
            QWEN_REALTIME_REGION="cn-beijing",
            QWEN_REALTIME_MODEL=providers.QWEN_MODEL,
            FISH_API_KEY="fish-secret",
            FISH_AGENT_ID="fish-agent",
            FISH_AGENT_API_BASE="https://api.fish.audio",
            FISH_AGENT_ENGINE="live3",
            GEMINI_API_KEY="gemini-secret-key",
            GEMINI_LIVE_MODEL="gemini-live-1",
            GEMINI_LIVE_VOICE="Aoede",
            GEMINI_LIVE_API_VERSION="v1beta",
            GEMINI_LIVE_THINKING_LEVEL="minimal",
            GEMINI_DUPLEX_MODEL="gemini-live-duplex-1",
            GEMINI_DUPLEX_VOICE="Fola",
            GEMINI_DUPLEX_LANGUAGE="en-US",
            GEMINI_DUPLEX_API_VERSION="v1beta",
            GEMINI_DUPLEX_THINKING_LEVEL="low",
            GEMINI_PROXY="",
            CONVERSATION_ALLOWED_ORIGINS="http://testserver",
            CONVERSATION_MIN_START_SECONDS=60,
            CONVERSATION_GIFT_MINUTES=15,
        )
        for module in (providers, sessions, qwen_relay, gemini_relay, gemini_duplex_relay, conversation, admin):
            patcher = patch.object(module, "get_settings", return_value=self.settings)
            patcher.start()
            self.addCleanup(patcher.stop)
        admin_settings_patcher = patch.object(admin, "settings", self.settings)
        admin_settings_patcher.start()
        self.addCleanup(admin_settings_patcher.stop)
        for module in (qwen_relay, gemini_relay, gemini_duplex_relay):
            patcher = patch.object(module, "SessionLocal", self.Session)
            patcher.start()
            self.addCleanup(patcher.stop)
        ratelimit._buckets.clear()
        admin_voice_test.clear_admin_test_state()
        self.addCleanup(admin_voice_test.clear_admin_test_state)

        self.current_openid = "sms:13800008678"
        with self.Session() as db:
            db.add_all([
                User(openid="sms:13800008678", nickname="体验号"),
                User(openid="sms:13900002049", nickname="普通学员"),
            ])
            set_setting(db, providers.PROVIDER_KEY, "gemini")
            db.commit()

        self.app = FastAPI()
        self.app.include_router(conversation.router, prefix="/api/v1/conversation")
        self.app.include_router(admin.router, prefix="/api/v1/admin")

        def database():
            with self.Session() as db:
                yield db

        self.app.dependency_overrides[get_db] = database
        self.app.dependency_overrides[get_current_user] = lambda: User(openid=self.current_openid)
        self.app.dependency_overrides[admin.verify_admin] = lambda: "admin"
        self.client = TestClient(self.app)
        self.admin_headers = {"X-API-Key": "admin-secret"}
        self.upstream = None

    def connect(self, **kwargs):
        @asynccontextmanager
        async def fake_connect(url, **options):
            self.assertEqual(url, "wss://generativelanguage.googleapis.com/v1beta/interactions/live")
            self.assertEqual(options["additional_headers"]["x-goog-api-key"], "gemini-secret-key")
            yield self.upstream
        return fake_connect

    def test_defaults_and_duplex_url_validation(self):
        defaults = Settings(_env_file=None)
        self.assertEqual(defaults.GEMINI_LIVE_MODEL, "gemini-live-1")
        self.assertEqual(defaults.GEMINI_DUPLEX_MODEL, "gemini-live-duplex-1")
        self.assertEqual(defaults.GEMINI_DUPLEX_THINKING_LEVEL, "low")
        self.assertEqual(providers.GEMINI_DEFAULT_MODEL, "gemini-live-1")
        self.assertEqual(providers.GEMINI_DUPLEX_DEFAULT_MODEL, "gemini-live-duplex-1")
        self.assertEqual(providers.gemini_duplex_thinking_level(self.settings), "low")
        self.assertEqual(
            providers.gemini_duplex_url(self.settings),
            "wss://generativelanguage.googleapis.com/v1beta/interactions/live",
        )
        bad = SimpleNamespace(**{**vars(self.settings), "GEMINI_DUPLEX_MODEL": "invalid-model"})
        with self.assertRaises(ValueError):
            providers.gemini_duplex_url(bad)
        minimal = SimpleNamespace(**{**vars(self.settings), "GEMINI_DUPLEX_THINKING_LEVEL": "minimal"})
        with self.assertRaises(ValueError):
            providers.gemini_duplex_thinking_level(minimal)
        with self.assertRaises(ValueError):
            providers.gemini_duplex_url(minimal)
        omitted = SimpleNamespace(**{**vars(self.settings), "GEMINI_DUPLEX_THINKING_LEVEL": ""})
        self.assertIsNone(providers.gemini_duplex_thinking_level(omitted))

    def test_admin_lookup_by_tail_8678_and_per_user_override_routing(self):
        # Look up user by 4-digit phone tail
        found = self.client.get("/api/v1/admin/conversation/user-lookup?q=8678", headers=self.admin_headers)
        self.assertEqual(found.status_code, 200)
        items = found.json()["items"]
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]["openid"], "sms:13800008678")
        self.assertIsNone(items[0]["override_provider"])

        # Set override for 8678 to gemini_duplex
        saved = self.client.put(
            "/api/v1/admin/conversation/user-overrides",
            headers=self.admin_headers,
            json={"openid": "sms:13800008678", "provider": "gemini_duplex"},
        )
        self.assertEqual(saved.status_code, 200)
        cfg = saved.json()
        self.assertTrue(cfg["providers"]["gemini_duplex"]["ready"])
        self.assertEqual(cfg["providers"]["gemini_duplex"]["model"], "gemini-live-duplex-1")
        self.assertEqual(len(cfg["user_overrides"]), 1)
        self.assertEqual(cfg["user_overrides"][0]["provider"], "gemini_duplex")

        # Tester 8678 receives gemini_duplex
        self.current_openid = "sms:13800008678"
        p_res = self.client.get("/api/v1/conversation/providers")
        self.assertEqual(p_res.status_code, 200)
        self.assertEqual(p_res.json()["default_provider"], "gemini_duplex")
        self.assertTrue(p_res.json()["is_override"])
        self.assertTrue(p_res.json()["full_duplex"])

        s_res = self.client.get("/api/v1/conversation/scenarios")
        self.assertEqual(s_res.status_code, 200)
        self.assertTrue(s_res.json()["supports_topic_mode"])

        boot = self.client.post("/api/v1/conversation/sessions", json={"mode": "free"})
        self.assertEqual(boot.status_code, 200)
        self.assertEqual(boot.json()["provider"], "gemini_duplex")
        self.assertEqual(boot.json()["connection"]["type"], "gemini_duplex_relay")
        self.assertTrue(boot.json()["session_features"]["full_duplex"])

        # Regular user still gets global default gemini (gemini-live-1)
        self.current_openid = "sms:13900002049"
        p_reg = self.client.get("/api/v1/conversation/providers")
        self.assertEqual(p_reg.status_code, 200)
        self.assertEqual(p_reg.json()["default_provider"], "gemini")
        self.assertFalse(p_reg.json()["is_override"])
        self.assertFalse(p_reg.json()["full_duplex"])

        # Remove override restores global default for 8678
        removed = self.client.put(
            "/api/v1/admin/conversation/user-overrides",
            headers=self.admin_headers,
            json={"openid": "sms:13800008678", "provider": None},
        )
        self.assertEqual(removed.status_code, 200)
        self.assertEqual(removed.json()["user_overrides"], [])
        self.current_openid = "sms:13800008678"
        self.assertEqual(self.client.get("/api/v1/conversation/providers").json()["default_provider"], "gemini")

    def test_duplex_relay_protocol_transcript_keepalive_and_settlement(self):
        with self.Session() as db:
            providers.set_user_provider_override(db, "sms:13800008678", "gemini_duplex")
        self.current_openid = "sms:13800008678"
        boot = self.client.post("/api/v1/conversation/sessions", json={"mode": "free"}).json()
        sid = boot["session_id"]
        ticket = boot["connection"]["ticket"]

        self.upstream = FakeDuplexUpstream()
        received = []
        with (
            patch.object(gemini_duplex_relay, "connect", self.connect()),
            patch.object(gemini_duplex_relay, "SILENCE_KEEPALIVE_INTERVAL_SECONDS", 0.05),
            patch.object(gemini_duplex_relay, "SILENCE_KEEPALIVE_CHECK_SECONDS", 0.02),
        ):
            with self.client.websocket_connect(
                "/api/v1/conversation/relay",
                headers={"origin": "http://testserver"},
            ) as ws:
                ws.send_json({"type": "authenticate", "ticket": ticket})
                # Read ready + audio + interim + final transcript
                for _ in range(12):
                    evt = ws.receive_json()
                    received.append(evt)
                    if evt["type"] == "transcript" and evt.get("final"):
                        break
                # Send one real 16kHz PCM frame
                ws.send_bytes(b"\x02\x00" * 1600)
                # Let keepalive silence frame fire
                import time
                time.sleep(0.12)
                ws.send_json({"type": "stop"})
                # Drain until ended
                for _ in range(10):
                    evt = ws.receive_json()
                    received.append(evt)
                    if evt["type"] == "ended":
                        break

        # Verify interaction.create payload (store: False)
        create_event = self.upstream.received[0]
        self.assertEqual(create_event["event_type"], "interaction.create")
        self.assertEqual(create_event["model"], "gemini-live-duplex-1")
        self.assertFalse(create_event["store"])
        self.assertEqual(create_event["generation_config"]["audio_config"]["input_stream"], "audio/pcm;rate=16000")
        self.assertEqual(create_event["generation_config"]["thinking_level"], "low")

        # Verify audio.append frames include at least 1 silence keepalive frame
        audio_frames = [ev for ev in self.upstream.received if ev.get("event_type") == "input.audio.append"]
        self.assertGreaterEqual(len(audio_frames), 2)
        has_zero_frame = any(base64.b64decode(ev["data"]) == b"\x00" * gemini_duplex_relay.SILENCE_FRAME_BYTES for ev in audio_frames)
        self.assertTrue(has_zero_frame)

        # Verify interaction.complete was sent on close
        self.assertTrue(any(ev.get("event_type") == "interaction.complete" for ev in self.upstream.received))

        # Verify client received ready (full_duplex=True), 24kHz audio, and finalized transcript
        ready_ev = next(ev for ev in received if ev["type"] == "ready")
        self.assertTrue(ready_ev.get("full_duplex"))
        self.assertTrue(any(ev["type"] == "audio" and ev["sample_rate"] == 24000 for ev in received))
        final_tr = next(ev for ev in received if ev["type"] == "transcript" and ev.get("final"))
        self.assertEqual(final_tr["text"], "Hi there! Ready to chat?")

        # Verify DB settlement & provider_model
        with self.Session() as db:
            row = db.query(ConversationSession).filter_by(session_id=sid).one()
            self.assertEqual(row.provider, "gemini_duplex")
            self.assertEqual(row.provider_model, "gemini-live-duplex-1")
            self.assertIsNotNone(row.ended_at)
            quota = db.query(UserQuota).filter_by(openid="sms:13800008678").one()
            self.assertIsNone(quota.active_session_id)

    def test_duplex_upstream_init_error_logs_detail_and_fails_cleanly(self):
        with self.Session() as db:
            providers.set_user_provider_override(db, "sms:13800008678", "gemini_duplex")
        self.current_openid = "sms:13800008678"
        boot = self.client.post("/api/v1/conversation/sessions", json={"mode": "free"}).json()
        sid = boot["session_id"]
        ticket = boot["connection"]["ticket"]

        self.upstream = FakeDuplexUpstream(reject_create=True)
        received = []
        with (
            patch.object(gemini_duplex_relay, "connect", self.connect()),
            self.assertLogs("easyspeak.gemini_duplex_relay", level="WARNING") as captured,
        ):
            with self.client.websocket_connect(
                "/api/v1/conversation/relay",
                headers={"origin": "http://testserver"},
            ) as ws:
                ws.send_json({"type": "authenticate", "ticket": ticket})
                for _ in range(5):
                    evt = ws.receive_json()
                    received.append(evt)
                    if evt["type"] == "ended":
                        break

        self.assertTrue(any(evt["type"] == "error" for evt in received))
        self.assertTrue(any(evt["type"] == "ended" for evt in received))
        joined = "\n".join(captured.output)
        self.assertIn("invalid_request", joined)
        self.assertIn("Thinking level unsupported", joined)
        self.assertNotIn("gemini-secret-key", joined)

        with self.Session() as db:
            row = db.query(ConversationSession).filter_by(session_id=sid).one()
            self.assertIsNotNone(row.ended_at)
            quota = db.query(UserQuota).filter_by(openid="sms:13800008678").one()
            self.assertIsNone(quota.active_session_id)

    def test_custom_prompts_route_separately_to_duplex_and_standard_gemini(self):
        from datetime import date
        from app.models.conversation_experience import UserConversationPreference
        from app.models.daily import DailyContent
        from app.models.phrase import Phrase
        from app.models.word import Word

        custom_gemini = "STANDARD_GEMINI_BASE_PROMPT"
        custom_duplex = "DUPLEX_BASE_PROMPT"
        custom_output = "[Output Rules]\nDUPLEX_STRICT_UNDER_20_WORDS"
        custom_coach = "[Correction Mode: Real-time Coach]\nCUSTOM_TINY_RECAST"
        custom_roleplay = "[Role-Play Rules]\nCUSTOM_ROLEPLAY_RULE"
        custom_diff = "CUSTOM_INTERMEDIATE_LEVEL_GUIDE"
        custom_open_topic = "Begin '{theme_en}' at {cefr} with literal {braces}."

        with self.Session() as db:
            providers.save_conversation_prompts(db, {
                "gemini_system_prompt": custom_gemini,
                "gemini_duplex_system_prompt": custom_duplex,
                "output_rules": custom_output,
                "coach_rules": custom_coach,
                "roleplay_rules": custom_roleplay,
                "difficulty_intermediate": custom_diff,
                "opening_topic": custom_open_topic,
            })
            providers.set_user_provider_override(db, "sms:13800008678", "gemini_duplex")
            db.add(UserConversationPreference(openid="sms:13800008678", correction_mode="coach"))
            lesson = DailyContent(
                date=date(2026, 12, 22),
                status="published",
                theme_zh="咖啡点单",
                theme_en="Ordering Coffee",
                category="life",
                category_zh="生活场景",
                difficulty="intermediate",
                cefr_level="B1",
                introduction="Order a drink at a cafe.",
                phrases=[Phrase(phrase="could I get", meaning="我可以要", explanation="Polite order", sort_order=1)],
                words=[Word(word="latte", meaning="拿铁", sort_order=1)],
            )
            db.add(lesson)
            db.commit()
            lesson_id = lesson.id

        # 1. gemini_duplex topic session receives duplex base + all DB-customized layers
        self.current_openid = "sms:13800008678"
        duplex_boot = self.client.post(
            "/api/v1/conversation/sessions",
            json={"mode": "topic", "content_id": lesson_id},
        )
        self.assertEqual(duplex_boot.status_code, 200, duplex_boot.text)
        duplex_sid = duplex_boot.json()["session_id"]
        duplex_ticket = duplex_boot.json()["connection"]["ticket"]

        with self.Session() as db:
            row = db.query(ConversationSession).filter_by(session_id=duplex_sid).one()
            policy = json.loads(row.policy_snapshot_json)
            self.assertIn(custom_duplex, policy["system_prompt"])
            self.assertNotIn(custom_gemini, policy["system_prompt"])
            self.assertIn(custom_diff, policy["system_prompt"])
            self.assertIn(custom_roleplay, policy["system_prompt"])
            self.assertIn(custom_coach, policy["system_prompt"])
            self.assertIn(custom_output, policy["system_prompt"])
            self.assertEqual(
                policy["opening_prompt"],
                "Begin 'Ordering Coffee' at B1-B2 with literal {braces}.",
            )

        self.upstream = FakeDuplexUpstream()
        with patch.object(gemini_duplex_relay, "connect", self.connect()):
            with self.client.websocket_connect(
                "/api/v1/conversation/relay",
                headers={"origin": "http://testserver"},
            ) as ws:
                ws.send_json({"type": "authenticate", "ticket": duplex_ticket})
                for _ in range(10):
                    evt = ws.receive_json()
                    if evt["type"] == "ready":
                        ws.send_json({"type": "stop"})
                    elif evt["type"] == "ended":
                        break
        sent_instruction = self.upstream.received[0]["system_instruction"]
        self.assertIn(custom_duplex, sent_instruction)
        self.assertIn(custom_output, sent_instruction)
        self.assertIn("Begin 'Ordering Coffee' at B1-B2 with literal {braces}.", sent_instruction)

        # 2. Regular gemini user receives gemini_system_prompt, NOT gemini_duplex_system_prompt
        self.current_openid = "sms:13900002049"
        std_boot = self.client.post("/api/v1/conversation/sessions", json={"mode": "free"})
        self.assertEqual(std_boot.status_code, 200, std_boot.text)
        std_sid = std_boot.json()["session_id"]
        with self.Session() as db:
            row = db.query(ConversationSession).filter_by(session_id=std_sid).one()
            policy = json.loads(row.policy_snapshot_json)
            self.assertIn(custom_gemini, policy["system_prompt"])
            self.assertNotIn(custom_duplex, policy["system_prompt"])
            self.assertIn(custom_output, policy["system_prompt"])


if __name__ == "__main__":
    unittest.main()

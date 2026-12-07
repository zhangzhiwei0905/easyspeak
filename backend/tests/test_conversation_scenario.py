"""Tests for difficulty-aware dual-mode conversation scenarios and optional ElevenLabs proxy."""
import asyncio
import json
import sys
import tempfile
import unittest
from contextlib import asynccontextmanager
from datetime import date, timedelta
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from fastapi import FastAPI
from fastapi.testclient import TestClient
import httpx
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import app.models  # noqa: F401
from app.database import Base, get_db
from app.models.daily import DailyContent
from app.models.phrase import Phrase
from app.models.quota import ConversationSession
from app.models.user import User
from app.models.word import Word
from app.routers import admin, auth, conversation
from app.utils import (
    conversation_provider as providers,
    conversation_scenario,
    conversation_sessions as sessions,
    gemini_relay,
    qwen_relay,
    ratelimit,
    speaking_audio,
)
from app.utils.provider import set_setting


class ConversationScenarioTest(unittest.TestCase):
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
            APP_VERSION="0.28.3",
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
            GEMINI_API_KEY="gemini-secret-key",
            GEMINI_LIVE_MODEL="gemini-4-live",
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

        self.today = date(2026, 12, 7)
        with self.Session() as db:
            db.add_all([
                User(openid="beginner-user", difficulty_preference="beginner"),
                User(openid="advanced-user", difficulty_preference="advanced"),
            ])
            c_beg = DailyContent(
                id=1,
                date=self.today,
                theme_zh="咖啡点单",
                theme_en="Ordering Coffee",
                introduction="点一杯喜欢的咖啡并选择堂食或外带。",
                category="life",
                category_zh="生活日常",
                difficulty="beginner",
                cefr_level="A1-A2",
                status="published",
            )
            c_adv = DailyContent(
                id=2,
                date=self.today,
                theme_zh="自驾租车",
                theme_en="Self-Drive Rental",
                introduction="在柜台核对免赔额与保险条款。",
                category="travel",
                category_zh="旅行出行",
                difficulty="advanced",
                cefr_level="C1-C2",
                status="published",
            )
            c_future = DailyContent(
                id=3,
                date=self.today + timedelta(days=3),
                theme_zh="未公开主题",
                theme_en="Future Lesson",
                introduction="Should never leak.",
                category="daily",
                category_zh="日常",
                difficulty="beginner",
                cefr_level="A1-A2",
                status="hidden",
            )
            db.add_all([c_beg, c_adv, c_future])
            db.flush()
            db.add_all([
                Phrase(content_id=1, phrase="for here or to go", meaning="堂食还是带走", explanation="点单常用", sort_order=0),
                Word(content_id=1, word="espresso", meaning="浓缩咖啡", sort_order=0),
                Phrase(content_id=2, phrase="read the fine print", meaning="细读附加条款", explanation="签约注意", sort_order=0),
                Phrase(content_id=2, phrase="waive the excess", meaning="免除超额赔付", explanation="租车保险", sort_order=1),
                Word(content_id=2, word="deductible", meaning="免赔额", sort_order=0),
                Phrase(content_id=3, phrase="secret future phrase", meaning="秘密", explanation="秘密", sort_order=0),
            ])
            set_setting(db, providers.PROVIDER_KEY, "gemini")
            db.commit()

        self.current_openid = "beginner-user"
        self.app = FastAPI()
        self.app.include_router(conversation.router, prefix="/api/v1/conversation")
        self.app.include_router(admin.router, prefix="/api/v1/admin")

        def database():
            with self.Session() as db:
                yield db

        def current_user():
            with self.Session() as db:
                return db.get(User, self.current_openid)

        self.app.dependency_overrides[get_db] = database
        self.app.dependency_overrides[auth.get_current_user] = current_user
        self.client = TestClient(self.app)

    def test_difficulty_guidance_covers_all_three_tiers(self):
        for tier, marker in (
            ("beginner", "CEFR A1-A2"),
            ("intermediate", "CEFR B1-B2"),
            ("advanced", "CEFR C1-C2"),
        ):
            text = conversation_scenario.build_difficulty_guidance(tier)
            self.assertIn(marker, text)

    def test_scenarios_endpoint_respects_user_difficulty_and_hides_unreleased(self):
        with patch("app.utils.publication.visible_before", return_value=self.today):
            self.current_openid = "beginner-user"
            beg = self.client.get("/api/v1/conversation/scenarios")
            self.assertEqual(beg.status_code, 200)
            b_data = beg.json()
            self.assertTrue(b_data["supports_topic_mode"])
            self.assertEqual(b_data["learner_difficulty"], "beginner")
            self.assertEqual(b_data["learner_cefr"], "A1-A2")
            self.assertEqual(b_data["today"]["content_id"], 1)
            self.assertEqual(b_data["today"]["theme_zh"], "咖啡点单")
            self.assertNotIn("未公开主题", beg.text)

            self.current_openid = "advanced-user"
            adv = self.client.get("/api/v1/conversation/scenarios")
            self.assertEqual(adv.status_code, 200)
            a_data = adv.json()
            self.assertEqual(a_data["learner_difficulty"], "advanced")
            self.assertEqual(a_data["learner_cefr"], "C1-C2")
            self.assertEqual(a_data["today"]["content_id"], 2)
            self.assertEqual(a_data["today"]["theme_zh"], "自驾租车")

    def test_topic_session_rejects_unreleased_content_and_elevenlabs(self):
        with patch("app.utils.publication.visible_before", return_value=self.today):
            missing = self.client.post("/api/v1/conversation/sessions", json={"mode": "topic", "content_id": 3})
            self.assertEqual(missing.status_code, 404)

            with self.Session() as db:
                set_setting(db, providers.PROVIDER_KEY, "elevenlabs")
                db.commit()
            blocked = self.client.post("/api/v1/conversation/sessions", json={"mode": "topic", "content_id": 1})
            self.assertEqual(blocked.status_code, 409)

    def test_gemini_relay_uses_topic_scenario_and_difficulty_and_history_metadata(self):
        sent_payloads = []

        class FakeGeminiWS:
            def __init__(self):
                self._queue = asyncio.Queue()

            async def send(self, raw):
                msg = json.loads(raw)
                sent_payloads.append(msg)
                if "setup" in msg:
                    await self._queue.put(json.dumps({"setupComplete": {}}))
                elif "clientContent" in msg:
                    await self._queue.put(json.dumps({
                        "serverContent": {
                            "outputTranscription": {"text": "Welcome! Would you like to read the fine print first?", "finished": True},
                            "turnComplete": True,
                        },
                        "usageMetadata": {"totalTokenCount": 50},
                    }))

            async def recv(self):
                return await self._queue.get()

            def __aiter__(self):
                return self

            async def __anext__(self):
                return await self.recv()

        @asynccontextmanager
        async def fake_connect(_url, **_kwargs):
            yield FakeGeminiWS()

        self.current_openid = "advanced-user"
        with patch("app.utils.publication.visible_before", return_value=self.today):
            boot = self.client.post("/api/v1/conversation/sessions", json={"mode": "topic", "content_id": 2})
        self.assertEqual(boot.status_code, 200, boot.text)
        b_json = boot.json()
        self.assertEqual(b_json["mode"], "topic")
        self.assertEqual(b_json["scenario"]["theme_zh"], "自驾租车")
        self.assertNotIn("system_prompt", json.dumps(b_json))

        with patch.object(gemini_relay, "connect", fake_connect):
            with self.client.websocket_connect("/api/v1/conversation/relay", headers={"origin": "http://testserver"}) as ws:
                ws.send_json({"type": "authenticate", "ticket": b_json["connection"]["ticket"]})
                self.assertEqual(ws.receive_json()["type"], "ready")
                ws.send_json({"type": "stop"})
                while ws.receive_json()["type"] != "ended":
                    pass

        setup_instr = sent_payloads[0]["setup"]["systemInstruction"]["parts"][0]["text"]
        self.assertIn("Self-Drive Rental", setup_instr)
        self.assertIn("read the fine print", setup_instr)
        self.assertIn("CEFR C1-C2", setup_instr)
        opening_text = sent_payloads[1]["clientContent"]["turns"][0]["parts"][0]["text"]
        self.assertIn("Self-Drive Rental", opening_text)
        self.assertIn("C1-C2", opening_text)

        hist = self.client.get("/api/v1/conversation/history?view=unified")
        self.assertEqual(hist.status_code, 200)
        items = hist.json()["items"]
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]["mode"], "topic")
        self.assertEqual(items[0]["scenario"]["theme_zh"], "自驾租车")

    def test_free_mode_injects_user_difficulty_into_gemini_and_qwen(self):
        self.current_openid = "beginner-user"
        with patch("app.utils.publication.visible_before", return_value=self.today):
            boot = self.client.post("/api/v1/conversation/sessions", json={"mode": "free"})
        self.assertEqual(boot.status_code, 200)
        self.assertEqual(boot.json()["mode"], "free")
        self.assertIsNone(boot.json()["scenario"])
        with self.Session() as db:
            row = db.query(ConversationSession).filter_by(session_id=boot.json()["session_id"]).one()
            snap = json.loads(row.scenario_snapshot_json)
            self.assertEqual(snap["learner_difficulty"], "beginner")
            self.assertIn("CEFR A1-A2", snap["system_prompt"])

        term = self.client.post(
            "/api/v1/conversation/sessions/terminate",
            json={"session_id": boot.json()["session_id"]},
        )
        self.assertEqual(term.status_code, 200)

        # Switch to Qwen and verify topic mode opens in character too
        with self.Session() as db:
            set_setting(db, providers.PROVIDER_KEY, "qwen")
            db.commit()
        q_sent = []

        class FakeQwenWS:
            def __init__(self):
                self._queue = asyncio.Queue()
                self._queue.put_nowait(json.dumps({"type": "session.created", "session": {"id": "q-1"}}))

            async def send(self, raw):
                msg = json.loads(raw)
                q_sent.append(msg)
                if msg.get("type") == "session.update":
                    await self._queue.put(json.dumps({"type": "session.updated"}))

            async def recv(self):
                return await self._queue.get()

            def __aiter__(self):
                return self

            async def __anext__(self):
                return await self.recv()

        @asynccontextmanager
        async def fake_qwen_connect(_url, **_kwargs):
            yield FakeQwenWS()

        with patch("app.utils.publication.visible_before", return_value=self.today):
            q_boot = self.client.post("/api/v1/conversation/sessions", json={"mode": "topic", "content_id": 1})
        self.assertEqual(q_boot.status_code, 200)
        with patch.object(qwen_relay, "connect", fake_qwen_connect):
            with self.client.websocket_connect("/api/v1/conversation/relay", headers={"origin": "http://testserver"}) as ws:
                ws.send_json({"type": "authenticate", "ticket": q_boot.json()["connection"]["ticket"]})
                self.assertEqual(ws.receive_json()["type"], "ready")
                ws.send_json({"type": "stop"})
                while ws.receive_json()["type"] != "ended":
                    pass

        self.assertEqual(q_sent[0]["type"], "session.update")
        self.assertIn("Ordering Coffee", q_sent[0]["session"]["instructions"])
        self.assertEqual(q_sent[1]["type"], "conversation.item.create")
        self.assertEqual(q_sent[2]["type"], "response.create")

    def test_speaking_audio_passes_optional_elevenlabs_proxy(self):
        captured_proxies = []

        class FakeAsyncClient:
            def __init__(self, **kwargs):
                captured_proxies.append(kwargs.get("proxy"))

            async def __aenter__(self):
                return self

            async def __aexit__(self, *_args):
                return False

            async def post(self, *_args, **_kwargs):
                return httpx.Response(200, content=b"\xff\xfb" * 400)

        s_direct = SimpleNamespace(**{**vars(self.settings), "ELEVENLABS_PROXY": ""})
        s_proxied = SimpleNamespace(**{**vars(self.settings), "ELEVENLABS_PROXY": "http://host.docker.internal:7890"})
        with patch.object(speaking_audio.httpx, "AsyncClient", FakeAsyncClient):
            asyncio.run(speaking_audio.synthesize_speech(s_direct, "Hello test one"))
            asyncio.run(speaking_audio.synthesize_speech(s_proxied, "Hello test two"))
        self.assertEqual(captured_proxies, [None, "http://host.docker.internal:7890"])


if __name__ == "__main__":
    unittest.main()

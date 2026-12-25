"""Tests for sentence-level prefetch & streaming plain-text live AI translation."""
import asyncio
from contextlib import asynccontextmanager
import json
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import app.models  # noqa: F401
from app.database import Base
from app.models.conversation_experience import (
    ConversationTranslation,
    UserConversationPreference,
)
from app.models.quota import ConversationSession, UserQuota
from app.models.user import User
from app.utils import conversation_live_translation as live_mod
from app.utils import conversation_translations as tr_mod
from app.utils import gemini_duplex_relay, ratelimit


class _FakeStreamUpstream:
    def __init__(self, script):
        self.script = list(script)
        self.received = []
        self.queue = asyncio.Queue()
        self.step_gate = asyncio.Event()

    async def recv(self):
        return await self.queue.get()

    async def send(self, payload):
        event = json.loads(payload)
        self.received.append(event)
        if event.get("event_type") == "interaction.create":
            self.queue.put_nowait(json.dumps({"event_type": "interaction.ready"}))
            for item in self.script:
                self.queue.put_nowait(json.dumps(item))

    def __aiter__(self):
        return self

    async def __anext__(self):
        return await self.recv()


class _FakeClientWebSocket:
    def __init__(self):
        self.inbound = asyncio.Queue()
        self.sent = []
        self.closed = False

    async def receive(self):
        return await self.inbound.get()

    async def send_json(self, payload):
        self.sent.append(payload)

    async def close(self, code=1000):
        self.closed = True


def _run_async(coro):
    previous_loop = None
    try:
        previous_loop = asyncio.get_event_loop()
    except RuntimeError:
        pass
    loop = asyncio.new_event_loop()
    try:
        asyncio.set_event_loop(loop)
        return loop.run_until_complete(coro)
    finally:
        loop.close()
        asyncio.set_event_loop(previous_loop)


class LiveTranslationUnitTest(unittest.TestCase):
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
        ratelimit._buckets.clear()

        with self.Session() as db:
            db.add(User(openid="u1"))
            db.add(UserQuota(openid="u1", balance_seconds=600, gifted_seconds=900))
            db.add(ConversationSession(
                openid="u1",
                session_id="sid-1",
                provider="gemini_duplex",
                provider_model="gemini-live-duplex-1",
                session_limit_seconds=300,
                status="pending",
                transcript_status="pending",
            ))
            db.commit()

        self.cfg = SimpleNamespace(
            provider_name="ark",
            api_key="test-key",
            model="deepseek-v4.1-flash",
            protocol="openai_compatible",
            base_url="https://example.invalid/v1",
            temperature=0.2,
            thinking_enabled=False,
        )

    def test_extract_prefetch_segment_and_join_rules(self):
        # Multi-sentence split
        seg, disp = tr_mod.extract_prefetch_segment(
            "Nice talking to you! What do you usually do on weekends?",
            "",
        )
        self.assertEqual(seg, "Nice talking to you!")
        self.assertEqual(disp, "Nice talking to you!")

        # Short opener waits until combined >= min_chars
        self.assertEqual(tr_mod.extract_prefetch_segment("Great! Next", ""), (None, ""))
        seg2, _ = tr_mod.extract_prefetch_segment(
            "Great! What do you usually do on weekends? ",
            "",
        )
        self.assertEqual(seg2, "Great! What do you usually do on weekends?")

        # Abbreviations and initials do not split prematurely
        for text in (
            "I met Dr. Smith yesterday evening ",
            "We spoke with Mr. J. Brown today ",
            "Check examples like e.g. coffee shops ",
            "It costs 3.5 dollars per cup ",
        ):
            self.assertEqual(tr_mod.extract_prefetch_segment(text, ""), (None, ""), text)

        # CJK terminal punctuation + trailing space
        seg_cjk, _ = tr_mod.extract_prefetch_segment("This is really cool and helpful！ ", "")
        self.assertEqual(seg_cjk, "This is really cool and helpful！")

        # Divergence guard
        self.assertEqual(
            tr_mod.extract_prefetch_segment("Completely different sentence. ", "Original start."),
            (None, "Original start."),
        )

        # Joining rules
        self.assertEqual(tr_mod.join_zh_segments("你好！", "最近怎么样？"), "你好！最近怎么样？")
        self.assertEqual(tr_mod.join_zh_segments("Try EasySpeak", "AI mode"), "Try EasySpeak AI mode")
        self.assertEqual(tr_mod.join_zh_segments("试试 EasySpeak", "吧"), "试试 EasySpeak吧")

    def test_pipeline_prefetch_tail_context_and_db_cache(self):
        async def run():
            events = []
            calls = []

            async def fake_stream(cfg, messages, *, on_delta=None, **kwargs):
                user_msg = messages[-1]["content"]
                calls.append(user_msg)
                if "Nice talking to you!" in user_msg and "[Previous context]" not in user_msg:
                    for ch in ("和你聊天", "真开心！"):
                        if on_delta:
                            on_delta(ch)
                        await asyncio.sleep(0)
                    return "和你聊天真开心！"
                if "[Previous context]: Nice talking to you!" in user_msg:
                    for ch in ("你周末通常", "做些什么？"):
                        if on_delta:
                            on_delta(ch)
                        await asyncio.sleep(0)
                    return "你周末通常做些什么？"
                raise AssertionError(f"Unexpected prompt: {user_msg}")

            pipeline = live_mod.LiveTranslationPipeline(
                session_factory=self.Session,
                session_id="sid-1",
                openid="u1",
                emit=events.append,
                enabled=True,
                emit_interval_seconds=0.0,
            )
            with (
                patch("app.utils.provider.resolve_provider", return_value=self.cfg),
                patch("app.utils.provider.chat_completion_stream", side_effect=fake_stream),
            ):
                # Sentence 1 completed mid-turn -> triggers prefetch immediately
                pipeline.on_agent_delta("a-1", "Nice talking to you! What do")
                await asyncio.sleep(0.05)
                self.assertEqual(len(calls), 1)
                self.assertTrue(any(e["status"] == "streaming" and "和你聊天" in e["text"] for e in events))
                self.assertFalse(any(e["status"] == "ready" for e in events))

                # Final turn completes -> only tail translated with prior context
                pipeline.on_agent_final("a-1", "Nice talking to you! What do you usually do on weekends?")
                await asyncio.sleep(0.05)
                await pipeline.close()

            self.assertEqual(len(calls), 2)
            self.assertIn("[Previous context]: Nice talking to you!", calls[1])
            ready_ev = [e for e in events if e["status"] == "ready"]
            self.assertEqual(ready_ev, [{
                "type": "translation",
                "item_id": "a-1",
                "status": "ready",
                "text": "和你聊天真开心！你周末通常做些什么？",
            }])

            with self.Session() as db:
                row = db.query(ConversationTranslation).filter_by(session_id="sid-1").one()
                self.assertEqual(row.translated_text, "和你聊天真开心！你周末通常做些什么？")
                self.assertEqual(row.model, "deepseek-v4.1-flash")

            # Repeat identical item in a new pipeline hits DB cache with 0 LLM calls
            events2 = []
            pipeline2 = live_mod.LiveTranslationPipeline(
                session_factory=self.Session,
                session_id="sid-1",
                openid="u1",
                emit=events2.append,
                enabled=True,
            )
            with (
                patch("app.utils.provider.resolve_provider", return_value=self.cfg),
                patch("app.utils.provider.chat_completion_stream", side_effect=AssertionError("should hit cache")),
            ):
                pipeline2.on_agent_final("a-2", "Nice talking to you! What do you usually do on weekends?")
                await asyncio.sleep(0.05)
                await pipeline2.close()
            self.assertEqual(events2, [{
                "type": "translation",
                "item_id": "a-2",
                "status": "ready",
                "text": "和你聊天真开心！你周末通常做些什么？",
            }])

        _run_async(run())

    def test_pipeline_disabled_toggle_divergence_and_error_isolation(self):
        async def run():
            events = []
            seen = []

            async def fake_stream(cfg, messages, *, on_delta=None, **kwargs):
                seen.append(messages[-1]["content"])
                if "Revised full" in messages[-1]["content"]:
                    if on_delta:
                        on_delta("改写后的完整译文")
                    return "改写后的完整译文"
                if "BOOM" in messages[-1]["content"]:
                    raise RuntimeError("upstream boom")
                if on_delta:
                    on_delta("第一句译文。")
                return "第一句译文。"

            pipeline = live_mod.LiveTranslationPipeline(
                session_factory=self.Session,
                session_id="sid-1",
                openid="u1",
                emit=events.append,
                enabled=False,
                emit_interval_seconds=0.0,
            )
            with (
                patch("app.utils.provider.resolve_provider", return_value=self.cfg),
                patch("app.utils.provider.chat_completion_stream", side_effect=fake_stream),
            ):
                pipeline.on_agent_final("a-off", "Should not translate while disabled.")
                await asyncio.sleep(0.03)
                self.assertEqual(seen, [])
                self.assertEqual(events, [])

                pipeline.set_enabled(True)
                # Prefetch sentence 1, then diverge at final -> re-translates full text
                pipeline.on_agent_delta("a-div", "First original sentence here. Still talking")
                await asyncio.sleep(0.05)
                pipeline.on_agent_final("a-div", "Revised full sentence after correction.")
                await asyncio.sleep(0.05)

                # Too long -> emits too_long without calling LLM
                pipeline.on_agent_final("a-long", "word " * 260)
                await asyncio.sleep(0.03)

                # Error -> emits failed without raising
                pipeline.on_agent_final("a-err", "BOOM failure test sentence.")
                await asyncio.sleep(0.05)
                await pipeline.close()

            by_item = {}
            for ev in events:
                by_item.setdefault(ev["item_id"], []).append(ev)
            self.assertEqual(by_item["a-div"][-1]["status"], "ready")
            self.assertEqual(by_item["a-div"][-1]["text"], "改写后的完整译文")
            self.assertEqual(by_item["a-long"][-1]["status"], "too_long")
            self.assertEqual(by_item["a-err"][-1]["status"], "failed")

        _run_async(run())

    def test_gemini_duplex_relay_streams_translation_and_ignores_interim(self):
        async def run():
            with self.Session() as db:
                db.add(UserConversationPreference(openid="u1", translation_enabled=True))
                q = db.query(UserQuota).filter_by(openid="u1").one()
                q.active_session_id = "sid-1"
                q.active_session_expires_at = None
                db.commit()

            script_head = [
                {"event_type": "transcript.start", "transcript_id": "tr-1", "source": "model"},
                {
                    "event_type": "output.transcript.delta",
                    "transcript_id": "tr-1",
                    "source": "model",
                    "transcription_type": "interim",
                    "text": "Temporary volatile hypothesis. Next words ",
                },
                {
                    "event_type": "output.transcript.delta",
                    "transcript_id": "tr-1",
                    "source": "model",
                    "text": "Sounds great to me! ",
                },
            ]
            script_tail = [
                {
                    "event_type": "output.transcript.delta",
                    "transcript_id": "tr-1",
                    "source": "model",
                    "text": "What happened next?",
                },
                {"event_type": "transcript.stop", "transcript_id": "tr-1", "source": "model"},
            ]
            upstream = _FakeStreamUpstream(script_head)
            client_ws = _FakeClientWebSocket()
            calls = []

            async def fake_stream(cfg, messages, *, on_delta=None, **kwargs):
                user_msg = messages[-1]["content"]
                calls.append(user_msg)
                zh = "听起来不错！" if "[Previous context]" not in user_msg else "后来发生了什么？"
                if on_delta:
                    on_delta(zh)
                return zh

            @asynccontextmanager
            async def fake_connect(*args, **kwargs):
                yield upstream

            fake_settings = SimpleNamespace(
                GEMINI_API_KEY="gem-key",
                GEMINI_DUPLEX_MODEL="gemini-live-duplex-1",
                GEMINI_DUPLEX_API_VERSION="v1beta",
                GEMINI_DUPLEX_VOICE="Fola",
                GEMINI_DUPLEX_LANGUAGE="en-US",
                GEMINI_DUPLEX_THINKING_LEVEL="low",
                GEMINI_PROXY="",
                CONVERSATION_ALLOWED_ORIGINS="http://testserver",
                CONVERSATION_MIN_START_SECONDS=60,
            )

            with (
                patch.object(gemini_duplex_relay, "SessionLocal", self.Session),
                patch.object(gemini_duplex_relay, "connect", fake_connect),
                patch.object(gemini_duplex_relay, "SILENCE_KEEPALIVE_INTERVAL_SECONDS", 10.0),
                patch.object(gemini_duplex_relay, "SILENCE_KEEPALIVE_CHECK_SECONDS", 10.0),
                patch("app.utils.provider.resolve_provider", return_value=self.cfg),
                patch("app.utils.provider.chat_completion_stream", side_effect=fake_stream),
            ):
                relay_task = asyncio.create_task(
                    gemini_duplex_relay.run_gemini_duplex_relay(client_ws, "sid-1", fake_settings),
                )
                # Wait for sentence 1 prefetch streaming event BEFORE sending sentence 2 + stop
                prefetch_deadline = asyncio.get_running_loop().time() + 1.5
                while asyncio.get_running_loop().time() < prefetch_deadline:
                    if any(
                        ev.get("type") == "translation" and ev.get("status") == "streaming"
                        for ev in client_ws.sent
                    ):
                        break
                    await asyncio.sleep(0.01)
                for item in script_tail:
                    upstream.queue.put_nowait(json.dumps(item))

                deadline = asyncio.get_running_loop().time() + 2.0
                while asyncio.get_running_loop().time() < deadline:
                    if any(
                        ev.get("type") == "translation" and ev.get("status") == "ready"
                        for ev in client_ws.sent
                    ):
                        break
                    await asyncio.sleep(0.02)
                # Send explicit translation_pref control (must be accepted, not rejected)
                client_ws.inbound.put_nowait({"type": "websocket.receive", "text": json.dumps({"type": "translation_pref", "enabled": False})})
                await asyncio.sleep(0.05)
                client_ws.inbound.put_nowait({"type": "websocket.receive", "text": json.dumps({"type": "stop"})})
                await asyncio.wait_for(relay_task, timeout=3.0)
                from app.utils.conversation_transcripts import drain_transcript_writes
                await drain_transcript_writes()

            ready_ev = next(ev for ev in client_ws.sent if ev["type"] == "ready")
            self.assertTrue(ready_ev.get("live_translation"))
            # Interim hypothesis must NOT have been translated
            self.assertFalse(any("Temporary volatile" in c for c in calls))
            tr_events = [ev for ev in client_ws.sent if ev["type"] == "translation"]
            self.assertTrue(any(ev["status"] == "streaming" for ev in tr_events))
            self.assertTrue(any(ev["status"] == "ready" and ev["text"] == "听起来不错！后来发生了什么？" for ev in tr_events))

            with self.Session() as db:
                row = db.query(ConversationTranslation).filter_by(session_id="sid-1").one()
                self.assertEqual(row.translated_text, "听起来不错！后来发生了什么？")

        _run_async(run())

    def test_unspaced_terminal_question_and_bang_prefetch_without_duplicate_final_call(self):
        self.assertEqual(
            tr_mod.extract_prefetch_segment("This sounds amazing!", ""),
            ("This sounds amazing!", "This sounds amazing!"),
        )
        self.assertEqual(
            tr_mod.extract_prefetch_segment("Do you play tennis regularly, or is this casual today?", ""),
            (
                "Do you play tennis regularly, or is this casual today?",
                "Do you play tennis regularly, or is this casual today?",
            ),
        )

        async def run():
            events = []
            calls = []

            async def fake_stream(cfg, messages, *, on_delta=None, **kwargs):
                calls.append(messages[-1]["content"])
                zh = "你经常打网球，还是今天随便玩玩？"
                if on_delta:
                    on_delta(zh)
                return zh

            pipeline = live_mod.LiveTranslationPipeline(
                session_factory=self.Session,
                session_id="sid-1",
                openid="u1",
                emit=events.append,
                enabled=True,
                emit_interval_seconds=0.0,
            )
            with (
                patch("app.utils.provider.resolve_provider", return_value=self.cfg),
                patch("app.utils.provider.chat_completion_stream", side_effect=fake_stream),
            ):
                question = "Do you play tennis regularly, or is this casual today?"
                pipeline.on_agent_delta("a-q", question)
                await asyncio.sleep(0.05)
                self.assertEqual(len(calls), 1)
                self.assertTrue(any(e["status"] == "streaming" for e in events))

                pipeline.on_agent_final("a-q", question)
                await asyncio.sleep(0.05)
                await pipeline.close()

            self.assertEqual(len(calls), 1)
            ready_ev = [e for e in events if e["status"] == "ready"]
            self.assertEqual(ready_ev, [{
                "type": "translation",
                "item_id": "a-q",
                "status": "ready",
                "text": "你经常打网球，还是今天随便玩玩？",
            }])
            with self.Session() as db:
                row = db.query(ConversationTranslation).filter_by(session_id="sid-1").one()
                self.assertEqual(row.translated_text, "你经常打网球，还是今天随便玩玩？")

        _run_async(run())

    def test_debounced_unspaced_period_and_guards(self):
        self.assertTrue(tr_mod.has_pending_unspaced_period("Well, sometimes a quiet day is nice.", ""))
        self.assertFalse(tr_mod.has_pending_unspaced_period("It costs 3.", ""))
        self.assertFalse(tr_mod.has_pending_unspaced_period("I met Dr.", ""))

        async def run():
            events = []
            calls = []

            async def fake_stream(cfg, messages, *, on_delta=None, **kwargs):
                calls.append(messages[-1]["content"])
                zh = "嗯，有时候安静的一天也不错。"
                if on_delta:
                    on_delta(zh)
                return zh

            pipeline = live_mod.LiveTranslationPipeline(
                session_factory=self.Session,
                session_id="sid-1",
                openid="u1",
                emit=events.append,
                enabled=True,
                emit_interval_seconds=0.0,
                unspaced_period_debounce_seconds=0.03,
            )
            with (
                patch("app.utils.provider.resolve_provider", return_value=self.cfg),
                patch("app.utils.provider.chat_completion_stream", side_effect=fake_stream),
            ):
                sentence = "Well, sometimes a quiet day is nice."
                pipeline.on_agent_delta("a-p", sentence)
                await asyncio.sleep(0.08)
                self.assertEqual(len(calls), 1)
                pipeline.on_agent_final("a-p", sentence)
                await asyncio.sleep(0.05)

                pipeline.on_agent_delta("a-num", "It costs 3.")
                pipeline.on_agent_delta("a-doc", "I met Dr.")
                await asyncio.sleep(0.08)
                self.assertEqual(len(calls), 1)
                await pipeline.close()

            ready_ev = [e for e in events if e["item_id"] == "a-p" and e["status"] == "ready"]
            self.assertEqual(ready_ev, [{
                "type": "translation",
                "item_id": "a-p",
                "status": "ready",
                "text": "嗯，有时候安静的一天也不错。",
            }])

        _run_async(run())

    def test_clause_prefetch_and_comma_joining(self):
        self.assertEqual(
            tr_mod.extract_prefetch_segment(
                "Do you usually walk in your own neighborhood, or do you like",
                "",
            ),
            (
                "Do you usually walk in your own neighborhood,",
                "Do you usually walk in your own neighborhood,",
            ),
        )
        self.assertEqual(
            tr_mod.extract_prefetch_segment("I enjoy anything easy, fun, or interesting", ""),
            (None, ""),
        )
        self.assertEqual(
            tr_mod.join_zh_segments("你通常在自己社区散步", "还是喜欢去别处？", prev_en_ended_with_comma=True),
            "你通常在自己社区散步，还是喜欢去别处？",
        )
        self.assertEqual(
            tr_mod.join_zh_segments("你通常在自己社区散步，", "，还是喜欢去别处？", prev_en_ended_with_comma=True),
            "你通常在自己社区散步，还是喜欢去别处？",
        )
        self.assertEqual(
            tr_mod.join_zh_segments("好。", "，当然可以！"),
            "好。当然可以！",
        )

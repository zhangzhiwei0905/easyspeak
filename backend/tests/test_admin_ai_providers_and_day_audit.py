"""Tests for multi-protocol AI providers, prompt-model bindings, and day-granularity AI audit."""
import json
import os
import sys
import threading
import time
import unittest
from datetime import date, timedelta
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

from fastapi import FastAPI
from fastapi.testclient import TestClient
import httpx
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

os.environ.setdefault("DATABASE_URL", "sqlite://")

import app.models  # noqa: F401,E402
from app.database import Base, get_db  # noqa: E402
from app.models.content_revision import ContentRevision, ContentRevisionAudit  # noqa: E402
from app.models.daily import DailyContent  # noqa: E402
from app.models.favorite import Favorite  # noqa: E402
from app.models.phrase import Phrase  # noqa: E402
from app.models.word import Word  # noqa: E402
from app.routers import admin  # noqa: E402
from app.schemas.daily import ContentImport  # noqa: E402
from app.utils import ai_client, gen_jobs  # noqa: E402
from app.utils.content_audit import AUDIT_PROMPT_KEY, compute_payload_hash  # noqa: E402
from app.utils.content_gen import DIFFICULTY_PROMPT_KEYS, PROMPT_KEY, resolve_content_provider  # noqa: E402
from app.utils.provider import (  # noqa: E402
    ProviderConfig,
    ProviderError,
    _build_protocol_request,
    _clear_temperature_compat_cache,
    _extract_sse_thinking_piece,
    chat_completion,
    chat_completion_stream,
    close_pooled_clients,
    _build_async_client,
    fetch_provider_models,
    iter_anthropic_sse_pieces,
    iter_gemini_sse_pieces,
    iter_responses_sse_pieces,
    iter_sse_pieces,
    resolve_image_provider,
    resolve_provider,
    set_setting,
)
from app.utils.publication import review_revision, stage_content  # noqa: E402

ADMIN_KEY = {"X-API-Key": "change-me-in-production"}


def _build_day(
    target: date,
    *,
    difficulty: str = "intermediate",
    cefr_level: str = "B1-B2",
    seed: str = "a",
) -> dict:
    phrases = [
        {
            "phrase": f"book a table {seed}{i}",
            "meaning": f"订位 {i}",
            "explanation": f"餐厅订位表达 {i}",
            "examples": [
                {
                    "en": f"We should book a table {seed}{i} before Friday night.",
                    "cn": f"周五晚上前我们应该订位 {i}。",
                }
            ],
            "source": "场景编写",
        }
        for i in range(10)
    ]
    words = [
        {
            "word": f"appetizer_{seed}{i}",
            "phonetic": "/ˈæpɪtaɪzər/",
            "part_of_speech": "n.",
            "meaning": f"开胃菜 {i}",
            "example": f"Let us share an appetizer_{seed}{i} first.",
            "example_cn": f"我们先分享一份开胃菜 {i}。",
            "usage_note": "常见餐厅点餐用词",
            "context_meanings": [{"context": "餐厅点餐", "meaning": "正餐前的开胃小菜"}],
        }
        for i in range(10)
    ]
    return {
        "date": target.isoformat(),
        "theme_zh": "餐厅点餐",
        "theme_en": "Dining Out",
        "category": "daily",
        "category_zh": "日常生活",
        "difficulty": difficulty,
        "cefr_level": cefr_level,
        "introduction": "今天学习餐厅点餐常用表达。",
        "practice_tips": "结合服务员对话多加练习。",
        "phrases": phrases,
        "words": words,
    }


def _dim_scores(val: int = 86) -> dict:
    return {
        "topic_relevance": val,
        "difficulty_fit": val,
        "authenticity": val,
        "quiz_readiness": val,
        "accuracy": val,
    }


def _make_pass_entry(revision_id: str, payload_hash: str, score: int = 88) -> dict:
    return {
        "revision_id": revision_id,
        "expected_payload_hash": payload_hash,
        "verdict": "pass",
        "overall_score": score,
        "post_revision_score": score,
        "dimension_scores": _dim_scores(score),
        "summary": "整体紧扣主题、难度匹配且可直接出题。",
        "cross_tier_note": "三档梯度合理。",
        "phrase_reviews": [],
        "word_reviews": [],
        "meta_updates": None,
    }


def _make_revised_entry(
    revision_id: str,
    payload_hash: str,
    *,
    replace_phrase: str = "split the bill",
    seed: str = "a",
) -> dict:
    return {
        "revision_id": revision_id,
        "expected_payload_hash": payload_hash,
        "verdict": "revised",
        "overall_score": 74,
        "post_revision_score": 92,
        "dimension_scores": _dim_scores(74),
        "summary": "整体贴合点餐场景，替换一条模板短语提升地道度。",
        "cross_tier_note": "替换后梯度更清晰。",
        "phrase_reviews": [
            {
                "index": 1,
                "original_text": f"book a table {seed}1",
                "action": "replace",
                "score": 66,
                "estimated_cefr": "A2",
                "issues": ["template_like"],
                "comment": "偏模板化，替换为地道餐厅表达。",
                "replace_reason": "更自然地表达结账分摊。",
                "replacement": {
                    "phrase": replace_phrase,
                    "meaning": "平摊账单",
                    "explanation": "朋友聚餐时表示各自平分餐费。",
                    "examples": [
                        {
                            "en": f"Shall we {replace_phrase} after dessert arrives?",
                            "cn": "甜点上来后我们平摊账单吧？",
                        }
                    ],
                    "source": "场景编写",
                },
            }
        ],
        "word_reviews": [],
        "meta_updates": None,
    }


class MultiProtocolUnitTest(unittest.IsolatedAsyncioTestCase):
    def test_protocol_request_shapes_and_sse_parsers(self):
        msgs = [
            {"role": "system", "content": "Be concise."},
            {"role": "user", "content": "Hi"},
            {"role": "assistant", "content": "Hello"},
            {"role": "user", "content": "Ping"},
        ]

        # OpenAI compatible
        u1, h1, p1 = _build_protocol_request(
            ProviderConfig("https://relay.example.com/v1", "sk-oai", "gpt-4o", 0.7, protocol="openai_compatible"),
            msgs, max_tokens=500, temperature=None, stream=False,
        )
        self.assertEqual(u1, "https://relay.example.com/v1/chat/completions")
        self.assertEqual(h1["Authorization"], "Bearer sk-oai")
        self.assertEqual(p1["model"], "gpt-4o")

        # OpenAI responses
        u2, h2, p2 = _build_protocol_request(
            ProviderConfig("https://api.openai.com/v1", "sk-resp", "gpt-5", 0.6, protocol="openai_responses"),
            msgs, max_tokens=600, temperature=None, stream=True,
        )
        self.assertEqual(u2, "https://api.openai.com/v1/responses")
        self.assertEqual(p2["instructions"], "Be concise.")
        self.assertEqual(len(p2["input"]), 3)
        self.assertEqual(p2["max_output_tokens"], 600)
        self.assertTrue(p2["stream"])

        # Anthropic
        u3, h3, p3 = _build_protocol_request(
            ProviderConfig("https://api.anthropic.com", "sk-ant", "claude-sonnet-4-5", 1.5, protocol="anthropic"),
            msgs, max_tokens=None, temperature=None, stream=False,
        )
        self.assertEqual(u3, "https://api.anthropic.com/v1/messages")
        self.assertEqual(h3["x-api-key"], "sk-ant")
        self.assertEqual(h3["anthropic-version"], "2023-06-01")
        self.assertEqual(p3["system"], "Be concise.")
        self.assertEqual(p3["temperature"], 1.0)
        self.assertEqual(p3["max_tokens"], 16384)

        # Gemini
        u4, h4, p4 = _build_protocol_request(
            ProviderConfig("https://generativelanguage.googleapis.com", "gk-123", "gemini-2.5-pro", 0.4, protocol="gemini"),
            msgs, max_tokens=800, temperature=None, stream=True,
        )
        self.assertEqual(
            u4,
            "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:streamGenerateContent?alt=sse",
        )
        self.assertEqual(h4["x-goog-api-key"], "gk-123")
        self.assertEqual(p4["systemInstruction"]["parts"][0]["text"], "Be concise.")
        self.assertEqual(p4["contents"][1]["role"], "model")
        self.assertEqual(p4["generationConfig"]["maxOutputTokens"], 800)

        # SSE parsers
        self.assertEqual(
            list(iter_sse_pieces(['data: {"choices":[{"delta":{"content":"po"},"finish_reason":null}]}', 'data: {"choices":[{"delta":{"content":"ng"},"finish_reason":"stop"}]}', "data: [DONE]"])),
            [("po", None), ("ng", "stop")],
        )
        self.assertEqual(
            list(iter_responses_sse_pieces([
                'data: {"type":"response.output_text.delta","delta":"hel"}',
                'data: {"type":"response.output_text.delta","delta":"lo"}',
                'data: {"type":"response.completed","response":{"status":"completed"}}',
            ])),
            [("hel", None), ("lo", None), ("", "completed")],
        )
        self.assertEqual(
            list(iter_anthropic_sse_pieces([
                'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"ant"}}',
                'data: {"type":"message_delta","delta":{"stop_reason":"end_turn"}}',
            ])),
            [("ant", None), ("", "end_turn")],
        )
        self.assertEqual(
            list(iter_gemini_sse_pieces([
                'data: {"candidates":[{"content":{"parts":[{"text":"internal","thought":true},{"text":"gem"}]}}]}',
                'data: {"candidates":[{"content":{"parts":[{"text":"!"}]},"finishReason":"STOP"}]}',
            ])),
            [("gem", None), ("!", "STOP")],
        )

        # Streaming thinking extractors across all 4 protocols
        self.assertEqual(
            _extract_sse_thinking_piece(
                "openai_compatible",
                'data: {"choices":[{"delta":{"reasoning_content":"step 1"}}]}',
            ),
            "step 1",
        )
        self.assertEqual(
            _extract_sse_thinking_piece(
                "openai_responses",
                'data: {"type":"response.reasoning_summary_text.delta","delta":"checking tiers"}',
            ),
            "checking tiers",
        )
        self.assertEqual(
            _extract_sse_thinking_piece(
                "anthropic",
                'data: {"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"deep thought"}}',
            ),
            "deep thought",
        )
        self.assertEqual(
            _extract_sse_thinking_piece(
                "gemini",
                'data: {"candidates":[{"content":{"parts":[{"text":"internal","thought":true},{"text":"gem"}]}}]}',
            ),
            "internal",
        )

    async def test_non_stream_chat_completion_for_all_protocols(self):
        class FakeResp:
            def __init__(self, status_code: int, body: dict):
                self.status_code = status_code
                self._body = body
                self.text = json.dumps(body)

            def json(self):
                return self._body

        samples = [
            ("openai_compatible", {"choices": [{"message": {"content": "ok-oai"}, "finish_reason": "stop"}]}, "ok-oai"),
            ("openai_responses", {"output_text": "ok-resp", "status": "completed"}, "ok-resp"),
            ("anthropic", {"content": [{"type": "text", "text": "ok-ant"}], "stop_reason": "end_turn"}, "ok-ant"),
            ("gemini", {"candidates": [{"content": {"parts": [{"text": "think", "thought": True}, {"text": "ok-gem"}]}, "finishReason": "STOP"}]}, "ok-gem"),
        ]
        for proto, body, expected in samples:
            cfg = ProviderConfig("https://example.com/v1", "key-1", "m1", 0.7, protocol=proto)

            async def fake_post(*_args, **_kwargs):
                return FakeResp(200, body)

            with patch("app.utils.provider.httpx.AsyncClient") as client_cls:
                client_cls.return_value.__aenter__.return_value.post = AsyncMock(side_effect=fake_post)
                out = await chat_completion(cfg, [{"role": "user", "content": "hi"}])
            self.assertEqual(out, expected)

    async def test_fetch_provider_models_across_protocols_and_redaction(self):
        class FakeResp:
            def __init__(self, status_code: int, body: object):
                self.status_code = status_code
                self._body = body
                self.text = json.dumps(body) if isinstance(body, (dict, list)) else str(body)

            def json(self):
                if isinstance(self._body, str):
                    raise ValueError("not json")
                return self._body

        # 1. OpenAI compatible without /v1 -> 404 on /models falls back to /v1/models
        seen_urls: list[str] = []

        async def fake_oai_get(url, headers=None, timeout=None):
            seen_urls.append(url)
            if url == "https://relay.example.com/models":
                return FakeResp(404, {"error": "not found"})
            return FakeResp(200, {"data": [{"id": "gpt-6.2-sol"}, {"id": "gpt-4o"}, {"id": "gpt-6.2-sol"}]})

        with patch("app.utils.provider.httpx.AsyncClient") as client_cls:
            client_cls.return_value.__aenter__.return_value.get = AsyncMock(side_effect=fake_oai_get)
            models = await fetch_provider_models("https://relay.example.com/models", "sk-secret", "openai_compatible")
        self.assertEqual(seen_urls, ["https://relay.example.com/models", "https://relay.example.com/v1/models"])
        self.assertEqual(models, ["gpt-4o", "gpt-6.2-sol"])

        # 2. Anthropic /v1/models
        async def fake_ant_get(url, headers=None, timeout=None):
            self.assertEqual(url, "https://api.anthropic.com/v1/models")
            self.assertEqual(headers["x-api-key"], "sk-ant")
            return FakeResp(200, {"data": [{"id": "claude-sonnet-4-5"}, {"id": "claude-opus-4-1"}]})

        with patch("app.utils.provider.httpx.AsyncClient") as client_cls:
            client_cls.return_value.__aenter__.return_value.get = AsyncMock(side_effect=fake_ant_get)
            ant_models = await fetch_provider_models("https://api.anthropic.com", "sk-ant", "anthropic")
        self.assertEqual(ant_models, ["claude-opus-4-1", "claude-sonnet-4-5"])

        # 3. Gemini strips models/ prefix
        async def fake_gem_get(url, headers=None, timeout=None):
            self.assertIn("/v1beta/models?pageSize=1000", url)
            self.assertEqual(headers["x-goog-api-key"], "gk-gem")
            return FakeResp(200, {"models": [{"name": "models/gemini-2.5-pro"}, {"name": "models/gemini-2.5-flash"}]})

        with patch("app.utils.provider.httpx.AsyncClient") as client_cls:
            client_cls.return_value.__aenter__.return_value.get = AsyncMock(side_effect=fake_gem_get)
            gem_models = await fetch_provider_models("https://generativelanguage.googleapis.com", "gk-gem", "gemini")
        self.assertEqual(gem_models, ["gemini-2.5-flash", "gemini-2.5-pro"])

        # 4. Upstream error redacts api_key
        async def fake_err_get(url, headers=None, timeout=None):
            return FakeResp(401, {"error": "bad key sk-secret-leak-123"})

        with patch("app.utils.provider.httpx.AsyncClient") as client_cls:
            client_cls.return_value.__aenter__.return_value.get = AsyncMock(side_effect=fake_err_get)
            with self.assertRaises(ProviderError) as ctx:
                await fetch_provider_models("https://relay.example.com/v1", "sk-secret-leak-123", "openai_compatible")
        self.assertNotIn("sk-secret-leak-123", str(ctx.exception))
        self.assertIn("[redacted]", str(ctx.exception))

    async def test_gemini_proxy_applied_only_to_official_gemini_host(self):
        class FakeResp:
            def __init__(self, status_code: int, body: dict):
                self.status_code = status_code
                self._body = body
                self.text = json.dumps(body)

            def json(self):
                return self._body

        class FakeStreamResp:
            def __init__(self, lines: list[str]):
                self.status_code = 200
                self._lines = lines

            async def __aenter__(self):
                return self

            async def __aexit__(self, *_args):
                return False

            async def aiter_lines(self):
                for line in self._lines:
                    yield line

        proxy_url = "http://host.docker.internal:7890"
        with patch("app.utils.provider.get_settings", return_value=SimpleNamespace(GEMINI_PROXY=proxy_url)):
            # 1. fetch_provider_models: official Gemini uses GEMINI_PROXY
            with patch("app.utils.provider.httpx.AsyncClient") as client_cls:
                client_cls.return_value.__aenter__.return_value.get = AsyncMock(
                    return_value=FakeResp(200, {"models": [{"name": "models/gemini-3.8-flash"}]})
                )
                models = await fetch_provider_models(
                    "https://generativelanguage.googleapis.com",
                    "gk-1",
                    "gemini",
                )
            self.assertEqual(models, ["gemini-3.8-flash"])
            self.assertEqual(client_cls.call_args.kwargs.get("proxy"), proxy_url)

            # 2. fetch_provider_models: domestic & custom relays stay direct even with GEMINI_PROXY set
            for base_url, proto, key, payload in [
                ("https://open.bigmodel.cn/api/coding/paas/v4", "openai_compatible", "sk-1", {"data": [{"id": "glm-5.4"}]}),
                ("https://relay.example.com/v1beta", "gemini", "gk-1", {"models": [{"name": "models/gemini-3.8-flash"}]}),
            ]:
                with patch("app.utils.provider.httpx.AsyncClient") as client_cls:
                    client_cls.return_value.__aenter__.return_value.get = AsyncMock(return_value=FakeResp(200, payload))
                    await fetch_provider_models(base_url, key, proto)
                self.assertNotIn("proxy", client_cls.call_args.kwargs)

            # 3. chat_completion: official Gemini uses GEMINI_PROXY; domestic stays direct
            gem_cfg = ProviderConfig(
                "https://generativelanguage.googleapis.com/v1beta",
                "gk-1",
                "gemini-3.8-flash",
                0.4,
                protocol="gemini",
            )
            with patch("app.utils.provider.httpx.AsyncClient") as client_cls:
                client_cls.return_value.__aenter__.return_value.post = AsyncMock(
                    return_value=FakeResp(200, {"candidates": [{"content": {"parts": [{"text": "pong"}]}, "finishReason": "STOP"}]})
                )
                out = await chat_completion(gem_cfg, [{"role": "user", "content": "hi"}])
            self.assertEqual(out, "pong")
            self.assertEqual(client_cls.call_args.kwargs.get("proxy"), proxy_url)

            glm_cfg = ProviderConfig(
                "https://open.bigmodel.cn/api/coding/paas/v4",
                "sk-1",
                "glm-5.4",
                0.4,
                protocol="openai_compatible",
            )
            with patch("app.utils.provider.httpx.AsyncClient") as client_cls:
                client_cls.return_value.__aenter__.return_value.post = AsyncMock(
                    return_value=FakeResp(200, {"choices": [{"message": {"content": "pong"}, "finish_reason": "stop"}]})
                )
                out = await chat_completion(glm_cfg, [{"role": "user", "content": "hi"}])
            self.assertEqual(out, "pong")
            self.assertNotIn("proxy", client_cls.call_args.kwargs)

            # 4. chat_completion_stream: official Gemini uses GEMINI_PROXY
            with patch("app.utils.provider.httpx.AsyncClient") as client_cls:
                client_cls.return_value.__aenter__.return_value.stream = MagicMock(
                    return_value=FakeStreamResp([
                        'data: {"candidates":[{"content":{"parts":[{"text":"gem-stream"}]},"finishReason":"STOP"}]}',
                    ])
                )
                stream_out = await chat_completion_stream(gem_cfg, [{"role": "user", "content": "hi"}])
            self.assertEqual(stream_out, "gem-stream")
            self.assertEqual(client_cls.call_args.kwargs.get("proxy"), proxy_url)

        # 5. Empty or invalid proxy scheme omits proxy kwarg
        for bad_proxy in ("", "ftp://bad:1234", "not-a-url"):
            with patch("app.utils.provider.get_settings", return_value=SimpleNamespace(GEMINI_PROXY=bad_proxy)):
                with patch("app.utils.provider.httpx.AsyncClient") as client_cls:
                    client_cls.return_value.__aenter__.return_value.post = AsyncMock(
                        return_value=FakeResp(200, {"candidates": [{"content": {"parts": [{"text": "pong"}]}, "finishReason": "STOP"}]})
                    )
                    out = await chat_completion(gem_cfg, [{"role": "user", "content": "hi"}])
                self.assertEqual(out, "pong")
                self.assertNotIn("proxy", client_cls.call_args.kwargs)

    async def test_thinking_disabled_wire_parameters_by_protocol(self):
        msgs = [{"role": "user", "content": "hi"}]

        gem_off = ProviderConfig(
            "https://generativelanguage.googleapis.com/v1beta",
            "gk-1",
            "gemini-3.8-flash",
            0.4,
            protocol="gemini",
            thinking_enabled=False,
        )
        _, _, p_gem_off = _build_protocol_request(gem_off, msgs, max_tokens=1200, temperature=0.4, stream=False)
        self.assertEqual(p_gem_off["generationConfig"].get("thinkingConfig"), {"thinkingBudget": 0})

        gem_on = ProviderConfig(
            "https://generativelanguage.googleapis.com/v1beta",
            "gk-1",
            "gemini-3.8-flash",
            0.4,
            protocol="gemini",
            thinking_enabled=True,
        )
        _, _, p_gem_on = _build_protocol_request(gem_on, msgs, max_tokens=1200, temperature=0.4, stream=False)
        self.assertNotIn("thinkingConfig", p_gem_on["generationConfig"])

        zp_off = ProviderConfig(
            "https://open.bigmodel.cn/api/coding/paas/v4",
            "zk-1",
            "glm-5.3-flash",
            0.4,
            protocol="openai_compatible",
            thinking_enabled=False,
        )
        _, _, p_zp_off = _build_protocol_request(zp_off, msgs, max_tokens=1200, temperature=0.4, stream=False)
        self.assertEqual(p_zp_off.get("thinking"), {"type": "disabled"})

        qwen_off = ProviderConfig(
            "https://dashscope.aliyuncs.com/compatible-mode/v1",
            "qk-1",
            "qwen-plus",
            0.4,
            protocol="openai_compatible",
            thinking_enabled=False,
        )
        _, _, p_qwen_off = _build_protocol_request(qwen_off, msgs, max_tokens=1200, temperature=0.4, stream=False)
        self.assertIs(p_qwen_off.get("enable_thinking"), False)

        ark_off = ProviderConfig(
            "https://ark.cn-beijing.volces.com/api/plan/v3",
            "ak-1",
            "deepseek-v4.1-flash-1214",
            0.4,
            protocol="openai_compatible",
            thinking_enabled=False,
        )
        _, _, p_ark_off = _build_protocol_request(ark_off, msgs, max_tokens=1200, temperature=0.4, stream=False)
        self.assertEqual(p_ark_off.get("thinking"), {"type": "disabled"})

        ark_on = ProviderConfig(
            "https://ark.cn-beijing.volces.com/api/plan/v3",
            "ak-1",
            "deepseek-v4.1-flash-1214",
            0.4,
            protocol="openai_compatible",
            thinking_enabled=True,
        )
        _, _, p_ark_on = _build_protocol_request(ark_on, msgs, max_tokens=1200, temperature=0.4, stream=False)
        self.assertNotIn("thinking", p_ark_on)

        other_off = ProviderConfig(
            "https://newapi.example.com/v1",
            "ok-1",
            "gpt-4o",
            0.4,
            protocol="openai_compatible",
            thinking_enabled=False,
        )
        _, _, p_other_off = _build_protocol_request(other_off, msgs, max_tokens=1200, temperature=0.4, stream=False)
        self.assertNotIn("thinking", p_other_off)
        self.assertNotIn("enable_thinking", p_other_off)

    async def test_pooled_async_client_reuse_close_and_empty_timeout_error(self):
        try:
            async with _build_async_client(10.0, None) as c1:
                async with _build_async_client(10.0, None) as c2:
                    self.assertIs(c1, c2)
                async with _build_async_client(10.0, "http://127.0.0.1:7890") as c3:
                    self.assertIsNot(c1, c3)
                    async with _build_async_client(10.0, "http://127.0.0.1:7890") as c4:
                        self.assertIs(c3, c4)
            await close_pooled_clients()
            self.assertTrue(c1.is_closed)
            self.assertTrue(c3.is_closed)
            async with _build_async_client(10.0, None) as c5:
                self.assertIsNot(c1, c5)
        finally:
            await close_pooled_clients()

        cfg = ProviderConfig("https://example.com/v1", "key-1", "m1", 0.5, protocol="openai_compatible")
        with patch("app.utils.provider.httpx.AsyncClient") as client_cls:
            client_cls.return_value.__aenter__.return_value.post = AsyncMock(
                side_effect=httpx.ReadTimeout("")
            )
            with self.assertRaises(ProviderError) as ctx:
                await chat_completion(cfg, [{"role": "user", "content": "hi"}])
        self.assertIn("ReadTimeout", str(ctx.exception))


class AdminProvidersAndDayAuditTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        cls.SessionLocal = sessionmaker(
            autocommit=False,
            autoflush=False,
            expire_on_commit=False,
            bind=cls.engine,
        )
        Base.metadata.create_all(bind=cls.engine)

        app = FastAPI()
        app.include_router(admin.router, prefix="/api/v1/admin")

        def override_get_db():
            db = cls.SessionLocal()
            try:
                yield db
            finally:
                db.close()

        app.dependency_overrides[get_db] = override_get_db
        cls.client = TestClient(app)

    def setUp(self):
        Base.metadata.drop_all(bind=self.engine)
        Base.metadata.create_all(bind=self.engine)
        gen_jobs.reset()
        ai_client.reset_config_cache()
        self._orig_jobs_db = gen_jobs.SessionLocal
        gen_jobs.SessionLocal = self.SessionLocal

    def tearDown(self):
        gen_jobs.SessionLocal = self._orig_jobs_db
        gen_jobs.reset()
        ai_client.reset_config_cache()

    def _wait_job(self, job_id: str) -> dict:
        deadline = time.time() + 10
        thread = next(
            (item for item in threading.enumerate() if item.name == f"gen-job-{job_id}"),
            None,
        )
        while thread and thread.is_alive() and time.time() < deadline:
            time.sleep(0.05)
        if thread and thread.is_alive():
            raise AssertionError(f"job {job_id} did not finish in time")
        return self.client.get(f"/api/v1/admin/generate/job/{job_id}", headers=ADMIN_KEY).json()

    def test_provider_crud_test_and_prompt_binding_priority(self):
        # 1. Create Anthropic & Gemini providers
        r_ant = self.client.post("/api/v1/admin/ai/providers", headers=ADMIN_KEY, json={
            "name": "Anthropic 主站",
            "protocol": "anthropic",
            "base_url": "https://api.anthropic.com/v1/messages",
            "api_key": "sk-ant-secret-9999",
            "models": ["claude-sonnet-4-5", "claude-opus-4-1"],
            "default_model": "claude-sonnet-4-5",
            "temperature": 0.6,
            "is_default": True,
        })
        self.assertEqual(r_ant.status_code, 200, r_ant.text)
        ant = r_ant.json()
        self.assertEqual(ant["base_url"], "https://api.anthropic.com/v1")
        self.assertEqual(ant["api_key_preview"], "sk-a****9999")
        self.assertTrue(ant["is_default"])

        r_gem = self.client.post("/api/v1/admin/ai/providers", headers=ADMIN_KEY, json={
            "name": "Google Gemini",
            "protocol": "gemini",
            "base_url": "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:generateContent",
            "api_key": "gk-gem-secret-1234",
            "models": ["gemini-2.5-pro", "gemini-2.5-flash"],
            "default_model": "gemini-2.5-pro",
            "is_default": True,
        })
        self.assertEqual(r_gem.status_code, 200, r_gem.text)
        gem = r_gem.json()
        self.assertEqual(gem["base_url"], "https://generativelanguage.googleapis.com/v1beta")
        self.assertTrue(gem["is_default"])

        # Switching default unset Anthropic's is_default
        providers = self.client.get("/api/v1/admin/ai/providers", headers=ADMIN_KEY).json()["items"]
        ant_after = next(p for p in providers if p["id"] == ant["id"])
        self.assertFalse(ant_after["is_default"])

        # Update preserving existing key when api_key is blank
        r_upd = self.client.put(f"/api/v1/admin/ai/providers/{ant['id']}", headers=ADMIN_KEY, json={
            "name": "Claude 专线",
            "api_key": "",
            "default_model": "claude-opus-4-1",
        })
        self.assertEqual(r_upd.status_code, 200)
        self.assertTrue(r_upd.json()["api_key_set"])
        self.assertEqual(r_upd.json()["api_key_preview"], "sk-a****9999")
        self.assertEqual(r_upd.json()["default_model"], "claude-opus-4-1")

        # 2. Test endpoint with saved provider + unsaved model override
        with patch("app.routers.admin.chat_completion", new=AsyncMock(return_value="pong")) as mocked_test:
            res_t = self.client.post("/api/v1/admin/ai/providers/test", headers=ADMIN_KEY, json={
                "provider_id": ant["id"],
                "model": "claude-sonnet-4-5",
            })
        self.assertEqual(res_t.status_code, 200)
        self.assertTrue(res_t.json()["ok"])
        self.assertEqual(res_t.json()["protocol"], "anthropic")
        self.assertEqual(mocked_test.await_args.args[0].model, "claude-sonnet-4-5")

        # 3. Bind different models per prompt
        r_bind = self.client.put("/api/v1/admin/ai/config", headers=ADMIN_KEY, json={
            "prompt_models": {
                PROMPT_KEY: {"provider_id": gem["id"], "model": "gemini-2.5-flash"},
                DIFFICULTY_PROMPT_KEYS["beginner"]: {"provider_id": ant["id"], "model": "claude-sonnet-4-5"},
                AUDIT_PROMPT_KEY: {"provider_id": ant["id"], "model": "claude-opus-4-1"},
                ai_client.HARD_DISTRACTOR_PROMPT_KEY: {"provider_id": gem["id"], "model": "gemini-2.5-flash"},
            }
        })
        self.assertEqual(r_bind.status_code, 200, r_bind.text)
        cfg_out = r_bind.json()
        audit_prompt_out = next(p for p in cfg_out["prompts"] if p["key"] == AUDIT_PROMPT_KEY)
        self.assertEqual(audit_prompt_out["model_binding"]["provider_id"], ant["id"])
        self.assertEqual(audit_prompt_out["model_binding"]["model"], "claude-opus-4-1")

        # Verify resolution priority
        db = self.SessionLocal()
        try:
            c_beg = resolve_content_provider(db, "beginner")
            c_int = resolve_content_provider(db, "intermediate")  # falls back to PROMPT_KEY
            c_aud = resolve_provider(db, prompt_key=AUDIT_PROMPT_KEY)
            self.assertEqual((c_beg.protocol, c_beg.model), ("anthropic", "claude-sonnet-4-5"))
            self.assertEqual((c_int.protocol, c_int.model), ("gemini", "gemini-2.5-flash"))
            self.assertEqual((c_aud.protocol, c_aud.model), ("anthropic", "claude-opus-4-1"))
        finally:
            db.close()

        # Verify ai_client resolves bound distractor model
        ai_client.reset_config_cache()
        with patch("app.database.SessionLocal", self.SessionLocal):
            dist_cfg, _ = ai_client._current_config()
        self.assertEqual((dist_cfg.protocol, dist_cfg.model), ("gemini", "gemini-2.5-flash"))

        # 4. Delete Anthropic provider -> cleans up prompt bindings pointing to it
        r_del = self.client.delete(f"/api/v1/admin/ai/providers/{ant['id']}", headers=ADMIN_KEY)
        self.assertEqual(r_del.status_code, 200)
        cfg_after_del = self.client.get("/api/v1/admin/ai/config", headers=ADMIN_KEY).json()
        aud_after = next(p for p in cfg_after_del["prompts"] if p["key"] == AUDIT_PROMPT_KEY)
        self.assertIsNone(aud_after["model_binding"])

    def test_day_audit_preview_and_joint_three_tier_audit_pending_and_published(self):
        target = date.today() + timedelta(days=3)
        db = self.SessionLocal()
        try:
            # Stage pending beginner & intermediate drafts
            rev_beg = stage_content(db, ContentImport(**_build_day(target, difficulty="beginner", cefr_level="A1-A2", seed="b")))
            rev_int = stage_content(db, ContentImport(**_build_day(target, difficulty="intermediate", cefr_level="B1-B2", seed="m")))

            # Seed published/live advanced tier with a referenced phrase
            adv_payload = _build_day(target, difficulty="advanced", cefr_level="C1-C2", seed="h")
            dc_adv = DailyContent(
                date=target,
                difficulty="advanced",
                cefr_level="C1-C2",
                theme_zh=adv_payload["theme_zh"],
                theme_en=adv_payload["theme_en"],
                category=adv_payload["category"],
                category_zh=adv_payload["category_zh"],
                introduction=adv_payload["introduction"],
                practice_tips=adv_payload["practice_tips"],
                status="published",
            )
            db.add(dc_adv)
            db.flush()
            for idx, p in enumerate(adv_payload["phrases"]):
                phrase_row = Phrase(
                    content_id=dc_adv.id,
                    phrase=p["phrase"],
                    meaning=p["meaning"],
                    explanation=p["explanation"],
                    example_1=p["examples"][0]["en"],
                    example_1_cn=p["examples"][0]["cn"],
                    source=p["source"],
                    sort_order=idx,
                )
                db.add(phrase_row)
                db.flush()
                if idx == 0:
                    db.add(Favorite(openid="user-1", phrase_id=phrase_row.id))
            for idx, w in enumerate(adv_payload["words"]):
                db.add(Word(
                    content_id=dc_adv.id,
                    word=w["word"],
                    phonetic=w["phonetic"],
                    part_of_speech=w["part_of_speech"],
                    meaning=w["meaning"],
                    example=w["example"],
                    example_cn=w["example_cn"],
                    usage_note=w["usage_note"],
                    context_meanings=json.dumps(w["context_meanings"], ensure_ascii=False),
                    sort_order=idx,
                ))
            db.commit()
        finally:
            db.close()

        # Configure provider and bind to prompt.content_audit
        p_resp = self.client.post("/api/v1/admin/ai/providers", headers=ADMIN_KEY, json={
            "name": "Audit Anthropic",
            "protocol": "anthropic",
            "base_url": "https://api.anthropic.com",
            "api_key": "sk-audit-secret-key-8888",
            "models": ["claude-opus-4-1", "claude-sonnet-4-5"],
            "default_model": "claude-opus-4-1",
        }).json()
        self.client.put("/api/v1/admin/ai/config", headers=ADMIN_KEY, json={
            "prompt_models": {
                AUDIT_PROMPT_KEY: {"provider_id": p_resp["id"], "model": "claude-opus-4-1"},
            }
        })

        # Preview shows all 3 tiers + resolved bound provider
        prev = self.client.get(f"/api/v1/admin/content/day/{target.isoformat()}/audit-preview", headers=ADMIN_KEY)
        self.assertEqual(prev.status_code, 200)
        prev_data = prev.json()
        self.assertEqual(prev_data["available_count"], 3)
        self.assertEqual(prev_data["resolved_provider"]["model"], "claude-opus-4-1")
        self.assertEqual(
            [t["source_kind"] for t in prev_data["tiers"]],
            ["pending_revision", "pending_revision", "published_content"],
        )

        # Mock concurrent per-tier LLM stream: intermediate fails 1st attempt -> triggers isolated single-tier repair
        captured_cfg = {}
        tier_calls: dict[str, int] = {}

        async def fake_stream(cfg, messages, timeout=240.0, on_delta=None, on_thinking=None, client=None):
            captured_cfg["model"] = cfg.model
            captured_cfg["protocol"] = cfg.protocol
            user_data = json.loads(messages[1]["content"])
            items = user_data["items"]
            self.assertEqual(len(items), 1)
            item = items[0]
            diff = item["difficulty"]
            tier_calls[diff] = tier_calls.get(diff, 0) + 1
            if on_thinking:
                on_thinking(f"thinking about {diff}")
            if diff == "intermediate" and len(messages) == 2:
                # Bad output missing fields -> triggers isolated repair for intermediate ONLY
                return json.dumps({"results": [{"revision_id": item["revision_id"], "verdict": "pass"}]})
            if on_delta:
                on_delta("{\"ok\":true}")
            if diff == "beginner":
                entry = _make_pass_entry(item["revision_id"], item["payload_hash"], 90)
            elif diff == "intermediate":
                entry = _make_revised_entry(item["revision_id"], item["payload_hash"], replace_phrase="split the bill", seed="m")
            else:
                entry = _make_revised_entry(item["revision_id"], item["payload_hash"], replace_phrase="foot the bill", seed="h")
            return json.dumps({
                "run_id": user_data["run_id"],
                "auditor_model": cfg.model,
                "results": [entry],
            }, ensure_ascii=False)

        with patch("app.utils.content_audit.chat_completion_stream", new=fake_stream):
            start_resp = self.client.post(
                f"/api/v1/admin/content/day/{target.isoformat()}/ai-audit",
                headers=ADMIN_KEY,
                json={},
            )
            self.assertEqual(start_resp.status_code, 200, start_resp.text)
            job = self._wait_job(start_resp.json()["job_id"])

        self.assertEqual(job["status"], "done", job)
        self.assertEqual((captured_cfg["protocol"], captured_cfg["model"]), ("anthropic", "claude-opus-4-1"))
        # Beginner and advanced succeeded on attempt 1; only intermediate did a 1-turn repair!
        self.assertEqual(tier_calls, {"beginner": 1, "intermediate": 2, "advanced": 1})
        self.assertEqual(job.get("stage"), "done")
        self.assertIn("tier_progress", job)
        self.assertEqual(set(job["tier_progress"].keys()), {"beginner", "intermediate", "advanced"})
        res = job["result"]
        self.assertEqual(res["audited_count"], 3)
        self.assertEqual(res["staged_draft_count"], 1)  # published advanced tier staged as pending draft!
        self.assertEqual(res["auditor_model"], "claude-opus-4-1")

        # Active revision list exposes final push phrases_preview & words_preview
        active_list = self.client.get("/api/v1/admin/content/revisions?status=active", headers=ADMIN_KEY).json()
        self.assertEqual(active_list["total"], 3)
        inter_row = next(it for it in active_list["items"] if it["difficulty"] == "intermediate")
        self.assertEqual(len(inter_row["phrases_preview"]), 10)
        self.assertEqual(inter_row["phrases_preview"][1]["phrase"], "split the bill")
        self.assertEqual(len(inter_row["words_preview"]), 10)

        # Pending intermediate was updated in place & has audit report
        rev_int_detail = self.client.get(f"/api/v1/admin/content/revisions/{rev_int.id}", headers=ADMIN_KEY).json()
        self.assertEqual(rev_int_detail["audit_status"], "revised")
        self.assertEqual(rev_int_detail["content"]["phrases"][1]["phrase"], "split the bill")

        # Published advanced live row stayed untouched; new pending draft was staged with replacement
        db = self.SessionLocal()
        try:
            live_adv = db.query(DailyContent).filter_by(date=target, difficulty="advanced").first()
            live_phrases = [p.phrase for p in db.query(Phrase).filter_by(content_id=live_adv.id).order_by(Phrase.sort_order).all()]
            self.assertEqual(live_phrases[1], "book a table h1")
            staged_adv = db.query(ContentRevision).filter_by(target_date=target, difficulty="advanced", status="pending").first()
            self.assertIsNotNone(staged_adv)
            self.assertEqual(json.loads(staged_adv.payload_json)["phrases"][1]["phrase"], "foot the bill")
        finally:
            db.close()

        # Verify request-level override does NOT affect audit-queue (for Antigravity) and uses overridden model
        with patch("app.utils.content_audit.chat_completion_stream", new=AsyncMock(side_effect=lambda cfg, msgs, **kw: json.dumps({
            "run_id": json.loads(msgs[1]["content"])["run_id"],
            "auditor_model": cfg.model,
            "results": [
                _make_pass_entry(it["revision_id"], it["payload_hash"], 91)
                for it in json.loads(msgs[1]["content"])["items"]
            ],
        }))):
            ov_resp = self.client.post(
                f"/api/v1/admin/content/day/{target.isoformat()}/ai-audit",
                headers=ADMIN_KEY,
                json={"provider_id": p_resp["id"], "model": "claude-sonnet-4-5", "difficulties": ["beginner"]},
            )
            self.assertEqual(ov_resp.status_code, 200)
            ov_job = self._wait_job(ov_resp.json()["job_id"])
        self.assertEqual(ov_job["result"]["auditor_model"], "claude-sonnet-4-5")

        # Audit queue still returns pending drafts normally without model coupling
        queue_resp = self.client.get("/api/v1/admin/content/revisions/audit-queue", headers=ADMIN_KEY)
        self.assertEqual(queue_resp.status_code, 200)
        self.assertIn("items", queue_resp.json())

        # Verify custom provider key redaction in /admin/generate/issues
        db = self.SessionLocal()
        try:
            failing = gen_jobs.new_job("regenerate", target.isoformat(), model="claude-opus-4-1", db=db)
            gen_jobs.record_fail(failing, "上游返回 401: invalid sk-audit-secret-key-8888", db=db)
        finally:
            db.close()
        issues_resp = self.client.get("/api/v1/admin/generate/issues", headers=ADMIN_KEY).json()
        self.assertTrue(any("[redacted]" in (it.get("error") or "") for it in issues_resp["items"]))
        self.assertFalse(any("sk-audit-secret-key-8888" in (it.get("error") or "") for it in issues_resp["items"]))

    def test_repeated_day_audit_and_active_consolidation_keep_single_canonical_revision_per_tier(self):
        target = date.today() + timedelta(days=5)
        db = self.SessionLocal()
        try:
            rev_beg = stage_content(db, ContentImport(**_build_day(target, difficulty="beginner", cefr_level="A1-A2", seed="b")))
            rev_int = stage_content(db, ContentImport(**_build_day(target, difficulty="intermediate", cefr_level="B1-B2", seed="m")))
            rev_int.image_path = "cover-int-keep.png"
            db.commit()
            # Approve intermediate (unreleased future date -> status="approved")
            review_revision(db, rev_int.id, "publish")
        finally:
            db.close()

        # Configure provider
        p_resp = self.client.post("/api/v1/admin/ai/providers", headers=ADMIN_KEY, json={
            "name": "Fast Audit Provider",
            "protocol": "openai_compatible",
            "base_url": "https://api.example.com/v1",
            "api_key": "sk-fast-audit-1234",
            "models": ["gpt-4.1-mini"],
            "default_model": "gpt-4.1-mini",
            "is_default": True,
        }).json()
        self.client.put("/api/v1/admin/ai/config", headers=ADMIN_KEY, json={
            "prompt_models": {AUDIT_PROMPT_KEY: {"provider_id": p_resp["id"], "model": "gpt-4.1-mini"}},
        })

        # Preview identifies unreleased approved intermediate as approved_revision
        prev = self.client.get(f"/api/v1/admin/content/day/{target.isoformat()}/audit-preview", headers=ADMIN_KEY).json()
        inter_prev = next(t for t in prev["tiers"] if t["difficulty"] == "intermediate")
        self.assertEqual(inter_prev["source_kind"], "approved_revision")
        self.assertEqual(inter_prev["status"], "approved")

        # Run #1: approved intermediate gets verdict=pass -> stays approved, strictly 1 active row
        async def pass_all(cfg, messages, **_kw):
            u = json.loads(messages[1]["content"])
            it = u["items"][0]
            return json.dumps({
                "run_id": u["run_id"],
                "auditor_model": cfg.model,
                "results": [_make_pass_entry(it["revision_id"], it["payload_hash"], 91)],
            }, ensure_ascii=False)

        with patch("app.utils.content_audit.chat_completion_stream", new=pass_all):
            r1 = self.client.post(f"/api/v1/admin/content/day/{target.isoformat()}/ai-audit", headers=ADMIN_KEY, json={})
            j1 = self._wait_job(r1.json()["job_id"])
        self.assertEqual(j1["status"], "done", j1)

        list1 = self.client.get("/api/v1/admin/content/revisions?status=active", headers=ADMIN_KEY).json()
        self.assertEqual(list1["total"], 2)
        inter1 = next(x for x in list1["items"] if x["difficulty"] == "intermediate")
        self.assertEqual(inter1["id"], rev_int.id)
        self.assertEqual(inter1["status"], "approved")
        self.assertEqual(inter1["audit_status"], "pass")

        # Run #2: approved intermediate gets verdict=revised -> reopens SAME revision in-place (no duplicate!)
        async def revise_intermediate(cfg, messages, **_kw):
            u = json.loads(messages[1]["content"])
            it = u["items"][0]
            if it["difficulty"] == "intermediate":
                entry = _make_revised_entry(it["revision_id"], it["payload_hash"], replace_phrase="pick up the tab", seed="m")
            else:
                entry = _make_pass_entry(it["revision_id"], it["payload_hash"], 89)
            return json.dumps({"run_id": u["run_id"], "auditor_model": cfg.model, "results": [entry]}, ensure_ascii=False)

        with patch("app.utils.content_audit.chat_completion_stream", new=revise_intermediate):
            r2 = self.client.post(f"/api/v1/admin/content/day/{target.isoformat()}/ai-audit", headers=ADMIN_KEY, json={})
            j2 = self._wait_job(r2.json()["job_id"])
        self.assertEqual(j2["status"], "done", j2)
        inter_res2 = next(x for x in j2["result"]["items"] if x["difficulty"] == "intermediate")
        self.assertTrue(inter_res2["reopened_for_review"])
        self.assertFalse(inter_res2["staged_new_draft"])

        list2 = self.client.get("/api/v1/admin/content/revisions?status=active", headers=ADMIN_KEY).json()
        self.assertEqual(list2["total"], 2)
        inter2 = next(x for x in list2["items"] if x["difficulty"] == "intermediate")
        self.assertEqual(inter2["id"], rev_int.id)
        self.assertEqual(inter2["status"], "pending")
        self.assertEqual(inter2["audit_status"], "revised")
        self.assertTrue(inter2["audit"]["can_revert"])
        self.assertIn("cover-int-keep.png", inter2["cover_image_url"])

        # Run #3: retry audit again -> still strictly 1 row per difficulty, and publishing succeeds with 200 (no 409!)
        with patch("app.utils.content_audit.chat_completion_stream", new=pass_all):
            r3 = self.client.post(f"/api/v1/admin/content/day/{target.isoformat()}/ai-audit", headers=ADMIN_KEY, json={})
            j3 = self._wait_job(r3.json()["job_id"])
        self.assertEqual(j3["status"], "done", j3)
        list3 = self.client.get("/api/v1/admin/content/revisions?status=active", headers=ADMIN_KEY).json()
        self.assertEqual(list3["total"], 2)
        pub_resp = self.client.post(f"/api/v1/admin/content/revisions/{rev_int.id}/publish", headers=ADMIN_KEY)
        self.assertEqual(pub_resp.status_code, 200, pub_resp.text)

        # Simulate legacy pre-existing duplicate active rows (approved + newer pending) on the same (date, difficulty)
        db = self.SessionLocal()
        try:
            newer_pending = stage_content(db, ContentImport(**_build_day(target, difficulty="intermediate", cefr_level="B1-B2", seed="n")))
            newer_pending.created_at = db.get(ContentRevision, rev_int.id).reviewed_at + timedelta(minutes=2)
            db.commit()
            newer_id = newer_pending.id
        finally:
            db.close()

        # GET /revisions?status=active automatically consolidates duplicates to the single canonical latest revision
        consolidated = self.client.get("/api/v1/admin/content/revisions?status=active", headers=ADMIN_KEY).json()
        inter_rows = [x for x in consolidated["items"] if x["date"] == target.isoformat() and x["difficulty"] == "intermediate"]
        self.assertEqual(len(inter_rows), 1)
        self.assertEqual(inter_rows[0]["id"], newer_id)
        self.assertEqual(inter_rows[0]["status"], "pending")
        # Cover image inherited from superseded approved row, and approving now succeeds with 200!
        self.assertIn("cover-int-keep.png", inter_rows[0]["cover_image_url"])
        pub_newer = self.client.post(f"/api/v1/admin/content/revisions/{newer_id}/publish", headers=ADMIN_KEY)
        self.assertEqual(pub_newer.status_code, 200, pub_newer.text)

    def test_provider_models_fetch_default_model_switch_toggles_and_image_binding(self):
        amz = self.client.post("/api/v1/admin/ai/providers", headers=ADMIN_KEY, json={
            "name": "Amazingzz",
            "protocol": "openai_compatible",
            "base_url": "https://amz.example.com/v1",
            "api_key": "sk-amz-key-1234",
            "models": ["gpt-4o", "gpt-5"],
            "default_model": "gpt-4o",
            "is_default": True,
        }).json()
        backup = self.client.post("/api/v1/admin/ai/providers", headers=ADMIN_KEY, json={
            "name": "Backup Studio",
            "protocol": "openai_compatible",
            "base_url": "https://backup.example.com/v1",
            "api_key": "sk-backup-key-5678",
            "models": ["claude-sonnet-4-5", "wan2.7-image-pro"],
            "default_model": "claude-sonnet-4-5",
            "enabled": True,
            "is_default": False,
        }).json()

        # 1. Disable Amazingzz -> Backup becomes default (no silent legacy fallback)
        toggled_off = self.client.put(f"/api/v1/admin/ai/providers/{amz['id']}", headers=ADMIN_KEY, json={
            "enabled": False,
        })
        self.assertEqual(toggled_off.status_code, 200)
        self.assertFalse(toggled_off.json()["enabled"])
        self.assertFalse(toggled_off.json()["is_default"])

        cfg_after_off = self.client.get("/api/v1/admin/ai/config", headers=ADMIN_KEY).json()
        self.assertEqual(cfg_after_off["default_provider_id"], backup["id"])
        self.assertEqual(cfg_after_off["model"], "claude-sonnet-4-5")

        # Fetching models and testing still work on a disabled provider via saved provider_id
        with patch("app.routers.admin.fetch_provider_models", new=AsyncMock(return_value=["gpt-5", "gpt-6.2-sol"])) as mock_fetch:
            models_resp = self.client.post("/api/v1/admin/ai/providers/models", headers=ADMIN_KEY, json={
                "provider_id": amz["id"],
            })
        self.assertEqual(models_resp.status_code, 200)
        self.assertTrue(models_resp.json()["ok"])
        self.assertEqual(models_resp.json()["models"], ["gpt-5", "gpt-6.2-sol"])
        self.assertEqual(mock_fetch.await_args.args[1], "sk-amz-key-1234")

        with patch("app.routers.admin.chat_completion", new=AsyncMock(return_value="pong")):
            test_disabled = self.client.post("/api/v1/admin/ai/providers/test", headers=ADMIN_KEY, json={
                "provider_id": amz["id"],
                "model": "gpt-6.2-sol",
            })
        self.assertTrue(test_disabled.json()["ok"])

        # 2. Re-enable Amazingzz and replace models without resending default_model -> updates cleanly without re-adding gpt-4o
        self.client.put(f"/api/v1/admin/ai/providers/{amz['id']}", headers=ADMIN_KEY, json={
            "enabled": True,
            "models": ["gpt-6.2-sol"],
            "is_default": True,
        })
        cfg_updated = self.client.get("/api/v1/admin/ai/config", headers=ADMIN_KEY).json()
        self.assertEqual(cfg_updated["default_provider_id"], amz["id"])
        self.assertEqual(cfg_updated["model"], "gpt-6.2-sol")
        amz_after = next(p for p in cfg_updated["providers"] if p["id"] == amz["id"])
        self.assertEqual(amz_after["default_model"], "gpt-6.2-sol")
        self.assertEqual(amz_after["models"], ["gpt-6.2-sol"])

        # 3. Bottom text & image provider selection via PUT /admin/ai/config
        cfg_saved = self.client.put("/api/v1/admin/ai/config", headers=ADMIN_KEY, json={
            "text_provider_id": amz["id"],
            "text_model": "gpt-6.2-sol",
            "temperature": 0.6,
            "image_provider_id": backup["id"],
            "image_model": "wan2.7-image-pro",
            "image_size": "1792x1024",
            "image_enabled": True,
        }).json()
        self.assertEqual(cfg_saved["default_provider_id"], amz["id"])
        self.assertEqual(cfg_saved["default_provider_name"], "Amazingzz")
        self.assertEqual(cfg_saved["model"], "gpt-6.2-sol")
        self.assertEqual(cfg_saved["image"]["provider_id"], backup["id"])
        self.assertEqual(cfg_saved["image"]["provider_name"], "Backup Studio")
        self.assertEqual(cfg_saved["image"]["base_url"], "https://backup.example.com/v1")
        self.assertEqual(cfg_saved["image"]["model"], "wan2.7-image-pro")

        db = self.SessionLocal()
        try:
            img_cfg = resolve_image_provider(db)
            self.assertEqual(img_cfg.provider_id, backup["id"])
            self.assertEqual(img_cfg.base_url, "https://backup.example.com/v1")
            self.assertEqual(img_cfg.api_key, "sk-backup-key-5678")
        finally:
            db.close()

        # Image test with provider_id uses that provider's base_url and api_key
        with patch("app.routers.admin.generate_image", new=AsyncMock(return_value=(b"img", "image/webp"))) as mock_gen_img:
            img_test = self.client.post("/api/v1/admin/ai/image-test", headers=ADMIN_KEY, json={
                "provider_id": amz["id"],
                "model": "gpt-image-1",
            })
        self.assertTrue(img_test.json()["ok"])
        passed_img_cfg = mock_gen_img.await_args.args[1]
        self.assertEqual(passed_img_cfg.base_url, "https://amz.example.com/v1")
        self.assertEqual(passed_img_cfg.api_key, "sk-amz-key-1234")
        self.assertEqual(passed_img_cfg.model, "gpt-image-1")

        # Deleting Backup cleans up image_provider_id and falls back to default provider
        self.client.delete(f"/api/v1/admin/ai/providers/{backup['id']}", headers=ADMIN_KEY)
        cfg_after_del = self.client.get("/api/v1/admin/ai/config", headers=ADMIN_KEY).json()
        self.assertIsNone(cfg_after_del["image"]["provider_id"])
        self.assertEqual(cfg_after_del["image"]["base_url"], "https://amz.example.com/v1")

    def test_dec15_failed_generation_retry_uses_switched_provider_and_model(self):
        target = date(2026, 12, 15)
        old_provider = self.client.post("/api/v1/admin/ai/providers", headers=ADMIN_KEY, json={
            "name": "Old Vendor",
            "protocol": "openai_compatible",
            "base_url": "https://old.example.com/v1",
            "api_key": "sk-old-secret-0001",
            "models": ["qwen3.5-plus"],
            "default_model": "qwen3.5-plus",
            "is_default": True,
        }).json()

        # Seed a stale provider_id="default" prompt binding + failed 2026-12-15 job
        self.client.put("/api/v1/admin/ai/config", headers=ADMIN_KEY, json={
            "prompt_models": {
                PROMPT_KEY: {"provider_id": "default", "model": "qwen3.5-plus"},
            }
        })
        db = self.SessionLocal()
        try:
            failed_job = gen_jobs.new_job("autofill", target.isoformat(), model="qwen3.5-plus", db=db, difficulty="intermediate")
            gen_jobs.record_fail(failed_job, "ProviderError: 上游超时", db=db)
        finally:
            db.close()

        # Create Amazingzz with gpt-6.2-sol and switch active text model via /admin/ai/config
        amz = self.client.post("/api/v1/admin/ai/providers", headers=ADMIN_KEY, json={
            "name": "Amazingzz",
            "protocol": "openai_compatible",
            "base_url": "https://amazingzz.example.com/v1",
            "api_key": "sk-amz-secret-9876",
            "models": ["gpt-4o", "gpt-6.2-sol"],
            "default_model": "gpt-4o",
            "is_default": False,
        }).json()
        self.assertEqual(old_provider["default_model"], "qwen3.5-plus")

        switch_resp = self.client.put("/api/v1/admin/ai/config", headers=ADMIN_KEY, json={
            "text_provider_id": amz["id"],
            "text_model": "gpt-6.2-sol",
        })
        self.assertEqual(switch_resp.status_code, 200)
        self.assertEqual(switch_resp.json()["default_provider_name"], "Amazingzz")
        self.assertEqual(switch_resp.json()["model"], "gpt-6.2-sol")

        issues_before = self.client.get("/api/v1/admin/generate/issues", headers=ADMIN_KEY).json()
        self.assertEqual(issues_before["failed_count"], 1)
        self.assertEqual(issues_before["active_provider_name"], "Amazingzz")
        self.assertEqual(issues_before["active_model"], "gpt-6.2-sol")
        self.assertEqual(issues_before["items"][0]["date"], "2026-12-15")

        captured_cfg = {}

        async def fake_stream(cfg, messages, on_delta=None, **_kw):
            captured_cfg["model"] = cfg.model
            captured_cfg["base_url"] = cfg.base_url
            captured_cfg["api_key"] = cfg.api_key
            captured_cfg["provider_name"] = cfg.provider_name
            payload = _build_day(target, difficulty="intermediate", cefr_level="B1-B2", seed="r")
            text = json.dumps(payload, ensure_ascii=False)
            if on_delta:
                on_delta(text)
            return text

        with patch("app.utils.content_gen.chat_completion_stream", new=fake_stream):
            retry_resp = self.client.post(f"/api/v1/admin/generate/job/{failed_job['id']}/retry", headers=ADMIN_KEY)
            self.assertEqual(retry_resp.status_code, 200, retry_resp.text)
            retry_data = retry_resp.json()
            self.assertEqual(retry_data["model"], "gpt-6.2-sol")
            self.assertEqual(retry_data["provider_name"], "Amazingzz")
            done_job = self._wait_job(retry_data["job_id"])

        self.assertEqual(done_job["status"], "done", done_job)
        self.assertEqual(done_job["model"], "gpt-6.2-sol")
        self.assertEqual(captured_cfg, {
            "model": "gpt-6.2-sol",
            "base_url": "https://amazingzz.example.com/v1",
            "api_key": "sk-amz-secret-9876",
            "provider_name": "Amazingzz",
        })
        issues_after = self.client.get("/api/v1/admin/generate/issues", headers=ADMIN_KEY).json()
        self.assertEqual(issues_after["failed_count"], 0)

    def test_regenerate_and_issues_expose_live_stage_and_thinking_progress(self):
        target = date(2026, 12, 18)
        self.client.post("/api/v1/admin/ai/providers", headers=ADMIN_KEY, json={
            "name": "Amazingzz",
            "protocol": "openai_compatible",
            "base_url": "https://amazingzz.example.com/v1",
            "api_key": "sk-amz-secret-9876",
            "models": ["gpt-6.2-sol"],
            "default_model": "gpt-6.2-sol",
            "is_default": True,
        })
        db = self.SessionLocal()
        try:
            failed_job = gen_jobs.new_job("autofill", target.isoformat(), model="gpt-6.2-sol", db=db, difficulty="intermediate")
            gen_jobs.record_fail(failed_job, "ProviderError: 上游超时", db=db)
        finally:
            db.close()

        thinking_seen = threading.Event()
        streaming_seen = threading.Event()
        release_stream = threading.Event()

        async def fake_stream(cfg, messages, on_delta=None, on_thinking=None, **_kw):
            if on_thinking:
                on_thinking("thinking " * 80)
                thinking_seen.set()
            release_stream.wait(timeout=3.0)
            payload = _build_day(target, difficulty="intermediate", cefr_level="B1-B2", seed="s")
            text = json.dumps(payload, ensure_ascii=False)
            if on_delta:
                on_delta(text)
                streaming_seen.set()
            return text

        with patch("app.utils.content_gen.chat_completion_stream", new=fake_stream):
            retry_resp = self.client.post(f"/api/v1/admin/generate/job/{failed_job['id']}/retry", headers=ADMIN_KEY)
            self.assertEqual(retry_resp.status_code, 200, retry_resp.text)
            job_id = retry_resp.json()["job_id"]

            self.assertTrue(thinking_seen.wait(timeout=3.0), "expected on_thinking callback")
            # Wait briefly for throttled snapshot persistence during thinking
            snap = None
            for _ in range(40):
                res = self.client.get(f"/api/v1/admin/generate/job/{job_id}", headers=ADMIN_KEY).json()
                if res.get("stage") == "thinking" and "深度思考" in (res.get("stage_label") or ""):
                    snap = res
                    break
                time.sleep(0.05)
            self.assertIsNotNone(snap)
            self.assertEqual(snap["stage"], "thinking")
            self.assertIn("思考", snap["stage_label"])

            issues_running = self.client.get("/api/v1/admin/generate/issues", headers=ADMIN_KEY).json()
            self.assertEqual(issues_running["running_count"], 1)
            self.assertEqual(issues_running["items"][0]["stage"], "thinking")
            self.assertIn("思考", issues_running["items"][0]["stage_label"])

            release_stream.set()
            self.assertTrue(streaming_seen.wait(timeout=3.0))
            done_job = self._wait_job(job_id)

        self.assertEqual(done_job["status"], "done", done_job)
        self.assertEqual(done_job["stage"], "done")
        self.assertEqual(done_job["progress"], 100)

    def test_category_image_and_distractor_prewarm_report_stage_and_progress(self):
        # Enable image provider & text provider
        provider = self.client.post("/api/v1/admin/ai/providers", headers=ADMIN_KEY, json={
            "name": "ImgAndText",
            "protocol": "openai_compatible",
            "base_url": "https://img.example.com/v1",
            "api_key": "sk-img-key-1234",
            "models": ["gpt-4o", "gpt-image-1"],
            "default_model": "gpt-4o",
            "is_default": True,
        }).json()
        self.client.put("/api/v1/admin/ai/config", headers=ADMIN_KEY, json={
            "image_enabled": True,
            "image_provider_id": provider["id"],
            "image_model": "gpt-image-1",
        })

        def wait_thread_and_get(job_id: str, thread_prefix: str) -> dict:
            deadline = time.time() + 5
            while time.time() < deadline:
                t = next((th for th in threading.enumerate() if th.name == f"gen-job-{thread_prefix}"), None)
                if t is None or not t.is_alive():
                    snap = self.client.get(f"/api/v1/admin/generate/job/{job_id}", headers=ADMIN_KEY).json()
                    if snap.get("status") != "running":
                        return snap
                time.sleep(0.03)
            raise AssertionError(f"job {job_id} thread {thread_prefix} did not finish in time")

        with patch("app.utils.gen_jobs.generate_category_image", new=AsyncMock(return_value=True)):
            cat_job = gen_jobs.start_category_image_job("daily")
            self.assertIsNotNone(cat_job)
            done_cat = wait_thread_and_get(cat_job["id"], "category-daily")
        self.assertEqual(done_cat["status"], "done", done_cat)
        self.assertEqual(done_cat["stage"], "done")
        self.assertEqual(done_cat["progress"], 100)
        self.assertEqual(done_cat["stage_label"], "大类封面已更新")

        # Distractor prewarm job forwards real per-question progress callbacks
        mid_seen = threading.Event()
        release_pw = threading.Event()

        async def fake_prewarm(db, cid, *, batch_size=1, on_progress=None):
            if on_progress:
                on_progress(42, "正在生成 AI 干扰项（5/12 题）…")
            mid_seen.set()
            release_pw.wait(timeout=3.0)
            return {"questions": 12, "ready": 12, "newly": 12, "failed": 0}

        with patch("app.routers.quiz.prewarm_content_distractors", new=fake_prewarm):
            pw_job = gen_jobs.start_distractor_prewarm_job(99, date(2026, 12, 18))
            self.assertIsNotNone(pw_job)
            self.assertTrue(mid_seen.wait(timeout=3.0))
            mid = None
            for _ in range(30):
                snap = self.client.get(f"/api/v1/admin/generate/job/{pw_job['id']}", headers=ADMIN_KEY).json()
                if "5/12" in (snap.get("stage_label") or ""):
                    mid = snap
                    break
                time.sleep(0.03)
            self.assertIsNotNone(mid)
            self.assertGreaterEqual(mid.get("progress", 0), 42)
            self.assertEqual(mid.get("stage"), "generating")
            release_pw.set()
            done_pw = wait_thread_and_get(pw_job["id"], "prewarm-99")
        self.assertEqual(done_pw["status"], "done", done_pw)
        self.assertEqual(done_pw["progress"], 100)

    def test_provider_thinking_toggle_scene_routing_priority_and_cleanup(self):
        gem = self.client.post("/api/v1/admin/ai/providers", headers=ADMIN_KEY, json={
            "name": "Gemini",
            "protocol": "gemini",
            "base_url": "https://generativelanguage.googleapis.com/v1beta",
            "api_key": "gk-secret-1",
            "models": ["gemini-3.8-flash"],
            "default_model": "gemini-3.8-flash",
            "thinking_enabled": False,
            "is_default": True,
        }).json()
        self.assertIs(gem["thinking_enabled"], False)

        zhipu = self.client.post("/api/v1/admin/ai/providers", headers=ADMIN_KEY, json={
            "name": "智谱 coding plan",
            "protocol": "openai_compatible",
            "base_url": "https://open.bigmodel.cn/api/coding/paas/v4",
            "api_key": "zk-secret-1",
            "models": ["glm-5.4", "glm-5.3-flash"],
            "default_model": "glm-5.4",
            "thinking_enabled": True,
        }).json()
        self.assertIs(zhipu["thinking_enabled"], True)

        cfg_init = self.client.get("/api/v1/admin/ai/config", headers=ADMIN_KEY).json()
        self.assertEqual(len(cfg_init["scene_routes"]), 10)
        self.assertIn("hard_distractor", {r["scene_key"] for r in cfg_init["scene_routes"]})

        # Invalid scene_key rejected
        bad_resp = self.client.put("/api/v1/admin/ai/config", headers=ADMIN_KEY, json={
            "scene_models": {"unknown_scene": {"provider_id": zhipu["id"], "model": "glm-5.3-flash"}},
        })
        self.assertEqual(bad_resp.status_code, 400)

        # Bind conversation_hints + hard_distractor with explicit thinking_enabled=False and camp_roleplay_turn inheriting provider
        ok_resp = self.client.put("/api/v1/admin/ai/config", headers=ADMIN_KEY, json={
            "scene_models": {
                "conversation_hints": {
                    "provider_id": zhipu["id"],
                    "model": "glm-5.3-flash",
                    "thinking_enabled": False,
                },
                "hard_distractor": {
                    "provider_id": zhipu["id"],
                    "model": "glm-5.3-flash",
                    "thinking_enabled": False,
                },
                "camp_roleplay_turn": {
                    "provider_id": zhipu["id"],
                    "model": "glm-5.3-flash",
                },
            },
        })
        self.assertEqual(ok_resp.status_code, 200)

        with self.SessionLocal() as db:
            def_cfg = resolve_provider(db)
            self.assertEqual(def_cfg.model, "gemini-3.8-flash")
            self.assertIs(def_cfg.thinking_enabled, False)

            hints_cfg = resolve_provider(db, scene_key="conversation_hints")
            self.assertEqual(hints_cfg.provider_id, zhipu["id"])
            self.assertEqual(hints_cfg.model, "glm-5.3-flash")
            self.assertIs(hints_cfg.thinking_enabled, False)

            distractor_cfg = resolve_provider(db, scene_key="hard_distractor")
            self.assertEqual(distractor_cfg.provider_id, zhipu["id"])
            self.assertEqual(distractor_cfg.model, "glm-5.3-flash")
            self.assertIs(distractor_cfg.thinking_enabled, False)

            rp_cfg = resolve_provider(db, scene_key="camp_roleplay_turn")
            self.assertEqual(rp_cfg.model, "glm-5.3-flash")
            self.assertIs(rp_cfg.thinking_enabled, True)

        # Toggle Zhipu provider thinking_enabled off -> inheriting route picks it up automatically
        upd = self.client.put(f"/api/v1/admin/ai/providers/{zhipu['id']}", headers=ADMIN_KEY, json={
            "thinking_enabled": False,
        })
        self.assertEqual(upd.status_code, 200)
        self.assertIs(upd.json()["thinking_enabled"], False)
        with self.SessionLocal() as db:
            rp_cfg_after = resolve_provider(db, scene_key="camp_roleplay_turn")
            self.assertIs(rp_cfg_after.thinking_enabled, False)

        # Provider test endpoint passes thinking_enabled into Gemini payload
        captured_payloads = []

        class FakeResp:
            status_code = 200

            def json(self):
                return {"candidates": [{"content": {"parts": [{"text": "pong"}]}, "finishReason": "STOP"}]}

        async def fake_post(*args, **kwargs):
            captured_payloads.append(kwargs.get("json"))
            return FakeResp()

        with patch("app.utils.provider.httpx.AsyncClient") as client_cls:
            client_cls.return_value.__aenter__.return_value.post = AsyncMock(side_effect=fake_post)
            test_res = self.client.post("/api/v1/admin/ai/providers/test", headers=ADMIN_KEY, json={
                "provider_id": gem["id"],
                "thinking_enabled": False,
            })
        self.assertEqual(test_res.status_code, 200)
        self.assertTrue(test_res.json()["ok"])
        self.assertEqual(captured_payloads[0]["generationConfig"].get("thinkingConfig"), {"thinkingBudget": 0})

        # Deleting provider cleans up scene bindings automatically
        self.client.delete(f"/api/v1/admin/ai/providers/{zhipu['id']}", headers=ADMIN_KEY)
        cfg_after_del = self.client.get("/api/v1/admin/ai/config", headers=ADMIN_KEY).json()
        hints_route = next(r for r in cfg_after_del["scene_routes"] if r["scene_key"] == "conversation_hints")
        self.assertIsNone(hints_route["binding"])
        with self.SessionLocal() as db:
            self.assertEqual(resolve_provider(db, scene_key="conversation_hints").model, "gemini-3.8-flash")

    def test_image_test_protocol_and_json_mode_fallback(self):
        import asyncio

        gem = self.client.post("/api/v1/admin/ai/providers", headers=ADMIN_KEY, json={
            "name": "Gemini",
            "protocol": "gemini",
            "base_url": "https://generativelanguage.googleapis.com/v1beta",
            "api_key": "gk-secret-img",
            "models": ["gemini-3.8-flash", "gemini-nano-banana-3"],
            "default_model": "gemini-3.8-flash",
            "is_default": True,
        }).json()

        with patch("app.routers.admin.generate_image", new=AsyncMock(return_value=(b"img", "image/webp"))) as mock_gen:
            res = self.client.post("/api/v1/admin/ai/image-test", headers=ADMIN_KEY, json={
                "provider_id": gem["id"],
                "model": "gemini-nano-banana-3",
            })
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json()["protocol"], "gemini")
        gem_img_cfg = mock_gen.await_args.args[1]
        self.assertEqual(gem_img_cfg.protocol, "gemini")
        self.assertEqual(gem_img_cfg.provider_id, gem["id"])
        self.assertEqual(gem_img_cfg.provider_name, "Gemini")

        # Standalone DB image config works even when default text provider is Gemini
        with self.SessionLocal() as db:
            set_setting(db, "image.base_url", "https://newapi.amazingzz.xyz/v1")
            set_setting(db, "image.api_key", "sk-standalone-img")
            set_setting(db, "image.model", "gpt-image-2.5-sunburst")
            set_setting(db, "image.enabled", "true")
            db.commit()

        with patch("app.routers.admin.generate_image", new=AsyncMock(return_value=(b"img", "image/webp"))) as mock_gen2:
            res2 = self.client.post("/api/v1/admin/ai/image-test", headers=ADMIN_KEY, json={
                "model": "gpt-image-2.5-sunburst",
            })
        self.assertEqual(res2.status_code, 200)
        self.assertEqual(res2.json()["protocol"], "openai_compatible")
        standalone_cfg = mock_gen2.await_args.args[1]
        self.assertEqual(standalone_cfg.base_url, "https://newapi.amazingzz.xyz/v1")
        self.assertEqual(standalone_cfg.protocol, "openai_compatible")

        # json_mode payload & 400 fallback
        _, _, oai_body = _build_protocol_request(
            ProviderConfig(base_url="https://open.bigmodel.cn/api/coding/paas/v4", api_key="k", model="glm-5.3-flash", temperature=0.2, protocol="openai_compatible", thinking_enabled=False),
            [{"role": "user", "content": "hi"}],
            max_tokens=100, temperature=0.2, stream=False, json_mode=True,
        )
        self.assertEqual(oai_body["response_format"], {"type": "json_object"})
        _, _, gem_body = _build_protocol_request(
            ProviderConfig(base_url="https://generativelanguage.googleapis.com/v1beta", api_key="k", model="gemini-3.8-flash", temperature=0.2, protocol="gemini", thinking_enabled=False),
            [{"role": "user", "content": "hi"}],
            max_tokens=100, temperature=0.2, stream=False, json_mode=True,
        )
        self.assertEqual(gem_body["generationConfig"]["responseMimeType"], "application/json")

        seen_payloads = []

        async def fake_post(*args, **kwargs):
            seen_payloads.append(kwargs.get("json"))
            if len(seen_payloads) == 1:
                return SimpleNamespace(status_code=400, text="unsupported response_format parameter")
            return SimpleNamespace(
                status_code=200,
                json=lambda: {"choices": [{"message": {"content": '{"ok": true}'}, "finish_reason": "stop"}]},
            )

        with patch("app.utils.provider.httpx.AsyncClient") as client_cls:
            client_cls.return_value.__aenter__.return_value.post = AsyncMock(side_effect=fake_post)
            out = asyncio.run(chat_completion(
                ProviderConfig(base_url="https://mock.example/v1", api_key="k", model="m", temperature=0.2, protocol="openai_compatible"),
                [{"role": "user", "content": "return json"}],
                json_mode=True,
            ))
        self.assertEqual(out, '{"ok": true}')
        self.assertEqual(len(seen_payloads), 2)
        self.assertEqual(seen_payloads[0]["response_format"], {"type": "json_object"})
        self.assertNotIn("response_format", seen_payloads[1])

    def test_day_audit_uses_pooled_proxy_client_and_thinking_override(self):
        import asyncio
        from app.utils import content_audit

        target = date(2026, 12, 28)
        with self.SessionLocal() as db:
            stage_content(db, ContentImport.model_validate(_build_day(target, difficulty="intermediate", cefr_level="B1-B2", seed="p")))
            db.commit()
            batch = content_audit.build_day_audit_batch(db, target)
            item = batch["items"][0]

        seen = []

        async def fake_stream(cfg, messages, **kwargs):
            seen.append({
                "client": kwargs.get("client"),
                "thinking_enabled": cfg.thinking_enabled,
                "protocol": cfg.protocol,
                "model": cfg.model,
            })
            return json.dumps({
                "run_id": batch["run_id"],
                "auditor_model": cfg.model,
                "results": [{
                    "revision_id": item["revision_id"],
                    "expected_payload_hash": item["payload_hash"],
                    "verdict": "pass",
                    "overall_score": 88,
                    "post_revision_score": 88,
                    "dimension_scores": {
                        "topic_relevance": 90,
                        "difficulty_fit": 88,
                        "authenticity": 86,
                        "quiz_readiness": 88,
                        "accuracy": 88,
                    },
                    "summary": "整体质量优良，符合目标难度标准。",
                    "cross_tier_note": "",
                    "phrase_reviews": [],
                    "word_reviews": [],
                    "meta_updates": {"introduction": None, "practice_tips": None},
                }],
            }, ensure_ascii=False)

        fake_cfg = ProviderConfig(
            base_url="https://generativelanguage.googleapis.com/v1beta",
            api_key="gk-test",
            model="gemini-4-neon",
            temperature=0.4,
            protocol="gemini",
            provider_id="gem-1",
            provider_name="Gemini",
            thinking_enabled=False,
        )

        with (
            self.SessionLocal() as db,
            patch.object(content_audit, "resolve_provider", return_value=fake_cfg),
            patch.object(content_audit, "chat_completion_stream", side_effect=fake_stream),
            patch.object(content_audit.httpx, "AsyncClient", side_effect=AssertionError("must not bypass pooled proxy client")),
        ):
            result = asyncio.run(content_audit.run_day_ai_audit(db, target, thinking_enabled=True))

        self.assertEqual(result["audited_count"], 1)
        self.assertEqual(len(seen), 1)
        self.assertIsNone(seen[0]["client"])
        self.assertIs(seen[0]["thinking_enabled"], True)
        self.assertEqual(seen[0]["protocol"], "gemini")

    def test_kimi_temperature_omission_and_400_temp_compat_cache(self):
        import asyncio

        _clear_temperature_compat_cache()
        try:
            msgs = [{"role": "user", "content": "hi"}]
            # Proactive omission for kimi-k* in both thinking off and on
            kimi_off = ProviderConfig(
                "https://ark.cn-beijing.volces.com/api/plan/v3",
                "ak-test",
                "kimi-k3.2-flash",
                0.6,
                protocol="openai_compatible",
                thinking_enabled=False,
            )
            _, _, body_off = _build_protocol_request(kimi_off, msgs, max_tokens=128, temperature=0.2, stream=False)
            self.assertNotIn("temperature", body_off)
            self.assertEqual(body_off.get("thinking"), {"type": "disabled"})

            kimi_on = ProviderConfig(
                "https://api.moonshot.cn/v1",
                "mk-test",
                "kimi-k3.2-flash",
                0.6,
                protocol="openai_compatible",
                thinking_enabled=True,
            )
            _, _, body_on = _build_protocol_request(kimi_on, msgs, max_tokens=128, temperature=0.2, stream=False)
            self.assertNotIn("temperature", body_on)
            self.assertNotIn("thinking", body_on)

            # Non-kimi models retain explicit temperature
            _, _, body_glm = _build_protocol_request(
                ProviderConfig("https://open.bigmodel.cn/api/coding/paas/v4", "k", "glm-5.3-flash", 0.6, thinking_enabled=False),
                msgs, max_tokens=128, temperature=0.2, stream=False,
            )
            self.assertEqual(body_glm["temperature"], 0.2)

            # Case A: Fixed temperature 400 -> retry with extracted value & cache for next call
            seen_fixed = []

            async def fake_post_fixed(*_args, **kwargs):
                seen_fixed.append(dict(kwargs.get("json") or {}))
                if len(seen_fixed) == 1:
                    return SimpleNamespace(
                        status_code=400,
                        text='{"error":{"code":"InvalidParameter","message":"`temperature` only 0.6 is allowed for this model"}}',
                    )
                return SimpleNamespace(
                    status_code=200,
                    json=lambda: {"choices": [{"message": {"content": "ok"}, "finish_reason": "stop"}]},
                )

            fixed_cfg = ProviderConfig("https://fixed.example/v1", "k", "custom-fixed", 0.2, thinking_enabled=False)
            with patch("app.utils.provider.httpx.AsyncClient") as client_cls:
                client_cls.return_value.__aenter__.return_value.post = AsyncMock(side_effect=fake_post_fixed)
                out1 = asyncio.run(chat_completion(fixed_cfg, msgs, temperature=0.2))
                out2 = asyncio.run(chat_completion(fixed_cfg, msgs, temperature=0.2))
            self.assertEqual(out1, "ok")
            self.assertEqual(out2, "ok")
            self.assertEqual([p.get("temperature") for p in seen_fixed], [0.2, 0.6, 0.6])

            # Case B: Unsupported temperature 400 -> omit & cache for next call
            seen_omit = []

            async def fake_post_omit(*_args, **kwargs):
                seen_omit.append(dict(kwargs.get("json") or {}))
                if len(seen_omit) == 1:
                    return SimpleNamespace(status_code=400, text="unsupported temperature parameter")
                return SimpleNamespace(
                    status_code=200,
                    json=lambda: {"choices": [{"message": {"content": "ok"}, "finish_reason": "stop"}]},
                )

            omit_cfg = ProviderConfig("https://omit.example/v1", "k", "custom-omit", 0.5)
            with patch("app.utils.provider.httpx.AsyncClient") as client_cls:
                client_cls.return_value.__aenter__.return_value.post = AsyncMock(side_effect=fake_post_omit)
                asyncio.run(chat_completion(omit_cfg, msgs, temperature=0.2))
                asyncio.run(chat_completion(omit_cfg, msgs, temperature=0.2))
            self.assertEqual(len(seen_omit), 3)
            self.assertEqual(seen_omit[0].get("temperature"), 0.2)
            self.assertNotIn("temperature", seen_omit[1])
            self.assertNotIn("temperature", seen_omit[2])

            # Case C: Combined json_mode 400 then temperature 400 then 200
            seen_combo = []

            async def fake_post_combo(*_args, **kwargs):
                seen_combo.append(dict(kwargs.get("json") or {}))
                if len(seen_combo) == 1:
                    return SimpleNamespace(status_code=400, text="unsupported response_format parameter")
                if len(seen_combo) == 2:
                    return SimpleNamespace(status_code=400, text="temperature must be 1.0")
                return SimpleNamespace(
                    status_code=200,
                    json=lambda: {"choices": [{"message": {"content": '{"ok": true}'}, "finish_reason": "stop"}]},
                )

            combo_cfg = ProviderConfig("https://combo.example/v1", "k", "custom-combo", 0.2)
            with patch("app.utils.provider.httpx.AsyncClient") as client_cls:
                client_cls.return_value.__aenter__.return_value.post = AsyncMock(side_effect=fake_post_combo)
                out_combo = asyncio.run(chat_completion(combo_cfg, msgs, temperature=0.2, json_mode=True))
            self.assertEqual(out_combo, '{"ok": true}')
            self.assertEqual(len(seen_combo), 3)
            self.assertIn("response_format", seen_combo[0])
            self.assertNotIn("response_format", seen_combo[1])
            self.assertEqual(seen_combo[1].get("temperature"), 0.2)
            self.assertNotIn("response_format", seen_combo[2])
            self.assertEqual(seen_combo[2].get("temperature"), 1.0)

            # Case D: Streaming 400 temperature fallback
            seen_stream = []

            class FakeStreamResp:
                def __init__(self, idx):
                    self.idx = idx
                    self.status_code = 400 if idx == 0 else 200

                async def __aenter__(self):
                    return self

                async def __aexit__(self, *_args):
                    return False

                async def aread(self):
                    return b'{"error":{"message":"`temperature` only 0.6 is allowed for this model"}}'

                async def aiter_lines(self):
                    yield 'data: {"choices":[{"delta":{"content":"hello"},"finish_reason":null}]}'
                    yield 'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}'
                    yield "data: [DONE]"

            def fake_stream(*_args, **kwargs):
                seen_stream.append(dict(kwargs.get("json") or {}))
                return FakeStreamResp(len(seen_stream) - 1)

            stream_cfg = ProviderConfig("https://stream.example/v1", "k", "custom-stream", 0.2)
            with patch("app.utils.provider.httpx.AsyncClient") as client_cls:
                client_cls.return_value.__aenter__.return_value.stream = fake_stream
                streamed = asyncio.run(chat_completion_stream(stream_cfg, msgs, temperature=0.2))
            self.assertEqual(streamed, "hello")
            self.assertEqual([p.get("temperature") for p in seen_stream], [0.2, 0.6])
        finally:
            _clear_temperature_compat_cache()


if __name__ == "__main__":
    unittest.main()

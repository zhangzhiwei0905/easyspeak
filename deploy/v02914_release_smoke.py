"""Isolated no-network smoke check for v0.29.14 translation cache/rate-limit, distractor routing, and thinking budget."""

import asyncio
import json
import os
import socket
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Release smoke requires DATABASE_URL=sqlite://")
os.environ.update(
    DEBUG="false",
    ADMIN_API_KEY="v02914-smoke-admin",
    SMTP_HOST="",
    SMTP_USER="",
    SMTP_PASSWORD="",
    OTP_DEV_ALLOW="true",
    OSS_BUCKET="",
)


def no_network(*args, **kwargs):
    raise RuntimeError("Network access forbidden in release smoke")


socket.create_connection = no_network
socket.socket.connect = no_network
socket.socket.connect_ex = no_network

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import app.models  # noqa: F401
from app.config import get_settings
from app.database import Base
from app.models.quota import ConversationSession
from app.models.user import User
from app.utils import ai_client, conversation_translations, provider, ratelimit

get_settings.cache_clear()
settings = get_settings()
assert settings.APP_VERSION == "0.29.14", f"Expected APP_VERSION=0.29.14, got {settings.APP_VERSION}"

# 1. Verify SCENE_ROUTING_SPECS includes hard_distractor (10 items total)
scene_keys = [spec["scene_key"] for spec in provider.SCENE_ROUTING_SPECS]
assert len(scene_keys) == 10, f"Expected 10 scene routing specs, got {len(scene_keys)}: {scene_keys}"
assert "hard_distractor" in scene_keys, "Missing hard_distractor in SCENE_ROUTING_SPECS"

# 2. Verify ai_client resolves scene_key="hard_distractor" and bumps max_tokens for thinking-enabled models
ai_client.reset_config_cache()
cfg_on = SimpleNamespace(api_key="k", model="gemini-4-helium", thinking_enabled=True)
cfg_off = SimpleNamespace(api_key="k", model="kimi-k3.2-flash", thinking_enabled=False)

with patch("app.utils.provider.resolve_provider", return_value=cfg_on) as mock_resolve, \
        patch("app.utils.provider.get_setting", return_value=None), \
        patch("app.database.SessionLocal", return_value=SimpleNamespace(close=lambda: None)):
    resolved, _ = ai_client._current_config()
    assert resolved is cfg_on
    assert mock_resolve.call_args.kwargs.get("scene_key") == "hard_distractor"

chat_mock = AsyncMock(return_value='["a", "b", "c"]')
with patch.object(ai_client, "_current_config", return_value=(cfg_on, None)), \
        patch("app.utils.provider.chat_completion", chat_mock):
    asyncio.run(ai_client._call_deepseek("sys", "user", max_tokens=1200))
assert chat_mock.await_args.kwargs["max_tokens"] == 4096, chat_mock.await_args.kwargs

chat_mock.reset_mock()
with patch.object(ai_client, "_current_config", return_value=(cfg_off, None)), \
        patch("app.utils.provider.chat_completion", chat_mock):
    asyncio.run(ai_client._call_deepseek("sys", "user", max_tokens=1200))
assert chat_mock.await_args.kwargs["max_tokens"] == 1200, chat_mock.await_args.kwargs
ai_client.reset_config_cache()

# 3. Verify translate_items checks DB cache before rate limiting
engine = create_engine(
    "sqlite://",
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
)
Base.metadata.create_all(bind=engine)
SmokeSession = sessionmaker(bind=engine)
ratelimit._buckets.clear()

with SmokeSession() as db:
    db.add(User(openid="v02914-smoke-user"))
    sess = ConversationSession(
        openid="v02914-smoke-user",
        session_id="v02914-smoke-session",
        provider="gemini_duplex",
    )
    db.add(sess)
    db.commit()

    fake_cfg = SimpleNamespace(provider_name="smoke", api_key="k", model="smoke-model")
    tr_mock = AsyncMock(return_value=json.dumps({"translations": {"0": "你好！"}}))
    with patch("app.utils.provider.resolve_provider", return_value=fake_cfg), \
            patch("app.utils.provider.chat_completion", tr_mock):
        res1, err1 = asyncio.run(conversation_translations.translate_items(
            db, sess, "zh-CN", [{"message_id": "m1", "text": "Hello!"}],
        ))
        assert err1 is None and res1[0]["status"] == "ready" and res1[0]["translation"] == "你好！", (res1, err1)

        with patch("app.utils.conversation_translations.rate_limited", return_value=True) as rl_mock:
            res2, err2 = asyncio.run(conversation_translations.translate_items(
                db, sess, "zh-CN", [{"message_id": "m1-cached", "text": "Hello!"}],
            ))
            assert err2 is None and res2[0]["status"] == "ready", (res2, err2)
            rl_mock.assert_not_called()

            res3, err3 = asyncio.run(conversation_translations.translate_items(
                db, sess, "zh-CN", [{"message_id": "m2", "text": "How are you?"}],
            ))
            assert err3 == "rate_limited" and res3[0]["status"] == "failed", (res3, err3)

ratelimit._buckets.clear()
print("SMOKE_OK v0.29.14")

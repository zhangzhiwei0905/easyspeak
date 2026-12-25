"""Isolated no-network smoke check for v0.29.21 adaptive typewriter live translation."""

import asyncio
import os
import socket
from types import SimpleNamespace
from unittest.mock import patch

if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Release smoke requires DATABASE_URL=sqlite://")
os.environ.update(
    DEBUG="false",
    ADMIN_API_KEY="v02921-smoke-admin",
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

from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import app.models  # noqa: F401
from app.config import get_settings
from app.database import Base
from app.models.conversation_experience import ConversationTranslation
from app.models.quota import ConversationSession, UserQuota
from app.models.user import User
from app.utils import conversation_live_translation as live_mod
from app.utils import conversation_translations as tr_mod
from app.utils import gemini_duplex_relay, gemini_relay, provider, qwen_relay, ratelimit

get_settings.cache_clear()
settings = get_settings()
assert settings.APP_VERSION == "0.29.21", f"Expected APP_VERSION=0.29.21, got {settings.APP_VERSION}"

# Verify all three voice relays import cleanly with LiveTranslationPipeline wired
for mod in (gemini_duplex_relay, gemini_relay, qwen_relay):
    assert hasattr(mod, "LiveTranslationPipeline"), f"{mod.__name__} missing LiveTranslationPipeline"

# Verify abbreviation, decimal, unspaced terminal ?, clause split, and comma joining guards
assert tr_mod.extract_prefetch_segment("I met Mr. Smith yesterday evening ", "") == (None, "")
assert tr_mod.has_pending_unspaced_period("It costs 3.", "") is False
assert tr_mod.has_pending_unspaced_period("I met Dr.", "") is False
assert tr_mod.extract_prefetch_segment("What do you usually do on weekends?", "") == (
    "What do you usually do on weekends?",
    "What do you usually do on weekends?",
)
assert tr_mod.extract_prefetch_segment(
    "Do you usually walk in your own neighborhood, or do you like",
    "",
) == (
    "Do you usually walk in your own neighborhood,",
    "Do you usually walk in your own neighborhood,",
)
assert tr_mod.join_zh_segments(
    "你通常在自己社区散步",
    "还是喜欢去别处？",
    prev_en_ended_with_comma=True,
) == "你通常在自己社区散步，还是喜欢去别处？"

engine = create_engine(
    "sqlite://",
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
)


@event.listens_for(engine, "connect")
def _set_sqlite_pragma(dbapi_connection, _connection_record):
    cursor = dbapi_connection.cursor()
    cursor.execute("PRAGMA foreign_keys=ON")
    cursor.close()


Base.metadata.create_all(bind=engine)
SmokeSession = sessionmaker(bind=engine, expire_on_commit=True, autoflush=False)
ratelimit._buckets.clear()

with SmokeSession() as db:
    db.add(User(openid="smoke-u1"))
    db.flush()
    db.add(UserQuota(openid="smoke-u1", balance_seconds=600, gifted_seconds=900))
    db.add(ConversationSession(
        openid="smoke-u1",
        session_id="smoke-sid-1",
        provider="gemini_duplex",
        provider_model="gemini-live-duplex-1",
        session_limit_seconds=300,
        status="pending",
        transcript_status="pending",
    ))
    db.commit()

fake_cfg = SimpleNamespace(
    provider_name="smoke",
    api_key="smoke-key",
    model="smoke-fast-model",
    protocol="openai_compatible",
    base_url="https://example.invalid/v1",
    temperature=0.2,
    thinking_enabled=False,
)


async def run_smoke():
    # Prewarm on .invalid host must skip network cleanly without error
    await provider.prewarm_provider_connection(fake_cfg)

    events = []
    calls = []
    streaming_seen = asyncio.Event()

    def on_emit(ev):
        events.append(ev)
        if ev.get("status") == "streaming":
            streaming_seen.set()

    async def fake_stream(cfg, segment, *, prior_en="", on_delta=None, timeout=8.0):
        calls.append((segment, prior_en))
        if segment == "Nice talking to you!":
            for piece in ("和你聊天", "真开心！"):
                if on_delta:
                    on_delta(piece)
                await asyncio.sleep(0)
            return "和你聊天真开心！"
        assert prior_en == "Nice talking to you!", prior_en
        for piece in ("你周末通常", "做些什么？"):
            if on_delta:
                on_delta(piece)
            await asyncio.sleep(0)
        return "你周末通常做些什么？"

    pipeline = live_mod.LiveTranslationPipeline(
        session_factory=SmokeSession,
        session_id="smoke-sid-1",
        openid="smoke-u1",
        emit=on_emit,
        enabled=True,
        emit_interval_seconds=0.0,
    )
    with (
        patch("app.utils.provider.resolve_provider", return_value=fake_cfg),
        patch.object(live_mod, "stream_translate_segment", side_effect=fake_stream),
    ):
        # Sentence 1 prefetches immediately with trailing space
        pipeline.on_agent_delta("a-1", "Nice talking to you! ")
        await asyncio.wait_for(streaming_seen.wait(), timeout=2.0)
        await asyncio.sleep(0.05)
        # Final unspaced question prefetches immediately during delta
        pipeline.on_agent_delta("a-1", "Nice talking to you! What do you usually do on weekends?")
        await asyncio.sleep(0.05)
        # Final event sees empty tail -> zero extra LLM call
        pipeline.on_agent_final("a-1", "Nice talking to you! What do you usually do on weekends?")
        await asyncio.sleep(0.05)
        await pipeline.close()

    assert len(calls) == 2, f"Expected 2 calls (no duplicate on final), got {calls}"
    assert any(ev.get("status") == "streaming" for ev in events), events
    ready = [ev for ev in events if ev.get("status") == "ready"]
    expected_zh = "和你聊天真开心！你周末通常做些什么？"
    assert ready == [{
        "type": "translation",
        "item_id": "a-1",
        "status": "ready",
        "text": expected_zh,
    }], ready

    expected_hash = tr_mod.source_hash(
        tr_mod.normalize_source("Nice talking to you! What do you usually do on weekends?")
    )
    with SmokeSession() as db:
        rows = db.query(ConversationTranslation).filter_by(session_id="smoke-sid-1").all()
        assert len(rows) == 1, rows
        assert rows[0].source_hash == expected_hash, rows[0].source_hash
        assert rows[0].translated_text == expected_zh, rows[0].translated_text


asyncio.run(run_smoke())
print("SMOKE_OK v0.29.21")

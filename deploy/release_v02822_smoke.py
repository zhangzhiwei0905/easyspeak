"""Isolated no-network smoke check for v0.28.22 conversation experience release."""

import asyncio
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import socket
import sys

if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Release smoke requires DATABASE_URL=sqlite://")
os.environ.update(
    DEBUG="false",
    ADMIN_API_KEY="v02822-smoke-admin",
    SMTP_HOST="",
    SMTP_USER="",
    SMTP_PASSWORD="",
    ALIYUN_PNS_KEY_ID="",
    ALIYUN_PNS_KEY_SECRET="",
    ALIYUN_PNS_SIGN_NAME="",
    OTP_DEV_ALLOW="false",
    OSS_BUCKET="",
)

REPO_BACKEND = Path(__file__).resolve().parents[1] / "backend"
if (REPO_BACKEND / "app").is_dir() and str(REPO_BACKEND) not in sys.path:
    sys.path.insert(0, str(REPO_BACKEND))


def no_network(*args, **kwargs):
    raise RuntimeError("Network access forbidden in release smoke")


socket.create_connection = no_network
socket.socket.connect = no_network
socket.socket.connect_ex = no_network

from fastapi.testclient import TestClient
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import app.database as app_db
import app.main as app_main
import app.utils.conversation_recap as conv_recap
import app.utils.conversation_schema as conv_schema
import app.utils.gemini_relay as gemini_relay
import app.utils.memory_schema as mem_schema
import app.utils.qwen_relay as qwen_relay
import app.utils.speaking_seed as spk_seed
from app.config import get_settings
from app.models.quota import ConversationSession, UserQuota
from app.models.user import User
from app.routers.auth import create_token
from app.utils import gen_jobs

get_settings.cache_clear()
settings = get_settings()
if settings.APP_VERSION != "0.28.22":
    raise RuntimeError(f"Expected APP_VERSION=0.28.22, got {settings.APP_VERSION}")

EXPECTED_TABLES = {
    "user_conversation_preferences",
    "conversation_translations",
    "conversation_recaps",
}
EXPECTED_SESSION_COLUMNS = {
    "policy_snapshot_json",
    "prompt_version",
    "prompt_hash",
    "transcript_revision",
    "voice_connected_at",
    "wrap_cue_sent_at",
    "audio_diagnostics_json",
}

# 1. Verify additive schema migration on a legacy pre-0.28.22 SQLite layout.
legacy_engine = create_engine(
    "sqlite://",
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
)
with legacy_engine.begin() as conn:
    conn.execute(text("CREATE TABLE users (openid VARCHAR(64) PRIMARY KEY)"))
    conn.execute(text("CREATE TABLE user_quota (openid VARCHAR(64) PRIMARY KEY)"))
    conn.execute(
        text(
            "CREATE TABLE conversation_sessions ("
            "id INTEGER PRIMARY KEY, openid VARCHAR(64), conversation_id VARCHAR(64), status VARCHAR(16))"
        )
    )
conv_schema.ensure_conversation_schema(legacy_engine)
legacy_inspector = inspect(legacy_engine)
missing_tables = EXPECTED_TABLES - set(legacy_inspector.get_table_names())
if missing_tables:
    raise RuntimeError(f"Missing migrated tables: {sorted(missing_tables)}")
legacy_cols = {col["name"] for col in legacy_inspector.get_columns("conversation_sessions")}
missing_cols = EXPECTED_SESSION_COLUMNS - legacy_cols
if missing_cols:
    raise RuntimeError(f"Missing migrated conversation_sessions columns: {sorted(missing_cols)}")

# 2. Verify full FastAPI health & new conversation endpoints with network disabled.
smoke_engine = create_engine(
    "sqlite://",
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
)
smoke_sessions = sessionmaker(bind=smoke_engine, expire_on_commit=False, autoflush=False)

app_db.engine = smoke_engine
app_db.SessionLocal = smoke_sessions
app_main.engine = smoke_engine
conv_schema.engine = smoke_engine
mem_schema.engine = smoke_engine
spk_seed.engine = smoke_engine
gen_jobs.SessionLocal = smoke_sessions
qwen_relay.SessionLocal = smoke_sessions
gemini_relay.SessionLocal = smoke_sessions
conv_recap.SessionLocal = smoke_sessions


def _iter_db():
    with smoke_sessions() as db:
        yield db


app_main.app.dependency_overrides[app_db.get_db] = _iter_db

with TestClient(app_main.app) as client:
    health = client.get("/api/v1/health")
    if health.status_code != 200 or health.json() != {"status": "ok", "version": "0.28.22"}:
        raise RuntimeError(f"Unexpected health: {health.status_code} {health.text}")

    smoke_inspector = inspect(smoke_engine)
    assert EXPECTED_TABLES.issubset(set(smoke_inspector.get_table_names()))
    smoke_cols = {col["name"] for col in smoke_inspector.get_columns("conversation_sessions")}
    assert EXPECTED_SESSION_COLUMNS.issubset(smoke_cols)

    with smoke_sessions() as db:
        db.add(User(openid="v02822-smoke"))
        db.add(UserQuota(openid="v02822-smoke", balance_seconds=900, consumed_seconds=0, gifted_seconds=900))
        db.add(
            ConversationSession(
                session_id="smoke-sess-1",
                openid="v02822-smoke",
                provider="qwen",
                provider_model="qwen-live",
                mode="free",
                status="active",
                started_at=datetime.now(timezone.utc),
            )
        )
        db.commit()

    token = create_token("v02822-smoke")
    headers = {"Authorization": f"Bearer {token}"}

    pref_get = client.get("/api/v1/conversation/preferences", headers=headers)
    if pref_get.status_code != 200 or pref_get.json() != {
        "correction_mode": "immersive",
        "show_translation_toggle": True,
        "translation_enabled": False,
    }:
        raise RuntimeError(f"Unexpected initial preferences: {pref_get.status_code} {pref_get.text}")

    pref_put = client.put(
        "/api/v1/conversation/preferences",
        headers=headers,
        json={"correction_mode": "coach", "translation_enabled": True},
    )
    if pref_put.status_code != 200 or pref_put.json()["correction_mode"] != "coach":
        raise RuntimeError(f"Unexpected updated preferences: {pref_put.status_code} {pref_put.text}")

    hints_res = client.post(
        "/api/v1/conversation/sessions/smoke-sess-1/hints",
        headers=headers,
        json={
            "anchor_message_id": "a1",
            "recent_messages": [{"id": "a1", "role": "agent", "text": "How is your day going?", "final": True}],
            "want": 1,
        },
    )
    if hints_res.status_code != 200 or hints_res.json().get("source") != "fallback" or not hints_res.json().get("hints"):
        raise RuntimeError(f"Unexpected hints fallback: {hints_res.status_code} {hints_res.text}")

    bad_diag = client.post(
        "/api/v1/conversation/sessions/smoke-sess-1/audio-diagnostics",
        headers=headers,
        json={"raw_pcm": "AAAA"},
    )
    if bad_diag.status_code != 422:
        raise RuntimeError(f"Expected 422 for unallowlisted diagnostic key, got {bad_diag.status_code}")

    big_diag = client.post(
        "/api/v1/conversation/sessions/smoke-sess-1/audio-diagnostics",
        headers=headers,
        json={"audio_trace_id": "t1", "audio_session_refresh_reasons": ["x" * 4500]},
    )
    if big_diag.status_code != 413:
        raise RuntimeError(f"Expected 413 for oversized diagnostic payload, got {big_diag.status_code}")

    ok_diag = client.post(
        "/api/v1/conversation/sessions/smoke-sess-1/audio-diagnostics",
        headers=headers,
        json={"platform": "desktop_web", "provider": "qwen", "gate_mode": "echo_safe", "gate_blocked_audio_ms": 500},
    )
    if ok_diag.status_code != 200 or ok_diag.json() != {"accepted": True}:
        raise RuntimeError(f"Unexpected diagnostics response: {ok_diag.status_code} {ok_diag.text}")

    with smoke_sessions() as db:
        sess = db.query(ConversationSession).filter_by(session_id="smoke-sess-1").one()
        sess.ended_at = datetime.now(timezone.utc)
        sess.status = "settled"
        sess.duration_source = "relay_clock"
        sess.relay_active_seconds = 30
        sess.server_duration_seconds = 30
        sess.transcript_status = "ready"
        sess.transcript_message_count = 1
        sess.transcript_json = json.dumps({"version": 1, "messages": [{"role": "agent", "text": "Hello!", "final": True}]})
        db.commit()
        conv_recap.ensure_recap_row(db, sess)

    asyncio.run(conv_recap.process_recap_row("smoke-sess-1", session_factory=smoke_sessions))
    recap_res = client.get("/api/v1/conversation/sessions/smoke-sess-1/recap", headers=headers)
    if recap_res.status_code != 200 or recap_res.json().get("status") != "ready" or recap_res.json()["payload"].get("variant") != "open_mic":
        raise RuntimeError(f"Unexpected open_mic recap response: {recap_res.status_code} {recap_res.text}")

print(
    json.dumps(
        {
            "status": "ok",
            "version": "0.28.22",
            "health": health.json(),
            "schema_tables_verified": sorted(EXPECTED_TABLES),
            "schema_columns_verified": sorted(EXPECTED_SESSION_COLUMNS),
            "preferences_verified": True,
            "hints_fallback_verified": True,
            "diagnostics_verified": True,
            "recap_open_mic_verified": True,
            "production_database_touched": False,
        }
    )
)

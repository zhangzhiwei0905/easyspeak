"""Isolated no-network smoke check for v0.28.33 release."""

import json
import os
from pathlib import Path
import socket
import sys

if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Release smoke requires DATABASE_URL=sqlite://")
os.environ.update(
    DEBUG="false",
    ADMIN_API_KEY="v02833-smoke-admin",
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

from fastapi.testclient import TestClient  # noqa: E402
import httpx  # noqa: E402
from sqlalchemy import create_engine, inspect as sa_inspect  # noqa: E402
from sqlalchemy.orm import sessionmaker  # noqa: E402
from sqlalchemy.pool import StaticPool  # noqa: E402

from app.config import get_settings  # noqa: E402

get_settings.cache_clear()
settings = get_settings()
if settings.APP_VERSION != "0.28.33":
    raise RuntimeError(f"Expected APP_VERSION=0.28.33, got {settings.APP_VERSION}")

import app.database as app_db  # noqa: E402
import app.main as app_main  # noqa: E402
import app.utils.conversation_recap as conv_recap  # noqa: E402
import app.utils.conversation_schema as conv_schema  # noqa: E402
import app.utils.gemini_relay as gemini_relay  # noqa: E402
import app.utils.memory_schema as mem_schema  # noqa: E402
import app.utils.qwen_relay as qwen_relay  # noqa: E402
import app.utils.speaking_seed as spk_seed  # noqa: E402
from app.utils import gen_jobs  # noqa: E402
from app.utils.provider import (  # noqa: E402
    ProviderConfig,
    _build_protocol_request,
    _format_http_error,
    resolve_provider,
)

msgs = [{"role": "user", "content": "hi"}]
gem_cfg = ProviderConfig(
    "https://generativelanguage.googleapis.com/v1beta",
    "gk-smoke",
    "gemini-3.8-flash",
    0.4,
    protocol="gemini",
    thinking_enabled=False,
)
_, _, gem_payload = _build_protocol_request(gem_cfg, msgs, max_tokens=1200, temperature=0.4, stream=False)
if gem_payload["generationConfig"].get("thinkingConfig") != {"thinkingBudget": 0}:
    raise RuntimeError(f"Expected Gemini thinkingBudget=0, got {gem_payload}")

zp_cfg = ProviderConfig(
    "https://open.bigmodel.cn/api/coding/paas/v4",
    "zk-smoke",
    "glm-5.3-flash",
    0.4,
    protocol="openai_compatible",
    thinking_enabled=False,
)
_, _, zp_payload = _build_protocol_request(zp_cfg, msgs, max_tokens=1200, temperature=0.4, stream=False)
if zp_payload.get("thinking") != {"type": "disabled"}:
    raise RuntimeError(f"Expected Zhipu thinking disabled, got {zp_payload}")

if _format_http_error(httpx.ReadTimeout("")) != "ReadTimeout":
    raise RuntimeError("Expected _format_http_error(ReadTimeout('')) == 'ReadTimeout'")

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
    if health.status_code != 200 or health.json() != {"status": "ok", "version": "0.28.33"}:
        raise RuntimeError(f"Unexpected health: {health.status_code} {health.text}")

    inspector = sa_inspect(smoke_engine)
    ai_provider_cols = {col["name"] for col in inspector.get_columns("ai_providers")}
    if "thinking_enabled" not in ai_provider_cols:
        raise RuntimeError(f"Missing thinking_enabled on ai_providers: {sorted(ai_provider_cols)}")

    expected_tables = {
        "ai_providers",
        "ai_call_logs",
        "camp_orders",
        "camp_enrollments",
        "camp_redeem_codes",
        "camp_day_progress",
        "camp_attempts",
        "camp_roleplay_sessions",
    }
    actual_tables = set(inspector.get_table_names())
    if not expected_tables.issubset(actual_tables):
        raise RuntimeError(f"Missing expected tables: {sorted(expected_tables - actual_tables)}")

    gem_resp = client.post(
        "/api/v1/admin/ai/providers",
        headers={"X-API-Key": "v02833-smoke-admin"},
        json={
            "name": "Gemini",
            "protocol": "gemini",
            "base_url": "https://generativelanguage.googleapis.com/v1beta",
            "api_key": "gk-smoke",
            "models": ["gemini-3.8-flash"],
            "default_model": "gemini-3.8-flash",
            "thinking_enabled": False,
            "is_default": True,
        },
    )
    zp_resp = client.post(
        "/api/v1/admin/ai/providers",
        headers={"X-API-Key": "v02833-smoke-admin"},
        json={
            "name": "智谱 coding plan",
            "protocol": "openai_compatible",
            "base_url": "https://open.bigmodel.cn/api/coding/paas/v4",
            "api_key": "zk-smoke",
            "models": ["glm-5.4", "glm-5.3-flash"],
            "default_model": "glm-5.4",
            "thinking_enabled": True,
        },
    )
    if gem_resp.status_code != 200 or zp_resp.status_code != 200:
        raise RuntimeError(f"Provider create failed: {gem_resp.text} | {zp_resp.text}")
    zp_id = zp_resp.json()["id"]

    bind_resp = client.put(
        "/api/v1/admin/ai/config",
        headers={"X-API-Key": "v02833-smoke-admin"},
        json={
            "scene_models": {
                "conversation_hints": {
                    "provider_id": zp_id,
                    "model": "glm-5.3-flash",
                    "thinking_enabled": False,
                },
            },
        },
    )
    if bind_resp.status_code != 200:
        raise RuntimeError(f"Scene binding update failed: {bind_resp.status_code} {bind_resp.text}")

    cfg_resp = client.get("/api/v1/admin/ai/config", headers={"X-API-Key": "v02833-smoke-admin"})
    if cfg_resp.status_code != 200:
        raise RuntimeError(f"GET /ai/config failed: {cfg_resp.status_code} {cfg_resp.text}")
    routes = cfg_resp.json().get("scene_routes") or []
    if len(routes) != 9:
        raise RuntimeError(f"Expected 9 scene_routes, got {len(routes)}")

    with smoke_sessions() as db:
        resolved = resolve_provider(db, scene_key="conversation_hints")
        if resolved.provider_id != zp_id or resolved.model != "glm-5.3-flash" or resolved.thinking_enabled is not False:
            raise RuntimeError(f"Unexpected scene resolved provider: {resolved}")

    r = client.get("/api/v1/admin/camp/settings", headers={"X-API-Key": "v02833-smoke-admin"})
    if r.status_code != 200:
        raise RuntimeError(f"Admin camp settings failed: {r.status_code} {r.text}")
    cfg = r.json()
    if not (
        cfg.get("enabled") is True
        and cfg.get("public") is False
        and cfg.get("allowlist") == "8678"
        and cfg.get("price_cents") == 0
        and cfg.get("original_price_cents") == 990
    ):
        raise RuntimeError(f"Unexpected camp settings: {cfg}")

    r_me_no_hdr = client.get("/api/v1/camp/me")
    if r_me_no_hdr.status_code != 422:
        raise RuntimeError(f"Expected 422 without auth header on /api/v1/camp/me, got {r_me_no_hdr.status_code}")

    r_me = client.get("/api/v1/camp/me", headers={"Authorization": "Bearer invalid"})
    if r_me.status_code != 401:
        raise RuntimeError(f"Expected 401 with invalid Bearer on /api/v1/camp/me, got {r_me.status_code}")

print(json.dumps({
    "status": "ok",
    "version": "0.28.33",
    "thinking_switch": "verified",
    "scene_routing": len(routes),
    "production_database_touched": False,
}))

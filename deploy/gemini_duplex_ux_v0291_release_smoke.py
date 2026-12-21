"""Isolated no-network smoke check for v0.29.1 Gemini Live 1, Duplex 1 & per-user routing."""

import json
import os
import socket

if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Release smoke requires DATABASE_URL=sqlite://")
os.environ.update(
    DEBUG="false",
    ADMIN_API_KEY="duplex-smoke-admin",
    SMTP_HOST="",
    SMTP_USER="",
    SMTP_PASSWORD="",
    OTP_DEV_ALLOW="true",
    OSS_BUCKET="",
    GEMINI_API_KEY="isolated-gemini-key",
    GEMINI_LIVE_MODEL="gemini-live-1",
    GEMINI_LIVE_VOICE="Aoede",
    GEMINI_LIVE_API_VERSION="v1beta",
    GEMINI_LIVE_THINKING_LEVEL="minimal",
    GEMINI_DUPLEX_MODEL="gemini-live-duplex-1",
    GEMINI_DUPLEX_VOICE="Fola",
    GEMINI_DUPLEX_LANGUAGE="en-US",
    GEMINI_DUPLEX_API_VERSION="v1beta",
    GEMINI_DUPLEX_THINKING_LEVEL="low",
    GEMINI_PROXY="http://host.docker.internal:7890",
    CONVERSATION_ALLOWED_ORIGINS="http://testserver",
)


def no_network(*args, **kwargs):
    raise RuntimeError("Network access forbidden in release smoke")


socket.create_connection = no_network
socket.socket.connect = no_network
socket.socket.connect_ex = no_network

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import app.main as app_main
from app.config import get_settings
from app.database import Base, get_db
from app.models.user import User
from app.routers import admin, conversation
from app.utils.conversation_provider import (
    gemini_duplex_thinking_level,
    gemini_duplex_url,
    gemini_url,
    provider_config,
)

get_settings.cache_clear()
settings = get_settings()
if settings.APP_VERSION != "0.29.1":
    raise RuntimeError(f"Expected APP_VERSION=0.29.1, got {settings.APP_VERSION}")

assert gemini_url(settings).endswith("google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent")
assert gemini_duplex_url(settings).endswith("/v1beta/interactions/live")
assert gemini_duplex_thinking_level(settings) == "low"
try:
    gemini_duplex_thinking_level(type("BadSettings", (), {"GEMINI_DUPLEX_THINKING_LEVEL": "minimal"})())
except ValueError:
    pass
else:
    raise RuntimeError("Expected minimal thinking_level to be rejected for Gemini Live Duplex")

with TestClient(app_main.app) as health_client:
    resp = health_client.get("/api/v1/health")
    if resp.status_code != 200:
        raise RuntimeError(f"Health endpoint failed: {resp.status_code} {resp.text}")
    health_payload = resp.json()
    if health_payload != {"status": "ok", "version": "0.29.1"}:
        raise RuntimeError(f"Unexpected health payload: {health_payload}")

engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
sessions = sessionmaker(bind=engine, autoflush=False)
Base.metadata.create_all(engine)

current_openid = "sms:13800008678"
with sessions() as db:
    db.add_all([
        User(openid="sms:13800008678", nickname="体验号"),
        User(openid="sms:13900002049", nickname="普通学员"),
    ])
    db.commit()
    cfg = provider_config(db)
    assert cfg["providers"]["gemini"] == {"ready": True, "model": "gemini-live-1", "region": None}
    assert cfg["providers"]["gemini_duplex"] == {"ready": True, "model": "gemini-live-duplex-1", "region": None}

smoke_app = FastAPI()
smoke_app.include_router(conversation.router, prefix="/api/v1/conversation")
smoke_app.include_router(admin.router, prefix="/api/v1/admin")


def database():
    with sessions() as db:
        yield db


smoke_app.dependency_overrides[get_db] = database
smoke_app.dependency_overrides[conversation.get_current_user] = lambda: User(openid=current_openid)
smoke_app.dependency_overrides[admin.verify_admin] = lambda: "admin"

with TestClient(smoke_app) as client:
    headers = {"X-API-Key": "duplex-smoke-admin"}
    put_res = client.put("/api/v1/admin/conversation/config", headers=headers, json={"provider": "gemini"})
    assert put_res.status_code == 200, put_res.text

    lookup_res = client.get("/api/v1/admin/conversation/user-lookup?q=8678", headers=headers)
    assert lookup_res.status_code == 200, lookup_res.text
    items = lookup_res.json()["items"]
    assert len(items) == 1 and items[0]["openid"] == "sms:13800008678"

    ov_res = client.put(
        "/api/v1/admin/conversation/user-overrides",
        headers=headers,
        json={"openid": "sms:13800008678", "provider": "gemini_duplex"},
    )
    assert ov_res.status_code == 200, ov_res.text

    # 8678 gets gemini_duplex
    current_openid = "sms:13800008678"
    p_8678 = client.get("/api/v1/conversation/providers").json()
    assert p_8678["default_provider"] == "gemini_duplex" and p_8678["is_override"] is True and p_8678["full_duplex"] is True
    b_8678 = client.post("/api/v1/conversation/sessions", json={"mode": "free"}).json()
    assert b_8678["provider"] == "gemini_duplex" and b_8678["connection"]["type"] == "gemini_duplex_relay"
    assert b_8678["session_features"]["full_duplex"] is True
    assert "isolated-gemini-key" not in json.dumps(b_8678)
    client.post(f"/api/v1/conversation/sessions/{b_8678['session_id']}/end", json={})

    # 2049 gets global default gemini
    current_openid = "sms:13900002049"
    p_2049 = client.get("/api/v1/conversation/providers").json()
    assert p_2049["default_provider"] == "gemini" and p_2049["is_override"] is False and p_2049["full_duplex"] is False

    # Clear override
    rm_res = client.put(
        "/api/v1/admin/conversation/user-overrides",
        headers=headers,
        json={"openid": "sms:13800008678", "provider": None},
    )
    assert rm_res.status_code == 200, rm_res.text
    assert rm_res.json()["user_overrides"] == []

print("SMOKE_OK v0.29.1")

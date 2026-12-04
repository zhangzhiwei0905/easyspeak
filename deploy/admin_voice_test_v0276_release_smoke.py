"""Isolated no-network smoke check for v0.27.6 Admin voice test sandbox and editable Gemini prompt."""

import json
import os
import socket

if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Release smoke requires DATABASE_URL=sqlite://")
os.environ.update(
    DEBUG="false",
    ADMIN_API_KEY="admin-voice-smoke",
    SMTP_HOST="",
    SMTP_USER="",
    SMTP_PASSWORD="",
    OTP_DEV_ALLOW="true",
    OSS_BUCKET="",
    GEMINI_API_KEY="isolated-gemini-key",
    GEMINI_LIVE_MODEL="gemini-4-live",
    GEMINI_LIVE_VOICE="Aoede",
    GEMINI_LIVE_API_VERSION="v1beta",
    GEMINI_LIVE_THINKING_LEVEL="minimal",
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
from app.models.quota import ConversationSession
from app.routers import admin
from app.utils.admin_voice_test import clear_admin_test_state
from app.utils.conversation_provider import provider_config

get_settings.cache_clear()
settings = get_settings()
if settings.APP_VERSION != "0.27.6":
    raise RuntimeError(f"Expected APP_VERSION=0.27.6, got {settings.APP_VERSION}")
admin.settings = settings
clear_admin_test_state()

with TestClient(app_main.app) as health_client:
    resp = health_client.get("/api/v1/health")
    if resp.status_code != 200:
        raise RuntimeError(f"Health endpoint failed: {resp.status_code} {resp.text}")
    health_payload = resp.json()
    if health_payload != {"status": "ok", "version": "0.27.6"}:
        raise RuntimeError(f"Unexpected health payload: {health_payload}")

engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
sessions = sessionmaker(bind=engine, autoflush=False)
Base.metadata.create_all(engine)

smoke_app = FastAPI()
smoke_app.include_router(admin.router, prefix="/api/v1/admin")


def database():
    with sessions() as db:
        yield db


smoke_app.dependency_overrides[get_db] = database

with TestClient(smoke_app) as client:
    headers = {"X-API-Key": "admin-voice-smoke"}

    cfg_res = client.get("/api/v1/admin/conversation/config", headers=headers)
    assert cfg_res.status_code == 200, cfg_res.text
    cfg = cfg_res.json()
    assert cfg["provider"] == "elevenlabs"
    assert cfg["gemini_system_prompt"]
    assert cfg["gemini_system_prompt_is_custom"] is False

    put_res = client.put(
        "/api/v1/admin/conversation/gemini-prompt",
        headers=headers,
        json={"system_prompt": "Smoke custom prompt"},
    )
    assert put_res.status_code == 200, put_res.text
    assert put_res.json()["gemini_system_prompt"] == "Smoke custom prompt"
    assert put_res.json()["gemini_system_prompt_is_custom"] is True

    reset_res = client.put(
        "/api/v1/admin/conversation/gemini-prompt",
        headers=headers,
        json={"system_prompt": None},
    )
    assert reset_res.status_code == 200, reset_res.text
    assert reset_res.json()["gemini_system_prompt_is_custom"] is False

    boot_res = client.post(
        "/api/v1/admin/conversation/test-sessions",
        headers=headers,
        json={"provider": "gemini", "system_prompt": "Draft smoke prompt"},
    )
    assert boot_res.status_code == 200, boot_res.text
    assert "no-store" in boot_res.headers["cache-control"]
    boot = boot_res.json()
    assert boot["session_id"].startswith("admin-test-")
    assert boot["provider"] == "gemini"
    assert boot["balance_seconds"] == 180
    assert boot["session_limit_seconds"] == 180
    assert boot["connection"]["type"] == "gemini_relay"
    assert boot["connection"]["path"] == "/api/v1/conversation/relay"
    assert "isolated-gemini-key" not in json.dumps(boot)

    end_res = client.post(
        f"/api/v1/admin/conversation/test-sessions/{boot['session_id']}/end",
        headers=headers,
    )
    assert end_res.status_code == 200, end_res.text
    assert end_res.json() == {"ended": True, "session_id": boot["session_id"]}

with sessions() as db:
    assert db.query(ConversationSession).count() == 0
    assert provider_config(db)["provider"] == "elevenlabs"

print(json.dumps({
    "status": "ok",
    "version": settings.APP_VERSION,
    "health": health_payload,
    "admin_voice_test": True,
}, ensure_ascii=False))

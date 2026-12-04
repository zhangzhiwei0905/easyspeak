"""Isolated no-network smoke check for v0.27.5 Gemini 4 Live provider and health endpoint."""

import json
import os
import socket

if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Release smoke requires DATABASE_URL=sqlite://")
os.environ.update(
    DEBUG="false",
    ADMIN_API_KEY="gemini-smoke-admin",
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
from app.models.user import User
from app.routers import admin, conversation
from app.utils.conversation_provider import (
    gemini_proxy,
    gemini_thinking_level,
    gemini_url,
    provider_config,
)

get_settings.cache_clear()
settings = get_settings()
if settings.APP_VERSION != "0.27.5":
    raise RuntimeError(f"Expected APP_VERSION=0.27.5, got {settings.APP_VERSION}")

assert gemini_proxy(settings) == "http://host.docker.internal:7890"
assert gemini_thinking_level(settings) == "minimal"
assert gemini_url(settings).endswith("google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent")

with TestClient(app_main.app) as health_client:
    resp = health_client.get("/api/v1/health")
    if resp.status_code != 200:
        raise RuntimeError(f"Health endpoint failed: {resp.status_code} {resp.text}")
    health_payload = resp.json()
    if health_payload != {"status": "ok", "version": "0.27.5"}:
        raise RuntimeError(f"Unexpected health payload: {health_payload}")

engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
sessions = sessionmaker(bind=engine, autoflush=False)
Base.metadata.create_all(engine)

with sessions() as db:
    db.add(User(openid="smoke-learner"))
    db.commit()
    assert provider_config(db)["providers"]["gemini"] == {
        "ready": True,
        "model": "gemini-4-live",
        "region": None,
    }

smoke_app = FastAPI()
smoke_app.include_router(conversation.router, prefix="/api/v1/conversation")
smoke_app.include_router(admin.router, prefix="/api/v1/admin")


def database():
    with sessions() as db:
        yield db


smoke_app.dependency_overrides[get_db] = database
smoke_app.dependency_overrides[conversation.get_current_user] = lambda: User(openid="smoke-learner")

with TestClient(smoke_app) as client:
    admin_headers = {"X-API-Key": "gemini-smoke-admin"}
    put_res = client.put(
        "/api/v1/admin/conversation/config",
        headers=admin_headers,
        json={"provider": "gemini"},
    )
    assert put_res.status_code == 200, put_res.text
    assert put_res.json()["provider"] == "gemini"
    assert put_res.json()["providers"]["gemini"]["ready"] is True

    boot_res = client.post("/api/v1/conversation/sessions")
    assert boot_res.status_code == 200, boot_res.text
    assert "no-store" in boot_res.headers["cache-control"]
    boot = boot_res.json()
    assert boot["provider"] == "gemini"
    assert boot["connection"]["type"] == "gemini_relay"
    assert boot["connection"]["path"] == "/api/v1/conversation/relay"
    assert "isolated-gemini-key" not in json.dumps(boot)

    end_res = client.post(f"/api/v1/conversation/sessions/{boot['session_id']}/end", json={})
    assert end_res.status_code == 200, end_res.text
    assert end_res.json()["status"] == "settled"
    assert end_res.json()["consumed_seconds"] == 0

print(json.dumps({
    "status": "ok",
    "version": settings.APP_VERSION,
    "health": health_payload,
    "gemini_ready": True,
}, ensure_ascii=False))

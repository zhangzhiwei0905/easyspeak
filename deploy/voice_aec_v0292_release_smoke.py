"""Isolated no-network smoke check for v0.29.2."""

import os
import socket

if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Release smoke requires DATABASE_URL=sqlite://")
os.environ.update(
    DEBUG="false",
    ADMIN_API_KEY="v0292-smoke-admin",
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

from fastapi.testclient import TestClient

import app.main as app_main
from app.config import get_settings
from app.utils.conversation_provider import (
    gemini_duplex_thinking_level,
    gemini_duplex_url,
    gemini_url,
)

get_settings.cache_clear()
settings = get_settings()
if settings.APP_VERSION != "0.29.2":
    raise RuntimeError(f"Expected APP_VERSION=0.29.2, got {settings.APP_VERSION}")

assert gemini_url(settings).endswith("google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent")
assert gemini_duplex_url(settings).endswith("/v1beta/interactions/live")
assert gemini_duplex_thinking_level(settings) == "low"
try:
    gemini_duplex_thinking_level(type("BadSettings", (), {"GEMINI_DUPLEX_THINKING_LEVEL": "minimal"})())
except ValueError:
    pass
else:
    raise RuntimeError("Expected minimal thinking_level to be rejected for Gemini Live Duplex")

with TestClient(app_main.app) as client:
    resp = client.get("/api/v1/health")
    if resp.status_code != 200:
        raise RuntimeError(f"Health endpoint failed: {resp.status_code} {resp.text}")
    payload = resp.json()
    if payload != {"status": "ok", "version": "0.29.2"}:
        raise RuntimeError(f"Unexpected health payload: {payload}")

print("SMOKE_OK v0.29.2")

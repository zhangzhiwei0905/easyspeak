"""Isolated no-network smoke check for v0.29.10 camp search/progress, speaking text input & Kimi temperature compat."""

import inspect
import os
import socket

if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Release smoke requires DATABASE_URL=sqlite://")
os.environ.update(
    DEBUG="false",
    ADMIN_API_KEY="v02910-smoke-admin",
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

from fastapi.testclient import TestClient

import app.main as app_main
from app.config import get_settings
from app.routers import admin_camp, speaking
from app.utils import provider, speaking_audio

get_settings.cache_clear()
settings = get_settings()
assert settings.APP_VERSION == "0.29.10", f"Expected APP_VERSION=0.29.10, got {settings.APP_VERSION}"

with TestClient(app_main.app) as client:
    resp = client.get("/api/v1/health")
    assert resp.status_code == 200 and resp.json() == {"status": "ok", "version": "0.29.10"}, resp.text

# 1. Kimi proactive temperature omission & 400 compat extraction
msgs = [{"role": "user", "content": "hi"}]
kimi_off = provider.ProviderConfig(
    "https://ark.cn-beijing.volces.com/api/plan/v3",
    "ak-smoke",
    "kimi-k3.2-flash",
    0.6,
    protocol="openai_compatible",
    thinking_enabled=False,
)
_, _, body_off = provider._build_protocol_request(kimi_off, msgs, max_tokens=128, temperature=0.2, stream=False)
assert "temperature" not in body_off, body_off
assert body_off.get("thinking") == {"type": "disabled"}, body_off

kimi_on = provider.ProviderConfig(
    "https://ark.cn-beijing.volces.com/api/plan/v3",
    "ak-smoke",
    "kimi-k3.2-flash",
    0.6,
    protocol="openai_compatible",
    thinking_enabled=True,
)
_, _, body_on = provider._build_protocol_request(kimi_on, msgs, max_tokens=128, temperature=0.2, stream=False)
assert "temperature" not in body_on, body_on
assert "thinking" not in body_on, body_on

assert provider._extract_temperature_compat("`temperature` only 0.6 is allowed for this model") == (True, 0.6)
assert provider._extract_temperature_compat("unsupported temperature parameter") == (True, provider._OMIT_TEMPERATURE)

# 2. Speaking shared text validation
assert speaking_audio.validate_english_transcript("  Could you help me?  ") == "Could you help me?"
for bad_text in ("   ", "你好世界", "a" * 2001):
    try:
        speaking_audio.validate_english_transcript(bad_text)
    except speaking_audio.SpeakingAudioError:
        pass
    else:
        raise RuntimeError(f"Expected validation rejection for {bad_text[:20]!r}")

# 3. Admin camp search & speaking text-input signatures
students_sig = inspect.signature(admin_camp.admin_camp_students)
assert "q" in students_sig.parameters, f"Missing q param: {students_sig}"

attempt_sig = inspect.signature(speaking.submit_attempt)
assert "text" in attempt_sig.parameters and "audio" in attempt_sig.parameters, f"Missing text/audio: {attempt_sig}"

print("SMOKE_OK v0.29.10")

"""Isolated no-network smoke check for v0.27.11 speaking STT and evaluator idle-tx rollback."""

import asyncio
import json
import os
import socket
from types import SimpleNamespace
from unittest.mock import patch

if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Release smoke requires DATABASE_URL=sqlite://")
os.environ.update(
    DEBUG="false",
    ADMIN_API_KEY="v02711-smoke-admin",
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
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import app.main as app_main
from app.config import get_settings
from app.database import Base
from app.utils import speaking_audio, speaking_evaluator
from app.utils.provider import set_setting

get_settings.cache_clear()
settings = get_settings()
if settings.APP_VERSION != "0.27.11":
    raise RuntimeError(f"Expected APP_VERSION=0.27.11, got {settings.APP_VERSION}")

with TestClient(app_main.app) as health_client:
    resp = health_client.get("/api/v1/health")
    if resp.status_code != 200:
        raise RuntimeError(f"Health endpoint failed: {resp.status_code} {resp.text}")
    health_payload = resp.json()
    if health_payload != {"status": "ok", "version": "0.27.11"}:
        raise RuntimeError(f"Unexpected health payload: {health_payload}")


class _FakeResponse:
    def __init__(self, payload):
        self.status_code = 200
        self._payload = payload

    def json(self):
        return self._payload


class _FakeClient:
    def __init__(self, payload):
        self._payload = payload

    async def __aenter__(self):
        return self

    async def __aexit__(self, *args):
        return False

    async def post(self, url, **kwargs):
        return _FakeResponse(self._payload)


stt_settings = SimpleNamespace(
    ELEVENLABS_API_KEY="smoke-key",
    ELEVENLABS_API_BASE="https://api.elevenlabs.io",
    ELEVENLABS_STT_MODEL="scribe_v3",
)
with patch.object(
    speaking_audio.httpx,
    "AsyncClient",
    side_effect=lambda *a, **kw: _FakeClient({
        "text": "Thank you.",
        "language_code": "eng",
        "language_probability": 0.99,
        "audio_duration_secs": 0.65,
    }),
):
    res = asyncio.run(speaking_audio.transcribe_audio(
        stt_settings, b"\x1aE\xdf\xa3" + b"\x00" * 100,
        filename="speech.webm", content_type="audio/webm;codecs=opus",
    ))
if res.language_code != "en" or res.text != "Thank you.":
    raise RuntimeError(f"Unexpected STT result for eng: {res}")

with patch.object(
    speaking_audio.httpx,
    "AsyncClient",
    side_effect=lambda *a, **kw: _FakeClient({
        "text": "你好，请问附近有地铁站吗？",
        "language_code": "eng",
        "language_probability": 1.0,
    }),
):
    try:
        asyncio.run(speaking_audio.transcribe_audio(
            stt_settings, b"\x1aE\xdf\xa3" + b"\x00" * 100,
            filename="speech.webm", content_type="audio/webm",
        ))
        raise RuntimeError("Expected unsupported_language for Chinese text")
    except speaking_audio.SpeakingAudioError as exc:
        if exc.code != "unsupported_language":
            raise RuntimeError(f"Expected unsupported_language, got {exc.code}")

engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
sessions = sessionmaker(bind=engine, autoflush=False)
Base.metadata.create_all(engine)

eval_payload = {
    "dimension_scores": {
        "semantic_accuracy": 28,
        "grammar": 23,
        "expression_flow": 18,
        "naturalness": 14,
        "context_fit": 9,
    },
    "corrected_translation": "Thank you very much.",
    "most_natural_version": "Thanks a lot.",
    "alternative_versions": [],
    "diagnoses": [],
    "overall_comment_zh": "意思清楚，自然得体。",
    "retry_focus": "保持简洁自然。",
}

rollback_seen = []
with sessions() as db:
    set_setting(db, "ai.base_url", "https://text.example/v1")
    set_setting(db, "ai.api_key", "text-secret")
    set_setting(db, "ai.model", "deepseek-chat")
    db.commit()
    orig_rollback = db.rollback
    calls = {"n": 0}

    def spy_rollback():
        calls["n"] += 1
        return orig_rollback()

    db.rollback = spy_rollback

    async def fake_chat(cfg, messages, **_kwargs):
        rollback_seen.append(calls["n"])
        return json.dumps(eval_payload, ensure_ascii=False)

    with patch.object(speaking_evaluator, "chat_completion", side_effect=fake_chat):
        feedback, meta = asyncio.run(speaking_evaluator.evaluate_transcript(
            db,
            {"category_title": "生活场景", "category_description": "日常沟通", "register": "neutral", "communicative_goal": "致谢"},
            {"sequence": 1, "chinese_text": "非常感谢。", "communicative_intent": "表达感谢", "reference_answers": ["Thank you very much."]},
            "Thank you.",
        ))

if rollback_seen != [1] or feedback["score"] != 92 or not meta["is_deepseek"]:
    raise RuntimeError(f"Unexpected evaluator smoke result: rollback={rollback_seen}, score={feedback.get('score')}")

print(json.dumps({
    "status": "ok",
    "version": settings.APP_VERSION,
    "health": health_payload,
    "stt_eng_normalized": True,
    "evaluator_idle_tx_rollback_verified": True,
}, ensure_ascii=False))

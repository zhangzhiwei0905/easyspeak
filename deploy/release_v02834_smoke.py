"""Isolated no-network smoke check for v0.28.34 release."""

import json
import os
from pathlib import Path
import socket
import sys
from unittest.mock import AsyncMock, patch

if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Release smoke requires DATABASE_URL=sqlite://")
os.environ.update(
    DEBUG="false",
    ADMIN_API_KEY="v02834-smoke-admin",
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
from sqlalchemy import create_engine  # noqa: E402
from sqlalchemy.orm import sessionmaker  # noqa: E402
from sqlalchemy.pool import StaticPool  # noqa: E402

from app.config import get_settings  # noqa: E402

get_settings.cache_clear()
settings = get_settings()
if settings.APP_VERSION != "0.28.34":
    raise RuntimeError(f"Expected APP_VERSION=0.28.34, got {settings.APP_VERSION}")

import app.database as app_db  # noqa: E402
import app.main as app_main  # noqa: E402
import app.utils.conversation_recap as conv_recap  # noqa: E402
import app.utils.conversation_schema as conv_schema  # noqa: E402
import app.utils.gemini_relay as gemini_relay  # noqa: E402
import app.utils.memory_schema as mem_schema  # noqa: E402
import app.utils.qwen_relay as qwen_relay  # noqa: E402
import app.utils.speaking_seed as spk_seed  # noqa: E402
from app.utils import gen_jobs, image_gen, speaking_evaluator  # noqa: E402
from app.utils.provider import (  # noqa: E402
    ImageProviderConfig,
    ProviderConfig,
    _build_protocol_request,
    resolve_image_provider,
    set_setting,
)

if image_gen._gemini_image_config("1792x1024") != {"aspectRatio": "16:9"}:
    raise RuntimeError("Unexpected 1792x1024 Gemini aspectRatio")
if image_gen._gemini_image_config("3:2") != {"aspectRatio": "3:2"}:
    raise RuntimeError("Unexpected 3:2 Gemini aspectRatio")
if not image_gen._is_gemini(
    ImageProviderConfig("https://generativelanguage.googleapis.com/v1beta", "k", "gemini-nano-banana-3", "", True, protocol="gemini")
):
    raise RuntimeError("Expected _is_gemini to detect Gemini image config")

msgs = [{"role": "user", "content": "hi"}]
gem_cfg = ProviderConfig(
    "https://generativelanguage.googleapis.com/v1beta",
    "gk-smoke",
    "gemini-3.8-flash",
    0.4,
    protocol="gemini",
    thinking_enabled=False,
)
_, _, gem_payload = _build_protocol_request(
    gem_cfg, msgs, max_tokens=1200, temperature=0.4, stream=False, json_mode=True,
)
if gem_payload["generationConfig"].get("responseMimeType") != "application/json":
    raise RuntimeError(f"Expected Gemini responseMimeType, got {gem_payload}")

zp_cfg = ProviderConfig(
    "https://open.bigmodel.cn/api/coding/paas/v4",
    "zk-smoke",
    "glm-5.3-flash",
    0.4,
    protocol="openai_compatible",
    thinking_enabled=False,
)
_, _, zp_payload = _build_protocol_request(
    zp_cfg, msgs, max_tokens=1200, temperature=0.4, stream=False, json_mode=True,
)
if zp_payload.get("response_format") != {"type": "json_object"}:
    raise RuntimeError(f"Expected OpenAI json_object response_format, got {zp_payload}")

sample_eval = {
    "score": 92,
    "verdict": "excellent",
    "dimension_scores": {
        "semantic_accuracy": 28,
        "grammar": 23,
        "expression_flow": 18,
        "naturalness": 14,
        "context_fit": 9,
    },
    "corrected_translation": "Where is gate 12?",
    "most_natural_version": "Excuse me, could you tell me where gate 12 is?",
    "alternative_versions": [],
    "diagnoses": [],
    "overall_comment_zh": "表达清晰自然。",
    "retry_focus": "保持礼貌问句语序。",
}
parsed_eval = speaking_evaluator._parse_payload(json.dumps(sample_eval, ensure_ascii=False))
if parsed_eval.corrected_translation != "Where is gate 12?":
    raise RuntimeError("Unexpected speaking evaluator parsed payload")

try:
    bad_eval = dict(sample_eval, overall_comment_zh="你的发音很好。")
    speaking_evaluator._parse_payload(json.dumps(bad_eval, ensure_ascii=False))
    raise RuntimeError("Expected audio claim to be rejected")
except speaking_evaluator.SpeakingEvaluatorError:
    pass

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
    if health.status_code != 200 or health.json() != {"status": "ok", "version": "0.28.34"}:
        raise RuntimeError(f"Unexpected health: {health.status_code} {health.text}")

    gem_resp = client.post(
        "/api/v1/admin/ai/providers",
        headers={"X-API-Key": "v02834-smoke-admin"},
        json={
            "name": "Gemini",
            "protocol": "gemini",
            "base_url": "https://generativelanguage.googleapis.com/v1beta",
            "api_key": "gk-smoke",
            "models": ["gemini-3.8-flash", "gemini-nano-banana-3"],
            "default_model": "gemini-3.8-flash",
            "thinking_enabled": False,
            "is_default": True,
        },
    )
    if gem_resp.status_code != 200:
        raise RuntimeError(f"Provider create failed: {gem_resp.text}")
    gem_id = gem_resp.json()["id"]

    with smoke_sessions() as db:
        inherited_img = resolve_image_provider(db)
        if inherited_img.protocol != "gemini":
            raise RuntimeError(f"Expected inherited Gemini image protocol, got {inherited_img}")

    with patch("app.routers.admin.generate_image", new=AsyncMock(return_value=(b"img", "image/webp"))):
        test_gem = client.post(
            "/api/v1/admin/ai/image-test",
            headers={"X-API-Key": "v02834-smoke-admin"},
            json={"provider_id": gem_id, "model": "gemini-nano-banana-3"},
        )
    if test_gem.status_code != 200 or test_gem.json().get("protocol") != "gemini":
        raise RuntimeError(f"Unexpected Gemini image-test result: {test_gem.status_code} {test_gem.text}")

    with smoke_sessions() as db:
        set_setting(db, "image.base_url", "https://newapi.amazingzz.xyz/v1")
        set_setting(db, "image.api_key", "sk-smoke-standalone")
        set_setting(db, "image.model", "gpt-image-2.5-sunburst")
        set_setting(db, "image.enabled", "true")
        db.commit()

    with patch("app.routers.admin.generate_image", new=AsyncMock(return_value=(b"img", "image/webp"))):
        test_standalone = client.post(
            "/api/v1/admin/ai/image-test",
            headers={"X-API-Key": "v02834-smoke-admin"},
            json={"model": "gpt-image-2.5-sunburst"},
        )
    if test_standalone.status_code != 200 or test_standalone.json().get("protocol") != "openai_compatible":
        raise RuntimeError(f"Unexpected standalone image-test result: {test_standalone.status_code} {test_standalone.text}")

print(json.dumps({
    "status": "ok",
    "version": "0.28.34",
    "image_protocols": ["gemini", "openai_compatible"],
    "json_mode": "verified",
    "production_database_touched": False,
}))

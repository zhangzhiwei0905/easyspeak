"""Isolated no-network smoke check for v0.29.6 Ark thinking-off, Gemini audit proxy & evaluator resilience."""

import inspect
import json
import os
import socket

if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Release smoke requires DATABASE_URL=sqlite://")
os.environ.update(
    DEBUG="false",
    ADMIN_API_KEY="routing-smoke-admin",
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
from app.schemas.admin import DayAIAuditRequest
from app.utils import content_audit, speaking_evaluator
from app.utils.provider import ProviderConfig, _build_protocol_request

get_settings.cache_clear()
settings = get_settings()
if settings.APP_VERSION != "0.29.6":
    raise RuntimeError(f"Expected APP_VERSION=0.29.6, got {settings.APP_VERSION}")

with TestClient(app_main.app) as client:
    resp = client.get("/api/v1/health")
    if resp.status_code != 200 or resp.json() != {"status": "ok", "version": "0.29.6"}:
        raise RuntimeError(f"Unexpected health payload: {resp.status_code} {resp.text}")

# 1. Volcengine Ark thinking=disabled wire parameter
msgs = [{"role": "user", "content": "hi"}]
ark_off = ProviderConfig(
    "https://ark.cn-beijing.volces.com/api/plan/v3",
    "ak-smoke",
    "deepseek-v4.1-flash-1214",
    0.4,
    protocol="openai_compatible",
    thinking_enabled=False,
)
_, _, body_off = _build_protocol_request(ark_off, msgs, max_tokens=256, temperature=0.2, stream=False)
assert body_off.get("thinking") == {"type": "disabled"}, body_off

ark_on = ProviderConfig(
    "https://ark.cn-beijing.volces.com/api/plan/v3",
    "ak-smoke",
    "deepseek-v4.1-flash-1214",
    0.4,
    protocol="openai_compatible",
    thinking_enabled=True,
)
_, _, body_on = _build_protocol_request(ark_on, msgs, max_tokens=256, temperature=0.2, stream=False)
assert "thinking" not in body_on, body_on

# 2. Speaking evaluator lossless normalization & strict audio claim enforcement
noisy = {
    "total": 100,
    "dimension_scores": {
        "semantic_accuracy": 29.6,
        "grammar": 24,
        "expression_flow": 19,
        "naturalness": 18,
        "context_fit": 12,
    },
    "corrected_translation": "Could I switch to a window seat?",
    "most_natural_version": "Could I switch to a window seat?",
    "alternative_versions": ["Can I get a window seat?"],
    "diagnoses": [
        {"original": "   ", "issue_type": "grammar", "problem_zh": "空项应丢弃"},
        {"original": "change", "issue_type": "vocabulary", "problem_zh": "换词更自然"},
        {"original": "flow", "issue_type": "fluency", "problem_zh": "可更简洁"},
    ],
    "overall_comment_zh": "意思清楚，措辞地道。",
    "retry_focus": "关注动词搭配。",
}
parsed = speaking_evaluator._parse_payload(json.dumps(noisy, ensure_ascii=False))
assert parsed.dimension_scores.semantic_accuracy == 30
assert parsed.dimension_scores.naturalness == 15
assert parsed.dimension_scores.context_fit == 10
assert len(parsed.diagnoses) == 2
assert parsed.diagnoses[0].issue_type == "word_choice"
assert parsed.diagnoses[1].issue_type == "other"

noisy["overall_comment_zh"] = "你的发音很好。"
try:
    speaking_evaluator._parse_payload(json.dumps(noisy, ensure_ascii=False))
except speaking_evaluator.SpeakingEvaluatorError:
    pass
else:
    raise RuntimeError("Expected audio claim rejection")

# 3. Audit schema, thinking override signature & no bare httpx.AsyncClient in run_day_ai_audit
req = DayAIAuditRequest(thinking_enabled=True)
assert req.thinking_enabled is True
sig = inspect.signature(content_audit.run_day_ai_audit)
assert "thinking_enabled" in sig.parameters
run_src = inspect.getsource(content_audit.run_day_ai_audit)
assert "httpx.AsyncClient(" not in run_src, "run_day_ai_audit must reuse pooled proxy-aware client"

print("SMOKE_OK v0.29.6")

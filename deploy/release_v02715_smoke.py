"""Isolated no-network smoke check for v0.27.15 AI providers, prompt model binding, and day-level AI audit."""

import asyncio
from datetime import date
import json
import os
import socket
from unittest.mock import patch

if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Release smoke requires DATABASE_URL=sqlite://")
os.environ.update(
    DEBUG="false",
    ADMIN_API_KEY="v02715-smoke-admin",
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
from sqlalchemy import create_engine, inspect
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import app.database as app_db
import app.main as app_main
import app.utils.conversation_schema as conv_schema
import app.utils.memory_schema as mem_schema
import app.utils.speaking_seed as spk_seed
from app.config import get_settings
from app.schemas.daily import ContentImport
from app.utils.content_audit import run_day_ai_audit
from app.utils.publication import stage_content

get_settings.cache_clear()
settings = get_settings()
if settings.APP_VERSION != "0.27.15":
    raise RuntimeError(f"Expected APP_VERSION=0.27.15, got {settings.APP_VERSION}")

smoke_engine = create_engine(
    "sqlite://",
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
)
smoke_sessions = sessionmaker(bind=smoke_engine, autoflush=False)

orig_db_engine, orig_db_sessions = app_db.engine, app_db.SessionLocal
orig_main_engine = app_main.engine
app_db.engine = smoke_engine
app_db.SessionLocal = smoke_sessions
app_main.engine = smoke_engine
conv_schema.engine = smoke_engine
mem_schema.engine = smoke_engine
spk_seed.engine = smoke_engine


def override_db():
    with smoke_sessions() as db:
        yield db


def _sample_day(target: date, difficulty: str, cefr: str, seed: str) -> dict:
    return {
        "date": target.isoformat(),
        "theme_zh": "餐厅点单与沟通",
        "theme_en": "Ordering at a Restaurant",
        "category": "life",
        "category_zh": "生活场景",
        "difficulty": difficulty,
        "cefr_level": cefr,
        "introduction": f"{difficulty} 餐厅点单常用表达。",
        "practice_tips": "结合上下文大声朗读。",
        "phrases": [
            {
                "phrase": f"table for {seed}{i}",
                "meaning": f"预订座位 {i}",
                "explanation": "餐厅沟通地道表达。",
                "examples": [{"en": f"Could we have a table for {seed}{i} please?", "cn": "请问能给我们安排一张桌子吗？"}],
                "source": "场景编写",
            }
            for i in range(10)
        ],
        "words": [
            {
                "word": f"appetizer_{seed}{i}",
                "phonetic": "/ˈæpɪtaɪzər/",
                "part_of_speech": "n.",
                "meaning": "开胃菜",
                "example": f"We ordered an appetizer_{seed}{i} to share.",
                "example_cn": "我们点了一份开胃菜一起分着吃。",
                "usage_note": "餐厅常见词",
                "context_meanings": [{"context": "西餐点单", "meaning": "正餐前的小份前菜"}],
            }
            for i in range(10)
        ],
    }


app_main.app.dependency_overrides[app_db.get_db] = override_db
ADMIN_HEADERS = {"X-API-Key": "v02715-smoke-admin"}
RAW_SECRET = "sk-smoke-secret-9999"

try:
    with TestClient(app_main.app) as client:
        resp = client.get("/api/v1/health")
        if resp.status_code != 200 or resp.json() != {"status": "ok", "version": "0.27.15"}:
            raise RuntimeError(f"Unexpected health response: {resp.status_code} {resp.text}")

        tables = set(inspect(smoke_engine).get_table_names())
        for required_table in ("ai_providers", "content_revision_audits"):
            if required_table not in tables:
                raise RuntimeError(f"Missing table {required_table}")

        create_resp = client.post(
            "/api/v1/admin/ai/providers",
            headers=ADMIN_HEADERS,
            json={
                "name": "Smoke Anthropic",
                "protocol": "anthropic",
                "base_url": "https://api.anthropic.com/v1/messages",
                "api_key": RAW_SECRET,
                "models": ["claude-sonnet-4-5", "claude-opus-4-1"],
                "default_model": "claude-sonnet-4-5",
                "is_default": True,
            },
        )
        if create_resp.status_code not in (200, 201):
            raise RuntimeError(f"Create provider failed: {create_resp.status_code} {create_resp.text}")
        if RAW_SECRET in create_resp.text:
            raise RuntimeError("Provider creation response leaked raw API key")
        provider_id = create_resp.json()["id"]

        list_resp = client.get("/api/v1/admin/ai/providers", headers=ADMIN_HEADERS)
        if list_resp.status_code != 200 or RAW_SECRET in list_resp.text:
            raise RuntimeError(f"List providers invalid: {list_resp.status_code} {list_resp.text}")
        listed = [item for item in list_resp.json()["items"] if item["id"] == provider_id]
        if len(listed) != 1 or not listed[0].get("api_key_set"):
            raise RuntimeError(f"Listed provider missing or api_key_set false: {listed}")

        bind_resp = client.put(
            "/api/v1/admin/ai/config",
            headers=ADMIN_HEADERS,
            json={
                "prompt_models": {
                    "prompt.content_audit": {
                        "provider_id": provider_id,
                        "model": "claude-opus-4-1",
                    }
                }
            },
        )
        if bind_resp.status_code != 200:
            raise RuntimeError(f"Bind prompt model failed: {bind_resp.status_code} {bind_resp.text}")

        cfg_resp = client.get("/api/v1/admin/ai/config", headers=ADMIN_HEADERS)
        if cfg_resp.status_code != 200:
            raise RuntimeError(f"GET /admin/ai/config failed: {cfg_resp.status_code} {cfg_resp.text}")
        cfg_data = cfg_resp.json()
        audit_prompt = next((p for p in cfg_data["prompts"] if p["key"] == "prompt.content_audit"), None)
        if (
            not audit_prompt
            or (audit_prompt.get("model_binding") or {}).get("provider_id") != provider_id
            or (audit_prompt.get("model_binding") or {}).get("model") != "claude-opus-4-1"
        ):
            raise RuntimeError(f"Unexpected prompt model binding in /admin/ai/config: {audit_prompt}")

        target = date(2099, 12, 26)
        with smoke_sessions() as db:
            rev_ids = []
            for diff, cefr, seed in (
                ("beginner", "A1-A2", "b"),
                ("intermediate", "B1-B2", "m"),
                ("advanced", "C1-C2", "h"),
            ):
                rev = stage_content(db, ContentImport.model_validate(_sample_day(target, diff, cefr, seed)))
                rev_ids.append(rev.id)

        preview_resp = client.get(
            f"/api/v1/admin/content/day/{target.isoformat()}/audit-preview",
            headers=ADMIN_HEADERS,
        )
        if preview_resp.status_code != 200:
            raise RuntimeError(f"audit-preview failed: {preview_resp.status_code} {preview_resp.text}")
        preview = preview_resp.json()
        if len(preview.get("tiers") or []) != 3:
            raise RuntimeError(f"Expected 3 tiers in preview, got {preview}")
        if (preview.get("resolved_provider") or {}).get("model") != "claude-opus-4-1":
            raise RuntimeError(f"Unexpected resolved_provider in preview: {preview.get('resolved_provider')}")

        async def fake_stream(cfg, messages, timeout=360.0, on_delta=None):
            user_data = json.loads(messages[1]["content"])
            return json.dumps({
                "run_id": user_data["run_id"],
                "auditor_model": cfg.model,
                "results": [
                    {
                        "revision_id": item["revision_id"],
                        "auditor_model": cfg.model,
                        "expected_payload_hash": item["payload_hash"],
                        "verdict": "pass",
                        "overall_score": 92,
                        "dimension_scores": {
                            "topic_relevance": 94,
                            "difficulty_fit": 91,
                            "authenticity": 92,
                            "quiz_readiness": 90,
                            "accuracy": 93,
                        },
                        "summary": "三档难度阶梯清晰，表达地道自然。",
                        "cross_tier_note": "初、中、高三档词汇与句式区分度良好。",
                        "phrase_reviews": [],
                        "word_reviews": [],
                    }
                    for item in user_data["items"]
                ],
            }, ensure_ascii=False)

        with smoke_sessions() as db:
            with patch("app.utils.content_audit.chat_completion_stream", new=fake_stream):
                audit_result = asyncio.run(run_day_ai_audit(db, target))
            if audit_result.get("audited_count") != 3 or audit_result.get("auditor_model") != "claude-opus-4-1":
                raise RuntimeError(f"Unexpected day audit result: {audit_result}")
        for rid in rev_ids:
            rev_detail = client.get(f"/api/v1/admin/content/revisions/{rid}", headers=ADMIN_HEADERS)
            if rev_detail.status_code != 200 or rev_detail.json().get("audit_status") != "pass":
                raise RuntimeError(f"Expected revision {rid} audit_status=pass, got {rev_detail.status_code} {rev_detail.text}")

        del_resp = client.delete(f"/api/v1/admin/ai/providers/{provider_id}", headers=ADMIN_HEADERS)
        if del_resp.status_code != 200:
            raise RuntimeError(f"Delete provider failed: {del_resp.status_code} {del_resp.text}")
        cfg_after = client.get("/api/v1/admin/ai/config", headers=ADMIN_HEADERS).json()
        if (cfg_after.get("prompt_models") or {}).get("prompt.content_audit"):
            raise RuntimeError(f"Prompt model binding was not cleared on provider delete: {cfg_after.get('prompt_models')}")
finally:
    app_main.app.dependency_overrides.clear()
    app_db.engine, app_db.SessionLocal = orig_db_engine, orig_db_sessions
    app_main.engine = orig_main_engine
    smoke_engine.dispose()

print(json.dumps({
    "status": "ok",
    "version": settings.APP_VERSION,
    "health": {"status": "ok", "version": "0.27.15"},
    "ai_providers_table_verified": True,
    "prompt_binding_verified": True,
    "day_audit_verified": True,
}, ensure_ascii=False))

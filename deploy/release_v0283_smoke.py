"""Isolated no-network smoke check for v0.28.3 parallel 3-tier AI audit and canonical active draft consolidation."""

import asyncio
from datetime import date, timedelta
import json
import os
import socket
from unittest.mock import patch

if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Release smoke requires DATABASE_URL=sqlite://")
os.environ.update(
    DEBUG="false",
    ADMIN_API_KEY="v0283-smoke-admin",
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

import app.database as app_db
import app.main as app_main
import app.utils.conversation_schema as conv_schema
import app.utils.memory_schema as mem_schema
import app.utils.speaking_seed as spk_seed
from app.config import get_settings
from app.models.content_revision import ContentRevision
from app.schemas.daily import ContentImport
from app.utils.content_audit import run_day_ai_audit
from app.utils.provider import _extract_sse_thinking_piece
from app.utils.publication import review_revision, stage_content

get_settings.cache_clear()
settings = get_settings()
if settings.APP_VERSION != "0.28.3":
    raise RuntimeError(f"Expected APP_VERSION=0.28.3, got {settings.APP_VERSION}")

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
ADMIN_HEADERS = {"X-API-Key": "v0283-smoke-admin"}

try:
    with TestClient(app_main.app) as client:
        resp = client.get("/api/v1/health")
        if resp.status_code != 200 or resp.json() != {"status": "ok", "version": "0.28.3"}:
            raise RuntimeError(f"Unexpected health response: {resp.status_code} {resp.text}")

        # Verify 4-protocol streaming thinking extractor
        thinking_checks = [
            ("openai_compatible", 'data: {"choices":[{"delta":{"reasoning_content":"think-oai"}}]}', "think-oai"),
            ("openai_responses", 'data: {"type":"response.reasoning_summary_text.delta","delta":"think-resp"}', "think-resp"),
            ("anthropic", 'data: {"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"think-ant"}}', "think-ant"),
            ("gemini", 'data: {"candidates":[{"content":{"parts":[{"text":"think-gem","thought":true}]}}]}', "think-gem"),
        ]
        for proto, line, expected in thinking_checks:
            if _extract_sse_thinking_piece(proto, line) != expected:
                raise RuntimeError(f"Thinking extractor failed for {proto}")

        # Configure provider for day audit
        p_resp = client.post(
            "/api/v1/admin/ai/providers",
            headers=ADMIN_HEADERS,
            json={
                "name": "Smoke Provider",
                "protocol": "anthropic",
                "base_url": "https://api.anthropic.com",
                "api_key": "sk-smoke-v0283-secret",
                "models": ["claude-sonnet-4-5"],
                "default_model": "claude-sonnet-4-5",
                "is_default": True,
            },
        )
        if p_resp.status_code != 200:
            raise RuntimeError(f"Create provider failed: {p_resp.status_code} {p_resp.text}")

        target = date(2099, 12, 28)
        with smoke_sessions() as db:
            rev_beg = stage_content(db, ContentImport.model_validate(_sample_day(target, "beginner", "A1-A2", "b")))
            rev_int = stage_content(db, ContentImport.model_validate(_sample_day(target, "intermediate", "B1-B2", "m")))
            rev_adv = stage_content(db, ContentImport.model_validate(_sample_day(target, "advanced", "C1-C2", "h")))
            rev_int.image_path = "smoke-int-cover.png"
            db.commit()
            review_revision(db, rev_int.id, "publish")
            rev_int_id = rev_int.id

        # Run concurrent 3-tier audit: approved intermediate receives revised -> reopened in-place (zero duplicate!)
        tier_seen = []

        async def fake_stream(cfg, messages, timeout=240.0, on_delta=None, on_thinking=None, client=None):
            user_data = json.loads(messages[1]["content"])
            if len(user_data["items"]) != 1:
                raise RuntimeError(f"Expected single-tier concurrent call, got {len(user_data['items'])}")
            item = user_data["items"][0]
            diff = item["difficulty"]
            tier_seen.append(diff)
            if on_thinking:
                on_thinking(f"thinking {diff}")
            if on_delta:
                on_delta("{}")
            if diff == "intermediate":
                entry = {
                    "revision_id": item["revision_id"],
                    "expected_payload_hash": item["payload_hash"],
                    "verdict": "revised",
                    "overall_score": 74,
                    "post_revision_score": 93,
                    "dimension_scores": {
                        "topic_relevance": 82,
                        "difficulty_fit": 70,
                        "authenticity": 76,
                        "quiz_readiness": 74,
                        "accuracy": 78,
                    },
                    "summary": "原位精修一条短语提升中级地道度。",
                    "cross_tier_note": "三档梯度合理。",
                    "phrase_reviews": [
                        {
                            "index": 0,
                            "original_text": "table for m0",
                            "action": "replace",
                            "score": 65,
                            "estimated_cefr": "A2",
                            "issues": ["difficulty_too_low"],
                            "comment": "偏模板化",
                            "replace_reason": "改为地道结账分摊短语",
                            "replacement": {
                                "phrase": "split the bill",
                                "meaning": "平摊账单",
                                "explanation": "朋友聚餐各自平分餐费。",
                                "examples": [
                                    {
                                        "en": "Shall we split the bill after dessert arrives?",
                                        "cn": "甜点上来后我们平摊账单吧？",
                                    }
                                ],
                                "source": "场景编写",
                            },
                        }
                    ],
                    "word_reviews": [],
                }
            else:
                entry = {
                    "revision_id": item["revision_id"],
                    "expected_payload_hash": item["payload_hash"],
                    "verdict": "pass",
                    "overall_score": 91,
                    "post_revision_score": 91,
                    "dimension_scores": {
                        "topic_relevance": 92,
                        "difficulty_fit": 90,
                        "authenticity": 91,
                        "quiz_readiness": 90,
                        "accuracy": 92,
                    },
                    "summary": "表达地道自然，直接通过。",
                    "cross_tier_note": "梯度清晰。",
                    "phrase_reviews": [],
                    "word_reviews": [],
                }
            return json.dumps({"run_id": user_data["run_id"], "auditor_model": cfg.model, "results": [entry]}, ensure_ascii=False)

        with smoke_sessions() as db:
            with patch("app.utils.content_audit.chat_completion_stream", new=fake_stream):
                audit_res = asyncio.run(run_day_ai_audit(db, target))
        if sorted(tier_seen) != ["advanced", "beginner", "intermediate"]:
            raise RuntimeError(f"Expected all 3 concurrent tiers, got {tier_seen}")
        if audit_res.get("audited_count") != 3 or audit_res.get("staged_draft_count") != 0:
            raise RuntimeError(f"Unexpected audit result: {audit_res}")

        active_resp = client.get("/api/v1/admin/content/revisions?status=active", headers=ADMIN_HEADERS)
        if active_resp.status_code != 200 or active_resp.json()["total"] != 3:
            raise RuntimeError(f"Expected 3 active revisions after audit, got {active_resp.status_code} {active_resp.text}")
        inter_item = next(x for x in active_resp.json()["items"] if x["difficulty"] == "intermediate")
        if inter_item["id"] != rev_int_id or inter_item["status"] != "pending":
            raise RuntimeError(f"Expected intermediate reopened in-place, got {inter_item}")
        if "smoke-int-cover.png" not in (inter_item.get("cover_image_url") or ""):
            raise RuntimeError(f"Cover lost on in-place reopen: {inter_item}")
        if len(inter_item.get("phrases_preview") or []) != 10 or len(inter_item.get("words_preview") or []) != 10:
            raise RuntimeError("Missing phrases_preview/words_preview on active list")

        # Re-approve reopened intermediate -> must succeed with 200 (no 409!)
        pub = client.post(f"/api/v1/admin/content/revisions/{rev_int_id}/publish", headers=ADMIN_HEADERS)
        if pub.status_code != 200:
            raise RuntimeError(f"Publish after in-place reopen failed: {pub.status_code} {pub.text}")

        # Seed a legacy duplicate active pending row alongside approved intermediate and verify auto-consolidation
        with smoke_sessions() as db:
            dup = stage_content(db, ContentImport.model_validate(_sample_day(target, "intermediate", "B1-B2", "z")))
            old_row = db.get(ContentRevision, rev_int_id)
            dup.created_at = old_row.reviewed_at + timedelta(minutes=2)
            db.commit()
            dup_id = dup.id

        after_dup = client.get("/api/v1/admin/content/revisions?status=active", headers=ADMIN_HEADERS).json()
        inter_after = [x for x in after_dup["items"] if x["difficulty"] == "intermediate"]
        if len(inter_after) != 1 or inter_after[0]["id"] != dup_id:
            raise RuntimeError(f"Active consolidation failed: {inter_after}")

    print(json.dumps({
        "status": "ok",
        "version": "0.28.3",
        "health": {"status": "ok", "version": "0.28.3"},
        "parallel_three_tier_audit_verified": True,
        "approved_inplace_reopen_verified": True,
        "active_consolidation_and_previews_verified": True,
        "thinking_extractors_verified": True,
    }))
finally:
    app_main.app.dependency_overrides.clear()
    app_db.engine, app_db.SessionLocal = orig_db_engine, orig_db_sessions
    app_main.engine = orig_main_engine
    smoke_engine.dispose()

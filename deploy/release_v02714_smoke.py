"""Isolated no-network smoke check for v0.27.14 admin content audit preview & version."""

from datetime import date
import json
import os
import socket

if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Release smoke requires DATABASE_URL=sqlite://")
os.environ.update(
    DEBUG="false",
    ADMIN_API_KEY="v02714-smoke-admin",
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
from app.schemas.daily import ContentImport
from app.utils.publication import stage_content

get_settings.cache_clear()
settings = get_settings()
if settings.APP_VERSION != "0.27.14":
    raise RuntimeError(f"Expected APP_VERSION=0.27.14, got {settings.APP_VERSION}")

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


app_main.app.dependency_overrides[app_db.get_db] = override_db
ADMIN_HEADERS = {"X-API-Key": "v02714-smoke-admin"}

try:
    with TestClient(app_main.app) as client:
        resp = client.get("/api/v1/health")
        if resp.status_code != 200 or resp.json() != {"status": "ok", "version": "0.27.14"}:
            raise RuntimeError(f"Unexpected health response: {resp.status_code} {resp.text}")

        target = date(2099, 12, 26)
        sample_day = {
            "date": target.isoformat(),
            "theme_zh": "机场安检",
            "theme_en": "Airport Security",
            "category": "travel",
            "category_zh": "旅行出行",
            "difficulty": "intermediate",
            "cefr_level": "B1-B2",
            "introduction": "今天学习机场安检常用表达。",
            "practice_tips": "结合场景练习。",
            "phrases": [
                {
                    "phrase": f"clear security q{i}",
                    "meaning": f"通过安检 {i}",
                    "explanation": "机场安检常用表达。",
                    "examples": [{"en": f"Please clear security q{i} before boarding.", "cn": "登机前请先通过安检。"}],
                    "source": "场景编写",
                }
                for i in range(10)
            ],
            "words": [
                {
                    "word": f"luggage_q{i}",
                    "phonetic": "/ˈlʌɡɪdʒ/",
                    "part_of_speech": "n.",
                    "meaning": "行李",
                    "example": f"Place your luggage_q{i} on the belt.",
                    "example_cn": "把你的行李放到传送带上。",
                    "usage_note": "不可数名词",
                    "context_meanings": [{"context": "机场安检", "meaning": "随身或托运行李"}],
                }
                for i in range(10)
            ],
        }
        with smoke_sessions() as db:
            rev = stage_content(db, ContentImport.model_validate(sample_day))
            rev_id = rev.id

        queue_resp = client.get("/api/v1/admin/content/revisions/audit-queue?limit=3", headers=ADMIN_HEADERS)
        payload_hash = queue_resp.json()["items"][0]["payload_hash"]

        audit_resp = client.post(
            f"/api/v1/admin/content/revisions/{rev_id}/audit",
            headers=ADMIN_HEADERS,
            json={
                "auditor_model": "gemini-4-neon-high",
                "expected_payload_hash": payload_hash,
                "verdict": "revised",
                "overall_score": 76,
                "post_revision_score": 93,
                "dimension_scores": {
                    "topic_relevance": 82,
                    "difficulty_fit": 70,
                    "authenticity": 76,
                    "quiz_readiness": 74,
                    "accuracy": 75,
                },
                "summary": "替换第1条短语。",
                "phrase_reviews": [
                    {
                        "index": 0,
                        "original_text": "clear security q0",
                        "action": "replace",
                        "score": 60,
                        "estimated_cefr": "A2",
                        "issues": ["template_like"],
                        "comment": "偏模板化",
                        "replace_reason": "替换为地道表达",
                        "replacement": {
                            "phrase": "declare at customs",
                            "meaning": "向海关申报",
                            "explanation": "入境申报携带物品的地道表达。",
                            "examples": [{"en": "Travelers must declare at customs when carrying gifts.", "cn": "旅客携带礼物时须向海关申报。"}],
                            "source": "场景编写",
                        },
                    }
                ],
                "word_reviews": [],
            },
        )
        if audit_resp.status_code != 200:
            raise RuntimeError(f"audit failed: {audit_resp.status_code} {audit_resp.text}")

        listed = client.get("/api/v1/admin/content/revisions?audit_state=revised", headers=ADMIN_HEADERS)
        preview = listed.json()["items"][0]["audit"]["replacements_preview"]
        if preview != [{"kind": "phrase", "index": 0, "before": "clear security q0", "after": "declare at customs"}]:
            raise RuntimeError(f"Unexpected replacements_preview: {preview}")
finally:
    app_main.app.dependency_overrides.clear()
    app_db.engine, app_db.SessionLocal = orig_db_engine, orig_db_sessions
    app_main.engine = orig_main_engine
    smoke_engine.dispose()

print(json.dumps({
    "status": "ok",
    "version": settings.APP_VERSION,
    "health": {"status": "ok", "version": "0.27.14"},
    "replacements_preview_verified": True,
}, ensure_ascii=False))

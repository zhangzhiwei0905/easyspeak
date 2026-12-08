"""Isolated no-network smoke check for v0.28.6 admin daily review selector and focus modal release."""

from datetime import date
import json
import os
import socket

if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Release smoke requires DATABASE_URL=sqlite://")
os.environ.update(
    DEBUG="false",
    ADMIN_API_KEY="v0286-smoke-admin",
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
if settings.APP_VERSION != "0.28.6":
    raise RuntimeError(f"Expected APP_VERSION=0.28.6, got {settings.APP_VERSION}")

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
ADMIN_HEADERS = {"X-API-Key": "v0286-smoke-admin"}


def _sample_day(target: date) -> dict:
    return {
        "date": target.isoformat(),
        "theme_zh": "机场安检",
        "theme_en": "Airport Security",
        "category": "travel",
        "category_zh": "旅行出行",
        "difficulty": "intermediate",
        "cefr_level": "B1-B2",
        "introduction": "围绕机场安检和海关申报练习核心口语表达。",
        "practice_tips": "结合登机安检对话节奏跟读。",
        "phrases": [
            {
                "phrase": f"declare at customs {i}",
                "meaning": f"向海关申报 {i}",
                "explanation": "机场出入境常用表达。",
                "examples": [{"en": f"Please declare at customs {i} if needed.", "cn": "如有需要请向海关申报。"}],
                "source": "场景编写",
            }
            for i in range(10)
        ],
        "words": [
            {
                "word": f"luggage_{i}",
                "phonetic": "/ˈlʌɡɪdʒ/",
                "part_of_speech": "n.",
                "meaning": "行李",
                "example": f"Place your luggage_{i} on the belt.",
                "example_cn": "请将行李放到传送带上。",
                "usage_note": "不可数名词",
                "context_meanings": [{"context": "机场值机", "meaning": "随身与托运行李"}],
            }
            for i in range(10)
        ],
    }


try:
    with TestClient(app_main.app) as client:
        resp = client.get("/api/v1/health")
        if resp.status_code != 200 or resp.json() != {"status": "ok", "version": "0.28.6"}:
            raise RuntimeError(f"Unexpected health response: {resp.status_code} {resp.text}")

        d1 = date(2099, 12, 27)
        with smoke_sessions() as db:
            stage_content(db, ContentImport.model_validate(_sample_day(d1)))

        listed = client.get(
            "/api/v1/admin/content/revisions?page=1&limit=60&status=active",
            headers=ADMIN_HEADERS,
        )
        if listed.status_code != 200:
            raise RuntimeError(f"List revisions failed: {listed.status_code} {listed.text}")
        items = listed.json().get("items") or []
        if len(items) != 1:
            raise RuntimeError(f"Expected 1 staged revision, got {len(items)}")
        first = items[0]
        if not first.get("introduction") or len(first.get("phrases_preview") or []) != 10 or len(first.get("words_preview") or []) != 10:
            raise RuntimeError(f"Revision list item missing focus preview fields: {first}")

        detail = client.get(
            f"/api/v1/admin/content/revisions/{first['id']}",
            headers=ADMIN_HEADERS,
        )
        if detail.status_code != 200:
            raise RuntimeError(f"Detail revision failed: {detail.status_code} {detail.text}")
        content = detail.json().get("content") or {}
        if len(content.get("phrases") or []) != 10 or len(content.get("words") or []) != 10:
            raise RuntimeError(f"Revision detail missing full content payload: {content}")
finally:
    app_main.app.dependency_overrides.clear()
    app_db.engine, app_db.SessionLocal = orig_db_engine, orig_db_sessions
    app_main.engine = orig_main_engine
    smoke_engine.dispose()

print(json.dumps({
    "status": "ok",
    "version": settings.APP_VERSION,
    "health": {"status": "ok", "version": "0.28.6"},
    "revision_list_preview_verified": True,
    "revision_detail_payload_verified": True,
}, ensure_ascii=False))

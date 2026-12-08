"""Isolated no-network smoke check for v0.28.5 audit target_date filter and UK/US IPA prompt rules."""

from datetime import date
import json
import os
import socket

if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Release smoke requires DATABASE_URL=sqlite://")
os.environ.update(
    DEBUG="false",
    ADMIN_API_KEY="v0285-smoke-admin",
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
from app.utils.content_gen import DEFAULT_DAILY_PROMPT
from app.utils.publication import stage_content

get_settings.cache_clear()
settings = get_settings()
if settings.APP_VERSION != "0.28.5":
    raise RuntimeError(f"Expected APP_VERSION=0.28.5, got {settings.APP_VERSION}")

if "英式或美式均可" not in DEFAULT_DAILY_PROMPT:
    raise RuntimeError("DEFAULT_DAILY_PROMPT missing UK/US IPA allowance")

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
ADMIN_HEADERS = {"X-API-Key": "v0285-smoke-admin"}


def _sample_day(target: date, seed: str) -> dict:
    return {
        "date": target.isoformat(),
        "theme_zh": "健身房安全",
        "theme_en": "Gym Safety",
        "category": "health",
        "category_zh": "医疗健康",
        "difficulty": "intermediate",
        "cefr_level": "B1-B2",
        "introduction": "今天练习健身房安全表达。",
        "practice_tips": "结合动作场景练习。",
        "phrases": [
            {
                "phrase": f"check your form {seed}{i}",
                "meaning": f"检查姿势 {i}",
                "explanation": "训练安全常用表达。",
                "examples": [{"en": f"Please check your form {seed}{i} before lifting.", "cn": "举重前请检查姿势。"}],
                "source": "场景编写",
            }
            for i in range(10)
        ],
        "words": [
            {
                "word": f"posture_{seed}{i}",
                "phonetic": "/ˈpɒstʃə(r)/",
                "part_of_speech": "n.",
                "meaning": "姿势",
                "example": f"Keep good posture_{seed}{i} when squatting.",
                "example_cn": "深蹲时保持良好姿势。",
                "usage_note": "常见搭配 good posture",
                "context_meanings": [{"context": "力量训练", "meaning": "身体姿势"}],
            }
            for i in range(10)
        ],
    }


try:
    with TestClient(app_main.app) as client:
        resp = client.get("/api/v1/health")
        if resp.status_code != 200 or resp.json() != {"status": "ok", "version": "0.28.5"}:
            raise RuntimeError(f"Unexpected health response: {resp.status_code} {resp.text}")

        d1 = date(2099, 12, 25)
        d2 = date(2099, 12, 26)
        with smoke_sessions() as db:
            stage_content(db, ContentImport.model_validate(_sample_day(d1, "a")))
            stage_content(db, ContentImport.model_validate(_sample_day(d2, "b")))

        q1 = client.get(
            f"/api/v1/admin/content/revisions/audit-queue?limit=3&target_date={d1.isoformat()}",
            headers=ADMIN_HEADERS,
        )
        if q1.status_code != 200:
            raise RuntimeError(f"audit-queue target_date=d1 failed: {q1.status_code} {q1.text}")
        body1 = q1.json()
        if [i["date"] for i in body1["items"]] != [d1.isoformat()]:
            raise RuntimeError(f"Unexpected items for d1: {body1['items']}")
        if "美式 IPA 与英式 IPA 均可接受" not in body1["audit_prompt"]:
            raise RuntimeError("audit_prompt missing UK/US IPA allowance")

        q2 = client.get(
            f"/api/v1/admin/content/revisions/audit-queue?limit=3&target_date={d2.isoformat()}",
            headers=ADMIN_HEADERS,
        )
        if q2.status_code != 200 or [i["date"] for i in q2.json()["items"]] != [d2.isoformat()]:
            raise RuntimeError(f"Unexpected items for d2: {q2.status_code} {q2.text}")

        q_empty = client.get(
            "/api/v1/admin/content/revisions/audit-queue?limit=3&target_date=2099-12-28",
            headers=ADMIN_HEADERS,
        )
        if q_empty.status_code != 200 or q_empty.json()["items"] != []:
            raise RuntimeError(f"Unexpected items for empty target_date: {q_empty.status_code} {q_empty.text}")
finally:
    app_main.app.dependency_overrides.clear()
    app_db.engine, app_db.SessionLocal = orig_db_engine, orig_db_sessions
    app_main.engine = orig_main_engine
    smoke_engine.dispose()

print(json.dumps({
    "status": "ok",
    "version": settings.APP_VERSION,
    "health": {"status": "ok", "version": "0.28.5"},
    "target_date_filter_verified": True,
    "ipa_prompt_relaxed_verified": True,
}, ensure_ascii=False))

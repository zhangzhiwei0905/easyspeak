"""Isolated no-network smoke check for v0.27.10 health endpoint and content_gen idle-tx rollback."""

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
    ADMIN_API_KEY="v02710-smoke-admin",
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
from app.utils import content_gen

get_settings.cache_clear()
settings = get_settings()
if settings.APP_VERSION != "0.27.10":
    raise RuntimeError(f"Expected APP_VERSION=0.27.10, got {settings.APP_VERSION}")

with TestClient(app_main.app) as health_client:
    resp = health_client.get("/api/v1/health")
    if resp.status_code != 200:
        raise RuntimeError(f"Health endpoint failed: {resp.status_code} {resp.text}")
    health_payload = resp.json()
    if health_payload != {"status": "ok", "version": "0.27.10"}:
        raise RuntimeError(f"Unexpected health payload: {health_payload}")

engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
sessions = sessionmaker(bind=engine, autoflush=False)
Base.metadata.create_all(engine)

target = date.today() + timedelta(days=30)
sample_payload = {
    "date": target.isoformat(),
    "theme_zh": "日常问候",
    "theme_en": "Daily Greetings",
    "category": "life",
    "category_zh": "生活场景",
    "introduction": "intro",
    "practice_tips": "tips",
    "phrases": [
        {
            "phrase": f"smoke phrase {i}",
            "meaning": "例句释义",
            "explanation": "解析",
            "examples": [{"en": f"Try smoke phrase {i} today.", "cn": "今天试试这个表达。"}],
            "source": "场景编写",
        }
        for i in range(10)
    ],
    "words": [
        {
            "word": f"smokeword{i}",
            "phonetic": "/sməʊk/",
            "part_of_speech": "n.",
            "meaning": "词义",
            "example": "This is a smoke test sentence.",
            "example_cn": "这是一句冒烟测试例句。",
        }
        for i in range(10)
    ],
}

rollback_seen = []
with sessions() as db:
    orig_rollback = db.rollback
    calls = {"n": 0}

    def spy_rollback():
        calls["n"] += 1
        return orig_rollback()

    db.rollback = spy_rollback

    async def fake_chat(cfg, messages, on_progress=None):
        rollback_seen.append(calls["n"])
        return json.dumps(sample_payload, ensure_ascii=False)

    with patch.object(content_gen, "_chat", new=fake_chat):
        day = asyncio.run(content_gen.generate_day_content(db, target, difficulty="beginner"))

if not rollback_seen or rollback_seen[0] < 1:
    raise RuntimeError(f"Expected db.rollback() before LLM call, got {rollback_seen}")
if day["difficulty"] != "beginner" or len(day["phrases"]) != 10:
    raise RuntimeError(f"Unexpected day result: {day}")

print(json.dumps({
    "status": "ok",
    "version": settings.APP_VERSION,
    "health": health_payload,
    "idle_tx_rollback_verified": True,
}, ensure_ascii=False))

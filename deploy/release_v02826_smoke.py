"""Isolated no-network smoke check for v0.28.26 admin theme replacement release."""

from datetime import date, datetime, timezone
import json
import os
from pathlib import Path
import socket
import sys

if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Release smoke requires DATABASE_URL=sqlite://")
os.environ.update(
    DEBUG="false",
    ADMIN_API_KEY="v02826-smoke-admin",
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

from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import app.database as app_db
import app.main as app_main
import app.utils.content_gen as content_gen
import app.utils.conversation_recap as conv_recap
import app.utils.conversation_schema as conv_schema
import app.utils.gemini_relay as gemini_relay
import app.utils.memory_schema as mem_schema
import app.utils.qwen_relay as qwen_relay
import app.utils.speaking_seed as spk_seed
from app.config import get_settings
from app.models.content_revision import ContentRevision
from app.models.daily import DailyContent
from app.models.phrase import Phrase
from app.models.user import User, UserProgress
from app.models.word import Word
from app.utils import gen_jobs
from app.utils.provider import set_setting

get_settings.cache_clear()
settings = get_settings()
if settings.APP_VERSION != "0.28.26":
    raise RuntimeError(f"Expected APP_VERSION=0.28.26, got {settings.APP_VERSION}")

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

target_day = date(2026, 12, 20)
admin_headers = {"X-API-Key": "v02826-smoke-admin"}

with TestClient(app_main.app) as client:
    health = client.get("/api/v1/health")
    if health.status_code != 200 or health.json() != {"status": "ok", "version": "0.28.26"}:
        raise RuntimeError(f"Unexpected health: {health.status_code} {health.text}")

    with smoke_sessions() as db:
        db.add(User(openid="v02826-smoke"))
        set_setting(db, "ai.api_key", "sk-smoke-dummy")
        set_setting(db, "ai.model", "smoke-model")

        dc = DailyContent(
            id=1,
            date=target_day,
            difficulty="intermediate",
            cefr_level="B1-B2",
            theme_zh="机场值机",
            theme_en="Airport Check-in",
            category="travel",
            category_zh="旅行出行",
            introduction="Airport intro",
            status="hidden",
        )
        db.add(dc)
        db.flush()
        db.add(Phrase(
            id=1,
            content_id=dc.id,
            phrase="check in early",
            meaning="提前值机",
            explanation="提前办理登机",
            example_1="Let us check in early.",
            example_1_cn="我们早点办理值机吧。",
            sort_order=0,
        ))
        db.add(Word(
            id=1,
            content_id=dc.id,
            word="boarding",
            phonetic="/ˈbɔːrdɪŋ/",
            part_of_speech="n.",
            meaning="登机",
            example="Boarding starts at gate 4.",
            example_cn="4号登机口开始登机。",
            sort_order=0,
        ))
        db.add(ContentRevision(
            id="rev-v02826-smoke",
            target_date=target_day,
            difficulty="intermediate",
            cefr_level="B1-B2",
            payload_json=json.dumps({
                "date": target_day.isoformat(),
                "difficulty": "intermediate",
                "cefr_level": "B1-B2",
                "theme_zh": "机场值机",
                "theme_en": "Airport Check-in",
                "category": "travel",
                "category_zh": "旅行出行",
                "introduction": "Airport intro",
                "practice_tips": "Practice daily",
                "phrases": [],
                "words": [],
            }, ensure_ascii=False),
            base_hash="smoke-hash",
            status="pending",
            created_at=datetime(2026, 12, 17, 2, 0, tzinfo=timezone.utc),
        ))
        db.commit()

        prompt, meta = content_gen.build_prompt(
            db,
            target_day,
            force_new_theme=True,
            override_category="travel",
            extra_excluded_themes=[("travel", "机场值机", "Airport Check-in")],
        )
        if not meta.get("dynamic_theme") or "机场值机" not in prompt:
            raise RuntimeError(f"Expected dynamic_theme exclusion in prompt: meta={meta}")

    preview_ok = client.get(
        f"/api/v1/admin/content/day/{target_day.isoformat()}/replace-theme-preview",
        headers=admin_headers,
    )
    if preview_ok.status_code != 200:
        raise RuntimeError(f"Unexpected replace-theme-preview status: {preview_ok.status_code} {preview_ok.text}")
    preview_json = preview_ok.json()
    if (
        not preview_json.get("can_replace")
        or preview_json.get("theme_zh") != "机场值机"
        or len(preview_json.get("categories") or []) != 10
    ):
        raise RuntimeError(f"Unexpected replace-theme-preview payload: {preview_json}")

    bad_custom = client.post(
        f"/api/v1/admin/content/day/{target_day.isoformat()}/replace-theme",
        headers=admin_headers,
        json={"mode": "custom", "category": "life", "theme_zh": "短"},
    )
    if bad_custom.status_code != 422:
        raise RuntimeError(f"Expected 422 on invalid custom theme_zh, got {bad_custom.status_code} {bad_custom.text}")

    with smoke_sessions() as db:
        db.add(UserProgress(openid="v02826-smoke", phrase_id=1, mastery=1))
        db.commit()

    preview_blocked = client.get(
        f"/api/v1/admin/content/day/{target_day.isoformat()}/replace-theme-preview",
        headers=admin_headers,
    )
    if preview_blocked.status_code != 200:
        raise RuntimeError(f"Unexpected blocked preview status: {preview_blocked.status_code} {preview_blocked.text}")
    blocked_json = preview_blocked.json()
    if blocked_json.get("can_replace") is not False or not blocked_json.get("blocked_reason"):
        raise RuntimeError(f"Expected can_replace=False with blocked_reason: {blocked_json}")

    post_blocked = client.post(
        f"/api/v1/admin/content/day/{target_day.isoformat()}/replace-theme",
        headers=admin_headers,
        json={"mode": "auto"},
    )
    if post_blocked.status_code != 409:
        raise RuntimeError(f"Expected 409 when learner records exist, got {post_blocked.status_code} {post_blocked.text}")

print(
    json.dumps(
        {
            "status": "ok",
            "version": "0.28.26",
            "health": health.json(),
            "replace_preview_ok": True,
            "learner_guard_409_ok": True,
            "prompt_exclusion_ok": True,
            "production_database_touched": False,
        }
    )
)

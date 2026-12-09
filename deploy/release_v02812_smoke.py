"""Isolated no-network smoke check for v0.28.12 admin users analytics and pagination."""

from datetime import datetime, timedelta, timezone
import json
import os
import socket
from zoneinfo import ZoneInfo

if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Release smoke requires DATABASE_URL=sqlite://")
os.environ.update(
    DEBUG="false",
    ADMIN_API_KEY="v02812-smoke-admin",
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
import app.utils.user_exceptions as user_exc_utils
from app.config import get_settings
from app.models.learn_session import LearnSession
from app.models.memory import MemoryPolicy
from app.models.quota import ConversationSession, UserQuota
from app.models.user import User

get_settings.cache_clear()
settings = get_settings()
if settings.APP_VERSION != "0.28.12":
    raise RuntimeError(f"Expected APP_VERSION=0.28.12, got {settings.APP_VERSION}")

smoke_engine = create_engine(
    "sqlite://",
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
)
smoke_sessions = sessionmaker(bind=smoke_engine, expire_on_commit=False, autoflush=False)

orig_db_engine, orig_db_sessions = app_db.engine, app_db.SessionLocal
orig_main_engine = app_main.engine
orig_exc_sessions = user_exc_utils.SessionLocal
app_db.engine = smoke_engine
app_db.SessionLocal = smoke_sessions
app_main.engine = smoke_engine
conv_schema.engine = smoke_engine
mem_schema.engine = smoke_engine
spk_seed.engine = smoke_engine
user_exc_utils.SessionLocal = smoke_sessions

SHANGHAI_TZ = ZoneInfo("Asia/Shanghai")
now_sh = datetime.now(SHANGHAI_TZ)
today_utc_naive = now_sh.astimezone(timezone.utc).replace(tzinfo=None)
d1_ago_utc_naive = (now_sh - timedelta(days=1)).astimezone(timezone.utc).replace(tzinfo=None)


def override_db():
    with smoke_sessions() as db:
        yield db


app_main.app.dependency_overrides[app_db.get_db] = override_db
ADMIN_HEADERS = {"X-API-Key": "v02812-smoke-admin"}

try:
    with TestClient(app_main.app) as client:
        resp = client.get("/api/v1/health")
        if resp.status_code != 200 or resp.json() != {"status": "ok", "version": "0.28.12"}:
            raise RuntimeError(f"Unexpected health response: {resp.status_code} {resp.text}")

        with smoke_sessions() as db:
            db.add(MemoryPolicy(id=1, mode="disabled"))
            db.add_all([
                User(
                    openid="smoke-web",
                    nickname="WebUser",
                    register_platform="web",
                    last_study_platform="web",
                    study_platforms='["web"]',
                    difficulty_preference="intermediate",
                    created_at=d1_ago_utc_naive,
                ),
                User(
                    openid="smoke-ios",
                    nickname="IosUser",
                    register_platform="ios",
                    last_study_platform="ios",
                    study_platforms='["ios"]',
                    difficulty_preference="beginner",
                    created_at=d1_ago_utc_naive,
                ),
                User(
                    openid="smoke-and",
                    nickname="AndUser",
                    register_platform="android",
                    last_study_platform="android",
                    study_platforms='["android"]',
                    difficulty_preference="advanced",
                    created_at=today_utc_naive,
                ),
                UserQuota(openid="smoke-web", balance_seconds=600, consumed_seconds=180, gifted_seconds=900),
                UserQuota(openid="smoke-ios", balance_seconds=0, consumed_seconds=60, gifted_seconds=900),
                ConversationSession(
                    session_id="smoke-conv-1",
                    openid="smoke-web",
                    provider="elevenlabs",
                    status="settled",
                    started_at=today_utc_naive,
                ),
                LearnSession(
                    openid="smoke-web",
                    learn_type="phrase",
                    total_items=10,
                    duration_seconds=240,
                    created_at=today_utc_naive,
                ),
                LearnSession(
                    openid="smoke-ios",
                    learn_type="phrase",
                    total_items=4,
                    duration_seconds=120,
                    created_at=today_utc_naive,
                ),
            ])
            db.commit()

        analytics = client.get("/api/v1/admin/users/analytics", params={"days": 7}, headers=ADMIN_HEADERS)
        if analytics.status_code != 200:
            raise RuntimeError(f"admin/users/analytics failed: {analytics.status_code} {analytics.text}")
        a_json = analytics.json()
        if a_json.get("total") != 3:
            raise RuntimeError(f"Expected analytics total=3, got {a_json.get('total')}")
        if len((a_json.get("dashboard") or {}).get("daily_trend", [])) != 7:
            raise RuntimeError("Expected 7 daily_trend points")
        for key in ("retention_cohorts", "activity_breakdown", "streak_breakdown", "version_health", "quota_buckets"):
            if key not in a_json or not a_json[key]:
                raise RuntimeError(f"Missing or empty analytics field: {key}")

        paged = client.get(
            "/api/v1/admin/users",
            params={"page": 1, "page_size": 2, "sort_by": "learned_items", "sort_dir": "desc"},
            headers=ADMIN_HEADERS,
        )
        if paged.status_code != 200:
            raise RuntimeError(f"admin/users paged failed: {paged.status_code} {paged.text}")
        p_json = paged.json()
        if (
            p_json.get("filtered_total") != 3
            or p_json.get("page") != 1
            or p_json.get("page_size") != 2
            or p_json.get("pages") != 2
            or len(p_json.get("items", [])) != 2
        ):
            raise RuntimeError(f"Unexpected paged metadata: {p_json}")
        if p_json["items"][0]["learned_items"] < p_json["items"][1]["learned_items"]:
            raise RuntimeError("Expected descending learned_items order")

        filtered = client.get(
            "/api/v1/admin/users",
            params={"platform": "web", "has_conversation": "yes"},
            headers=ADMIN_HEADERS,
        )
        if filtered.status_code != 200:
            raise RuntimeError(f"admin/users filtered failed: {filtered.status_code} {filtered.text}")
        f_items = filtered.json().get("items", [])
        if [item["user_id"] for item in f_items] != ["smoke-web"]:
            raise RuntimeError(f"Expected only smoke-web, got {[i.get('user_id') for i in f_items]}")

        legacy = client.get("/api/v1/admin/users", headers=ADMIN_HEADERS)
        if legacy.status_code != 200 or legacy.json().get("total") != 3 or len(legacy.json().get("items", [])) != 3:
            raise RuntimeError(f"admin/users legacy compatibility failed: {legacy.status_code} {legacy.text}")

        funnel = client.get("/api/v1/admin/funnel/summary", params={"days": 7}, headers=ADMIN_HEADERS)
        if funnel.status_code != 200:
            raise RuntimeError(f"admin/funnel/summary failed: {funnel.status_code} {funnel.text}")
finally:
    app_main.app.dependency_overrides.clear()
    app_db.engine, app_db.SessionLocal = orig_db_engine, orig_db_sessions
    app_main.engine = orig_main_engine
    user_exc_utils.SessionLocal = orig_exc_sessions
    smoke_engine.dispose()

print(json.dumps({
    "status": "ok",
    "version": settings.APP_VERSION,
    "health": {"status": "ok", "version": "0.28.12"},
    "analytics_verified": True,
    "users_pagination_verified": True,
    "funnel_summary_verified": True,
}, ensure_ascii=False))

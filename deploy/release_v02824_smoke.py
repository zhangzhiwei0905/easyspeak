"""Isolated no-network smoke check for v0.28.24 simplified Settings release."""

import json
import os
from pathlib import Path
import socket
import sys

if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Release smoke requires DATABASE_URL=sqlite://")
os.environ.update(
    DEBUG="false",
    ADMIN_API_KEY="v02824-smoke-admin",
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
import app.utils.conversation_recap as conv_recap
import app.utils.conversation_schema as conv_schema
import app.utils.gemini_relay as gemini_relay
import app.utils.memory_schema as mem_schema
import app.utils.qwen_relay as qwen_relay
import app.utils.speaking_seed as spk_seed
from app.config import get_settings
from app.models.user import User
from app.routers.auth import create_token
from app.utils import gen_jobs

get_settings.cache_clear()
settings = get_settings()
if settings.APP_VERSION != "0.28.24":
    raise RuntimeError(f"Expected APP_VERSION=0.28.24, got {settings.APP_VERSION}")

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
    if health.status_code != 200 or health.json() != {"status": "ok", "version": "0.28.24"}:
        raise RuntimeError(f"Unexpected health: {health.status_code} {health.text}")

    with smoke_sessions() as db:
        db.add(User(openid="v02824-smoke"))
        db.commit()

    headers = {"Authorization": f"Bearer {create_token('v02824-smoke')}"}

    rem_get = client.get("/api/v1/user/reminder-settings", headers=headers)
    if rem_get.status_code != 200:
        raise RuntimeError(f"Unexpected GET reminder-settings: {rem_get.status_code} {rem_get.text}")

    rem_put = client.put(
        "/api/v1/user/reminder-settings",
        headers=headers,
        json={
            "reminder_enabled": True,
            "morning_reminder_enabled": True,
            "reminder_time": "09:00",
            "evening_nudge_enabled": True,
            "evening_nudge_time": "20:30",
            "ai_practice_reminder_enabled": False,
            "mark_guide_completed": True,
        },
    )
    if rem_put.status_code != 200 or not rem_put.json().get("reminder_enabled"):
        raise RuntimeError(f"Unexpected PUT reminder-settings: {rem_put.status_code} {rem_put.text}")

    prefs_get = client.get("/api/v1/conversation/preferences", headers=headers)
    if prefs_get.status_code != 200 or "correction_mode" not in prefs_get.json():
        raise RuntimeError(f"Unexpected GET conversation preferences: {prefs_get.status_code} {prefs_get.text}")

print(
    json.dumps(
        {
            "status": "ok",
            "version": "0.28.24",
            "health": health.json(),
            "reminder_settings_ok": True,
            "conversation_preferences_ok": True,
            "production_database_touched": False,
        }
    )
)

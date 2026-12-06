"""Isolated no-network smoke check for v0.27.12 platform tracking & AI conversation duration."""

import json
import os
import socket
from types import SimpleNamespace

if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Release smoke requires DATABASE_URL=sqlite://")
os.environ.update(
    DEBUG="false",
    ADMIN_API_KEY="v02712-smoke-admin",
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
from app.models.quota import ConversationSession, UserQuota
from app.models.user import User
from app.utils.client_platform import detect_client_platform

get_settings.cache_clear()
settings = get_settings()
if settings.APP_VERSION != "0.27.12":
    raise RuntimeError(f"Expected APP_VERSION=0.27.12, got {settings.APP_VERSION}")

req_ios = SimpleNamespace(headers={"origin": "capacitor://localhost"})
req_hdr = SimpleNamespace(headers={"x-client-platform": "android", "origin": "capacitor://localhost"})
if detect_client_platform(req_ios) != "ios" or detect_client_platform(req_hdr) != "android":
    raise RuntimeError("Unexpected client_platform detection")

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
try:
    with TestClient(app_main.app) as client:
        resp = client.get("/api/v1/health")
        if resp.status_code != 200 or resp.json() != {"status": "ok", "version": "0.27.12"}:
            raise RuntimeError(f"Unexpected health response: {resp.status_code} {resp.text}")

        cols = {col["name"] for col in inspect(smoke_engine).get_columns("users")}
        for needed in ("register_platform", "last_study_platform", "study_platforms"):
            if needed not in cols:
                raise RuntimeError(f"Missing column on users: {needed}")

        with smoke_sessions() as db:
            db.add(User(openid="web_owner"))
            db.add(User(
                openid="sms:13800001234",
                register_platform="ios",
                last_study_platform="web",
                study_platforms='["web", "ios"]',
            ))
            db.flush()
            db.add(UserQuota(openid="sms:13800001234", balance_seconds=600, gifted_seconds=900, consumed_seconds=300))
            db.add(ConversationSession(openid="sms:13800001234", session_id="smoke-cs-1", status="settled", accounted_seconds=300))
            db.commit()

        app_main._ensure_user_email_and_preference_columns()

        users_resp = client.get("/api/v1/admin/users", headers={"X-API-Key": "v02712-smoke-admin"})
        if users_resp.status_code != 200:
            raise RuntimeError(f"/admin/users failed: {users_resp.status_code} {users_resp.text}")
        body = users_resp.json()
        by_id = {item["user_id"]: item for item in body["items"]}
        if by_id["web_owner"]["register_platform"] != "web":
            raise RuntimeError(f"Expected web_owner backfilled to web: {by_id['web_owner']}")
        if by_id["sms:13800001234"]["conversation_seconds"] != 300 or by_id["sms:13800001234"]["study_platforms"] != ["web", "ios"]:
            raise RuntimeError(f"Unexpected aggregated user item: {by_id['sms:13800001234']}")
        dash = body["dashboard"]
        if dash["total_conversation_seconds"] != 300 or dash["conversation_users"] != 1:
            raise RuntimeError(f"Unexpected dashboard stats: {dash}")
finally:
    app_main.app.dependency_overrides.clear()
    app_db.engine, app_db.SessionLocal = orig_db_engine, orig_db_sessions
    app_main.engine = orig_main_engine
    smoke_engine.dispose()

print(json.dumps({
    "status": "ok",
    "version": settings.APP_VERSION,
    "health": {"status": "ok", "version": "0.27.12"},
    "platform_columns_verified": True,
    "conversation_duration_verified": True,
}, ensure_ascii=False))

"""Isolated no-network smoke check for v0.28.13 APNs direct push and admin feedback reply push."""

from datetime import date, datetime, timedelta
import json
import os
import socket
from unittest.mock import patch
from zoneinfo import ZoneInfo

if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Release smoke requires DATABASE_URL=sqlite://")
os.environ.update(
    DEBUG="false",
    ADMIN_API_KEY="v02813-smoke-admin",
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

import h2  # noqa: F401
import httpx
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, inspect
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import app.database as app_db
import app.main as app_main
import app.routers.auth as app_auth
import app.utils.conversation_schema as conv_schema
import app.utils.memory_schema as mem_schema
import app.utils.push_notifications as push_utils
import app.utils.speaking_seed as spk_seed
import app.utils.user_exceptions as user_exc_utils
from app.config import get_settings
from app.models.checkin import LearningCheckIn
from app.models.daily import DailyContent
from app.models.user import User, UserNotificationLog, UserPushToken
from app.utils.apns import ApnsSendResult, build_apns_jwt, clear_jwt_cache

get_settings.cache_clear()
clear_jwt_cache()
settings = get_settings()
if settings.APP_VERSION != "0.28.13":
    raise RuntimeError(f"Expected APP_VERSION=0.28.13, got {settings.APP_VERSION}")

with httpx.Client(http2=True, timeout=1.0) as client_http2:
    if client_http2 is None:
        raise RuntimeError("Failed to instantiate HTTP/2 httpx Client")

priv_key = ec.generate_private_key(ec.SECP256R1())
ephemeral_pem = priv_key.private_bytes(
    encoding=serialization.Encoding.PEM,
    format=serialization.PrivateFormat.PKCS8,
    encryption_algorithm=serialization.NoEncryption(),
).decode("utf-8")

jwt_token = build_apns_jwt("KEYSMK123", "TEAMSMK12", ephemeral_pem, now=1765330000)
if len(jwt_token.split(".")) != 3:
    raise RuntimeError("Unexpected APNs JWT structure")

smoke_engine = create_engine(
    "sqlite://",
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
)
smoke_sessions = sessionmaker(bind=smoke_engine, expire_on_commit=False, autoflush=False)

orig_db_engine, orig_db_sessions = app_db.engine, app_db.SessionLocal
orig_main_engine = app_main.engine
orig_exc_sessions = user_exc_utils.SessionLocal
orig_push_sessions = push_utils.SessionLocal

app_db.engine = smoke_engine
app_db.SessionLocal = smoke_sessions
app_main.engine = smoke_engine
conv_schema.engine = smoke_engine
mem_schema.engine = smoke_engine
spk_seed.engine = smoke_engine
user_exc_utils.SessionLocal = smoke_sessions
push_utils.SessionLocal = smoke_sessions

SHANGHAI_TZ = ZoneInfo("Asia/Shanghai")
today_sh = datetime.now(SHANGHAI_TZ).date()


def override_db():
    with smoke_sessions() as db:
        yield db


active_openid = "smoke-ios-user"


def override_user():
    with smoke_sessions() as db:
        return db.query(User).filter(User.openid == active_openid).one()


app_main.app.dependency_overrides[app_db.get_db] = override_db
app_main.app.dependency_overrides[app_auth.get_current_user] = override_user
ADMIN_HEADERS = {"X-API-Key": "v02813-smoke-admin"}

try:
    with TestClient(app_main.app) as client:
        resp = client.get("/api/v1/health")
        if resp.status_code != 200 or resp.json() != {"status": "ok", "version": "0.28.13"}:
            raise RuntimeError(f"Unexpected health response: {resp.status_code} {resp.text}")

        app_main._ensure_notification_push_columns()
        insp = inspect(smoke_engine)
        if "user_push_tokens" not in insp.get_table_names():
            raise RuntimeError("user_push_tokens table not created by startup migration")
        log_cols = {c["name"] for c in insp.get_columns("user_notification_logs")}
        for col in ("delivery_channel", "dispatch_key"):
            if col not in log_cols:
                raise RuntimeError(f"Missing column {col} on user_notification_logs")

        with smoke_sessions() as db:
            db.add(User(
                openid=active_openid,
                reminder_enabled=True,
                morning_reminder_enabled=True,
                reminder_time="09:00",
                evening_nudge_enabled=True,
                evening_nudge_time="20:30",
                ai_practice_reminder_enabled=True,
            ))
            db.add(User(openid="smoke-fb-user", reminder_enabled=False))
            db.add(DailyContent(
                id=1,
                date=today_sh,
                theme_zh="邻里相处",
                theme_en="Getting Along With Neighbors",
                introduction="自然得体地与邻居沟通。",
                category="life",
                category_zh="生活日常",
                difficulty="intermediate",
                cefr_level="B1-B2",
                status="published",
            ))
            db.commit()

        token_hex = "a1b2c3d4" * 8
        pushed_events = []

        def fake_send(device_token, **kwargs):
            pushed_events.append({"token": device_token, **kwargs})
            return ApnsSendResult(True, 200, f"smoke-{len(pushed_events)}", None, False, "production")

        with (
            patch.object(settings, "APNS_KEY_ID", "KEYSMK123"),
            patch.object(settings, "APNS_TEAM_ID", "TEAMSMK12"),
            patch.object(settings, "APNS_BUNDLE_ID", "xyz.amazingzz.easyspeak"),
            patch.object(settings, "APNS_PRIVATE_KEY", ephemeral_pem),
            patch("app.utils.push_notifications.send_apns_notification", side_effect=fake_send),
        ):
            reg = client.post("/api/v1/user/push-token", json={
                "platform": "ios",
                "token": token_hex,
                "apns_env": "production",
                "app_version": "0.28.13",
                "permission_state": "granted",
            })
            if reg.status_code != 200 or not reg.json().get("remote_push_active"):
                raise RuntimeError(f"push-token register failed: {reg.status_code} {reg.text}")

            test_res = client.post("/api/v1/user/push-token/test")
            if test_res.status_code != 200 or not test_res.json().get("ok"):
                raise RuntimeError(f"push-token test failed: {test_res.status_code} {test_res.text}")

            with smoke_sessions() as db:
                db.add(LearningCheckIn(
                    openid=active_openid,
                    local_date=today_sh,
                    streak_day=2,
                    reward_seconds=360,
                ))
                db.commit()
                now_eve = datetime(today_sh.year, today_sh.month, today_sh.day, 20, 31, tzinfo=SHANGHAI_TZ)
                stats = push_utils.dispatch_due_apns_reminders(db, now=now_eve)
                if stats["evening_sent"] != 1:
                    raise RuntimeError(f"Expected evening_sent=1, got {stats}")

            active_openid = "smoke-fb-user"
            reg_fb = client.post("/api/v1/user/push-token", json={
                "platform": "ios",
                "token": "b2c3d4e5" * 8,
                "apns_env": "production",
                "app_version": "0.28.13",
                "permission_state": "granted",
            })
            if reg_fb.status_code != 200:
                raise RuntimeError(f"feedback user push-token failed: {reg_fb.status_code} {reg_fb.text}")

            fb_created = client.post("/api/v1/feedback", json={"content": "希望增加实时推送通知体验"})
            if fb_created.status_code != 201:
                raise RuntimeError(f"feedback create failed: {fb_created.status_code} {fb_created.text}")
            fb_id = fb_created.json()["id"]

            fb_msg = client.post(
                f"/api/v1/admin/feedback/{fb_id}/messages",
                json={"content": "感谢建议，APNs 通知已上线。"},
                headers=ADMIN_HEADERS,
            )
            if fb_msg.status_code != 201:
                raise RuntimeError(f"admin feedback reply failed: {fb_msg.status_code} {fb_msg.text}")

            unreg = client.post("/api/v1/user/push-token/unregister", json={"token": "b2c3d4e5" * 8})
            if unreg.status_code != 200:
                raise RuntimeError(f"push-token unregister failed: {unreg.status_code} {unreg.text}")

        kinds = [evt.get("kind") for evt in pushed_events]
        if "ai_practice" not in kinds or "feedback_reply" not in kinds:
            raise RuntimeError(f"Expected both ai_practice and feedback_reply pushes, got {kinds}")
finally:
    clear_jwt_cache()
    app_main.app.dependency_overrides.clear()
    app_db.engine, app_db.SessionLocal = orig_db_engine, orig_db_sessions
    app_main.engine = orig_main_engine
    user_exc_utils.SessionLocal = orig_exc_sessions
    push_utils.SessionLocal = orig_push_sessions
    smoke_engine.dispose()

print(json.dumps({
    "status": "ok",
    "version": settings.APP_VERSION,
    "h2_installed": True,
    "apns_verified": True,
    "feedback_push_verified": True,
}, ensure_ascii=False))

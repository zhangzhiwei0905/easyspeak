"""Isolated no-network smoke check for v0.28.7 notification preferences, priority reminders, and Admin inspection."""

from datetime import date, datetime, timedelta, timezone
import json
import os
import socket
from unittest.mock import patch

if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Release smoke requires DATABASE_URL=sqlite://")
os.environ.update(
    DEBUG="false",
    ADMIN_API_KEY="v0287-smoke-admin",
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

from fastapi import Depends
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, inspect
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

import app.database as app_db
import app.main as app_main
import app.utils.conversation_schema as conv_schema
import app.utils.memory_schema as mem_schema
import app.utils.speaking_seed as spk_seed
from app.config import get_settings
from app.models.checkin import LearningCheckIn
from app.models.daily import DailyContent
from app.models.phrase import Phrase
from app.models.user import User
from app.routers import auth

get_settings.cache_clear()
settings = get_settings()
if settings.APP_VERSION != "0.28.7":
    raise RuntimeError(f"Expected APP_VERSION=0.28.7, got {settings.APP_VERSION}")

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


def override_current_user(db: Session = Depends(app_db.get_db)):
    user = db.get(User, "smoke-user-v0287")
    if user is None:
        raise RuntimeError("Smoke user missing")
    return user


app_main.app.dependency_overrides[app_db.get_db] = override_db
app_main.app.dependency_overrides[auth.get_current_user] = override_current_user
ADMIN_HEADERS = {"X-API-Key": "v0287-smoke-admin"}
TODAY = date(2026, 12, 8)
NOW_UTC = datetime(2026, 12, 8, 10, 0, 0, tzinfo=timezone.utc)

try:
    with TestClient(app_main.app) as client:
        resp = client.get("/api/v1/health")
        if resp.status_code != 200 or resp.json() != {"status": "ok", "version": "0.28.7"}:
            raise RuntimeError(f"Unexpected health response: {resp.status_code} {resp.text}")

        inspector = inspect(smoke_engine)
        if "user_notification_logs" not in inspector.get_table_names():
            raise RuntimeError("Missing user_notification_logs table")
        user_cols = {c["name"] for c in inspector.get_columns("users")}
        for col in (
            "reminder_enabled",
            "morning_reminder_enabled",
            "evening_nudge_enabled",
            "evening_nudge_time",
            "ai_practice_reminder_enabled",
            "reminder_prompted_at",
            "reminder_permission",
        ):
            if col not in user_cols:
                raise RuntimeError(f"Missing users column {col}")

        with smoke_sessions() as db:
            db.add(User(openid="smoke-user-v0287", difficulty_preference="beginner"))
            db.add(DailyContent(
                id=201,
                date=TODAY,
                theme_zh="酒店前台办理入住",
                theme_en="Hotel Check-in",
                category="travel",
                category_zh="旅行出行",
                difficulty="intermediate",
                cefr_level="B1-B2",
                status="published",
            ))
            db.flush()
            db.add(Phrase(content_id=201, phrase="early check-in", meaning="提前入住", explanation="酒店常见诉求", sort_order=0))
            db.add(LearningCheckIn(openid="smoke-user-v0287", local_date=TODAY - timedelta(days=2), streak_day=6, reward_seconds=600))
            db.add(LearningCheckIn(openid="smoke-user-v0287", local_date=TODAY - timedelta(days=1), streak_day=7, reward_seconds=900))
            db.commit()

        saved = client.put("/api/v1/user/reminder-settings", json={
            "reminder_enabled": True,
            "morning_reminder_enabled": True,
            "evening_nudge_enabled": True,
            "evening_nudge_time": "21:30",
            "ai_practice_reminder_enabled": True,
            "mark_guide_completed": True,
        })
        if saved.status_code != 200 or not saved.json().get("guide_completed"):
            raise RuntimeError(f"Unexpected reminder-settings save: {saved.status_code} {saved.text}")

        with patch("app.utils.checkin.study_business_date", return_value=TODAY):
            plan = client.get("/api/v1/checkin/reminder-plan")
        if plan.status_code != 200:
            raise RuntimeError(f"reminder-plan failed: {plan.status_code} {plan.text}")
        plan_json = plan.json()
        if plan_json.get("consecutive_checkin_days") != 2 or plan_json["days"][0]["theme_zh"] != "酒店前台办理入住":
            raise RuntimeError(f"Unexpected reminder-plan payload: {plan_json}")

        synced = client.post("/api/v1/checkin/reminder-sync", json={
            "permission_state": "granted",
            "platform": "ios",
            "scheduled": [
                {
                    "slot_id": 1001,
                    "kind": "morning_theme",
                    "title": "最早一条通知",
                    "body": "不应出现在最近两条内",
                    "scheduled_at": (NOW_UTC - timedelta(hours=26)).isoformat(),
                },
                {
                    "slot_id": 2001,
                    "kind": "ai_practice",
                    "title": "今日打卡已完成，来场 AI 场景实战？",
                    "body": "趁热练习今日口语表达",
                    "scheduled_at": (NOW_UTC - timedelta(hours=13)).isoformat(),
                },
                {
                    "slot_id": 1002,
                    "kind": "morning_theme",
                    "title": "今日新主题：酒店前台办理入住",
                    "body": "今日 5 个地道口语表达已解锁，花 3 分钟开启今天的学习吧。",
                    "scheduled_at": (NOW_UTC - timedelta(hours=1)).isoformat(),
                },
                {
                    "slot_id": 2002,
                    "kind": "streak_guard",
                    "title": "未来待触发通知",
                    "body": "未到时间不可计为已收到",
                    "scheduled_at": (NOW_UTC + timedelta(hours=4)).isoformat(),
                },
            ],
        })
        if synced.status_code != 200 or synced.json().get("scheduled_count") != 4:
            raise RuntimeError(f"reminder-sync failed: {synced.status_code} {synced.text}")

        with patch("app.routers.admin._admin_users_now", return_value=NOW_UTC):
            admin_users = client.get("/api/v1/admin/users", headers=ADMIN_HEADERS)
        if admin_users.status_code != 200:
            raise RuntimeError(f"admin/users failed: {admin_users.status_code} {admin_users.text}")
        user_item = next(u for u in admin_users.json()["items"] if u["user_id"] == "smoke-user-v0287")
        recent = user_item.get("recent_notifications") or []
        if len(recent) != 2 or recent[0]["title"] != "今日新主题：酒店前台办理入住":
            raise RuntimeError(f"Expected latest 2 delivered notifications, got {recent}")

        off = client.put("/api/v1/user/reminder-settings", json={
            "reminder_enabled": False,
            "morning_reminder_enabled": True,
            "evening_nudge_enabled": True,
            "evening_nudge_time": "21:30",
            "ai_practice_reminder_enabled": True,
        })
        if off.status_code != 200:
            raise RuntimeError(f"Turn off reminder failed: {off.status_code}")

        with patch("app.routers.admin._admin_users_now", return_value=NOW_UTC):
            admin_after_off = client.get("/api/v1/admin/users", headers=ADMIN_HEADERS).json()
        user_after_off = next(u for u in admin_after_off["items"] if u["user_id"] == "smoke-user-v0287")
        if user_after_off.get("recent_notifications") != []:
            raise RuntimeError(f"Disabled user must hide recent_notifications: {user_after_off}")
finally:
    app_main.app.dependency_overrides.clear()
    app_db.engine, app_db.SessionLocal = orig_db_engine, orig_db_sessions
    app_main.engine = orig_main_engine
    smoke_engine.dispose()

print(json.dumps({
    "status": "ok",
    "version": settings.APP_VERSION,
    "health": {"status": "ok", "version": "0.28.7"},
    "reminder_plan_and_sync_verified": True,
    "admin_recent_two_and_disabled_hide_verified": True,
}, ensure_ascii=False))

"""Isolated no-network smoke check for v0.28.9 theme intro copy, notification delivery dedupe, and client version tracking."""

from datetime import datetime, timedelta, timezone
import json
import os
import socket
from unittest.mock import patch
from zoneinfo import ZoneInfo

if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Release smoke requires DATABASE_URL=sqlite://")
os.environ.update(
    DEBUG="false",
    ADMIN_API_KEY="v0289-smoke-admin",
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
import app.routers.app_release as app_release
import app.utils.conversation_schema as conv_schema
import app.utils.memory_schema as mem_schema
import app.utils.speaking_seed as spk_seed
from app.config import get_settings
from app.models.app_setting import AppSetting
from app.models.daily import DailyContent
from app.models.phrase import Phrase
from app.models.user import User, UserNotificationLog
from app.models.word import Word
from app.routers import auth
from app.schemas.app_release import AppReleaseConfig, NativePlatformConfig, OtaBundleConfig

get_settings.cache_clear()
settings = get_settings()
if settings.APP_VERSION != "0.28.9":
    raise RuntimeError(f"Expected APP_VERSION=0.28.9, got {settings.APP_VERSION}")

smoke_engine = create_engine(
    "sqlite://",
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
)
smoke_sessions = sessionmaker(bind=smoke_engine, expire_on_commit=False, autoflush=False)

orig_db_engine, orig_db_sessions = app_db.engine, app_db.SessionLocal
orig_main_engine = app_main.engine
app_db.engine = smoke_engine
app_db.SessionLocal = smoke_sessions
app_main.engine = smoke_engine
conv_schema.engine = smoke_engine
mem_schema.engine = smoke_engine
spk_seed.engine = smoke_engine

SHANGHAI_TZ = ZoneInfo("Asia/Shanghai")
_now_sh = datetime.now(SHANGHAI_TZ)
_open_sh = _now_sh if 9 <= _now_sh.hour < 23 else _now_sh.replace(hour=10, minute=0, second=0, microsecond=0)
NOW_UTC = _open_sh.astimezone(timezone.utc)
TODAY = _open_sh.date()


class Clock(datetime):
    value = NOW_UTC

    @classmethod
    def now(cls, tz=None):
        return cls.value.astimezone(tz) if tz else cls.value.replace(tzinfo=None)


def override_db():
    with smoke_sessions() as db:
        yield db


app_main.app.dependency_overrides[app_db.get_db] = override_db
ADMIN_HEADERS = {"X-API-Key": "v0289-smoke-admin"}

try:
    with (
        patch("app.routers.daily.datetime", Clock),
        patch("app.utils.publication.datetime", Clock),
        TestClient(app_main.app) as client,
    ):
        resp = client.get("/api/v1/health")
        if resp.status_code != 200 or resp.json() != {"status": "ok", "version": "0.28.9"}:
            raise RuntimeError(f"Unexpected health response: {resp.status_code} {resp.text}")

        inspector = inspect(smoke_engine)
        actual_cols = {col["name"] for col in inspector.get_columns("users")}
        expected_cols = {col.name for col in User.__table__.columns}
        missing_cols = expected_cols - actual_cols
        if missing_cols:
            raise RuntimeError(f"Missing users columns after migration: {sorted(missing_cols)}")

        release_cfg = AppReleaseConfig(
            ota=OtaBundleConfig(
                version="0.28.9",
                url="https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.28.9.zip",
                sha256="a" * 64,
                size_bytes=1024,
                min_native_version="0.28.2",
                min_native_build=8,
                notes="smoke",
                mandatory=False,
                published_at=NOW_UTC.isoformat(),
            ),
            android=NativePlatformConfig(
                latest_version="0.28.2",
                latest_build=8,
                min_version="0.26.1",
                min_build=4,
                url="https://easyspeak.amazingzz.xyz/downloads/EasySpeak-v0.28.2-release.apk",
            ),
            ios=NativePlatformConfig(
                latest_version="0.28.2",
                latest_build=8,
                min_version="0.26.1",
                min_build=4,
                url="https://testflight.apple.com/join/Cn6PTJf7",
            ),
        )
        morning_sh = datetime.combine(TODAY, datetime.min.time(), tzinfo=SHANGHAI_TZ).replace(hour=9)
        morning_utc = morning_sh.astimezone(timezone.utc)

        with smoke_sessions() as db:
            db.add_all([
                User(openid="smoke-ios-v0289", difficulty_preference="intermediate", register_platform="ios"),
                User(openid="smoke-and-v0289", difficulty_preference="intermediate", register_platform="android"),
                AppSetting(key=app_release.APP_RELEASE_KEY, value=release_cfg.model_dump_json()),
                DailyContent(
                    id=201,
                    date=TODAY,
                    theme_zh="邻里相处",
                    theme_en="Neighborly Chat",
                    introduction="学习邻里打招呼与寒暄的实用口语表达。",
                    category="life",
                    category_zh="生活日常",
                    difficulty="intermediate",
                    cefr_level="B1-B2",
                    status="published",
                ),
            ])
            db.flush()
            db.add(Phrase(id=301, content_id=201, phrase="drop by anytime", meaning="随时来串门", explanation="日常邻里寒暄", sort_order=0))
            db.add(Word(id=401, content_id=201, word="neighbor", meaning="邻居"))
            db.add(UserNotificationLog(
                openid="smoke-ios-v0289",
                slot_id=1001,
                kind="morning_theme",
                title="今日新主题：邻里相处",
                body="学习邻里打招呼与寒暄的实用口语表达。",
                scheduled_at=morning_utc.replace(tzinfo=None),
                status="delivered",
                platform="android",
            ))
            db.commit()

        ios_token = auth.create_token("smoke-ios-v0289")
        and_token = auth.create_token("smoke-and-v0289")

        # 1. Reminder plan exposes today's theme introduction + saves preference & reports iOS base/OTA
        saved = client.put(
            "/api/v1/user/reminder-settings",
            json={
                "reminder_enabled": True,
                "morning_reminder_enabled": True,
                "evening_nudge_enabled": True,
                "evening_nudge_time": "21:30",
                "ai_practice_reminder_enabled": True,
                "mark_guide_completed": True,
            },
            headers={
                "Authorization": f"Bearer {ios_token}",
                "X-Client-Platform": "ios",
                "X-Client-Native-Version": "0.28.2",
                "X-Client-Native-Build": "8",
                "X-Client-Ota-Version": "0.28.9",
                "X-Client-App-Version": "0.28.9",
            },
        )
        if saved.status_code != 200:
            raise RuntimeError(f"reminder-settings failed: {saved.status_code} {saved.text}")

        plan = client.get(
            "/api/v1/checkin/reminder-plan",
            headers={"Authorization": f"Bearer {ios_token}"},
        )
        if plan.status_code != 200 or (plan.json()["days"][0].get("introduction") or "") != "学习邻里打招呼与寒暄的实用口语表达。":
            raise RuntimeError(f"Expected theme introduction in reminder-plan: {plan.status_code} {plan.text}")

        # 2. Android extra-less backfill (sent_at=None) & delayed iOS tap on same Shanghai day+title must dedupe
        reopen = client.post(
            "/api/v1/checkin/reminder-sync",
            json={
                "permission_state": "granted",
                "platform": "android",
                "preserve_schedule": True,
                "scheduled": [],
                "delivered_slot_ids": [],
                "delivered_items": [{
                    "slot_id": 1001,
                    "kind": "morning_theme",
                    "title": "今日新主题：邻里相处",
                    "body": "学习邻里打招呼与寒暄的实用口语表达。",
                    "sent_at": None,
                }],
            },
            headers={"Authorization": f"Bearer {ios_token}"},
        )
        if reopen.status_code != 200:
            raise RuntimeError(f"Android backfill dedupe failed: {reopen.status_code} {reopen.text}")

        delayed_tap = client.post(
            "/api/v1/checkin/reminder-sync",
            json={
                "permission_state": "granted",
                "platform": "ios",
                "preserve_schedule": True,
                "scheduled": [],
                "delivered_slot_ids": [],
                "delivered_items": [{
                    "slot_id": 1001,
                    "kind": "morning_theme",
                    "title": "今日新主题：邻里相处",
                    "body": "学习邻里打招呼与寒暄的实用口语表达。",
                    "sent_at": (morning_utc + timedelta(hours=2)).isoformat(),
                }],
            },
            headers={"Authorization": f"Bearer {ios_token}"},
        )
        if delayed_tap.status_code != 200:
            raise RuntimeError(f"Delayed iOS tap dedupe failed: {delayed_tap.status_code} {delayed_tap.text}")

        with smoke_sessions() as db:
            deliv_cnt = db.query(UserNotificationLog).filter_by(openid="smoke-ios-v0289", status="delivered").count()
            if deliv_cnt != 1:
                raise RuntimeError(f"Expected 1 deduped delivered notification row, got {deliv_cnt}")

        # 3. Subsequent Web visit preserves native/OTA and Android outdated check reports to Admin Users
        web_visit = client.get(
            "/api/v1/user/reminder-settings",
            headers={
                "Authorization": f"Bearer {ios_token}",
                "X-Client-Platform": "web",
                "X-Client-App-Version": "0.28.9",
            },
        )
        and_check = client.get(
            "/api/v1/app/update-check",
            params={
                "platform": "android",
                "native_version": "0.28.1",
                "native_build": 7,
                "bundle_version": "0.28.7",
            },
            headers={"Authorization": f"Bearer {and_token}"},
        )
        if web_visit.status_code != 200 or and_check.status_code != 200:
            raise RuntimeError(f"Client version endpoints failed: {web_visit.status_code}/{and_check.status_code}")

        admin_users = client.get("/api/v1/admin/users", headers=ADMIN_HEADERS)
        if admin_users.status_code != 200:
            raise RuntimeError(f"Admin users failed: {admin_users.status_code} {admin_users.text}")
        admin_body = admin_users.json()
        dash = admin_body["dashboard"]
        if dash["outdated_native_users"] != 1 or dash["outdated_ota_users"] != 1:
            raise RuntimeError(f"Unexpected version counts in admin dashboard: {dash}")
        by_id = {u["user_id"]: u for u in admin_body["items"]}
        ios_cv = by_id["smoke-ios-v0289"]["client_version"]
        and_cv = by_id["smoke-and-v0289"]["client_version"]
        if not (ios_cv["native_latest"] and ios_cv["ota_latest"] and ios_cv["web_version"] == "0.28.9"):
            raise RuntimeError(f"iOS client_version mismatch: {ios_cv}")
        if and_cv["native_latest"] is not False or and_cv["ota_latest"] is not False:
            raise RuntimeError(f"Android outdated client_version mismatch: {and_cv}")

        # 4. Cleanup smoke users via admin delete
        for uid in ("smoke-ios-v0289", "smoke-and-v0289"):
            d = client.delete(f"/api/v1/admin/users/{uid}", headers=ADMIN_HEADERS)
            if d.status_code != 200:
                raise RuntimeError(f"Admin delete failed for {uid}: {d.status_code} {d.text}")
finally:
    app_main.app.dependency_overrides.clear()
    app_db.engine, app_db.SessionLocal = orig_db_engine, orig_db_sessions
    app_main.engine = orig_main_engine
    smoke_engine.dispose()

print(json.dumps({
    "status": "ok",
    "version": settings.APP_VERSION,
    "health": {"status": "ok", "version": "0.28.9"},
    "theme_intro_verified": True,
    "delivery_dedupe_verified": True,
    "client_version_tracking_verified": True,
}, ensure_ascii=False))

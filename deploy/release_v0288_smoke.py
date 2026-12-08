"""Isolated no-network smoke check for v0.28.8 reminder isolation, delivered backfill, AI practice suppression, and cross-device learn draft sync."""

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
    ADMIN_API_KEY="v0288-smoke-admin",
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
import app.routers.daily as app_daily
import app.utils.conversation_schema as conv_schema
import app.utils.memory_schema as mem_schema
import app.utils.speaking_seed as spk_seed
from app.config import get_settings
from app.models.checkin import LearningCheckIn
from app.models.daily import DailyContent
from app.models.phrase import Phrase
from app.models.quota import ConversationSession
from app.models.user import User, UserNotificationLog
from app.models.word import Word
from app.routers import auth

get_settings.cache_clear()
settings = get_settings()
if settings.APP_VERSION != "0.28.8":
    raise RuntimeError(f"Expected APP_VERSION=0.28.8, got {settings.APP_VERSION}")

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


def override_current_user(db: Session = Depends(app_db.get_db)):
    user = db.get(User, "smoke-user-v0288")
    if user is None:
        raise RuntimeError("Smoke user missing")
    return user


app_main.app.dependency_overrides[app_db.get_db] = override_db
app_main.app.dependency_overrides[auth.get_current_user] = override_current_user
app_main.app.dependency_overrides[app_daily.get_optional_user] = override_current_user
ADMIN_HEADERS = {"X-API-Key": "v0288-smoke-admin"}

try:
    with (
        patch("app.routers.daily.datetime", Clock),
        patch("app.routers.learn.datetime", Clock),
        patch("app.utils.publication.datetime", Clock),
        TestClient(app_main.app) as client,
    ):
        resp = client.get("/api/v1/health")
        if resp.status_code != 200 or resp.json() != {"status": "ok", "version": "0.28.8"}:
            raise RuntimeError(f"Unexpected health response: {resp.status_code} {resp.text}")

        inspector = inspect(smoke_engine)
        if "learn_session_drafts" not in inspector.get_table_names():
            raise RuntimeError("Missing learn_session_drafts table")

        biz_today = _now_sh.date() if _now_sh.hour >= 4 else _now_sh.date() - timedelta(days=1)
        with smoke_sessions() as db:
            db.add(User(openid="smoke-user-v0288", difficulty_preference="intermediate"))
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
            db.add(Phrase(id=301, content_id=201, phrase="early check-in", meaning="提前入住", explanation="酒店常见诉求", sort_order=0))
            db.add(Word(id=401, content_id=201, word="lobby", meaning="大堂"))
            db.add(LearningCheckIn(openid="smoke-user-v0288", local_date=biz_today, streak_day=1, reward_seconds=300))
            db.commit()

        saved = client.put("/api/v1/user/reminder-settings", json={
            "reminder_enabled": True,
            "morning_reminder_enabled": True,
            "evening_nudge_enabled": True,
            "evening_nudge_time": "21:30",
            "ai_practice_reminder_enabled": True,
            "mark_guide_completed": True,
        })
        if saved.status_code != 200:
            raise RuntimeError(f"reminder-settings failed: {saved.status_code} {saved.text}")

        # 1. Platform isolation + delivered_items backfill
        ios_sync = client.post("/api/v1/checkin/reminder-sync", json={
            "permission_state": "granted",
            "platform": "ios",
            "scheduled": [
                {
                    "slot_id": 1001,
                    "kind": "ai_practice",
                    "title": "未来提醒",
                    "body": "保持存在",
                    "scheduled_at": (NOW_UTC + timedelta(hours=3)).isoformat(),
                }
            ],
            "delivered_slot_ids": [],
        })
        if ios_sync.status_code != 200 or ios_sync.json().get("scheduled_count") != 1:
            raise RuntimeError(f"iOS sync failed: {ios_sync.status_code} {ios_sync.text}")

        web_sync = client.post("/api/v1/checkin/reminder-sync", json={
            "permission_state": "unsupported",
            "platform": "web",
            "scheduled": [],
            "delivered_slot_ids": [],
        })
        if web_sync.status_code != 200:
            raise RuntimeError(f"Web sync failed: {web_sync.status_code} {web_sync.text}")

        sent_ts = (datetime.now(timezone.utc) - timedelta(minutes=10)).replace(microsecond=0)
        for delta in (0, 3):
            bf = client.post("/api/v1/checkin/reminder-sync", json={
                "permission_state": "granted",
                "platform": "ios",
                "preserve_schedule": True,
                "scheduled": [],
                "delivered_slot_ids": [],
                "delivered_items": [{
                    "slot_id": 1099,
                    "kind": "morning_theme",
                    "title": "今日新主题：酒店前台办理入住",
                    "body": "已解锁 5 个 expression",
                    "sent_at": (sent_ts + timedelta(minutes=delta)).isoformat(),
                }],
            })
            if bf.status_code != 200:
                raise RuntimeError(f"Backfill failed: {bf.status_code} {bf.text}")

        with smoke_sessions() as db:
            user = db.get(User, "smoke-user-v0288")
            sched_cnt = db.query(UserNotificationLog).filter_by(openid="smoke-user-v0288", status="scheduled").count()
            deliv_cnt = db.query(UserNotificationLog).filter_by(openid="smoke-user-v0288", status="delivered").count()
            if user.reminder_permission != "granted" or sched_cnt != 1 or deliv_cnt != 1:
                raise RuntimeError(f"Isolation/backfill mismatch: perm={user.reminder_permission} sched={sched_cnt} deliv={deliv_cnt}")

        # 2. practiced_ai_today suppression
        with smoke_sessions() as db:
            db.add(ConversationSession(
                openid="smoke-user-v0288",
                session_id="smoke-conv-1",
                status="settled",
                started_at=datetime.now(timezone.utc),
            ))
            db.commit()
        plan = client.get("/api/v1/checkin/reminder-plan")
        if plan.status_code != 200 or not plan.json().get("practiced_ai_today"):
            raise RuntimeError(f"Expected practiced_ai_today=True, got {plan.status_code} {plan.text}")

        # 3. Cross-device learn draft roundtrip & active_draft_type omission after delete
        saved_at = int(NOW_UTC.timestamp() * 1000)
        put_draft = client.put("/api/v1/learn/draft", json={
            "content_id": 201,
            "learn_type": "word",
            "phase": "quiz",
            "saved_at_ms": saved_at,
            "draft": {"phase": "quiz", "savedAt": saved_at, "memoryDraft": {"context": {"activity_id": "a1"}}},
        })
        if put_draft.status_code != 200:
            raise RuntimeError(f"PUT /learn/draft failed: {put_draft.status_code} {put_draft.text}")
        today_with = client.get("/api/v1/daily/today")
        if today_with.status_code != 200 or today_with.json()["progress"].get("active_draft_type") != "word":
            raise RuntimeError(f"Expected active_draft_type=word in /daily/today: {today_with.text}")
        get_draft = client.get("/api/v1/learn/draft", params={"content_id": 201, "learn_type": "word"})
        if get_draft.status_code != 200 or (get_draft.json().get("draft") or {}).get("phase") != "quiz":
            raise RuntimeError(f"GET /learn/draft failed: {get_draft.text}")
        del_draft = client.delete("/api/v1/learn/draft", params={"content_id": 201, "learn_type": "word"})
        if del_draft.status_code != 200:
            raise RuntimeError(f"DELETE /learn/draft failed: {del_draft.status_code}")
        today_without = client.get("/api/v1/daily/today")
        if "active_draft_type" in today_without.json()["progress"]:
            raise RuntimeError(f"Expected active_draft_type omitted after delete: {today_without.json()['progress']}")

        # 4. Admin delete cascade
        client.put("/api/v1/learn/draft", json={
            "content_id": 201,
            "learn_type": "phrase",
            "phase": "exposure",
            "saved_at_ms": saved_at + 100,
            "draft": {"phase": "exposure"},
        })
        del_user = client.delete("/api/v1/admin/users/smoke-user-v0288", headers=ADMIN_HEADERS)
        if del_user.status_code != 200:
            raise RuntimeError(f"Admin delete failed: {del_user.status_code} {del_user.text}")
finally:
    app_main.app.dependency_overrides.clear()
    app_db.engine, app_db.SessionLocal = orig_db_engine, orig_db_sessions
    app_main.engine = orig_main_engine
    smoke_engine.dispose()

print(json.dumps({
    "status": "ok",
    "version": settings.APP_VERSION,
    "health": {"status": "ok", "version": "0.28.8"},
    "reminder_isolation_and_backfill_verified": True,
    "ai_practice_suppression_verified": True,
    "cross_device_draft_sync_verified": True,
}, ensure_ascii=False))

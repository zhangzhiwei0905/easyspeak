"""Isolated no-network smoke check for v0.28.1 Monday-reset check-in cycle and continuous streak."""

from datetime import date, datetime, timedelta, timezone
import json
import os
import socket

if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Release smoke requires DATABASE_URL=sqlite://")
os.environ.update(
    DEBUG="false",
    ADMIN_API_KEY="v0281-smoke-admin",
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
import app.utils.activity as activity_utils
import app.utils.checkin as checkin_utils
import app.utils.memory_schema as mem_schema
import app.utils.speaking_seed as spk_seed
from app.config import get_settings
from app.models.checkin import LearningCheckIn
from app.models.review_log import ReviewLog
from app.models.user import User

get_settings.cache_clear()
settings = get_settings()
if settings.APP_VERSION != "0.28.1":
    raise RuntimeError(f"Expected APP_VERSION=0.28.1, got {settings.APP_VERSION}")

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
mem_schema.engine = smoke_engine
spk_seed.engine = smoke_engine


def override_db():
    with smoke_sessions() as db:
        yield db


app_main.app.dependency_overrides[app_db.get_db] = override_db

OPENID = "smoke-checkin-v0281"
SUNDAY = date(2026, 12, 6)
MONDAY = date(2026, 12, 7)

try:
    with TestClient(app_main.app) as client:
        resp = client.get("/api/v1/health")
        if resp.status_code != 200 or resp.json() != {"status": "ok", "version": "0.28.1"}:
            raise RuntimeError(f"Unexpected health response: {resp.status_code} {resp.text}")

        with smoke_sessions() as db:
            user = User(openid=OPENID)
            db.add(user)
            db.flush()
            for idx, offset in enumerate((-2, -1, 0), start=1):
                day = SUNDAY + timedelta(days=offset)
                db.add(LearningCheckIn(
                    openid=OPENID,
                    local_date=day,
                    streak_day=idx,
                    reward_seconds=checkin_utils.reward_for_streak_day(idx),
                ))
                db.add(ReviewLog(
                    openid=OPENID,
                    item_type="word",
                    item_id=1,
                    reviewed_at=datetime.combine(day, datetime.min.time(), tzinfo=activity_utils.SHANGHAI_TZ).replace(hour=10).astimezone(timezone.utc),
                ))
            db.commit()

            sun_status = checkin_utils.checkin_status(db, OPENID, today=SUNDAY)
            if sun_status["streak_day"] != 3 or sun_status["next_reward_seconds"] != 300:
                raise RuntimeError(f"Expected Sunday next_reward_seconds=300 for Monday reset, got {sun_status}")

            mon_status = checkin_utils.checkin_status(db, OPENID, today=MONDAY)
            if mon_status["streak_day"] != 1 or mon_status["reward_seconds"] != 300 or mon_status["checked_in"]:
                raise RuntimeError(f"Expected Monday reset to day 1 / 300s, got {mon_status}")

            mon_row, _ = checkin_utils.grant_learning_checkin(db, user, MONDAY)
            db.add(ReviewLog(
                openid=OPENID,
                item_type="word",
                item_id=1,
                reviewed_at=datetime.combine(MONDAY, datetime.min.time(), tzinfo=activity_utils.SHANGHAI_TZ).replace(hour=10).astimezone(timezone.utc),
            ))
            db.commit()
            if mon_row is None or mon_row.streak_day != 1 or mon_row.reward_seconds != 300:
                raise RuntimeError(f"Unexpected Monday grant row: {mon_row}")

            tue_row, _ = checkin_utils.grant_learning_checkin(db, user, MONDAY + timedelta(days=1))
            db.commit()
            if tue_row is None or tue_row.streak_day != 2 or tue_row.reward_seconds != 360:
                raise RuntimeError(f"Expected Tuesday weekly streak day 2 / 360s, got {tue_row}")

            mon_now = datetime.combine(MONDAY, datetime.min.time(), tzinfo=activity_utils.SHANGHAI_TZ).replace(hour=11).astimezone(timezone.utc)
            continuous = activity_utils.activity_snapshot(OPENID, db, mon_now).current_streak
            if continuous != 4:
                raise RuntimeError(f"Expected cross-week continuous streak=4, got {continuous}")
finally:
    app_main.app.dependency_overrides.clear()
    app_db.engine, app_db.SessionLocal = orig_db_engine, orig_db_sessions
    app_main.engine = orig_main_engine
    smoke_engine.dispose()

print(json.dumps({
    "status": "ok",
    "version": settings.APP_VERSION,
    "health": {"status": "ok", "version": "0.28.1"},
    "monday_checkin_reset_verified": True,
    "continuous_streak_preserved": True,
}, ensure_ascii=False))

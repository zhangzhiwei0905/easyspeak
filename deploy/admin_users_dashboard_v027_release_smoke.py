"""Isolated smoke check for v0.27.0 Admin Users operational dashboard."""

import json
import os
import socket
from datetime import date, datetime, timedelta, timezone
from unittest.mock import patch

if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Release smoke requires DATABASE_URL=sqlite://")
os.environ["DEBUG"] = "false"
os.environ["SMTP_HOST"] = ""
os.environ["SMTP_USER"] = ""
os.environ["SMTP_PASSWORD"] = ""
os.environ["OTP_DEV_ALLOW"] = "true"


def no_network(*args, **kwargs):
    raise RuntimeError("Network access forbidden in release smoke")


socket.create_connection = no_network
socket.socket.connect = no_network
socket.socket.connect_ex = no_network

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import app.models  # noqa: F401
from app.config import get_settings
from app.database import Base, get_db
from app.models.checkin import LearningCheckIn
from app.models.learn_session import LearnSession
from app.models.user import User
from app.routers import admin

settings = get_settings()
if settings.APP_VERSION != "0.27.0":
    raise RuntimeError(f"Expected APP_VERSION=0.27.0, got {settings.APP_VERSION}")

SHANGHAI_TZ = timezone(timedelta(hours=8))


def _utc_naive(shanghai_dt: datetime) -> datetime:
    return shanghai_dt.astimezone(timezone.utc).replace(tzinfo=None)


engine = create_engine(
    "sqlite://",
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
)
sessions = sessionmaker(bind=engine, expire_on_commit=False, autoflush=False)
Base.metadata.create_all(engine)

with sessions() as db:
    now_shanghai = datetime(2026, 12, 4, 10, 0, tzinfo=SHANGHAI_TZ)
    u1 = User(
        openid="sms:13800000101",
        created_at=_utc_naive(datetime(2026, 12, 4, 9, 10, tzinfo=SHANGHAI_TZ)),
        study_streak=2,
        total_study_days=2,
        last_study_date=date(2026, 12, 4),
    )
    u2 = User(
        openid="sms:13800000102",
        created_at=_utc_naive(datetime(2026, 11, 20, 12, 0, tzinfo=SHANGHAI_TZ)),
        study_streak=9,
        total_study_days=9,
        last_study_date=date(2026, 11, 25),
    )
    db.add_all([u1, u2])
    db.add_all([
        LearnSession(
            openid=u1.openid, learn_type="phrase", total_items=5, duration_seconds=60,
            created_at=_utc_naive(datetime(2026, 12, 3, 12, 0, tzinfo=SHANGHAI_TZ)),
        ),
        LearnSession(
            openid=u1.openid, learn_type="word", total_items=5, duration_seconds=60,
            created_at=_utc_naive(datetime(2026, 12, 4, 9, 30, tzinfo=SHANGHAI_TZ)),
        ),
        LearnSession(
            openid=u2.openid, learn_type="phrase", total_items=3, duration_seconds=45,
            created_at=_utc_naive(datetime(2026, 11, 25, 14, 0, tzinfo=SHANGHAI_TZ)),
        ),
        LearningCheckIn(
            openid=u1.openid, local_date=date(2026, 12, 4), streak_day=1, reward_seconds=300,
            created_at=_utc_naive(datetime(2026, 12, 4, 9, 35, tzinfo=SHANGHAI_TZ)),
        ),
    ])
    db.commit()

app = FastAPI()
app.include_router(admin.router, prefix="/api/v1/admin")


def override_db():
    with sessions() as db:
        yield db


app.dependency_overrides[get_db] = override_db

with TestClient(app) as client, patch(
    "app.routers.admin._admin_users_now",
    return_value=datetime(2026, 12, 4, 10, 0, tzinfo=SHANGHAI_TZ).astimezone(timezone.utc),
):
    res = client.get("/api/v1/admin/users", headers={"X-API-Key": settings.ADMIN_API_KEY})
    if res.status_code != 200:
        raise RuntimeError(f"GET /admin/users failed: {res.status_code} {res.text}")
    body = res.json()
    dash = body.get("dashboard") or {}
    if dash.get("new_today") != 1:
        raise RuntimeError(f"Unexpected new_today: {dash}")
    if dash.get("checked_in_today") != 1:
        raise RuntimeError(f"Unexpected checked_in_today: {dash}")
    if dash.get("streak_2_plus_users") != 1:
        raise RuntimeError(f"Unexpected streak_2_plus_users (stale legacy leaked?): {dash}")
    if len(dash.get("daily_trend") or []) != 14:
        raise RuntimeError(f"Expected 14-day trend, got: {len(dash.get('daily_trend') or [])}")

print(json.dumps({"status": "ok", "version": settings.APP_VERSION}))

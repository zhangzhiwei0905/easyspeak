"""Isolated no-network smoke check for v0.29.15 unified 7-source activity, streaks, achievements, and backfill CLI."""

from datetime import date, datetime, timedelta, timezone
import os
from pathlib import Path
import socket
from unittest.mock import patch

if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Release smoke requires DATABASE_URL=sqlite://")
os.environ.update(
    DEBUG="false",
    ADMIN_API_KEY="v02915-smoke-admin",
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

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.dialects import postgresql
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import app.models  # noqa: F401
from app.config import get_settings
from app.database import Base, get_db
from app.models.camp import CampAttempt, CampEnrollment
from app.models.learn_session import LearnSession
from app.models.quota import ConversationSession
from app.models.speaking import SpeakingAttempt, SpeakingPrompt, SpeakingScene, SpeakingSession
from app.models.user import User
from app.routers import admin
from app.utils.achievements import sync_user_activity_and_achievements
from app.utils.activity import SHANGHAI_TZ

get_settings.cache_clear()
settings = get_settings()
assert settings.APP_VERSION == "0.29.15", f"Expected APP_VERSION=0.29.15, got {settings.APP_VERSION}"

# Verify backfill script exists in candidate image/workdir
backfill_path = Path(__file__).resolve().parents[1] / "backend" / "scripts" / "backfill_user_activity_and_achievements.py"
if not backfill_path.is_file():
    backfill_path = Path("scripts/backfill_user_activity_and_achievements.py")
assert backfill_path.is_file(), f"Missing backfill script: {backfill_path}"

# Verify PG business day column handles naive vs TIMESTAMPTZ properly
naive_sql = str(
    admin._pg_study_business_day_col(LearnSession.created_at).compile(
        dialect=postgresql.dialect(), compile_kwargs={"literal_binds": True},
    )
)
aware_sql = str(
    admin._pg_study_business_day_col(SpeakingAttempt.created_at).compile(
        dialect=postgresql.dialect(), compile_kwargs={"literal_binds": True},
    )
)
assert naive_sql.lower().count("timezone(") == 2, naive_sql
assert aware_sql.lower().count("timezone(") == 1, aware_sql
assert "Asia/Shanghai" in aware_sql, aware_sql

engine = create_engine(
    "sqlite://",
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
)
Base.metadata.create_all(bind=engine)
SmokeSession = sessionmaker(bind=engine, expire_on_commit=False)

now_sh = datetime(2026, 12, 24, 10, 0, tzinfo=SHANGHAI_TZ)
now_utc = now_sh.astimezone(timezone.utc)

with SmokeSession() as db:
    u_camp = User(openid="smoke-camp", created_at=(now_sh - timedelta(days=3)).astimezone(timezone.utc).replace(tzinfo=None))
    u_conv = User(openid="smoke-conv", created_at=(now_sh - timedelta(days=3)).astimezone(timezone.utc).replace(tzinfo=None))
    db.add_all([u_camp, u_conv])
    db.flush()

    enroll = CampEnrollment(openid=u_camp.openid, camp_slug="travel", status="active")
    db.add(enroll)
    db.flush()
    for offset in (2, 1, 0):
        db.add(CampAttempt(
            enrollment_id=enroll.id, day=3 - offset, step="speak", item_id=f"s{offset}",
            correct=True, score=80,
            created_at=(now_sh - timedelta(days=offset)).astimezone(timezone.utc).replace(tzinfo=None),
        ))

    db.add(ConversationSession(
        session_id="smoke-conv-1", openid=u_conv.openid, provider="gemini",
        status="settled", accounted_seconds=30, relay_active_seconds=30,
        started_at=(now_sh - timedelta(minutes=10)).astimezone(timezone.utc).replace(tzinfo=None),
    ))
    db.commit()

    snap, changed, newly = sync_user_activity_and_achievements(u_camp, db, now_utc)
    db.commit()
    assert changed and snap.current_streak == 3 and [a.id for a in newly] == ["streak_3"], (changed, snap.current_streak, newly)
    _, changed2, newly2 = sync_user_activity_and_achievements(u_camp, db, now_utc)
    db.commit()
    assert not changed2 and newly2 == [], (changed2, newly2)

    app = FastAPI()
    app.include_router(admin.router, prefix="/api/v1/admin")

    def override_db():
        with SmokeSession() as s:
            yield s

    app.dependency_overrides[get_db] = override_db
    client = TestClient(app)
    with patch("app.routers.admin._admin_users_now", return_value=now_utc):
        res = client.get(
            "/api/v1/admin/users?sort_by=last_active&sort_dir=desc",
            headers={"X-API-Key": "v02915-smoke-admin"},
        )
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["dashboard"]["active_today"] == 2, body["dashboard"]
    assert [it["user_id"] for it in body["items"]] == ["smoke-camp", "smoke-conv"], [it["user_id"] for it in body["items"]]
    assert body["items"][0]["last_active_date"] == date(2026, 12, 24).isoformat()

print("SMOKE_OK v0.29.15")

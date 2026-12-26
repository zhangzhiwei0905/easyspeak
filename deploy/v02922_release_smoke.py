"""Isolated no-network smoke check for v0.29.22 timed free-open camps and redeem flow."""

from datetime import datetime
import os
import socket
from unittest.mock import patch

if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Release smoke requires DATABASE_URL=sqlite://")
os.environ.update(
    DEBUG="false",
    ADMIN_API_KEY="v02922-smoke-admin",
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

from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import app.models  # noqa: F401
from app.config import get_settings
from app.database import Base
from app.models.quota import UserQuota
from app.models.user import User
from app.utils import camp as camp_utils
from app.utils import conversation_sessions

get_settings.cache_clear()
settings = get_settings()
assert settings.APP_VERSION == "0.29.22", f"Expected APP_VERSION=0.29.22, got {settings.APP_VERSION}"

engine = create_engine(
    "sqlite://",
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
)
Base.metadata.create_all(engine)
SessionLocal = sessionmaker(bind=engine)

with SessionLocal() as db:
    # 1. Legacy travel camp defaults to always_free with free_enroll_available=True
    travel_cfg = camp_utils.get_camp_settings(db, "travel")
    assert travel_cfg["free_open_mode"] == "always_free", travel_cfg
    assert travel_cfg["free_enroll_available"] is True, travel_cfg

    # 2. Saving timed mode with start only auto-fills end = start + 3 days
    saved = camp_utils.save_camp_settings(
        db,
        slug="living",
        release_status="public",
        free_open_mode="timed",
        free_open_start_at="2026-12-28T01:00:00Z",
    )
    assert saved["free_open_mode"] == "timed", saved
    assert saved["free_open_start_at"] == "2026-12-28T01:00:00Z", saved
    assert saved["free_open_end_at"] == "2026-12-31T01:00:00Z", saved

    user_open = User(openid="sms:13800000001")
    user_ended = User(openid="sms:13800000002")
    db.add_all([user_open, user_ended])
    db.commit()

    codes = camp_utils.generate_camp_codes(db, count=1, slug="living", batch="smoke")
    code = codes[0].code

    # 3. Before start -> scheduled preview, 403 camp_scheduled
    with patch.object(camp_utils, "utc_now", return_value=datetime(2026, 12, 27, 12, 0, 0)):
        cfg = camp_utils.get_camp_settings(db, "living")
        assert cfg["free_window_state"] == "scheduled", cfg
        assert camp_utils.camp_can_preview(db, user_open, "living") is True
        assert camp_utils.camp_can_enroll(db, user_open, "living") is False
        try:
            camp_utils.enroll_free(db, user_open, slug="living")
            raise AssertionError("Expected camp_scheduled error")
        except camp_utils.CampActionError as exc:
            assert exc.status_code == 403 and exc.code == "camp_scheduled", (exc.status_code, exc.code)

    # 4. Inside [start, end) -> open, free enroll succeeds
    with patch.object(camp_utils, "utc_now", return_value=datetime(2026, 12, 29, 0, 0, 0)):
        cfg = camp_utils.get_camp_settings(db, "living")
        assert cfg["free_window_state"] == "open", cfg
        assert cfg["free_enroll_available"] is True, cfg
        enr, created = camp_utils.enroll_free(db, user_open, slug="living")
        assert created is True and enr.camp_slug == "living"

    # 5. After end -> ended, free enroll blocked with free_window_closed, redeem succeeds
    with patch.object(camp_utils, "utc_now", return_value=datetime(2026, 12, 31, 2, 0, 0)):
        cfg = camp_utils.get_camp_settings(db, "living")
        assert cfg["free_window_state"] == "ended", cfg
        assert cfg["free_enroll_available"] is False, cfg
        try:
            camp_utils.enroll_free(db, user_ended, slug="living")
            raise AssertionError("Expected free_window_closed error")
        except camp_utils.CampActionError as exc:
            assert exc.status_code == 403 and exc.code == "free_window_closed", (exc.status_code, exc.code)
        enr2, created2 = camp_utils.redeem_camp_code(db, user_ended, code, slug="living")
        assert created2 is True and enr2.camp_slug == "living"

    # 6. Conversation 402 quota message directs user to redeem code
    db.add(UserQuota(openid="sms:13800000003", balance_seconds=10, gifted_seconds=900, consumed_seconds=890))
    db.commit()
    try:
        conversation_sessions.admit_session(
            db,
            "sms:13800000003",
            provider="gemini",
            model="smoke-model",
            region="smoke-region",
        )
        raise AssertionError("Expected HTTP 402 quota_exhausted")
    except HTTPException as exc:
        assert exc.status_code == 402, exc.status_code
        assert "使用兑换码兑换后再试" in str(exc.detail), exc.detail

print("SMOKE_OK v0.29.22")

"""Isolated no-network smoke check for v0.28.11 phrase check-in, diagnostics, and learning funnel."""

from datetime import datetime, timezone
import json
import os
import socket
import time
from unittest.mock import AsyncMock, patch
from uuid import uuid4
from zoneinfo import ZoneInfo

if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Release smoke requires DATABASE_URL=sqlite://")
os.environ.update(
    DEBUG="false",
    ADMIN_API_KEY="v02811-smoke-admin",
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
import app.utils.user_exceptions as user_exc_utils
from app.config import get_settings
from app.models.daily import DailyContent
from app.models.learning_funnel import LearningFunnelEvent
from app.models.memory import MemoryPolicy
from app.models.phrase import Phrase
from app.models.user import User
from app.models.user_exception import UserExceptionLog
from app.models.word import Word
from app.routers import auth

get_settings.cache_clear()
settings = get_settings()
if settings.APP_VERSION != "0.28.11":
    raise RuntimeError(f"Expected APP_VERSION=0.28.11, got {settings.APP_VERSION}")

smoke_engine = create_engine(
    "sqlite://",
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
)
smoke_sessions = sessionmaker(bind=smoke_engine, expire_on_commit=False, autoflush=False)

orig_db_engine, orig_db_sessions = app_db.engine, app_db.SessionLocal
orig_main_engine = app_main.engine
orig_exc_sessions = user_exc_utils.SessionLocal
app_db.engine = smoke_engine
app_db.SessionLocal = smoke_sessions
app_main.engine = smoke_engine
conv_schema.engine = smoke_engine
mem_schema.engine = smoke_engine
spk_seed.engine = smoke_engine
user_exc_utils.SessionLocal = smoke_sessions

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
ADMIN_HEADERS = {"X-API-Key": "v02811-smoke-admin"}

try:
    with (
        patch("app.routers.daily.datetime", Clock),
        patch("app.routers.learn.datetime", Clock),
        patch("app.utils.publication.datetime", Clock),
        patch("app.utils.learning_funnel.shanghai_today", return_value=TODAY),
        patch("app.routers.learn._learn_distractors", AsyncMock(return_value=["错误一", "错误二", "错误三"])),
        TestClient(app_main.app) as client,
    ):
        resp = client.get("/api/v1/health")
        if resp.status_code != 200 or resp.json() != {"status": "ok", "version": "0.28.11"}:
            raise RuntimeError(f"Unexpected health response: {resp.status_code} {resp.text}")

        inspector = inspect(smoke_engine)
        if "learning_funnel_events" not in set(inspector.get_table_names()):
            raise RuntimeError("Missing learning_funnel_events table after startup")
        funnel_indexes = {idx["name"] for idx in inspector.get_indexes("learning_funnel_events")}
        if "ix_learning_funnel_events_openid_occurred" not in funnel_indexes:
            raise RuntimeError(f"Missing learning_funnel_events composite index: {sorted(funnel_indexes)}")

        with smoke_sessions() as db:
            db.add_all([
                User(
                    openid="smoke-v02811",
                    difficulty_preference="intermediate",
                    onboarding_completed_at=NOW_UTC.replace(tzinfo=None),
                    created_at=NOW_UTC.replace(tzinfo=None),
                ),
                MemoryPolicy(id=1, mode="disabled"),
                DailyContent(
                    id=201,
                    date=TODAY,
                    theme_zh="咖啡馆点单",
                    theme_en="At the Cafe",
                    introduction="学习咖啡馆常见口语表达。",
                    category="life",
                    category_zh="生活日常",
                    difficulty="intermediate",
                    cefr_level="B1-B2",
                    status="published",
                ),
            ])
            db.flush()
            db.add(Phrase(id=301, content_id=201, phrase="grab a coffee", meaning="买杯咖啡", explanation="日常邀约", sort_order=0))
            db.add(Word(id=401, content_id=201, word="barista", meaning="咖啡师"))
            db.commit()

        token = auth.create_token("smoke-v02811")
        user_headers = {"Authorization": f"Bearer {token}"}

        # 1. Phrase completion alone earns check-in when phrases exist
        sess = client.post(
            "/api/v1/learn/session",
            json={"content_id": 201, "learn_type": "phrase"},
            headers=user_headers,
        )
        if sess.status_code != 200:
            raise RuntimeError(f"learn/session failed: {sess.status_code} {sess.text}")
        prog = client.post(
            "/api/v1/learn/progress",
            json={
                "content_id": 201,
                "learn_type": "phrase",
                "items": [{"item_type": "phrase", "item_id": 301, "mastery": 4}],
            },
            headers=user_headers,
        )
        if prog.status_code != 200:
            raise RuntimeError(f"learn/progress failed: {prog.status_code} {prog.text}")
        rep = client.post(
            "/api/v1/learn/report",
            json={
                "content_id": 201,
                "learn_type": "phrase",
                "total_items": 1,
                "first_pass_correct": 1,
                "retry_correct": 0,
                "duration_seconds": 35,
                "mastery_distribution": {"forgot": 0, "fuzzy": 0, "remembered": 0, "solid": 1},
            },
            headers=user_headers,
        )
        if rep.status_code != 200:
            raise RuntimeError(f"learn/report failed: {rep.status_code} {rep.text}")
        rep_body = rep.json()
        if rep_body.get("daily_completed") is not False or not (rep_body.get("check_in") or {}).get("checked_in"):
            raise RuntimeError(f"Phrase check-in assertion failed: {rep_body}")

        # 2. Enriched client diagnostic exceptions & admin summary endpoint
        exc_resp = client.post(
            "/api/v1/user-exceptions/client",
            json={
                "events": [
                    {
                        "event_id": str(uuid4()),
                        "code": "browser.audio.playback_failed",
                        "page": "/learn/201/phrase",
                        "details": {
                            "stage": "ios_sfx_decode",
                            "audio_kind": "sfx",
                            "online": False,
                            "connection_type": "4g",
                            "device_muted": False,
                            "audio_ctx_state": "running",
                            "visibility": "visible",
                            "native_platform": "ios",
                            "client_version": "0.28.11",
                            "sfx_name": "correct",
                            "media_error_code": 4,
                            "media_network_state": 3,
                            "media_ready_state": 0,
                            "error_hint": "HTTP 0 local asset",
                            "elapsed_ms": 42,
                        },
                    },
                    {
                        "event_id": str(uuid4()),
                        "code": "browser.learn.session_load_failed",
                        "page": "/learn/201/phrase",
                        "details": {"stage": "init", "learn_type": "phrase", "content_id": 201},
                    },
                ],
            },
            headers=user_headers,
        )
        if exc_resp.status_code != 202 or exc_resp.json().get("accepted") != 2:
            raise RuntimeError(f"user-exceptions/client failed: {exc_resp.status_code} {exc_resp.text}")

        persisted_exc = 0
        for _ in range(100):
            with smoke_sessions() as db:
                persisted_exc = db.query(UserExceptionLog).count()
                if persisted_exc >= 2:
                    break
            time.sleep(0.02)
        if persisted_exc < 2:
            raise RuntimeError(f"Expected >=2 persisted exception rows, got {persisted_exc}")

        exc_summary = client.get("/api/v1/admin/user-exceptions/summary", params={"days": 7}, headers=ADMIN_HEADERS)
        if exc_summary.status_code != 200 or exc_summary.json().get("total_events", 0) < 2:
            raise RuntimeError(f"user-exceptions/summary failed: {exc_summary.status_code} {exc_summary.text}")

        # 3. Learning funnel batch ingestion, idempotency, summary, journey, & cascade cleanup
        now_ms = int(NOW_UTC.timestamp() * 1000)
        funnel_batch = {
            "events": [
                {"event_id": str(uuid4()), "event": "onboarding_viewed", "occurred_at_ms": now_ms - 8000, "metadata": {"step": 1}},
                {"event_id": str(uuid4()), "event": "onboarding_completed", "occurred_at_ms": now_ms - 7000, "metadata": {"difficulty": "intermediate"}},
                {"event_id": str(uuid4()), "event": "trial_offered", "occurred_at_ms": now_ms - 6000, "learn_type": "trial", "item_total": 3, "metadata": {"difficulty": "intermediate"}},
                {"event_id": str(uuid4()), "event": "trial_started", "occurred_at_ms": now_ms - 5000, "learn_type": "trial", "phase": "exposure", "item_index": 0, "item_total": 3},
                {"event_id": str(uuid4()), "event": "trial_skipped", "occurred_at_ms": now_ms - 4000, "learn_type": "trial", "phase": "quiz", "item_index": 0, "item_total": 3, "metadata": {"difficulty": "intermediate", "reason": "lesson_top", "step": 2}},
                {"event_id": str(uuid4()), "event": "home_viewed", "occurred_at_ms": now_ms - 3000},
                {"event_id": str(uuid4()), "event": "lesson_started", "occurred_at_ms": now_ms - 2000, "content_id": 201, "learn_type": "phrase", "phase": "exposure", "item_index": 0, "item_total": 1, "metadata": {"mode": "today"}},
                {"event_id": str(uuid4()), "event": "phase_entered", "occurred_at_ms": now_ms - 1000, "content_id": 201, "learn_type": "phrase", "phase": "quiz", "item_index": 0, "item_total": 1},
                {"event_id": str(uuid4()), "event": "lesson_completed", "occurred_at_ms": now_ms, "content_id": 201, "learn_type": "phrase", "phase": "report", "item_index": 0, "item_total": 1, "metadata": {"duration_sec": 35, "checked_in": True}},
            ],
        }
        f1 = client.post("/api/v1/learn/funnel-events", json=funnel_batch, headers=user_headers)
        f2 = client.post("/api/v1/learn/funnel-events", json=funnel_batch, headers=user_headers)
        if f1.status_code != 202 or f1.json().get("accepted") != len(funnel_batch["events"]):
            raise RuntimeError(f"funnel-events ingest failed: {f1.status_code} {f1.text}")
        if f2.status_code != 202 or f2.json().get("accepted") != 0:
            raise RuntimeError(f"funnel-events idempotency failed: {f2.status_code} {f2.text}")

        f_sum = client.get("/api/v1/admin/funnel/summary", params={"days": 7}, headers=ADMIN_HEADERS)
        if f_sum.status_code != 200 or not f_sum.json().get("cohort_steps"):
            raise RuntimeError(f"admin/funnel/summary failed: {f_sum.status_code} {f_sum.text}")

        journey = client.get("/api/v1/admin/users/smoke-v02811/learning-journey", params={"days": 7}, headers=ADMIN_HEADERS)
        if journey.status_code != 200:
            raise RuntimeError(f"learning-journey failed: {journey.status_code} {journey.text}")
        j_events = {item["event"] for item in journey.json().get("timeline", [])}
        if "trial_skipped" not in j_events or "check_in" not in j_events:
            raise RuntimeError(f"Missing expected journey events: {sorted(j_events)}")

        del_resp = client.delete("/api/v1/admin/users/smoke-v02811", headers=ADMIN_HEADERS)
        if del_resp.status_code != 200:
            raise RuntimeError(f"admin delete user failed: {del_resp.status_code} {del_resp.text}")
        with smoke_sessions() as db:
            remaining = db.query(LearningFunnelEvent).filter_by(openid="smoke-v02811").count()
            if remaining != 0:
                raise RuntimeError(f"Cascade delete left {remaining} funnel rows")
finally:
    app_main.app.dependency_overrides.clear()
    app_db.engine, app_db.SessionLocal = orig_db_engine, orig_db_sessions
    app_main.engine = orig_main_engine
    user_exc_utils.SessionLocal = orig_exc_sessions
    smoke_engine.dispose()

print(json.dumps({
    "status": "ok",
    "version": settings.APP_VERSION,
    "health": {"status": "ok", "version": "0.28.11"},
    "phrase_checkin_verified": True,
    "exception_summary_verified": True,
    "learning_funnel_verified": True,
}, ensure_ascii=False))

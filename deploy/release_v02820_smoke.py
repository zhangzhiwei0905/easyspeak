"""Isolated no-network smoke check for v0.28.20 04:00 late-night streak cutoff alignment."""

import json
import os
import socket
from datetime import date, datetime, timedelta, timezone
from unittest.mock import patch

if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Release smoke requires DATABASE_URL=sqlite://")
os.environ.update(
    DEBUG="false",
    ADMIN_API_KEY="v02820-smoke-admin",
    SMTP_HOST="",
    SMTP_USER="",
    SMTP_PASSWORD="",
    ALIYUN_PNS_KEY_ID="",
    ALIYUN_PNS_KEY_SECRET="",
    ALIYUN_PNS_SIGN_NAME="",
    OTP_DEV_ALLOW="false",
    OSS_BUCKET="",
)


def no_network(*args, **kwargs):
    raise RuntimeError("Network access forbidden in release smoke")


socket.create_connection = no_network
socket.socket.connect = no_network
socket.socket.connect_ex = no_network

from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.dialects import postgresql
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import app.database as app_db
import app.main as app_main
import app.routers.admin as admin_router
import app.routers.quiz as quiz_router
import app.routers.review as review_router
import app.utils.conversation_schema as conv_schema
import app.utils.memory_schema as mem_schema
import app.utils.speaking_seed as spk_seed
from app.config import get_settings
from app.models.checkin import LearningCheckIn
from app.models.daily import DailyContent
from app.models.learn_session import LearnSession
from app.models.memory import MemoryPolicy
from app.models.phrase import Phrase
from app.models.quiz import QuizRecord
from app.models.review_log import ReviewLog
from app.models.user import User, UserProgress
from app.routers.auth import create_token
from app.utils import gen_jobs
from app.utils.activity import SHANGHAI_TZ, activity_snapshot

get_settings.cache_clear()
settings = get_settings()
if settings.APP_VERSION != "0.28.20":
    raise RuntimeError(f"Expected APP_VERSION=0.28.20, got {settings.APP_VERSION}")


def _utc_naive(shanghai_dt: datetime) -> datetime:
    return shanghai_dt.astimezone(timezone.utc).replace(tzinfo=None)


class _SmokeClock(datetime):
    value = datetime(2026, 12, 4, 10, 0, tzinfo=SHANGHAI_TZ).astimezone(timezone.utc)

    @classmethod
    def now(cls, tz=None):
        return cls.value.astimezone(tz) if tz else cls.value.replace(tzinfo=None)


smoke_engine = create_engine(
    "sqlite://",
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
)
smoke_sessions = sessionmaker(bind=smoke_engine, expire_on_commit=False, autoflush=False)

orig_db_engine, orig_db_sessions = app_db.engine, app_db.SessionLocal
orig_main_engine = app_main.engine
orig_jobs_sessions = gen_jobs.SessionLocal

app_db.engine = smoke_engine
app_db.SessionLocal = smoke_sessions
app_main.engine = smoke_engine
conv_schema.engine = smoke_engine
mem_schema.engine = smoke_engine
spk_seed.engine = smoke_engine
gen_jobs.SessionLocal = smoke_sessions

app_main.app.dependency_overrides[app_db.get_db] = lambda: (yield from _iter_db())


def _iter_db():
    with smoke_sessions() as db:
        yield db


ADMIN_HEADERS = {"X-API-Key": "v02820-smoke-admin"}
LATE_OPENID = "sms:13800008678"
QUIZ_REVIEW_OPENID = "sms:13800009991"
BOUNDARY_OPENID = "sms:13800008679"

try:
    with (
        patch("app.routers.review.datetime", _SmokeClock),
        patch("app.routers.quiz.datetime", _SmokeClock),
        patch("app.utils.publication.datetime", _SmokeClock),
        patch("app.routers.admin._admin_users_now", lambda: _SmokeClock.value),
    ):
        with TestClient(app_main.app) as client:
            health_res = client.get("/api/v1/health")
            if health_res.status_code != 200 or health_res.json() != {"status": "ok", "version": "0.28.20"}:
                raise RuntimeError(f"Unexpected health response: {health_res.status_code} {health_res.text}")

            with smoke_sessions() as db:
                db.add_all([
                    MemoryPolicy(id=1, mode="disabled"),
                    User(
                        openid=LATE_OPENID,
                        created_at=_utc_naive(datetime(2026, 11, 30, 10, 0, tzinfo=SHANGHAI_TZ)),
                        study_streak=1,
                        total_study_days=2,
                        last_study_date=date(2026, 12, 4),
                    ),
                    User(
                        openid=QUIZ_REVIEW_OPENID,
                        created_at=_utc_naive(datetime(2026, 5, 30, 10, 0, tzinfo=SHANGHAI_TZ)),
                    ),
                    User(
                        openid=BOUNDARY_OPENID,
                        created_at=_utc_naive(datetime(2026, 11, 30, 10, 0, tzinfo=SHANGHAI_TZ)),
                    ),
                    DailyContent(
                        id=1,
                        date=date(2026, 5, 31),
                        theme_zh="五月收官",
                        theme_en="May Finale",
                        category="daily",
                        category_zh="日常",
                        status="published",
                    ),
                    Phrase(
                        id=1,
                        content_id=1,
                        phrase="call it a day",
                        meaning="到此为止",
                        explanation="收工",
                    ),
                    # Late-night continuity scenario (8678): Dec 1, Dec 2, and Dec 4 00:30 Shanghai (business day Dec 3)
                    LearnSession(
                        openid=LATE_OPENID, content_id=1, learn_type="phrase", total_items=10,
                        created_at=_utc_naive(datetime(2026, 12, 1, 21, 0, tzinfo=SHANGHAI_TZ)),
                    ),
                    LearnSession(
                        openid=LATE_OPENID, content_id=1, learn_type="phrase", total_items=10,
                        created_at=_utc_naive(datetime(2026, 12, 2, 22, 0, tzinfo=SHANGHAI_TZ)),
                    ),
                    LearnSession(
                        openid=LATE_OPENID, content_id=1, learn_type="phrase", total_items=10,
                        created_at=_utc_naive(datetime(2026, 12, 4, 0, 30, tzinfo=SHANGHAI_TZ)),
                    ),
                    LearningCheckIn(
                        openid=LATE_OPENID,
                        local_date=date(2026, 12, 3),
                        streak_day=3,
                        reward_seconds=420,
                        created_at=_utc_naive(datetime(2026, 12, 4, 0, 30, tzinfo=SHANGHAI_TZ)),
                    ),
                    # Quiz streak + cross-month review overview user
                    QuizRecord(
                        openid=QUIZ_REVIEW_OPENID, quiz_type="phrase_meaning_choice", question_id=1, correct=True,
                        answered_at=_utc_naive(datetime(2026, 12, 1, 21, 0, tzinfo=SHANGHAI_TZ)),
                    ),
                    QuizRecord(
                        openid=QUIZ_REVIEW_OPENID, quiz_type="phrase_meaning_choice", question_id=1, correct=True,
                        answered_at=_utc_naive(datetime(2026, 12, 2, 22, 0, tzinfo=SHANGHAI_TZ)),
                    ),
                    QuizRecord(
                        openid=QUIZ_REVIEW_OPENID, quiz_type="phrase_meaning_choice", question_id=1, correct=True,
                        answered_at=_utc_naive(datetime(2026, 12, 4, 0, 30, tzinfo=SHANGHAI_TZ)),
                    ),
                    UserProgress(
                        openid=QUIZ_REVIEW_OPENID, phrase_id=1, mastery=4,
                        created_at=_utc_naive(datetime(2026, 6, 1, 0, 30, tzinfo=SHANGHAI_TZ)),
                    ),
                    ReviewLog(
                        openid=QUIZ_REVIEW_OPENID, item_type="phrase", item_id=1, mastery=4,
                        reviewed_at=_utc_naive(datetime(2026, 6, 1, 0, 30, tzinfo=SHANGHAI_TZ)),
                    ),
                    LearnSession(
                        openid=QUIZ_REVIEW_OPENID, content_id=1, learn_type="phrase", total_items=5, first_pass_correct=5,
                        created_at=_utc_naive(datetime(2026, 6, 1, 0, 35, tzinfo=SHANGHAI_TZ)),
                    ),
                    # Exact 03:59 vs 04:00 boundary user
                    LearnSession(
                        openid=BOUNDARY_OPENID, content_id=1, learn_type="phrase", total_items=1,
                        created_at=_utc_naive(datetime(2026, 12, 1, 20, 0, tzinfo=SHANGHAI_TZ)),
                    ),
                    LearnSession(
                        openid=BOUNDARY_OPENID, content_id=1, learn_type="phrase", total_items=1,
                        created_at=_utc_naive(datetime(2026, 12, 2, 20, 0, tzinfo=SHANGHAI_TZ)),
                    ),
                    LearnSession(
                        openid=BOUNDARY_OPENID, content_id=1, learn_type="phrase", total_items=1,
                        created_at=_utc_naive(datetime(2026, 12, 4, 3, 59, tzinfo=SHANGHAI_TZ)),
                    ),
                ])
                db.commit()

            late_headers = {"Authorization": f"Bearer {create_token(LATE_OPENID)}"}
            quiz_headers = {"Authorization": f"Bearer {create_token(QUIZ_REVIEW_OPENID)}"}

            summary_res = client.get("/api/v1/review/progress/summary", headers=late_headers)
            if summary_res.status_code != 200:
                raise RuntimeError(f"GET /review/progress/summary failed: {summary_res.status_code} {summary_res.text}")
            summary = summary_res.json()
            if (
                summary["active_streak_days"] != 3
                or summary["last_active_date"] != "2026-12-03"
                or summary["today_activity"]["learn_sessions"] != 0
                or summary["total_study_days"] != 3
            ):
                raise RuntimeError(f"Unexpected late-night summary: {summary}")

            admin_res = client.get("/api/v1/admin/users", headers=ADMIN_HEADERS)
            if admin_res.status_code != 200:
                raise RuntimeError(f"GET /admin/users failed: {admin_res.status_code} {admin_res.text}")
            admin_body = admin_res.json()
            late_item = next(row for row in admin_body["items"] if row["user_id"] == LATE_OPENID)
            trend_dec3 = next(p for p in admin_body["dashboard"]["daily_trend"] if p["date"] == "2026-12-03")
            if (
                late_item["active_streak_days"] != 3
                or late_item["active_today"] is not False
                or late_item["total_study_days"] != 3
                or trend_dec3["active_users"] < 1
                or trend_dec3["checkins"] != 1
            ):
                raise RuntimeError(f"Unexpected admin late-night metrics: item={late_item} dec3={trend_dec3}")

            quiz_res = client.get("/api/v1/quiz/stats", headers=quiz_headers)
            if quiz_res.status_code != 200 or quiz_res.json()["streak_days"] != 3:
                raise RuntimeError(f"Unexpected quiz stats: {quiz_res.status_code} {quiz_res.text}")

            may_res = client.get("/api/v1/review/overview?year=2026&month=5", headers=quiz_headers)
            jun_res = client.get("/api/v1/review/overview?year=2026&month=6", headers=quiz_headers)
            if may_res.status_code != 200 or jun_res.status_code != 200:
                raise RuntimeError("GET /review/overview failed")
            may_31 = next(d for d in may_res.json()["calendar_dates"] if d["date"] == "2026-05-31")
            jun_01 = next(d for d in jun_res.json()["calendar_dates"] if d["date"] == "2026-06-01")
            if (
                may_31["reviewed_count"] != 1
                or not may_31["learned"]
                or may_31["first_pass_rate"] != 100.0
                or jun_01["reviewed_count"] != 0
                or jun_01["learned"]
                or jun_01["first_pass_rate"] is not None
            ):
                raise RuntimeError(f"Unexpected cross-month review overview: may31={may_31} jun01={jun_01}")

            check_noon = datetime(2026, 12, 4, 12, 0, tzinfo=SHANGHAI_TZ).astimezone(timezone.utc)
            with smoke_sessions() as db:
                if activity_snapshot(BOUNDARY_OPENID, db, check_noon).current_streak != 3:
                    raise RuntimeError("Expected 03:59 activity to yield streak 3")
                latest = (
                    db.query(LearnSession)
                    .filter(LearnSession.openid == BOUNDARY_OPENID)
                    .order_by(LearnSession.id.desc())
                    .first()
                )
                latest.created_at = _utc_naive(datetime(2026, 12, 4, 4, 0, tzinfo=SHANGHAI_TZ))
                db.commit()
                if activity_snapshot(BOUNDARY_OPENID, db, check_noon).current_streak != 1:
                    raise RuntimeError("Expected 04:00 activity to leave Dec 3 gap and yield streak 1")

            pg_sql = str(
                admin_router._pg_study_business_day_col(LearnSession.created_at).compile(
                    dialect=postgresql.dialect(),
                    compile_kwargs={"literal_binds": True},
                )
            )
            if "Asia/Shanghai" not in pg_sql or "INTERVAL '4 hours'" not in pg_sql:
                raise RuntimeError(f"Unexpected PG SQL compilation: {pg_sql}")
finally:
    app_main.app.dependency_overrides.clear()
    gen_jobs.SessionLocal = orig_jobs_sessions
    app_db.engine, app_db.SessionLocal = orig_db_engine, orig_db_sessions
    app_main.engine = orig_main_engine
    smoke_engine.dispose()

print(json.dumps({
    "status": "ok",
    "version": settings.APP_VERSION,
    "health": {"status": "ok", "version": "0.28.20"},
    "late_night_streak_verified": True,
    "cutoff_0359_vs_0400_verified": True,
    "admin_dashboard_and_pg_sql_verified": True,
    "quiz_and_review_calendar_verified": True,
}, ensure_ascii=False))

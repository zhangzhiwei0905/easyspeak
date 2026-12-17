"""Isolated no-network smoke check for v0.28.25 release."""

from datetime import date, datetime, timedelta, timezone
import json
import os
from pathlib import Path
import socket
import sys
from unittest.mock import patch
from zoneinfo import ZoneInfo

if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Release smoke requires DATABASE_URL=sqlite://")
os.environ.update(
    DEBUG="false",
    ADMIN_API_KEY="v02825-smoke-admin",
    SMTP_HOST="",
    SMTP_USER="",
    SMTP_PASSWORD="",
    ALIYUN_PNS_KEY_ID="",
    ALIYUN_PNS_KEY_SECRET="",
    ALIYUN_PNS_SIGN_NAME="",
    OTP_DEV_ALLOW="false",
    OSS_BUCKET="",
)

REPO_BACKEND = Path(__file__).resolve().parents[1] / "backend"
if (REPO_BACKEND / "app").is_dir() and str(REPO_BACKEND) not in sys.path:
    sys.path.insert(0, str(REPO_BACKEND))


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
import app.routers.daily as daily_router
import app.routers.review as review_router
import app.utils.conversation_recap as conv_recap
import app.utils.conversation_schema as conv_schema
import app.utils.gemini_relay as gemini_relay
import app.utils.memory_schema as mem_schema
import app.utils.publication as publication_util
import app.utils.qwen_relay as qwen_relay
import app.utils.speaking_seed as spk_seed
from app.config import get_settings
from app.models.content_revision import ContentRevision
from app.models.daily import DailyContent
from app.models.memory import MemoryPolicy, MemoryState
from app.models.phrase import Phrase
from app.models.review_log import ReviewLog
from app.models.user import User, UserProgress
from app.models.word import Word
from app.routers.auth import create_token
from app.utils import gen_jobs

get_settings.cache_clear()
settings = get_settings()
if settings.APP_VERSION != "0.28.25":
    raise RuntimeError(f"Expected APP_VERSION=0.28.25, got {settings.APP_VERSION}")

if review_router.REVIEW_DUE_BATCH_LIMIT != 100:
    raise RuntimeError(f"Expected REVIEW_DUE_BATCH_LIMIT=100, got {review_router.REVIEW_DUE_BATCH_LIMIT}")

smoke_engine = create_engine(
    "sqlite://",
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
)
smoke_sessions = sessionmaker(bind=smoke_engine, expire_on_commit=False, autoflush=False)

app_db.engine = smoke_engine
app_db.SessionLocal = smoke_sessions
app_main.engine = smoke_engine
conv_schema.engine = smoke_engine
mem_schema.engine = smoke_engine
spk_seed.engine = smoke_engine
gen_jobs.SessionLocal = smoke_sessions
qwen_relay.SessionLocal = smoke_sessions
gemini_relay.SessionLocal = smoke_sessions
conv_recap.SessionLocal = smoke_sessions


def _iter_db():
    with smoke_sessions() as db:
        yield db


app_main.app.dependency_overrides[app_db.get_db] = _iter_db

with TestClient(app_main.app) as client:
    health = client.get("/api/v1/health")
    if health.status_code != 200 or health.json() != {"status": "ok", "version": "0.28.25"}:
        raise RuntimeError(f"Unexpected health: {health.status_code} {health.text}")

    # Verify idempotent review_logs schema helper and column presence
    inspector = inspect(smoke_engine)
    cols = {col["name"] for col in inspector.get_columns("review_logs")}
    if "question_type" not in cols:
        raise RuntimeError(f"Missing review_logs.question_type column: {sorted(cols)}")
    app_main._ensure_review_log_columns()
    app_main._ensure_performance_indexes()

    sh_tz = ZoneInfo("Asia/Shanghai")
    today_sh = date(2026, 12, 17)
    pre_release_now = datetime(2026, 12, 17, 8, 30, 0, tzinfo=sh_tz)
    past_date = today_sh - timedelta(days=2)

    with smoke_sessions() as db:
        db.add(User(openid="v02825-smoke", difficulty_preference="intermediate"))
        db.add(MemoryPolicy(id=1, mode="active"))

        past_content = DailyContent(
            id=1,
            date=past_date,
            difficulty="intermediate",
            cefr_level="B1-B2",
            theme_zh="咖啡点单",
            theme_en="Coffee Ordering",
            category="life",
            category_zh="生活日常",
            introduction="past intro",
            status="published",
        )
        db.add(past_content)
        db.flush()

        for idx in range(1, 5):
            db.add(Phrase(
                id=idx,
                content_id=past_content.id,
                phrase=f"on the house {idx}",
                meaning=f"店家免费招待{idx}",
                explanation=f"Explanation {idx}",
                example_1=f"The dessert is on the house {idx}.",
                example_1_cn=f"甜点免费招待{idx}。",
                sort_order=idx - 1,
            ))
            db.add(Word(
                id=idx,
                content_id=past_content.id,
                word=f"espresso{idx}",
                phonetic=f"/eˈspresəʊ/",
                part_of_speech="n.",
                meaning=f"浓缩咖啡{idx}",
                example=f"I had an espresso{idx} this morning.",
                example_cn=f"我今天早上喝了一杯浓缩咖啡{idx}。",
                sort_order=idx - 1,
            ))

        approved_payload = {
            "theme_zh": "机场值机与登机",
            "theme_en": "Airport Check-in & Boarding",
            "category_zh": "旅行出行",
            "difficulty": "intermediate",
            "cefr_level": "B1-B2",
        }
        pending_payload = {
            "theme_zh": "不应泄露的待审核草稿主题",
            "theme_en": "Pending Draft Leak",
            "category_zh": "旅行出行",
            "difficulty": "intermediate",
            "cefr_level": "B1-B2",
        }
        db.add(ContentRevision(
            id="rev-approved-v02825",
            target_date=today_sh,
            difficulty="intermediate",
            cefr_level="B1-B2",
            payload_json=json.dumps(approved_payload, ensure_ascii=False),
            base_hash="hash-approved",
            status="approved",
            created_at=datetime(2026, 12, 16, 10, 0, tzinfo=timezone.utc),
        ))
        db.add(ContentRevision(
            id="rev-pending-v02825",
            target_date=today_sh,
            difficulty="intermediate",
            cefr_level="B1-B2",
            payload_json=json.dumps(pending_payload, ensure_ascii=False),
            base_hash="hash-pending",
            status="pending",
            created_at=datetime(2026, 12, 16, 11, 0, tzinfo=timezone.utc),
        ))

        db.add(UserProgress(
            openid="v02825-smoke",
            phrase_id=1,
            mastery=1,
            review_count=1,
            last_review=pre_release_now.astimezone(timezone.utc) - timedelta(days=3),
            next_review=pre_release_now.astimezone(timezone.utc) - timedelta(hours=1),
        ))
        db.add(UserProgress(
            openid="v02825-smoke",
            word_id=1,
            mastery=1,
            review_count=1,
            last_review=pre_release_now.astimezone(timezone.utc) - timedelta(days=3),
            next_review=pre_release_now.astimezone(timezone.utc) - timedelta(hours=1),
        ))
        db.add(MemoryState(
            openid="v02825-smoke",
            item_type="phrase",
            item_id=1,
            phrase_id=1,
            step=1,
            due_on=today_sh - timedelta(days=1),
            acquired_on=past_date,
            acquired_at=datetime(2026, 12, 15, 2, 0, tzinfo=timezone.utc),
            version=1,
        ))
        db.add(MemoryState(
            openid="v02825-smoke",
            item_type="word",
            item_id=1,
            word_id=1,
            step=1,
            due_on=today_sh - timedelta(days=1),
            acquired_on=past_date,
            acquired_at=datetime(2026, 12, 15, 2, 0, tzinfo=timezone.utc),
            version=1,
        ))
        db.commit()

    headers = {"Authorization": f"Bearer {create_token('v02825-smoke')}"}

    class PreReleaseClock(datetime):
        @classmethod
        def now(cls, tz=None):
            return pre_release_now.astimezone(tz) if tz else pre_release_now.replace(tzinfo=None)

    with (
        patch.object(daily_router, "_today_shanghai", return_value=today_sh),
        patch.object(daily_router, "_now_shanghai", return_value=pre_release_now),
        patch.object(publication_util, "datetime", PreReleaseClock),
    ):
        today_resp = client.get("/api/v1/daily/today", headers=headers)
        if today_resp.status_code != 200:
            raise RuntimeError(f"Unexpected GET daily/today: {today_resp.status_code} {today_resp.text}")
        today_json = today_resp.json()
        if today_json.get("availability") != "before_release":
            raise RuntimeError(f"Expected availability=before_release, got {today_json}")
        preview = today_json.get("today_preview") or {}
        if preview.get("theme_zh") != "机场值机与登机":
            raise RuntimeError(f"Unexpected today_preview (must use approved revision only): {preview}")
        if today_json.get("phrases") or today_json.get("words"):
            raise RuntimeError("Pre-release response leaked phrases or words")
        if not today_json.get("previous_content") or today_json["previous_content"].get("id") != 1:
            raise RuntimeError(f"Missing previous_content in before_release response: {today_json}")

    # Verify 1 question per due item & question_type rotation across cycles
    with patch.object(publication_util, "datetime", PreReleaseClock):
        due1_resp = client.get("/api/v1/review/due?memory_version=2&activity_id=v02825-smoke-r1", headers=headers)
        if due1_resp.status_code != 200:
            raise RuntimeError(f"Unexpected GET review/due r1: {due1_resp.status_code} {due1_resp.text}")
        due1 = due1_resp.json()
        items1 = due1.get("items") or []
        if len(items1) != 2:
            raise RuntimeError(f"Expected 2 due items, got {len(items1)}")
        for item in items1:
            quizzes = item.get("review_quizzes") or []
            if len(quizzes) != 1 or not quizzes[0].get("question_type"):
                raise RuntimeError(f"Expected exactly 1 typed quiz per item, got {item}")

        phrase_item = next(it for it in items1 if it["item_type"] == "phrase" and it["id"] == 1)
        first_q = phrase_item["review_quizzes"][0]
        first_type = first_q["question_type"]

        comp_resp = client.post(
            "/api/v1/review/complete",
            headers=headers,
            json={
                "item_type": "phrase",
                "item_id": 1,
                "mastery": 4,
                "question_type": first_type,
                "memory": {
                    **due1["memory_activity"],
                    "items": [{
                        "item_type": "phrase",
                        "item_id": 1,
                        "answers": [{
                            "check_id": first_q["check_id"],
                            "answer": first_q["accepted_answers"][0],
                        }],
                    }],
                },
            },
        )
        if comp_resp.status_code != 200:
            raise RuntimeError(f"Unexpected POST review/complete: {comp_resp.status_code} {comp_resp.text}")

        with smoke_sessions() as db:
            log = (
                db.query(ReviewLog)
                .filter(ReviewLog.openid == "v02825-smoke", ReviewLog.item_type == "phrase", ReviewLog.item_id == 1)
                .order_by(ReviewLog.id.desc())
                .first()
            )
            if not log or log.question_type != first_type:
                raise RuntimeError(f"ReviewLog.question_type mismatch: log={log}, expected={first_type}")
            state = db.query(MemoryState).filter_by(openid="v02825-smoke", item_type="phrase", item_id=1).one()
            state.due_on = today_sh - timedelta(days=1)
            db.commit()

        due2_resp = client.get("/api/v1/review/due?memory_version=2&activity_id=v02825-smoke-r2", headers=headers)
        if due2_resp.status_code != 200:
            raise RuntimeError(f"Unexpected GET review/due r2: {due2_resp.status_code} {due2_resp.text}")
        due2_items = due2_resp.json().get("items") or []
        phrase_item2 = next(it for it in due2_items if it["item_type"] == "phrase" and it["id"] == 1)
        second_type = phrase_item2["review_quizzes"][0]["question_type"]
        if second_type == first_type:
            raise RuntimeError(f"Expected rotated question_type on second cycle, both were {first_type}")

print(
    json.dumps(
        {
            "status": "ok",
            "version": "0.28.25",
            "health": health.json(),
            "review_log_schema_ok": True,
            "today_preview_ok": True,
            "review_rotation_ok": True,
            "first_phrase_type": first_type,
            "second_phrase_type": second_type,
            "production_database_touched": False,
        }
    )
)

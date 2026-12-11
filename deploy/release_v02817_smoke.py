"""Isolated no-network smoke check for v0.28.17 spaced review scope, journey logs, and queue progression."""

from datetime import datetime, timedelta, timezone
import json
import os
import socket

if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Release smoke requires DATABASE_URL=sqlite://")
os.environ.update(
    DEBUG="false",
    ADMIN_API_KEY="v02817-smoke-admin",
    JWT_SECRET_KEY="v02817-smoke-jwt-secret",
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
from app.config import get_settings
from app.models.daily import DailyContent
from app.models.memory import MemoryPolicy, MemoryState
from app.models.review_log import ReviewLog
from app.models.user import User, UserProgress
from app.models.word import Word
from app.routers.auth import create_token
from app.utils.activity import shanghai_today
from app.utils.memory_activity import issue_activity
from app.utils.memory_projection import public_memory

get_settings.cache_clear()
settings = get_settings()
if settings.APP_VERSION != "0.28.17":
    raise RuntimeError(f"Expected APP_VERSION=0.28.17, got {settings.APP_VERSION}")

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


def override_db():
    with smoke_sessions() as db:
        yield db


app_main.app.dependency_overrides[app_db.get_db] = override_db
ADMIN_HEADERS = {"X-API-Key": "v02817-smoke-admin"}

try:
    with TestClient(app_main.app) as client:
        resp = client.get("/api/v1/health")
        if resp.status_code != 200 or resp.json() != {"status": "ok", "version": "0.28.17"}:
            raise RuntimeError(f"Unexpected health response: {resp.status_code} {resp.text}")

        now = datetime.now(timezone.utc)
        yesterday = shanghai_today() - timedelta(days=1)
        acquired_at = (now - timedelta(days=10)).replace(tzinfo=None)
        acquired_on = yesterday - timedelta(days=10)

        with smoke_sessions() as db:
            db.merge(MemoryPolicy(id=1, mode="active"))
            user = User(
                openid="smoke-user",
                difficulty_preference="intermediate",
                onboarding_completed_at=acquired_at,
            )
            db.add(user)
            content = DailyContent(
                id=1,
                date=yesterday,
                theme_zh="日常咖啡馆",
                theme_en="Daily Cafe",
                category="daily",
                category_zh="日常",
                status="published",
                difficulty="intermediate",
                cefr_level="B1-B2",
            )
            db.add(content)
            db.flush()
            words = [
                Word(id=1, content_id=1, word="refill", meaning="续杯", phonetic="/riːˈfɪl/", example="Please refill my cup."),
                Word(id=2, content_id=1, word="napkin", meaning="餐巾纸", phonetic="/ˈnæpkɪn/", example="Pass me a napkin please."),
                Word(id=3, content_id=1, word="roast", meaning="烘焙", phonetic="/rəʊst/", example="We prefer medium roast beans."),
                Word(id=4, content_id=1, word="syrup", meaning="糖浆", phonetic="/ˈsɪrəp/", example="Add vanilla syrup to the latte."),
                Word(id=5, content_id=1, word="spoon", meaning="勺子", phonetic="/spuːn/", example="Use a clean spoon to stir."),
                Word(id=6, content_id=1, word="unseenword", meaning="未学干扰", phonetic="/ˌʌnˈsiːn/", example="Never pick unseenword here."),
            ]
            db.add_all(words)
            db.flush()

            # Formal learned words: 1 & 2 due; 3 & 4 consolidating later; 5 drifted excluded; 6 unlearned quiz-only.
            db.add_all([
                UserProgress(openid="smoke-user", word_id=1, mastery=1, review_excluded=False),
                UserProgress(openid="smoke-user", word_id=2, mastery=1, review_excluded=False),
                UserProgress(openid="smoke-user", word_id=3, mastery=2, review_excluded=False),
                UserProgress(openid="smoke-user", word_id=4, mastery=3, review_excluded=False),
                UserProgress(openid="smoke-user", word_id=5, mastery=5, review_excluded=True),
                MemoryState(openid="smoke-user", item_type="word", item_id=1, word_id=1, step=0, due_on=yesterday, acquired_on=acquired_on, acquired_at=acquired_at, review_excluded=False),
                MemoryState(openid="smoke-user", item_type="word", item_id=2, word_id=2, step=0, due_on=yesterday, acquired_on=acquired_on, acquired_at=acquired_at, review_excluded=False),
                MemoryState(openid="smoke-user", item_type="word", item_id=3, word_id=3, step=1, due_on=yesterday + timedelta(days=4), acquired_on=acquired_on, acquired_at=acquired_at, review_excluded=False),
                MemoryState(openid="smoke-user", item_type="word", item_id=4, word_id=4, step=2, due_on=yesterday + timedelta(days=8), acquired_on=acquired_on, acquired_at=acquired_at, review_excluded=False),
                MemoryState(openid="smoke-user", item_type="word", item_id=5, word_id=5, step=0, due_on=yesterday, acquired_on=acquired_on, acquired_at=acquired_at, review_excluded=False),
                MemoryState(openid="smoke-user", item_type="word", item_id=6, word_id=6, step=0, due_on=yesterday, acquired_on=acquired_on, acquired_at=acquired_at, review_excluded=False),
            ])
            db.commit()

            proj = public_memory(db, "smoke-user", now)
            by_id = {item.state.item_id: item.data for item in proj.items}
            if 6 in by_id:
                raise RuntimeError("Unlearned word appeared in public_memory projection")
            if not by_id.get(5, {}).get("review_excluded") or by_id[5].get("due"):
                raise RuntimeError(f"Drifted review_excluded row still exposed as due: {by_id.get(5)}")

            issue_activity(
                db,
                user,
                "smoke-unlearned-check",
                "review",
                [{"check_id": "word:6:0", "item_type": "word", "item_id": 6, "kind": "text", "accepted_answers": ["未学干扰"]}],
                {},
                {},
                now,
            )
            db.commit()

        token = create_token("smoke-user")
        auth_headers = {"Authorization": f"Bearer {token}"}

        unlearned_cp = client.post(
            "/api/v1/memory/checkpoint",
            headers=auth_headers,
            json={
                "version": 2,
                "activity_id": "smoke-unlearned-check",
                "source": "review",
                "items": [{"item_type": "word", "item_id": 6, "answers": [{"check_id": "word:6:0", "answer": "wrong"}]}],
            },
        )
        if unlearned_cp.status_code != 422:
            raise RuntimeError(f"Expected 422 for unlearned review checkpoint, got {unlearned_cp.status_code}: {unlearned_cp.text}")

        due_res = client.get(
            "/api/v1/review/due?memory_version=2&activity_id=smoke-act-1&queue_filter=due",
            headers=auth_headers,
        )
        if due_res.status_code != 200:
            raise RuntimeError(f"GET /review/due failed: {due_res.status_code} {due_res.text}")
        due_body = due_res.json()
        due_ids = [item["id"] for item in due_body["items"]]
        if due_ids != [1, 2] or due_body["total"] != 2:
            raise RuntimeError(f"Unexpected due queue: total={due_body['total']} ids={due_ids}")

        for item in due_body["items"]:
            for quiz in [item["stage2_quiz"], *item["review_quizzes"]]:
                option_texts = {opt["text"] for opt in (quiz.get("options") or [])}
                if option_texts & {"unseenword", "未学干扰"}:
                    raise RuntimeError(f"Unlearned distractor leaked into review quiz: {option_texts}")

        first_item = due_body["items"][0]
        answers = [{"check_id": q["check_id"], "answer": q["accepted_answers"][0]} for q in first_item["review_quizzes"]]
        complete_res = client.post(
            "/api/v1/review/complete",
            headers=auth_headers,
            json={
                "item_type": "word",
                "item_id": first_item["id"],
                "mastery": 4,
                "memory": {
                    **due_body["memory_activity"],
                    "items": [{"item_type": "word", "item_id": first_item["id"], "answers": answers}],
                },
            },
        )
        if complete_res.status_code != 200:
            raise RuntimeError(f"POST /review/complete failed: {complete_res.status_code} {complete_res.text}")

        due_next = client.get(
            "/api/v1/review/due?memory_version=2&activity_id=smoke-act-2&queue_filter=due",
            headers=auth_headers,
        )
        if due_next.status_code != 200:
            raise RuntimeError(f"Second GET /review/due failed: {due_next.status_code} {due_next.text}")
        next_ids = [item["id"] for item in due_next.json()["items"]]
        if next_ids != [2]:
            raise RuntimeError(f"Completed item still remained due: {next_ids}")

        journey_res = client.get("/api/v1/admin/users/smoke-user/learning-journey", headers=ADMIN_HEADERS)
        if journey_res.status_code != 200:
            raise RuntimeError(f"GET learning-journey failed: {journey_res.status_code} {journey_res.text}")
        journey = journey_res.json()
        review_events = [item for item in journey.get("timeline", []) if item.get("kind") == "review"]
        if journey.get("review_sessions", 0) < 1 or journey.get("reviewed_items", 0) < 1 or not review_events:
            raise RuntimeError(f"Learning journey missing review entry: {journey}")
        if review_events[0].get("event") != "review_completed":
            raise RuntimeError(f"Unexpected review journey event: {review_events[0]}")

        with smoke_sessions() as db:
            if db.query(ReviewLog).filter_by(openid="smoke-user").count() != 1:
                raise RuntimeError("Expected 1 persisted ReviewLog row")
finally:
    app_main.app.dependency_overrides.clear()
    app_db.engine, app_db.SessionLocal = orig_db_engine, orig_db_sessions
    app_main.engine = orig_main_engine
    smoke_engine.dispose()

print(json.dumps({
    "status": "ok",
    "version": settings.APP_VERSION,
    "health": {"status": "ok", "version": "0.28.17"},
    "formal_scope_verified": True,
    "learned_distractors_verified": True,
    "stateless_queue_verified": True,
    "learning_journey_review_verified": True,
}, ensure_ascii=False))

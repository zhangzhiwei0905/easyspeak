"""Isolated no-network smoke check for v0.28.4 learn continuation, known mastery skip, app downloads, and 04:00 late-night cutoff."""

from contextlib import ExitStack
from datetime import date, datetime, timedelta, timezone
import json
import os
import socket
from unittest.mock import patch

if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Release smoke requires DATABASE_URL=sqlite://")
os.environ.update(
    DEBUG="false",
    ADMIN_API_KEY="v0284-smoke-admin",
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
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import app.database as app_db
import app.main as app_main
import app.routers.daily as daily_router
import app.routers.learn as learn_router
import app.routers.review as review_router
import app.utils.checkin as checkin_util
import app.utils.conversation_schema as conv_schema
import app.utils.learning_progress as lp_util
import app.utils.memory as mem_util
import app.utils.memory_activity as mem_act
import app.utils.memory_schema as mem_schema
import app.utils.publication as pub_util
import app.utils.speaking_seed as spk_seed
from app.config import get_settings
from app.models.daily import DailyContent
from app.models.memory import MemoryPolicy
from app.models.phrase import Phrase
from app.models.user import User
from app.models.word import Word
from app.routers.auth import get_current_user
from app.utils.publication import SHANGHAI_TZ, checkin_deadline, study_business_date

get_settings.cache_clear()
settings = get_settings()
if settings.APP_VERSION != "0.28.4":
    raise RuntimeError(f"Expected APP_VERSION=0.28.4, got {settings.APP_VERSION}")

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


def override_db():
    with smoke_sessions() as db:
        yield db


def override_current_user(db=Depends(override_db)):
    return db.query(User).filter(User.openid == "smoke-user").one()


TEST_DAY = date(2026, 12, 8)
FIXED_NOW = datetime(2026, 12, 8, 10, 30, tzinfo=SHANGHAI_TZ)


class SmokeClock(datetime):
    value = FIXED_NOW

    @classmethod
    def now(cls, tz=None):
        return cls.value.astimezone(tz) if tz else cls.value.replace(tzinfo=None)


app_main.app.dependency_overrides[app_db.get_db] = override_db
app_main.app.dependency_overrides[get_current_user] = override_current_user

try:
    with ExitStack() as stack:
        for mod in (pub_util, daily_router, learn_router, review_router, mem_util, mem_act, checkin_util, lp_util):
            if hasattr(mod, "datetime"):
                stack.enter_context(patch.object(mod, "datetime", SmokeClock))
        with TestClient(app_main.app) as client:
            health = client.get("/api/v1/health")
            if health.status_code != 200 or health.json() != {"status": "ok", "version": "0.28.4"}:
                raise RuntimeError(f"Unexpected health response: {health.status_code} {health.text}")

            inspector = inspect(smoke_engine)
            for table_name in ("memory_states", "user_progress"):
                cols = {col["name"] for col in inspector.get_columns(table_name)}
                if "review_excluded" not in cols:
                    raise RuntimeError(f"Missing review_excluded column on {table_name}")

            dl = client.get("/api/v1/app/downloads")
            if dl.status_code != 200 or dl.headers.get("cache-control") != "no-store":
                raise RuntimeError(f"Unexpected downloads response: {dl.status_code} {dl.headers}")
            dl_json = dl.json()
            if "easyspeak-latest.apk" not in dl_json["android"]["url"] or "testflight.apple.com" not in dl_json["ios"]["url"]:
                raise RuntimeError(f"Unexpected downloads URLs: {dl_json}")

            late_night = datetime(2026, 12, 9, 2, 30, tzinfo=SHANGHAI_TZ)
            after_cutoff = datetime(2026, 12, 9, 4, 0, tzinfo=SHANGHAI_TZ)
            if study_business_date(late_night) != TEST_DAY:
                raise RuntimeError("02:30 Shanghai must belong to previous business date")
            if study_business_date(after_cutoff) != TEST_DAY + timedelta(days=1):
                raise RuntimeError("04:00 Shanghai must close previous business date")
            expected_deadline = datetime(2026, 12, 9, 4, 0, tzinfo=SHANGHAI_TZ).astimezone(timezone.utc)
            if checkin_deadline(TEST_DAY).astimezone(timezone.utc) != expected_deadline:
                raise RuntimeError("Unexpected checkin_deadline timestamp")

            with smoke_sessions() as db:
                db.add_all([
                    User(openid="smoke-user"),
                    MemoryPolicy(id=1, mode="active"),
                    DailyContent(
                        id=1,
                        date=TEST_DAY,
                        theme_zh="咖啡馆沟通",
                        theme_en="Cafe Chat",
                        category="life",
                        category_zh="生活场景",
                        status="published",
                    ),
                ])
                db.flush()
                db.add_all([
                    Word(id=1, content_id=1, word="espresso", meaning="浓缩咖啡", phonetic="/esˈpresəʊ/", example="One espresso, please."),
                    Word(id=2, content_id=1, word="refill", meaning="续杯", phonetic="/ˈriːfɪl/", example="Can I get a refill?"),
                    Word(id=3, content_id=1, word="napkin", meaning="餐巾纸"),
                    Word(id=4, content_id=1, word="receipt", meaning="收据"),
                    Phrase(id=1, content_id=1, phrase="to go", meaning="带走", explanation="点单常用表达"),
                ])
                db.commit()

            sess_res = client.post(
                "/api/v1/learn/session",
                json={"content_id": 1, "learn_type": "word", "memory_version": 2, "activity_id": "smoke-known"},
            )
            if sess_res.status_code != 200 or sess_res.json().get("other_type_completed") is not False:
                raise RuntimeError(f"Unexpected learn session response: {sess_res.status_code} {sess_res.text}")
            sess = sess_res.json()
            items = sess["items"]
            known_word_id = items[0]["id"]
            mem_items = [
                {"item_type": "word", "item_id": known_word_id, "known": True, "answers": []},
            ]
            for it in items[1:]:
                mem_items.append({
                    "item_type": "word",
                    "item_id": it["id"],
                    "answers": [
                        {"check_id": f"word:{it['id']}:stage2", "answer": it["stage2_quiz"]["answer"]},
                        {"check_id": f"word:{it['id']}:stage3", "answer": it["stage3_quiz"]["answer"]},
                        {"check_id": f"word:{it['id']}:stage4", "answer": it["stage4_quiz"]["correct_phrase"]},
                    ],
                })
            prog_res = client.post(
                "/api/v1/learn/progress",
                json={
                    "content_id": 1,
                    "learn_type": "word",
                    "memory": {**sess["memory_activity"], "items": mem_items},
                    "items": [
                        {"item_type": "word", "item_id": it["id"], "mastery": 5 if idx == 0 else 4, "known": idx == 0}
                        for idx, it in enumerate(items)
                    ],
                },
            )
            if prog_res.status_code != 200:
                raise RuntimeError(f"learn/progress failed: {prog_res.status_code} {prog_res.text}")

            SmokeClock.value = FIXED_NOW + timedelta(days=30)
            ov = client.get("/api/v1/review/overview?year=2027&month=1")
            if ov.status_code != 200 or ov.json().get("excluded_count") != 1:
                raise RuntimeError(f"Unexpected review overview: {ov.status_code} {ov.text}")
            excl = client.get("/api/v1/review/excluded")
            if excl.status_code != 200 or [i["item_id"] for i in excl.json()["items"]] != [known_word_id]:
                raise RuntimeError(f"Unexpected excluded list: {excl.status_code} {excl.text}")
            restored = client.post("/api/v1/review/restore", json={"item_type": "word", "item_id": known_word_id})
            if restored.status_code != 200 or not restored.json().get("restored"):
                raise RuntimeError(f"Restore failed: {restored.status_code} {restored.text}")
            if client.get("/api/v1/review/excluded").json()["total"] != 0:
                raise RuntimeError("Excluded list must be empty after restore")

        print(json.dumps({
            "status": "ok",
            "version": "0.28.4",
            "health": {"status": "ok", "version": "0.28.4"},
            "review_excluded_columns_verified": True,
            "app_downloads_verified": True,
            "late_night_0400_cutoff_verified": True,
            "known_mastery_and_restore_verified": True,
        }))
finally:
    app_main.app.dependency_overrides.clear()
    app_db.engine, app_db.SessionLocal = orig_db_engine, orig_db_sessions
    app_main.engine = orig_main_engine
    smoke_engine.dispose()

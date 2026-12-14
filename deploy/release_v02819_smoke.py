"""Isolated no-network smoke check for v0.28.19 Bark admin notifications."""

import json
import os
import socket
from datetime import date, datetime, timezone
from unittest.mock import AsyncMock, patch

if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Release smoke requires DATABASE_URL=sqlite://")
os.environ.update(
    DEBUG="false",
    ADMIN_API_KEY="v02819-smoke-admin",
    SMTP_HOST="",
    SMTP_USER="",
    SMTP_PASSWORD="",
    ALIYUN_PNS_KEY_ID="",
    ALIYUN_PNS_KEY_SECRET="",
    ALIYUN_PNS_SIGN_NAME="",
    OTP_DEV_ALLOW="true",
    REVIEW_TEST_PHONE="13900009999",
    REVIEW_TEST_CODE="666666",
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
import app.utils.conversation_schema as conv_schema
import app.utils.memory_schema as mem_schema
import app.utils.speaking_seed as spk_seed
from app.config import get_settings
from app.models.daily import DailyContent
from app.models.memory import MemoryPolicy
from app.models.phrase import Phrase
from app.models.user import UserProgress
from app.models.word import Word
from app.utils import aliyun_sms, bark as bark_utils, gen_jobs, ratelimit

get_settings.cache_clear()
settings = get_settings()
if settings.APP_VERSION != "0.28.19":
    raise RuntimeError(f"Expected APP_VERSION=0.28.19, got {settings.APP_VERSION}")

DAY = date(2026, 12, 14)
NOW = datetime(2026, 12, 14, 6, 0, tzinfo=timezone.utc)


class _SmokeClock(datetime):
    @classmethod
    def now(cls, tz=None):
        return NOW.astimezone(tz) if tz else NOW.replace(tzinfo=None)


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


def override_db():
    with smoke_sessions() as db:
        yield db


app_main.app.dependency_overrides[app_db.get_db] = override_db
ADMIN_HEADERS = {"X-API-Key": "v02819-smoke-admin"}
sent_calls = []


def fake_send(**kwargs):
    sent_calls.append(kwargs)
    return {"ok": True, "message": "发送成功", "latency_ms": 15}


try:
    aliyun_sms._local_otp.clear()
    ratelimit._buckets.clear()
    with (
        patch("app.utils.bark.send_bark_notification", side_effect=fake_send),
        patch("app.routers.learn.datetime", _SmokeClock),
        patch("app.utils.publication.datetime", _SmokeClock),
        patch("app.utils.bark.datetime", _SmokeClock),
        patch("app.routers.learn._learn_distractors", AsyncMock(return_value=["干扰一", "干扰二", "干扰三"])),
    ):
        with TestClient(app_main.app) as client:
            health_res = client.get("/api/v1/health")
            if health_res.status_code != 200 or health_res.json() != {"status": "ok", "version": "0.28.19"}:
                raise RuntimeError(f"Unexpected health response: {health_res.status_code} {health_res.text}")

            with smoke_sessions() as db:
                db.add_all([
                    MemoryPolicy(id=1, mode="disabled"),
                    DailyContent(
                        id=1,
                        date=DAY,
                        theme_zh="咖啡馆与寒暄",
                        theme_en="Coffee & Small Talk",
                        category="life",
                        category_zh="生活场景",
                        status="published",
                    ),
                    Phrase(id=1, content_id=1, phrase="For here or to go?", meaning="堂食还是带走？", explanation="点单常用语"),
                    Word(id=1, content_id=1, word="barista", meaning="咖啡师"),
                ])
                db.commit()

            put_res = client.put(
                "/api/v1/admin/bark/config",
                headers=ADMIN_HEADERS,
                json={
                    "enabled": True,
                    "url": "https://api.day.app/SmokeSecretKey9876/这里改成你自己的推送内容",
                    "notify_register": True,
                    "notify_checkin": True,
                    "group": "EasySpeakSmoke",
                },
            )
            if put_res.status_code != 200:
                raise RuntimeError(f"PUT /admin/bark/config failed: {put_res.status_code} {put_res.text}")
            put_body = put_res.json()
            if put_body.get("url_preview") != "https://api.day.app/Smok****9876" or "SmokeSecretKey9876" in json.dumps(put_body):
                raise RuntimeError(f"Bark URL masking mismatch: {put_body}")

            get_res = client.get("/api/v1/admin/bark/config", headers=ADMIN_HEADERS)
            if get_res.status_code != 200 or not get_res.json().get("enabled"):
                raise RuntimeError(f"GET /admin/bark/config failed: {get_res.status_code} {get_res.text}")

            test_res = client.post("/api/v1/admin/bark/test", headers=ADMIN_HEADERS, json={})
            if test_res.status_code != 200 or not test_res.json().get("ok"):
                raise RuntimeError(f"POST /admin/bark/test failed: {test_res.status_code} {test_res.text}")
            if len(sent_calls) != 1:
                raise RuntimeError(f"Expected 1 test notification call, got {len(sent_calls)}")

            # New user SMS registration -> should send registration notification
            sms_send = client.post("/api/v1/auth/sms/send", json={"phone": "13800001111"})
            if sms_send.status_code != 200 or not sms_send.json().get("dev_code"):
                raise RuntimeError(f"POST /auth/sms/send failed: {sms_send.status_code} {sms_send.text}")
            sms_login = client.post(
                "/api/v1/auth/sms/login",
                json={"phone": "13800001111", "code": sms_send.json()["dev_code"]},
                headers={"x-client-platform": "ios"},
            )
            if sms_login.status_code != 200 or not sms_login.json().get("is_new_user"):
                raise RuntimeError(f"POST /auth/sms/login failed: {sms_login.status_code} {sms_login.text}")
            if len(sent_calls) != 2 or "138****1111（手机号）" not in sent_calls[1].get("body", ""):
                raise RuntimeError(f"Expected Bark registration push, got {sent_calls}")
            token = sms_login.json()["token"]
            openid = sms_login.json()["openid"]

            # Review test account -> should NOT send Bark notification
            review_login = client.post(
                "/api/v1/auth/sms/login",
                json={"phone": "13900009999", "code": "666666"},
            )
            if review_login.status_code != 200 or not review_login.json().get("is_new_user"):
                raise RuntimeError(f"Review test SMS login failed: {review_login.status_code} {review_login.text}")
            if len(sent_calls) != 2:
                raise RuntimeError(f"Review test account triggered Bark push unexpectedly: {sent_calls}")

            # Learn completion -> check-in push once, duplicate same day skipped
            with smoke_sessions() as db:
                db.add_all([
                    UserProgress(openid=openid, phrase_id=1, mastery=4),
                    UserProgress(openid=openid, word_id=1, mastery=4),
                ])
                db.commit()

            report_payload = {
                "content_id": 1,
                "learn_type": "phrase",
                "total_items": 1,
                "first_pass_correct": 1,
                "retry_correct": 0,
                "duration_seconds": 45,
                "mastery_distribution": {"forgot": 0, "fuzzy": 0, "remembered": 0, "solid": 1},
            }
            auth_headers = {"Authorization": f"Bearer {token}", "x-client-platform": "ios"}
            r1 = client.post("/api/v1/learn/report", headers=auth_headers, json=report_payload)
            if r1.status_code != 200 or not (r1.json().get("check_in") or {}).get("checked_in"):
                raise RuntimeError(f"POST /learn/report (phrase) failed: {r1.status_code} {r1.text}")
            if len(sent_calls) != 3 or "咖啡馆与寒暄（短语课）" not in sent_calls[2].get("body", ""):
                raise RuntimeError(f"Expected Bark check-in push, got {sent_calls}")

            r2 = client.post(
                "/api/v1/learn/report",
                headers=auth_headers,
                json={**report_payload, "learn_type": "word"},
            )
            if r2.status_code != 200:
                raise RuntimeError(f"POST /learn/report (word) failed: {r2.status_code} {r2.text}")
            if len(sent_calls) != 3:
                raise RuntimeError(f"Duplicate same-day report triggered extra Bark push: {sent_calls}")
finally:
    app_main.app.dependency_overrides.clear()
    gen_jobs.SessionLocal = orig_jobs_sessions
    app_db.engine, app_db.SessionLocal = orig_db_engine, orig_db_sessions
    app_main.engine = orig_main_engine
    smoke_engine.dispose()

print(json.dumps({
    "status": "ok",
    "version": settings.APP_VERSION,
    "health": {"status": "ok", "version": "0.28.19"},
    "bark_admin_api_verified": True,
    "bark_registration_push_verified": True,
    "bark_review_test_skip_verified": True,
    "bark_checkin_push_verified": True,
    "bark_duplicate_checkin_skip_verified": True,
}, ensure_ascii=False))

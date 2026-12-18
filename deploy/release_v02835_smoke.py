"""Isolated no-network smoke check for v0.28.35 release."""

import json
import os
from pathlib import Path
import re
import socket
import sys

if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Release smoke requires DATABASE_URL=sqlite://")
os.environ.update(
    DEBUG="false",
    ADMIN_API_KEY="v02835-smoke-admin",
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

from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import create_engine  # noqa: E402
from sqlalchemy.orm import sessionmaker  # noqa: E402
from sqlalchemy.pool import StaticPool  # noqa: E402

from app.config import get_settings  # noqa: E402

get_settings.cache_clear()
settings = get_settings()
if settings.APP_VERSION != "0.28.35":
    raise RuntimeError(f"Expected APP_VERSION=0.28.35, got {settings.APP_VERSION}")

from app.camp.registry import CAMP_LIST, all_camp_expressions, get_camp_day  # noqa: E402
import app.database as app_db  # noqa: E402
import app.main as app_main  # noqa: E402
from app.models.user import User  # noqa: E402
from app.routers.auth import get_current_user  # noqa: E402
import app.utils.conversation_recap as conv_recap  # noqa: E402
import app.utils.conversation_schema as conv_schema  # noqa: E402
import app.utils.gemini_relay as gemini_relay  # noqa: E402
import app.utils.memory_schema as mem_schema  # noqa: E402
import app.utils.qwen_relay as qwen_relay  # noqa: E402
import app.utils.speaking_seed as spk_seed  # noqa: E402
from app.utils import gen_jobs  # noqa: E402

if len(CAMP_LIST) != 8:
    raise RuntimeError(f"Expected 8 camps, got {len(CAMP_LIST)}")
for camp_item in CAMP_LIST:
    slug = camp_item["slug"]
    exprs = all_camp_expressions(slug)
    if len(exprs) != 48:
        raise RuntimeError(f"{slug}: expected 48 expressions, got {len(exprs)}")
    for d in range(1, 7):
        day_obj = get_camp_day(slug, d, None)
        for ex in day_obj["expressions"]:
            if len(re.findall(r"\[\[([^\]]+)\]\]", ex["en"])) != 1 or len(re.findall(r"\[\[([^\]]+)\]\]", ex["zh"])) != 1:
                raise RuntimeError(f"{slug} {ex['id']}: invalid slot brackets")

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


active_openid = "sms:13800008678"


def _mock_user():
    with smoke_sessions() as db:
        return db.query(User).filter(User.openid == active_openid).one()


app_main.app.dependency_overrides[app_db.get_db] = _iter_db
app_main.app.dependency_overrides[get_current_user] = _mock_user

ADMIN_HEADERS = {"X-API-Key": "v02835-smoke-admin"}

with TestClient(app_main.app) as client:
    with smoke_sessions() as db:
        db.add(User(openid="sms:13800008678", nickname="Smoke8678"))
        db.commit()

    health = client.get("/api/v1/health")
    if health.status_code != 200 or health.json() != {"status": "ok", "version": "0.28.35"}:
        raise RuntimeError(f"Unexpected health: {health.status_code} {health.text}")

    catalog = client.get("/api/v1/admin/camp/catalog", headers=ADMIN_HEADERS)
    if catalog.status_code != 200 or len(catalog.json().get("items", [])) != 8:
        raise RuntimeError(f"Unexpected catalog: {catalog.status_code} {catalog.text}")

    living_preview = client.get("/api/v1/camp/living")
    if living_preview.status_code != 200 or not living_preview.json().get("preview_only"):
        raise RuntimeError(f"Unexpected Ep2 preview: {living_preview.status_code} {living_preview.text}")

    blocked = client.post("/api/v1/camp/living/enroll", json={"channel": "free"})
    if blocked.status_code != 403 or blocked.json().get("detail", {}).get("code") != "camp_coming_soon":
        raise RuntimeError(f"Expected coming_soon 403, got {blocked.status_code} {blocked.text}")

    upd = client.put(
        "/api/v1/admin/camp/settings?slug=living",
        headers=ADMIN_HEADERS,
        json={"slug": "living", "release_status": "public", "price_cents": 990, "original_price_cents": 1990},
    )
    if upd.status_code != 200 or upd.json().get("price_cents") != 990:
        raise RuntimeError(f"Failed to update Ep2 settings: {upd.status_code} {upd.text}")

    pay_req = client.post("/api/v1/camp/living/enroll", json={"channel": "free"})
    if pay_req.status_code != 402:
        raise RuntimeError(f"Expected 402 on paid camp free enroll, got {pay_req.status_code}")

    gen = client.post(
        "/api/v1/admin/camp/redeem-codes",
        headers=ADMIN_HEADERS,
        json={"slug": "living", "count": 1},
    )
    code = gen.json()["codes"][0]["code"]
    red = client.post("/api/v1/quota/redeem", json={"code": code})
    if red.status_code != 200 or red.json().get("camp_slug") != "living":
        raise RuntimeError(f"Failed quota redeem for Ep2: {red.status_code} {red.text}")

print(json.dumps({
    "status": "ok",
    "version": "0.28.35",
    "camps": 8,
    "coming_soon_gate": "verified",
    "pricing_and_redeem": "verified",
    "production_database_touched": False,
}))

"""Isolated no-network smoke check for v0.28.31 release."""

import json
import os
from pathlib import Path
import socket
import sys

if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Release smoke requires DATABASE_URL=sqlite://")
os.environ.update(
    DEBUG="false",
    ADMIN_API_KEY="v02831-smoke-admin",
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
from sqlalchemy import create_engine, inspect as sa_inspect  # noqa: E402
from sqlalchemy.orm import sessionmaker  # noqa: E402
from sqlalchemy.pool import StaticPool  # noqa: E402

import app.database as app_db  # noqa: E402
import app.main as app_main  # noqa: E402
import app.utils.conversation_recap as conv_recap  # noqa: E402
import app.utils.conversation_schema as conv_schema  # noqa: E402
import app.utils.gemini_relay as gemini_relay  # noqa: E402
import app.utils.memory_schema as mem_schema  # noqa: E402
import app.utils.qwen_relay as qwen_relay  # noqa: E402
import app.utils.speaking_seed as spk_seed  # noqa: E402
from app.camp.travel_content import get_day  # noqa: E402
from app.config import get_settings  # noqa: E402
from app.utils import camp_ai, gen_jobs, speaking_evaluator  # noqa: E402

get_settings.cache_clear()
settings = get_settings()
if settings.APP_VERSION != "0.28.31":
    raise RuntimeError(f"Expected APP_VERSION=0.28.31, got {settings.APP_VERSION}")

d1_exprs = {item["id"]: item for item in get_day(1, "London")["expressions"]}
d1e4 = d1_exprs["d1e4"]
if (d1e4.get("slot") or {}).get("options_zh") != ["靠窗", "靠过道", "前排"]:
    raise RuntimeError(f"Unexpected d1e4 options_zh: {d1e4.get('slot')}")
if "[[靠窗]]" not in d1e4.get("zh", ""):
    raise RuntimeError(f"Expected [[靠窗]] in d1e4 zh: {d1e4.get('zh')}")

if camp_ai._extract_json_dict('Here:\n```json\n{"reply":"Hi"}\n```') != {"reply": "Hi"}:
    raise RuntimeError("Expected camp_ai._extract_json_dict to parse fenced JSON")

fenced_eval = """```json
{
  "dimension_scores": {
    "semantic_accuracy": 28,
    "grammar": 23,
    "expression_flow": 18,
    "naturalness": 14,
    "context_fit": 9
  },
  "corrected_translation": "Could I have an aisle seat, please?",
  "most_natural_version": "Could I get an aisle seat, please?",
  "alternative_versions": [],
  "diagnoses": [],
  "overall_comment_zh": "表达清晰自然。",
  "retry_focus": "继续保持完整礼貌句型。"
}
```"""
parsed_eval = speaking_evaluator._parse_payload(fenced_eval)
if parsed_eval.corrected_translation != "Could I have an aisle seat, please?":
    raise RuntimeError("Unexpected parsed evaluation payload")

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
    if health.status_code != 200 or health.json() != {"status": "ok", "version": "0.28.31"}:
        raise RuntimeError(f"Unexpected health: {health.status_code} {health.text}")

    expected_tables = {
        "camp_orders",
        "camp_enrollments",
        "camp_redeem_codes",
        "camp_day_progress",
        "camp_attempts",
        "camp_roleplay_sessions",
    }
    actual_tables = set(sa_inspect(smoke_engine).get_table_names())
    if not expected_tables.issubset(actual_tables):
        raise RuntimeError(f"Missing camp tables: {sorted(expected_tables - actual_tables)}")

    r = client.get("/api/v1/admin/camp/settings", headers={"X-API-Key": "v02831-smoke-admin"})
    if r.status_code != 200:
        raise RuntimeError(f"Admin camp settings failed: {r.status_code} {r.text}")
    cfg = r.json()
    if not (
        cfg.get("enabled") is True
        and cfg.get("public") is False
        and cfg.get("allowlist") == "8678"
        and cfg.get("price_cents") == 0
        and cfg.get("original_price_cents") == 990
    ):
        raise RuntimeError(f"Unexpected camp settings: {cfg}")

    r_me_no_hdr = client.get("/api/v1/camp/me")
    if r_me_no_hdr.status_code != 422:
        raise RuntimeError(f"Expected 422 without auth header on /api/v1/camp/me, got {r_me_no_hdr.status_code}")

    r_me = client.get("/api/v1/camp/me", headers={"Authorization": "Bearer invalid"})
    if r_me.status_code != 401:
        raise RuntimeError(f"Expected 401 with invalid Bearer on /api/v1/camp/me, got {r_me.status_code}")

print(json.dumps({
    "status": "ok",
    "version": "0.28.31",
    "camp_gate": "allowlist-8678",
    "production_database_touched": False,
}))

"""Isolated no-network smoke check for v0.29.3."""

from datetime import date, datetime, timedelta, timezone
import os
from pathlib import Path
import socket
import sqlite3
import tempfile
from types import SimpleNamespace

if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Release smoke requires DATABASE_URL=sqlite://")
os.environ.update(
    DEBUG="false",
    ADMIN_API_KEY="v0293-smoke-admin",
    SMTP_HOST="",
    SMTP_USER="",
    SMTP_PASSWORD="",
    OTP_DEV_ALLOW="true",
    OSS_BUCKET="",
    ECDICT_DB_PATH="/tmp/nonexistent-ecdict-smoke.sqlite",
    CONVERSATION_ALLOWED_ORIGINS="http://testserver",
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

import app.main as app_main
import app.models  # noqa: F401
from app.config import get_settings
from app.database import Base, get_db
from app.models.daily import DailyContent
from app.models.dict_word import DictWord
from app.models.memory import MemoryAssessment, MemoryPolicy
from app.models.user import User
from app.models.word import Word
from app.routers import review as review_router
from app.utils import ecdict, memory as memory_utils
from app.utils.activity import SHANGHAI_TZ

get_settings.cache_clear()
settings = get_settings()
if settings.APP_VERSION != "0.29.3":
    raise RuntimeError(f"Expected APP_VERSION=0.29.3, got {settings.APP_VERSION}")

# 1. Missing ECDICT file degrades cleanly to None.
ecdict.close_ecdict_connections()
if ecdict.lookup_ecdict("boarding") is not None:
    raise RuntimeError("Expected None when ECDICT_DB_PATH does not exist")

smoke_engine = create_engine(
    "sqlite://",
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
)
SmokeSession = sessionmaker(bind=smoke_engine, expire_on_commit=False, autoflush=False)
Base.metadata.create_all(smoke_engine)


def override_get_db():
    with SmokeSession() as db:
        yield db


app_main.app.dependency_overrides[get_db] = override_get_db

with tempfile.TemporaryDirectory(prefix="v0293-smoke-") as tmpdir:
    ecdict_file = Path(tmpdir) / "smoke-ecdict.sqlite"
    conn = sqlite3.connect(str(ecdict_file))
    conn.execute(
        "CREATE TABLE entries ("
        "word TEXT PRIMARY KEY, "
        "phonetic TEXT, "
        "translation TEXT, "
        "exchange TEXT"
        ") WITHOUT ROWID"
    )
    conn.executemany(
        "INSERT INTO entries(word, phonetic, translation, exchange) VALUES (?, ?, ?, ?)",
        [
            ("board", "bɔːrd", "n. 木板；董事会\\nv. 登机；上船", "d:boarded/p:boarded/i:boarding/3:boards"),
            ("boarding", "ˈbɔːrdɪŋ", "n. 木板；寄宿", "0:board/1:i"),
        ],
    )
    conn.commit()
    conn.close()

    os.environ["ECDICT_DB_PATH"] = str(ecdict_file)
    get_settings.cache_clear()
    ecdict.close_ecdict_connections()

    with TestClient(app_main.app) as client:
        # 2. Health endpoint matches v0.29.3.
        resp = client.get("/api/v1/health")
        if resp.status_code != 200:
            raise RuntimeError(f"Health endpoint failed: {resp.status_code} {resp.text}")
        if resp.json() != {"status": "ok", "version": "0.29.3"}:
            raise RuntimeError(f"Unexpected health payload: {resp.json()}")

        # 3. Offline ECDICT lookup enriches lemma & caches in dict_words with no network.
        lookup_resp = client.get("/api/v1/dict/lookup", params={"word": "boarding"})
        if lookup_resp.status_code != 200:
            raise RuntimeError(f"Dict lookup failed: {lookup_resp.status_code} {lookup_resp.text}")
        payload = lookup_resp.json()
        joined = "\n".join(payload.get("translation") or [])
        if "原形 board（现在分词）" not in joined:
            raise RuntimeError(f"Expected lemma note in ECDICT lookup payload, got: {payload}")

        # Remove ECDICT file to prove second lookup hits dict_words cache.
        ecdict_file.unlink()
        ecdict.close_ecdict_connections()
        cached_resp = client.get("/api/v1/dict/lookup", params={"word": "boarding"})
        if cached_resp.status_code != 200 or cached_resp.json() != payload:
            raise RuntimeError(f"Expected cached dict_words hit, got: {cached_resp.status_code} {cached_resp.text}")

# 4. Load-balancing due date distribution and 30d mastered skip.
today = datetime.now(SHANGHAI_TZ).date()
crowded = {today + timedelta(days=offset): 10 for offset in range(25, 36)}
crowded[today + timedelta(days=33)] = 0
picked = memory_utils.choose_balanced_due_on(today, 4, crowded)
if picked != today + timedelta(days=33):
    raise RuntimeError(f"Expected load balancer to pick least-loaded day +33, got {picked}")

now = datetime.now(timezone.utc)
with SmokeSession() as db:
    if db.query(DictWord).filter_by(word="boarding").count() != 1:
        raise RuntimeError("Expected boarding cached once in dict_words")
    user = User(openid="v0293-smoke-user")
    policy = db.get(MemoryPolicy, 1)
    if policy is None:
        db.add(MemoryPolicy(id=1, mode="active"))
    else:
        policy.mode = "active"
    daily = DailyContent(
        date=today - timedelta(days=1),
        theme_zh="烟雾测试",
        theme_en="smoke test",
        category="daily",
        category_zh="日常",
        status="published",
    )
    db.add_all([user, daily])
    db.flush()
    word = Word(content_id=daily.id, word="board", meaning="登机", phonetic="/bɔːrd/")
    db.add(word)
    db.flush()
    db.add(MemoryAssessment(
        openid=user.openid,
        activity_id="smoke-review-30d",
        source="review",
        item_type="word",
        item_id=word.id,
        required_checks=[{"check_id": "smoke-chk", "question_type": "meaning_choice", "expected": "登机"}],
        opened_at=now,
        opened_on=today,
        base_version=0,
        base_due_on=None,
    ))
    db.commit()
    decision = memory_utils.apply_review_skip_mastery(
        db, user, "smoke-review-30d", "word", word.id, now,
    )
    db.commit()
    state = decision.current
    if state["step"] != 4 or state["review_excluded"] is not False:
        raise RuntimeError(f"Unexpected mastered_30d state: {state}")
    due_delta = (date.fromisoformat(state["due_on"]) - today).days
    if not (25 <= due_delta <= 35):
        raise RuntimeError(f"Expected due_on in 25..35d, got delta={due_delta} ({state['due_on']})")

# 5. Prioritized due-queue mixes fresh/low-step (3) with backlog (1) and respects limit.
def make_item(item_id: int, due_on: date, step: int, pending_error: bool = False):
    return SimpleNamespace(
        state=SimpleNamespace(
            item_type="word",
            item_id=item_id,
            due_on=due_on,
            step=step,
            pending_error=pending_error,
        )
    )

sample_items = (
    [make_item(i, today, 0) for i in range(1, 20)]
    + [make_item(100 + i, today - timedelta(days=10 + i), 2) for i in range(1, 10)]
)
prioritized = review_router._prioritize_due_items(sample_items, today)[:20]
if len(prioritized) != 20:
    raise RuntimeError(f"Expected 20 prioritized items, got {len(prioritized)}")
if prioritized[3].state.item_id < 100:
    raise RuntimeError(f"Expected 4th item to come from backlog, got {prioritized[3].state}")

ecdict.close_ecdict_connections()
app_main.app.dependency_overrides.clear()
print("SMOKE_OK v0.29.3")

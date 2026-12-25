"""Isolated no-network smoke check for v0.29.18 camp goal editing and level removal."""

from datetime import date, datetime
import os
import socket

if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Release smoke requires DATABASE_URL=sqlite://")
os.environ.update(
    DEBUG="false",
    ADMIN_API_KEY="v02918-smoke-admin",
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

from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import app.models  # noqa: F401
from app.camp.registry import get_camp_day
from app.config import get_settings
from app.database import Base, get_db
from app.models.camp import CampDayProgress, CampEnrollment
from app.models.user import User
from app.routers import camp
from app.routers.auth import get_current_user
from app.utils import camp_ai

get_settings.cache_clear()
settings = get_settings()
assert settings.APP_VERSION == "0.29.18", f"Expected APP_VERSION=0.29.18, got {settings.APP_VERSION}"

# Verify roleplay prompt no longer branches on basic/advanced
prompt = camp_ai._build_turn_system_prompt(
    day=1,
    day_content=get_camp_day("travel", 1, "London"),
    city="London",
    tasks_state={"t1": False},
    complication_due=None,
    user_turns=0,
)
assert "难度 basic" not in prompt and "难度 advanced" not in prompt, prompt

engine = create_engine(
    "sqlite://",
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
)
Base.metadata.create_all(bind=engine)
SmokeSession = sessionmaker(bind=engine, expire_on_commit=True, autoflush=False)

openid = "v02918-smoke-user"
completed_ts = datetime(2026, 12, 24, 9, 0, 0)
with SmokeSession() as db:
    db.add(User(openid=openid, nickname="Smoke"))
    enr = CampEnrollment(
        openid=openid,
        camp_slug="travel",
        status="active",
        destination="London",
        depart_window="1m",
        level="basic",
        start_date=date(2026, 12, 24),
        expires_on=date(2026, 12, 31),
    )
    db.add(enr)
    db.flush()
    db.add(CampDayProgress(
        enrollment_id=enr.id,
        day=0,
        steps_json='{"goal":{"done_at":"2026-12-24T09:00:00Z","score":100}}',
        started_at=completed_ts,
        completed_at=completed_ts,
        score=85,
    ))
    db.commit()

app = FastAPI()
app.include_router(camp.router, prefix="/api/v1/camp")


def override_db():
    with SmokeSession() as s:
        yield s


def override_user(db=Depends(get_db)):
    return db.query(User).filter(User.openid == openid).one()


app.dependency_overrides[get_db] = override_db
app.dependency_overrides[get_current_user] = override_user
client = TestClient(app)

resp = client.post("/api/v1/camp/travel/onboarding", json={"destination": "Paris", "depart_window": "3m"})
assert resp.status_code == 200, resp.text
enr_out = resp.json()["enrollment"]
assert enr_out["status"] == "active" and enr_out["destination"] == "Paris" and enr_out["depart_window"] == "3m", enr_out

legacy = client.post("/api/v1/camp/travel/onboarding", json={"destination": "Tokyo", "depart_window": "2w", "level": "advanced"})
assert legacy.status_code == 200, legacy.text

with SmokeSession() as db:
    enr = db.query(CampEnrollment).filter_by(openid=openid).one()
    d0 = db.query(CampDayProgress).filter_by(enrollment_id=enr.id, day=0).one()
    assert enr.destination == "Tokyo" and enr.depart_window == "2w" and enr.level == "basic", (enr.destination, enr.depart_window, enr.level)
    assert d0.completed_at == completed_ts, d0.completed_at

print("SMOKE_OK v0.29.18")

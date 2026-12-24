"""Isolated no-network smoke check for v0.29.16 camp finished persistence and read-only guards."""

from datetime import date, datetime, timedelta
import json
import os
import socket

if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Release smoke requires DATABASE_URL=sqlite://")
os.environ.update(
    DEBUG="false",
    ADMIN_API_KEY="v02916-smoke-admin",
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
from app.config import get_settings
from app.database import Base, get_db
from app.models.camp import CampDayProgress, CampEnrollment, CampRoleplaySession
from app.models.quota import UserQuota
from app.models.user import User
from app.routers import camp
from app.routers.auth import get_current_user

get_settings.cache_clear()
settings = get_settings()
assert settings.APP_VERSION == "0.29.16", f"Expected APP_VERSION=0.29.16, got {settings.APP_VERSION}"

engine = create_engine(
    "sqlite://",
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
)
Base.metadata.create_all(bind=engine)
SmokeSession = sessionmaker(bind=engine, expire_on_commit=True, autoflush=False)

openid = "v02916-smoke-user"
base_ts = datetime(2026, 12, 17, 8, 0, 0)
with SmokeSession() as db:
    db.add(User(openid=openid, nickname="Smoke"))
    db.add(UserQuota(openid=openid, balance_seconds=600, gifted_seconds=600))
    enr = CampEnrollment(
        openid=openid,
        camp_slug="travel",
        status="active",
        destination="Tokyo",
        depart_window="1m",
        level="basic",
        start_date=date(2026, 12, 17),
        expires_on=date(2026, 12, 24),
        unlock_all=True,
    )
    db.add(enr)
    db.flush()
    for d in range(1, 7):
        db.add(CampDayProgress(
            enrollment_id=enr.id,
            day=d,
            steps_json=json.dumps({"review": {"done_at": "2026-12-23T00:00:00Z"}}),
            started_at=base_ts + timedelta(days=d - 1),
            completed_at=base_ts + timedelta(days=d - 1, hours=1),
            score=85,
        ))
    db.add(CampDayProgress(
        enrollment_id=enr.id,
        day=7,
        steps_json=json.dumps({
            "weak_review": {"done_at": "2026-12-23T15:00:00Z", "score": 85},
            "final": {"done_at": "2026-12-23T15:10:00Z", "score": 88},
        }),
        started_at=base_ts + timedelta(days=6),
    ))
    db.add(CampRoleplaySession(
        enrollment_id=enr.id,
        day=7,
        status="completed",
        user_turns=3,
        passed=True,
        result_json=json.dumps({"dims": {"task": 100, "intel": 85, "resp": 85, "fluency": 85}}),
        ended_at=base_ts + timedelta(days=6, hours=1),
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

chk = client.post("/api/v1/camp/travel/days/7/checkin")
assert chk.status_code == 200 and chk.json()["finished"] is True and chk.json()["reward_seconds"] == 600, chk.text

with SmokeSession() as db:
    enr = db.query(CampEnrollment).filter_by(openid=openid).one()
    assert enr.status == "finished" and enr.finished_at is not None, (enr.status, enr.finished_at)
    quota = db.query(UserQuota).filter_by(openid=openid).one()
    assert quota.balance_seconds == 1200, quota.balance_seconds

d1 = client.get("/api/v1/camp/travel/days/1")
assert d1.status_code == 403 and d1.json()["detail"]["code"] == "camp_finished", (d1.status_code, d1.text)
rep = client.get("/api/v1/camp/travel/report")
assert rep.status_code == 200 and rep.json()["retake_allowed"] is False, rep.text
pb = client.get("/api/v1/camp/travel/phrasebook")
assert pb.status_code == 200 and pb.json()["enrollment_status"] == "finished", pb.text

print("SMOKE_OK v0.29.16")

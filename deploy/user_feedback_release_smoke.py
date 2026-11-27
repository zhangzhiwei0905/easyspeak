"""Isolated SQLite smoke for user feedback submission, admin acceptance (+600s) and idempotency."""

import json
import os
import socket

if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("User feedback smoke requires DATABASE_URL=sqlite://")
os.environ["DEBUG"] = "false"


def no_network(*args, **kwargs):
    raise RuntimeError("Network access forbidden in release smoke")


socket.create_connection = no_network
socket.socket.connect = no_network
socket.socket.connect_ex = no_network

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, inspect
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import app.models  # noqa: F401
from app.config import get_settings
from app.database import Base, get_db
from app.models.quota import QuotaTransaction, UserQuota
from app.models.user import User
from app.routers import auth, feedback

OWNER = "sms:13800138000"
ADMIN_HEADERS = {"X-API-Key": get_settings().ADMIN_API_KEY}

engine = create_engine(
    "sqlite://",
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
)
sessions = sessionmaker(bind=engine, expire_on_commit=False, autoflush=False)
Base.metadata.create_all(engine)

if "user_feedbacks" not in inspect(engine).get_table_names():
    raise RuntimeError("user_feedbacks table was not created")

with sessions() as db:
    db.add(User(openid=OWNER))
    db.commit()

app = FastAPI()
app.include_router(feedback.router, prefix="/api/v1/feedback")
app.include_router(feedback.admin_router, prefix="/api/v1/admin")


def database():
    with sessions() as db:
        yield db


app.dependency_overrides[get_db] = database
app.dependency_overrides[auth.get_current_user] = lambda: User(openid=OWNER)

with TestClient(app) as client:
    created = client.post("/api/v1/feedback", json={"content": "建议支持意见反馈采纳自动发奖"})
    if created.status_code != 201:
        raise RuntimeError(f"Feedback submit failed: {created.status_code}")
    fid = created.json()["id"]

    mine = client.get("/api/v1/feedback/mine")
    if mine.status_code != 200 or len(mine.json()["items"]) != 1:
        raise RuntimeError("Feedback mine failed")

    listed = client.get("/api/v1/admin/feedback?status=pending", headers=ADMIN_HEADERS)
    if listed.status_code != 200 or listed.json()["pending_count"] != 1:
        raise RuntimeError("Admin feedback list failed")

    accepted = client.post(
        f"/api/v1/admin/feedback/{fid}/accept",
        json={"note": "感谢反馈"},
        headers=ADMIN_HEADERS,
    )
    if accepted.status_code != 200 or accepted.json()["added_seconds"] != 600:
        raise RuntimeError(f"Admin feedback accept failed: {accepted.status_code}")

    dup = client.post(f"/api/v1/admin/feedback/{fid}/accept", headers=ADMIN_HEADERS)
    if dup.status_code != 409:
        raise RuntimeError(f"Duplicate accept was not blocked: {dup.status_code}")

with sessions() as db:
    quota = db.query(UserQuota).filter_by(openid=OWNER).one()
    txs = db.query(QuotaTransaction).filter_by(openid=OWNER, kind="feedback").all()
    if len(txs) != 1 or txs[0].amount_seconds != 600:
        raise RuntimeError("Quota transaction verification failed")

print(json.dumps({
    "feedback_table": True,
    "submit_and_list": True,
    "accept_added_seconds": 600,
    "duplicate_accept_blocked": True,
    "quota_balance_seconds": quota.balance_seconds,
    "production_database_touched": False,
}))

"""Isolated no-network smoke check for v0.29.19 self-service account deletion."""

import os
import socket

if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Release smoke requires DATABASE_URL=sqlite://")
os.environ.update(
    DEBUG="false",
    ADMIN_API_KEY="v02919-smoke-admin",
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

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import app.models  # noqa: F401
from app.config import get_settings
from app.database import Base, get_db
from app.models.account_deletion import AccountDeletionRecord
from app.models.user import User
from app.routers import admin, auth, user

get_settings.cache_clear()
settings = get_settings()
assert settings.APP_VERSION == "0.29.19", f"Expected APP_VERSION=0.29.19, got {settings.APP_VERSION}"

engine = create_engine(
    "sqlite://",
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
)


@event.listens_for(engine, "connect")
def _set_sqlite_pragma(dbapi_connection, _connection_record):
    cursor = dbapi_connection.cursor()
    cursor.execute("PRAGMA foreign_keys=ON")
    cursor.close()


Base.metadata.create_all(bind=engine)
SmokeSession = sessionmaker(bind=engine, expire_on_commit=True, autoflush=False)

with SmokeSession() as db:
    db.add_all([
        User(openid="sms:13800000001", register_platform="ios"),
        User(openid="sms:13800000002", register_platform="web"),
    ])
    db.commit()

app = FastAPI()
app.include_router(auth.router, prefix="/api/v1/auth")
app.include_router(user.router, prefix="/api/v1/user")
app.include_router(admin.router, prefix="/api/v1/admin")


def override_db():
    with SmokeSession() as s:
        yield s


app.dependency_overrides[get_db] = override_db
client = TestClient(app)

h1 = {"Authorization": f"Bearer {auth.create_token('sms:13800000001')}", "X-Client-Platform": "ios"}
h2 = {"Authorization": f"Bearer {auth.create_token('sms:13800000002')}", "X-Client-Platform": "web"}
admin_h = {"X-API-Key": "v02919-smoke-admin"}

bad = client.post("/api/v1/user/account/delete", headers=h1, json={"reasons": ["invalid_reason"]})
assert bad.status_code == 422, bad.text

ok1 = client.post(
    "/api/v1/user/account/delete",
    headers=h1,
    json={"reasons": ["not_enough_time"], "comment": "smoke feedback"},
)
assert ok1.status_code == 200 and ok1.json()["status"] == "ok", ok1.text

me1 = client.get("/api/v1/auth/me", headers=h1)
assert me1.status_code == 401, me1.text

ok2 = client.post("/api/v1/user/account/delete", headers=h2, json={})
assert ok2.status_code == 200 and ok2.json()["status"] == "ok", ok2.text

analytics = client.get("/api/v1/admin/users/analytics?days=14", headers=admin_h)
assert analytics.status_code == 200, analytics.text
ds = analytics.json()["deletion_summary"]
assert ds["total_deleted"] == 2 and ds["with_feedback_count"] == 1 and ds["no_reason_count"] == 1, ds

filtered = client.get("/api/v1/admin/users/deletions?reason=not_enough_time", headers=admin_h)
assert filtered.status_code == 200, filtered.text
body = filtered.json()
assert body["total"] == 2 and body["filtered_total"] == 1 and body["items"][0]["comment"] == "smoke feedback", body

with SmokeSession() as db:
    assert db.query(AccountDeletionRecord).count() == 2
    assert db.query(User).count() == 0

print("SMOKE_OK v0.29.19")

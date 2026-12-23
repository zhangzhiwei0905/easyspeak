"""Isolated no-network smoke check for v0.29.11 collection rename and FavoriteSentence API."""

import inspect
import os
import socket

if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Release smoke requires DATABASE_URL=sqlite://")
os.environ.update(
    DEBUG="false",
    ADMIN_API_KEY="v02911-smoke-admin",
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

import app.main as app_main
import app.models  # noqa: F401
from app.config import get_settings
from app.database import Base, get_db
from app.models.favorite import FavoriteSentence
from app.models.user import User
from app.routers import admin
from app.routers.auth import get_current_user

get_settings.cache_clear()
settings = get_settings()
assert settings.APP_VERSION == "0.29.11", f"Expected APP_VERSION=0.29.11, got {settings.APP_VERSION}"

smoke_engine = create_engine(
    "sqlite://",
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
)
Base.metadata.create_all(bind=smoke_engine)
SmokeSession = sessionmaker(bind=smoke_engine)
with SmokeSession() as db:
    db.add(User(openid="v02911-smoke-user"))
    db.commit()


def _smoke_db():
    db = SmokeSession()
    try:
        yield db
    finally:
        db.close()


def _smoke_user():
    with SmokeSession() as db:
        return db.query(User).filter(User.openid == "v02911-smoke-user").first()


app_main.app.dependency_overrides[get_db] = _smoke_db
app_main.app.dependency_overrides[get_current_user] = _smoke_user
try:
    with TestClient(app_main.app) as client:
        resp = client.get("/api/v1/health")
        assert resp.status_code == 200 and resp.json() == {"status": "ok", "version": "0.29.11"}, resp.text

        sample = "Could I get an iced oat latte? I’m in a rush / thanks!"
        add_res = client.post(
            "/api/v1/favorites/sentences",
            json={
                "text": sample,
                "source_type": "speaking",
                "source_label": "口语翻译 · 地道表达",
            },
        )
        assert add_res.status_code == 200 and add_res.json()["favorited"] is True, add_res.text
        created_id = add_res.json()["item"]["id"]

        # Normalization dedup + enrich missing fields
        enrich_res = client.post(
            "/api/v1/favorites/sentences",
            json={
                "text": "  could i get an iced oat latte? i'm in a rush / thanks!  ",
                "translation": "能给我来杯冰燕麦拿铁吗？",
                "note": "口语点单",
            },
        )
        assert enrich_res.status_code == 200 and enrich_res.json()["item"]["id"] == created_id, enrich_res.text
        assert enrich_res.json()["item"]["translation"] == "能给我来杯冰燕麦拿铁吗？", enrich_res.text

        ids_res = client.get("/api/v1/favorites/ids")
        assert ids_res.status_code == 200 and "sentences" in ids_res.json(), ids_res.text
        assert len(ids_res.json()["sentences"]) == 1, ids_res.text

        list_res = client.get("/api/v1/favorites?type=sentence")
        assert list_res.status_code == 200 and list_res.json()["total"] == 1, list_res.text

        del_res = client.delete("/api/v1/favorites/sentences", params={"text": sample})
        assert del_res.status_code == 200 and del_res.json()["favorited"] is False, del_res.text
        assert client.get("/api/v1/favorites?type=sentence").json()["total"] == 0
finally:
    app_main.app.dependency_overrides.pop(get_current_user, None)
    app_main.app.dependency_overrides.pop(get_db, None)

assert "FavoriteSentence" in inspect.getsource(admin.delete_user), "admin.delete_user missing FavoriteSentence"
assert FavoriteSentence.__tablename__ == "favorite_sentences"
print("SMOKE_OK v0.29.11")

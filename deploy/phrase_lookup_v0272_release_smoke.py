"""Isolated smoke check for v0.27.2 multi-word phrase & hyphenated lookup."""

import json
import os
import socket

if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Release smoke requires DATABASE_URL=sqlite://")
os.environ["DEBUG"] = "false"
os.environ["SMTP_HOST"] = ""
os.environ["SMTP_USER"] = ""
os.environ["SMTP_PASSWORD"] = ""
os.environ["OTP_DEV_ALLOW"] = "true"


def no_network(*args, **kwargs):
    raise RuntimeError("Network access forbidden in release smoke")


socket.create_connection = no_network
socket.socket.connect = no_network
socket.socket.connect_ex = no_network

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import app.models  # noqa: F401
from app.config import get_settings
from app.database import Base, get_db
from app.models.user import User
from app.routers import dictionary, favorites
from app.routers.auth import create_token

settings = get_settings()
if settings.APP_VERSION != "0.27.2":
    raise RuntimeError(f"Expected APP_VERSION=0.27.2, got {settings.APP_VERSION}")

# Verify Youdao fallback parsing chain offline
if dictionary._parse_youdao(
    {"ec": {"word": [{"trs": [{"tr": [{"l": {"i": ["conj. conj. 尽管"]}}]}]}]}},
    "even though",
)["translation"] != ["conj. 尽管"]:
    raise RuntimeError("Failed POS duplicate cleanup check")

if dictionary._parse_youdao(
    {"phrs": {"phrs": [{"phr": {"headword": {"l": {"i": "as soon as"}}, "trs": [{"tr": {"l": {"i": ["一……就……"]}}}]}}]}},
    "as soon as",
)["translation"] != ["一……就……"]:
    raise RuntimeError("Failed exact phrs match check")

if dictionary._parse_youdao({"fanyi": {"tran": "在另一方面"}}, "on the other hand")["translation"] != ["在另一方面"]:
    raise RuntimeError("Failed fanyi fallback check")

engine = create_engine(
    "sqlite://",
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
)
sessions = sessionmaker(bind=engine, expire_on_commit=False, autoflush=False)
Base.metadata.create_all(engine)

with sessions() as db:
    db.add(User(openid="smoke-user"))
    db.commit()

app = FastAPI()
app.include_router(dictionary.router, prefix="/api/v1/dict")
app.include_router(favorites.router, prefix="/api/v1/favorites")


def override_db():
    with sessions() as db:
        yield db


app.dependency_overrides[get_db] = override_db


async def fake_fetch(word: str):
    return {"phonetic": None, "translation": [f"释义：{word}"]}


dictionary._fetch_youdao = fake_fetch

token = create_token("smoke-user")
headers = {"Authorization": f"Bearer {token}"}

with TestClient(app) as client:
    r = client.get("/api/v1/dict/lookup", params={"word": "As  Soon As"})
    if r.status_code != 200 or r.json()["word"] != "as soon as":
        raise RuntimeError(f"Multi-word lookup failed: {r.status_code} {r.text}")

    r_hyp = client.get("/api/v1/dict/lookup", params={"word": "check-in"})
    if r_hyp.status_code != 200 or r_hyp.json()["word"] != "check-in":
        raise RuntimeError(f"Hyphenated lookup failed: {r_hyp.status_code} {r_hyp.text}")

    for bad in ("你好", "one two three four five six seven"):
        if client.get("/api/v1/dict/lookup", params={"word": bad}).status_code != 422:
            raise RuntimeError(f"Invalid query not rejected: {bad}")

    r_fav = client.post("/api/v1/favorites/dict", params={"word": "As soon as"}, headers=headers)
    if r_fav.status_code != 200 or not r_fav.json().get("favorited"):
        raise RuntimeError(f"Phrase favorite failed: {r_fav.status_code} {r_fav.text}")

    r_ids = client.get("/api/v1/favorites/ids", headers=headers)
    if "as soon as" not in (r_ids.json().get("dict_words") or []):
        raise RuntimeError(f"Favorite ids missing phrase: {r_ids.text}")

    r_del = client.delete("/api/v1/favorites/dict/as%20soon%20as", headers=headers)
    if r_del.status_code != 200 or r_del.json().get("favorited") is not False:
        raise RuntimeError(f"Favorite delete failed: {r_del.status_code} {r_del.text}")

print(json.dumps({"status": "ok", "version": settings.APP_VERSION}))

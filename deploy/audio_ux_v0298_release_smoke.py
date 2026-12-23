"""Isolated no-network smoke check for v0.29.8 dynamic TTS streaming & async L2 cache."""

import asyncio
import os
from pathlib import Path
import socket
import tempfile
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Release smoke requires DATABASE_URL=sqlite://")
os.environ.update(
    DEBUG="false",
    ADMIN_API_KEY="tts-smoke-admin",
    SMTP_HOST="",
    SMTP_USER="",
    SMTP_PASSWORD="",
    OTP_DEV_ALLOW="true",
    OSS_BUCKET="",
    ELEVENLABS_API_KEY="smoke-el-key",
    ELEVENLABS_TTS_ENABLED="true",
    TTS_PREWARM_ON_PUBLISH="false",
)


def no_network(*args, **kwargs):
    raise RuntimeError("Network access forbidden in release smoke")


socket.create_connection = no_network
socket.socket.connect = no_network
socket.socket.connect_ex = no_network

from fastapi.testclient import TestClient

import app.main as app_main
from app.config import get_settings
from app.routers import tts

get_settings.cache_clear()
settings = get_settings()
assert settings.APP_VERSION == "0.29.8", f"Expected 0.29.8, got {settings.APP_VERSION}"

fake_el = b"ID3-EL-" + b"\x00" * 700
fake_fish = b"ID3-FISH-" + b"\x00" * 700
fake_dict = b"ID3-DICT-" + b"\x00" * 700


def _fake_stream(chunks: list[bytes]):
    class _FakeCM:
        async def __aenter__(self):
            return SimpleNamespace(status_code=200)

        async def __aexit__(self, exc_type, exc, tb):
            return None

    async def _aiter():
        for chunk in chunks[1:]:
            yield chunk

    return _FakeCM(), SimpleNamespace(status_code=200), _aiter(), chunks[0]


with tempfile.TemporaryDirectory() as tmpdir:
    os.environ["TTS_CACHE_DIR"] = tmpdir
    get_settings.cache_clear()
    tts._reset_clients()
    tts._clear_caches()

    with TestClient(app_main.app) as client:
        resp = client.get("/api/v1/health")
        assert resp.status_code == 200 and resp.json() == {"status": "ok", "version": "0.29.8"}, resp.text

        # 1. Dynamic tier -> ElevenLabs stream -> L1 hit -> async L2 hit
        chunks = [fake_el[:300], fake_el[300:]]
        stream_mock = AsyncMock(return_value=_fake_stream(chunks))
        with patch.object(tts, "_open_elevenlabs_stream", stream_mock):
            rd = client.get("/api/v1/tts", params={"text": "Let's wrap up early.", "type": 2, "tier": "dynamic"})
            assert rd.status_code == 200, rd.text
            assert rd.content == fake_el
            assert rd.headers.get("x-tts-source") == "elevenlabs-eleven_v4_turbo-stream"
            assert rd.headers.get("x-accel-buffering") == "no"
            assert stream_mock.await_args.args[0]["model"] == "eleven_v4_turbo"

            rd_l1 = client.get("/api/v1/tts", params={"text": "Let's wrap up early.", "type": 2, "tier": "dynamic"})
            assert rd_l1.headers.get("x-tts-source") == "cache-l1"

            client.portal.call(tts._drain_bg_tasks)
            tts._clear_caches()
            rd_l2 = client.get("/api/v1/tts", params={"text": "Let's wrap up early.", "type": 2, "tier": "dynamic"})
            assert rd_l2.headers.get("x-tts-source") == "cache-l2"
            assert rd_l2.content == fake_el
            assert stream_mock.await_count == 1

        # 2. Dynamic stream failure falls back to Fish without poisoning L2
        before_files = set(Path(tmpdir).rglob("*.mp3"))
        with patch.object(tts, "_open_elevenlabs_stream", AsyncMock(return_value=None)), \
             patch.object(tts, "_fetch_fish", AsyncMock(return_value=fake_fish)):
            rf = client.get("/api/v1/tts", params={"text": "Dynamic fallback test.", "type": 2, "tier": "dynamic"})
            assert rf.status_code == 200 and rf.headers.get("x-tts-source") == "fish"
        assert set(Path(tmpdir).rglob("*.mp3")) == before_files

        # 3. Fixed tier -> eleven_v4 + async L2 persist
        el_mock = AsyncMock(return_value=fake_el)
        with patch.object(tts, "_fetch_elevenlabs", el_mock):
            r1 = client.get("/api/v1/tts", params={"text": "find a way forward", "type": 2})
            assert r1.status_code == 200 and r1.headers.get("x-tts-source") == "elevenlabs-eleven_v4"
            client.portal.call(tts._drain_bg_tasks)
            tts._clear_caches()
            r2 = client.get("/api/v1/tts", params={"text": "find a way forward", "type": 2})
            assert r2.status_code == 200 and r2.headers.get("x-tts-source") == "cache-l2"
            assert el_mock.await_count == 1

        # 4. Single word -> dict only
        with patch.object(tts, "_fetch_elevenlabs", AsyncMock()) as el_word, \
             patch.object(tts, "_fetch_dict_upstream", AsyncMock(return_value=fake_dict)):
            rw = client.get("/api/v1/tts", params={"text": "espresso", "type": 2})
            assert rw.status_code == 200 and rw.headers.get("x-tts-source") == "dict"
            el_word.assert_not_awaited()

print("SMOKE_OK v0.29.8")

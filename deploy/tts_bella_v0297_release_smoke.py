"""Isolated no-network smoke check for v0.29.7 ElevenLabs Bella v4/v4_turbo TTS & OSS cache."""

import os
from pathlib import Path
import socket
import tempfile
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
from app.utils import oss, speaking_audio, tts_prewarm

get_settings.cache_clear()
settings = get_settings()
assert settings.APP_VERSION == "0.29.7", f"Expected 0.29.7, got {settings.APP_VERSION}"
assert settings.ELEVENLABS_TTS_FIXED_MODEL == "eleven_v4"
assert settings.ELEVENLABS_TTS_DYNAMIC_MODEL == "eleven_v4_turbo"
assert settings.ELEVENLABS_TTS_VOICE_US == "hpp4J3VqNfWAUOO0d1Us"
assert {"eleven_v4", "eleven_v4_turbo"}.issubset(speaking_audio.TTS_MODEL_IDS)
assert oss.tts_key("fixed/a.mp3") == "easyspeak/tts/fixed/a.mp3"

fake_el = b"ID3-EL-" + b"\x00" * 700
fake_fish = b"ID3-FISH-" + b"\x00" * 700
fake_dict = b"ID3-DICT-" + b"\x00" * 700

with tempfile.TemporaryDirectory() as tmpdir:
    os.environ["TTS_CACHE_DIR"] = tmpdir
    get_settings.cache_clear()
    tts._reset_clients()
    tts._clear_caches()

    with TestClient(app_main.app) as client:
        resp = client.get("/api/v1/health")
        assert resp.status_code == 200 and resp.json() == {"status": "ok", "version": "0.29.7"}, resp.text

        # 1. Fixed multi-word bare phrase -> eleven_v4 + Bella + trailing period + L2 disk persist
        el_mock = AsyncMock(return_value=fake_el)
        with patch.object(tts, "_fetch_elevenlabs", el_mock):
            r1 = client.get("/api/v1/tts", params={"text": "find a way forward", "type": 2})
            assert r1.status_code == 200 and r1.headers.get("x-tts-source") == "elevenlabs-eleven_v4"
            spec = el_mock.await_args.args[0]
            assert spec["model"] == "eleven_v4"
            assert spec["voice"] == "hpp4J3VqNfWAUOO0d1Us"
            assert spec["tts_text"] == "find a way forward."

            tts._clear_caches()
            r2 = client.get("/api/v1/tts", params={"text": "find a way forward", "type": 2})
            assert r2.status_code == 200 and r2.headers.get("x-tts-source") == "cache-l2"
            assert el_mock.await_count == 1

        # 2. Dynamic tier -> eleven_v4_turbo + Bella
        el_dyn = AsyncMock(return_value=fake_el)
        with patch.object(tts, "_fetch_elevenlabs", el_dyn):
            rd = client.get("/api/v1/tts", params={"text": "Let's wrap up early.", "type": 2, "tier": "dynamic"})
            assert rd.status_code == 200 and rd.headers.get("x-tts-source") == "elevenlabs-eleven_v4_turbo"
            assert el_dyn.await_args.args[0]["model"] == "eleven_v4_turbo"
            assert el_dyn.await_args.args[0]["voice"] == "hpp4J3VqNfWAUOO0d1Us"

        # 3. Single word -> dict only (never ElevenLabs)
        el_word = AsyncMock()
        dict_mock = AsyncMock(return_value=fake_dict)
        with patch.object(tts, "_fetch_elevenlabs", el_word), \
             patch.object(tts, "_fetch_dict_upstream", dict_mock):
            rw = client.get("/api/v1/tts", params={"text": "espresso", "type": 2})
            assert rw.status_code == 200 and rw.headers.get("x-tts-source") == "dict"
            el_word.assert_not_awaited()

        # 4. Fallback must NOT poison L2 disk cache
        before_files = set(Path(tmpdir).rglob("*.mp3"))
        with patch.object(tts, "_fetch_elevenlabs", AsyncMock(return_value=None)), \
             patch.object(tts, "_fetch_fish", AsyncMock(return_value=fake_fish)):
            rf = client.get("/api/v1/tts", params={"text": "Save the deal now.", "type": 2})
            assert rf.status_code == 200 and rf.headers.get("x-tts-source") == "fish"
        after_files = set(Path(tmpdir).rglob("*.mp3"))
        assert after_files == before_files, "Fallback bytes must not be persisted to L2 cache"

# 5. Camp prewarm extraction sanity
camp_texts = tts_prewarm.collect_camp_tts_texts()
assert len(camp_texts) > 50, f"Too few camp texts: {len(camp_texts)}"
assert all("[[" not in t and "___" not in t for t in camp_texts)

print("SMOKE_OK v0.29.7")

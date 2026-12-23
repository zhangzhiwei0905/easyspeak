"""Offline unit tests for tiered ElevenLabs TTS proxy, caching, fallback, and prewarm."""
import asyncio
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import app.models  # noqa: F401,E402
from app.database import Base  # noqa: E402
from app.models.daily import DailyContent  # noqa: E402
from app.models.phrase import Phrase  # noqa: E402
from app.models.word import Word  # noqa: E402
from app.routers import tts  # noqa: E402
from app.utils import tts_prewarm  # noqa: E402
from datetime import date  # noqa: E402


FAKE_EL_AUDIO = b"ID3-EL-" + b"\x00" * 700
FAKE_L2_AUDIO = b"ID3-L2-" + b"\x00" * 700
FAKE_FISH_AUDIO = b"ID3-FISH-" + b"\x00" * 700
FAKE_DICT_AUDIO = b"ID3-DICT-" + b"\x00" * 700


def _settings(cache_dir: str = "", **overrides) -> SimpleNamespace:
    values = dict(
        ELEVENLABS_TTS_ENABLED=True,
        ELEVENLABS_API_KEY="el-test-secret",
        ELEVENLABS_API_BASE="https://api.elevenlabs.io",
        ELEVENLABS_PROXY="",
        ELEVENLABS_TTS_FIXED_MODEL="eleven_v4",
        ELEVENLABS_TTS_DYNAMIC_MODEL="eleven_v4_turbo",
        ELEVENLABS_TTS_VOICE_US="hpp4J3VqNfWAUOO0d1Us",
        ELEVENLABS_TTS_VOICE_UK="Xb7hH8MSUJpSbSDYk0k2",
        FISH_API_KEY="fish-test-secret",
        FISH_TTS_URL="https://api.fish.audio/v1/tts",
        FISH_MODEL="s2.1-pro-free",
        FISH_SENTENCE_MODEL="",
        FISH_TEMPERATURE=0.0,
        FISH_DIRECTION="",
        FISH_VOICE_TYPE1="fish-uk",
        FISH_VOICE_TYPE2="fish-us",
        FISH_PROXY="",
        TTS_CACHE_DIR=cache_dir,
        TTS_PREWARM_ON_PUBLISH=False,
    )
    values.update(overrides)
    return SimpleNamespace(**values)


def _fake_stream(chunks: list[bytes]):
    class _FakeCM:
        def __init__(self):
            self.closed = False

        async def __aenter__(self):
            return SimpleNamespace(status_code=200)

        async def __aexit__(self, exc_type, exc, tb):
            self.closed = True

    async def _aiter():
        for chunk in chunks[1:]:
            yield chunk

    return _FakeCM(), SimpleNamespace(status_code=200), _aiter(), chunks[0]


class TtsRouterTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        tts._reset_clients()
        tts._clear_caches()
        self.addCleanup(tts._reset_clients)
        self.addCleanup(tts._clear_caches)
        self.app = FastAPI()
        self.app.include_router(tts.router, prefix="/api/v1/tts")
        self.client = TestClient(self.app)

    def test_single_word_routes_to_dict_only(self):
        with patch.object(tts, "get_settings", return_value=_settings(self.tmp.name)), \
             patch.object(tts.oss, "oss_configured", return_value=False), \
             patch.object(tts, "_fetch_elevenlabs", AsyncMock()) as el_mock, \
             patch.object(tts, "_fetch_dict_upstream", AsyncMock(return_value=FAKE_DICT_AUDIO)) as dict_mock:
            r = self.client.get("/api/v1/tts", params={"text": "espresso", "type": 2})
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.content, FAKE_DICT_AUDIO)
        self.assertEqual(r.headers["x-tts-source"], "dict")
        dict_mock.assert_awaited_once_with("espresso", 2)
        el_mock.assert_not_awaited()

    def test_multiword_fixed_defaults_to_bella_v4_and_appends_period(self):
        with patch.object(tts, "get_settings", return_value=_settings(self.tmp.name)), \
             patch.object(tts.oss, "oss_configured", return_value=False), \
             patch.object(tts, "_fetch_elevenlabs", AsyncMock(return_value=FAKE_EL_AUDIO)) as el_mock:
            r1 = self.client.get("/api/v1/tts", params={"text": "find a way forward", "type": 2})
            r2 = self.client.get("/api/v1/tts", params={"text": "find a way forward", "type": 2, "tier": "fixed"})
        self.assertEqual(r1.status_code, 200)
        self.assertEqual(r1.headers["x-tts-source"], "elevenlabs-eleven_v4")
        spec = el_mock.await_args.args[0]
        self.assertEqual(spec["model"], "eleven_v4")
        self.assertEqual(spec["voice"], "hpp4J3VqNfWAUOO0d1Us")
        self.assertEqual(spec["tts_text"], "find a way forward.")
        # Second call with explicit tier=fixed hits L1 cache
        self.assertEqual(r2.status_code, 200)
        self.assertEqual(r2.headers["x-tts-source"], "cache-l1")
        self.assertEqual(el_mock.await_count, 1)

    def test_terminal_punctuation_is_preserved(self):
        for sent in (
            "The barista remembers my order.",
            "Do I need to fast before the blood test?",
            "Pick me, choose me, love me!",
        ):
            self.assertEqual(tts._prepare_neural_text(sent), sent)

    def test_dynamic_tier_and_uk_voice_routing(self):
        chunks = [FAKE_EL_AUDIO[:300], FAKE_EL_AUDIO[300:]]
        with patch.object(tts, "get_settings", return_value=_settings(self.tmp.name)), \
             patch.object(tts.oss, "oss_configured", return_value=False), \
             patch.object(tts, "_open_elevenlabs_stream", AsyncMock(return_value=_fake_stream(chunks))) as stream_mock, \
             patch.object(tts, "_fetch_elevenlabs", AsyncMock(return_value=FAKE_EL_AUDIO)) as el_mock:
            r_dyn = self.client.get(
                "/api/v1/tts",
                params={"text": "Let's wrap up early today.", "type": 2, "tier": "dynamic"},
            )
            r_dyn_l1 = self.client.get(
                "/api/v1/tts",
                params={"text": "Let's wrap up early today.", "type": 2, "tier": "dynamic"},
            )
            asyncio.run(tts._drain_bg_tasks())
            tts._clear_caches()
            r_dyn_l2 = self.client.get(
                "/api/v1/tts",
                params={"text": "Let's wrap up early today.", "type": 2, "tier": "dynamic"},
            )
            r_uk = self.client.get(
                "/api/v1/tts",
                params={"text": "Mind the gap please.", "type": 1},
            )
        self.assertEqual(r_dyn.status_code, 200)
        self.assertEqual(r_dyn.content, FAKE_EL_AUDIO)
        self.assertEqual(r_dyn.headers["x-tts-source"], "elevenlabs-eleven_v4_turbo-stream")
        self.assertEqual(r_dyn.headers["x-accel-buffering"], "no")
        dyn_spec = stream_mock.await_args_list[0].args[0]
        self.assertEqual(dyn_spec["model"], "eleven_v4_turbo")
        self.assertEqual(dyn_spec["voice"], "hpp4J3VqNfWAUOO0d1Us")
        self.assertEqual(stream_mock.await_count, 1)
        self.assertEqual(r_dyn_l1.headers["x-tts-source"], "cache-l1")
        self.assertEqual(r_dyn_l2.headers["x-tts-source"], "cache-l2")
        self.assertEqual(r_dyn_l2.content, FAKE_EL_AUDIO)

        self.assertEqual(r_uk.status_code, 200)
        self.assertEqual(r_uk.headers["x-tts-source"], "elevenlabs-eleven_v4")
        uk_spec = el_mock.await_args_list[0].args[0]
        self.assertEqual(uk_spec["model"], "eleven_v4")
        self.assertEqual(uk_spec["voice"], "Xb7hH8MSUJpSbSDYk0k2")

    def test_dynamic_l2_hit_skips_stream(self):
        with patch.object(tts, "get_settings", return_value=_settings(self.tmp.name)), \
             patch.object(tts.oss, "oss_configured", return_value=True), \
             patch.object(tts.oss, "oss_get", return_value=FAKE_L2_AUDIO) as oss_get, \
             patch.object(tts, "_open_elevenlabs_stream", AsyncMock()) as stream_mock:
            r = self.client.get(
                "/api/v1/tts",
                params={"text": "Nice job on that answer.", "type": 2, "tier": "dynamic"},
            )
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.content, FAKE_L2_AUDIO)
        self.assertEqual(r.headers["x-tts-source"], "cache-l2")
        oss_get.assert_called_once()
        stream_mock.assert_not_awaited()

    def test_dynamic_stream_failure_falls_back_to_fish_without_l2_write(self):
        with patch.object(tts, "get_settings", return_value=_settings(self.tmp.name)), \
             patch.object(tts.oss, "oss_configured", return_value=False), \
             patch.object(tts, "_open_elevenlabs_stream", AsyncMock(return_value=None)) as stream_mock, \
             patch.object(tts, "_fetch_elevenlabs", AsyncMock()) as el_mock, \
             patch.object(tts, "_fetch_fish", AsyncMock(return_value=FAKE_FISH_AUDIO)) as fish_mock:
            r = self.client.get(
                "/api/v1/tts",
                params={"text": "Fallback works for dynamic too.", "type": 2, "tier": "dynamic"},
            )
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.content, FAKE_FISH_AUDIO)
        self.assertEqual(r.headers["x-tts-source"], "fish")
        stream_mock.assert_awaited_once()
        el_mock.assert_not_awaited()
        fish_mock.assert_awaited_once()
        self.assertEqual(list(Path(self.tmp.name).rglob("*.mp3")), [])

    def test_l2_oss_hit_skips_elevenlabs_and_promotes_to_l1(self):
        with patch.object(tts, "get_settings", return_value=_settings(self.tmp.name)), \
             patch.object(tts.oss, "oss_configured", return_value=True), \
             patch.object(tts.oss, "oss_get", return_value=FAKE_L2_AUDIO) as oss_get, \
             patch.object(tts, "_fetch_elevenlabs", AsyncMock()) as el_mock:
            r1 = self.client.get("/api/v1/tts", params={"text": "Offer a concession today.", "type": 2})
            r2 = self.client.get("/api/v1/tts", params={"text": "Offer a concession today.", "type": 2})
        self.assertEqual(r1.status_code, 200)
        self.assertEqual(r1.content, FAKE_L2_AUDIO)
        self.assertEqual(r1.headers["x-tts-source"], "cache-l2")
        self.assertEqual(r2.headers["x-tts-source"], "cache-l1")
        self.assertEqual(oss_get.call_count, 1)
        el_mock.assert_not_awaited()

    def test_l2_local_disk_fallback_persists_across_l1_clear(self):
        with patch.object(tts, "get_settings", return_value=_settings(self.tmp.name)), \
             patch.object(tts.oss, "oss_configured", return_value=False), \
             patch.object(tts, "_fetch_elevenlabs", AsyncMock(return_value=FAKE_EL_AUDIO)) as el_mock:
            r1 = self.client.get("/api/v1/tts", params={"text": "It comes and goes.", "type": 2})
            self.assertEqual(r1.headers["x-tts-source"], "elevenlabs-eleven_v4")
            asyncio.run(tts._drain_bg_tasks())
            tts._clear_caches()
            r2 = self.client.get("/api/v1/tts", params={"text": "It comes and goes.", "type": 2})
        self.assertEqual(r2.status_code, 200)
        self.assertEqual(r2.content, FAKE_EL_AUDIO)
        self.assertEqual(r2.headers["x-tts-source"], "cache-l2")
        self.assertEqual(el_mock.await_count, 1)

    def test_singleflight_deduplicates_concurrent_requests(self):
        calls = 0

        async def slow_el(spec):
            nonlocal calls
            calls += 1
            await asyncio.sleep(0.05)
            return FAKE_EL_AUDIO

        async def run_both():
            with patch.object(tts, "get_settings", return_value=_settings(self.tmp.name)), \
                 patch.object(tts.oss, "oss_configured", return_value=False), \
                 patch.object(tts, "_fetch_elevenlabs", side_effect=slow_el):
                return await asyncio.gather(
                    tts.tts("Bridge the divide now.", type=2),
                    tts.tts("Bridge the divide now.", type=2),
                )

        r1, r2 = asyncio.run(run_both())
        self.assertEqual(calls, 1)
        self.assertEqual(r1.body, FAKE_EL_AUDIO)
        self.assertEqual(r2.body, FAKE_EL_AUDIO)

    def test_fallback_does_not_poison_l2_cache(self):
        with patch.object(tts, "get_settings", return_value=_settings(self.tmp.name)), \
             patch.object(tts.oss, "oss_configured", return_value=False), \
             patch.object(tts, "_fetch_elevenlabs", AsyncMock(return_value=None)), \
             patch.object(tts, "_fetch_fish", AsyncMock(return_value=FAKE_FISH_AUDIO)) as fish_mock:
            r = self.client.get("/api/v1/tts", params={"text": "Save the deal today.", "type": 2})
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.content, FAKE_FISH_AUDIO)
        self.assertEqual(r.headers["x-tts-source"], "fish")
        fish_mock.assert_awaited_once()
        # No mp3 files should have been written to L2 disk cache.
        saved_files = list(Path(self.tmp.name).rglob("*.mp3"))
        self.assertEqual(saved_files, [])

    def test_invalid_source_and_tier_rejected(self):
        r_src = self.client.get("/api/v1/tts", params={"text": "hello world", "source": "bad"})
        r_tier = self.client.get("/api/v1/tts", params={"text": "hello world", "tier": "fast"})
        self.assertEqual(r_src.status_code, 422)
        self.assertEqual(r_tier.status_code, 422)


class TtsPrewarmTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        tts._reset_clients()
        tts._clear_caches()
        self.addCleanup(tts._reset_clients)
        self.addCleanup(tts._clear_caches)

    def test_collect_content_and_prewarm_skips_cached(self):
        engine = create_engine("sqlite:///:memory:")
        Base.metadata.create_all(engine)
        Session = sessionmaker(bind=engine)
        with Session() as db:
            dc = DailyContent(
                date=date(2026, 12, 22),
                theme_zh="测试",
                theme_en="Test",
                category="communication",
                category_zh="交流表达",
            )
            db.add(dc)
            db.flush()
            db.add(Phrase(
                content_id=dc.id,
                phrase="find a way forward",
                meaning="找出路",
                explanation="说明",
                example_1="We managed to find a way forward.",
                example_2="We managed to find a way forward.",  # duplicate
                sort_order=0,
            ))
            db.add(Word(
                content_id=dc.id,
                word="deadlock",
                example="The talks hit a deadlock.",
                sort_order=0,
            ))
            db.commit()
            texts = tts_prewarm.collect_content_tts_texts(db, dc.id)

        self.assertEqual(texts, [
            "find a way forward",
            "We managed to find a way forward.",
            "The talks hit a deadlock.",
        ])

        with patch.object(tts, "get_settings", return_value=_settings(self.tmp.name)), \
             patch.object(tts.oss, "oss_configured", return_value=False), \
             patch.object(tts, "_fetch_elevenlabs", AsyncMock(return_value=FAKE_EL_AUDIO)) as el_mock:
            first = asyncio.run(tts_prewarm.prewarm_texts(texts, type_=2, tier="fixed", concurrency=2))
            second = asyncio.run(tts_prewarm.prewarm_texts(texts, type_=2, tier="fixed", concurrency=2))
        self.assertEqual(first, {"total": 3, "hit": 0, "generated": 3, "skipped": 0, "failed": 0})
        self.assertEqual(second, {"total": 3, "hit": 3, "generated": 0, "skipped": 0, "failed": 0})
        self.assertEqual(el_mock.await_count, 3)

    def test_collect_camp_tts_texts_clean_and_nonempty(self):
        texts = tts_prewarm.collect_camp_tts_texts()
        self.assertGreater(len(texts), 50)
        for t in texts:
            self.assertNotIn("[[", t)
            self.assertNotIn("]]", t)
            self.assertNotIn("___", t)
            self.assertNotIn("{", t)
            self.assertNotIn("}", t)
            self.assertGreaterEqual(len(t.split()), 2)

    def test_start_tts_prewarm_job_disabled_by_default(self):
        with patch.object(tts_prewarm, "get_settings", return_value=_settings(TTS_PREWARM_ON_PUBLISH=False)):
            self.assertFalse(tts_prewarm.start_tts_prewarm_job(1))


if __name__ == "__main__":
    unittest.main()

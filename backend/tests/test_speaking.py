"""Offline contracts for scenario translation practice."""
import asyncio
import json
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import httpx
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

import app.models  # noqa: F401
from app.database import Base, get_db
from app.models.speaking import SpeakingAttempt, SpeakingPrompt, SpeakingScene, SpeakingSession
from app.models.user import User
from app.routers import speaking
from app.routers.auth import get_current_user
from app.schemas.speaking import EvaluationPayload, SummaryPayload
from app.utils import ratelimit
from app.utils.provider import set_setting
from app.utils.speaking_audio import TranscriptResult
from app.utils.speaking_evaluator import (
    apply_summary_payload,
    deterministic_summary,
    feedback_from_payload,
)
from app.utils.speaking_seed import HOTEL_CHECK_IN_SCENE, ensure_speaking_schema


WEBM = b"\x1aE\xdf\xa3" + b"\x00" * 220


def payload_for(score: int = 88, *, modal: bool = False) -> EvaluationPayload:
    return EvaluationPayload.model_validate({
        "dimension_scores": {
            "semantic_accuracy": min(30, round(score * 0.30)),
            "grammar": min(25, round(score * 0.25)),
            "expression_flow": min(20, round(score * 0.20)),
            "naturalness": min(15, round(score * 0.15)),
            "context_fit": min(10, round(score * 0.10)),
        },
        "corrected_translation": "I would be very grateful if you could help me.",
        "most_natural_version": "I'd really appreciate it if you could help me.",
        "alternative_versions": ["Could you help me with that, please?"],
        "diagnoses": [{
            "original": "I could be very grateful",
            "issue_type": "modal_verb",
            "problem_zh": "这里表达假设结果，should use would.",
            "contrast": {
                "correct_option": "would",
                "user_option": "could",
                "difference_zh": "would 表示假设结果；could 表示能力或礼貌请求。",
                "correct_example": "I would be grateful if you could help.",
                "user_example": "Could you help me?",
            },
        }] if modal else [],
        "overall_comment_zh": "意思清楚，关键信息完整。",
        "retry_focus": "注意条件句里的情态动词。",
    })


class SpeakingApiTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.engine = create_engine(
            f"sqlite:///{self.tmp.name}/test.db",
            connect_args={"check_same_thread": False},
        )
        self.addCleanup(self.engine.dispose)
        Base.metadata.create_all(self.engine)
        ensure_speaking_schema(self.engine)
        self.Session = sessionmaker(bind=self.engine, autoflush=False)
        self.settings = SimpleNamespace(
            SPEAKING_ENABLED=True,
            ELEVENLABS_API_KEY="eleven-secret",
            ELEVENLABS_API_BASE="https://api.elevenlabs.io",
            ELEVENLABS_STT_MODEL="scribe_v3",
            ELEVENLABS_TTS_MODEL="eleven_multilingual_v2",
            ELEVENLABS_TTS_VOICE_ID="voice-1",
            SPEAKING_MAX_AUDIO_SECONDS=30,
        )
        patcher = patch.object(speaking, "get_settings", return_value=self.settings)
        patcher.start()
        self.addCleanup(patcher.stop)
        ratelimit._buckets.clear()
        with self.Session() as db:
            db.add_all([User(openid="learner"), User(openid="other")])
            set_setting(db, "ai.base_url", "https://text.example/v1")
            set_setting(db, "ai.api_key", "text-secret")
            set_setting(db, "ai.model", "deepseek-chat")
            db.commit()

        self.app = FastAPI()
        self.app.include_router(speaking.router, prefix="/api/v1/speaking")

        def database():
            with self.Session() as db:
                yield db

        self.app.dependency_overrides[get_db] = database
        self.app.dependency_overrides[get_current_user] = lambda: User(openid="learner")
        self.client = TestClient(self.app)

    def start(self) -> dict:
        scenes = self.client.get("/api/v1/speaking/scenes")
        self.assertEqual(scenes.status_code, 200, scenes.text)
        self.assertEqual(scenes.headers["cache-control"], "no-store")
        scene_id = scenes.json()["scenes"][0]["id"]
        started = self.client.post("/api/v1/speaking/sessions", json={"scene_id": scene_id})
        self.assertEqual(started.status_code, 200, started.text)
        return started.json()

    def submit(self, session: dict, *, feedback=None, client_id: str = "11111111-1111-4111-8111-111111111111"):
        transcript = TranscriptResult(
            text="I could be very grateful if you can help me.",
            language_code="en",
            language_probability=0.99,
            audio_duration_seconds=2.2,
        )
        evaluator = {"model": "deepseek-chat", "is_deepseek": True}
        with patch.object(
            speaking.speaking_audio, "transcribe_audio", AsyncMock(return_value=transcript),
        ) as stt, patch.object(
            speaking.speaking_evaluator,
            "evaluate_transcript",
            AsyncMock(return_value=(feedback or feedback_from_payload(payload_for(modal=True)), evaluator)),
        ) as llm:
            response = self.client.post(
                f"/api/v1/speaking/sessions/{session['session_id']}/attempts",
                data={
                    "prompt_id": str(session["prompt"]["prompt_id"]),
                    "client_attempt_id": client_id,
                    "duration_ms": "2200",
                },
                files={"audio": ("speech.webm", WEBM, "audio/webm")},
            )
        return response, stt, llm

    def test_scene_seed_is_exact_and_provider_failure_is_quiet(self):
        with self.Session() as db:
            scene = db.query(SpeakingScene).one()
            prompts = db.query(SpeakingPrompt).order_by(SpeakingPrompt.sequence).all()
            self.assertEqual([prompt.sequence for prompt in prompts], list(range(1, 11)))
            self.assertEqual(len({prompt.chinese_text for prompt in prompts}), 10)
            self.assertEqual(scene.version, 1)
        self.settings.ELEVENLABS_API_KEY = ""
        response = self.client.get("/api/v1/speaking/scenes")
        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.json()["detail"]["code"], "speaking_unavailable")
        self.assertNotIn("eleven-secret", response.text)

    def test_attempt_is_immediate_idempotent_and_owner_scoped(self):
        session = self.start()
        response, stt, llm = self.submit(session)
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.headers["cache-control"], "no-store")
        self.assertEqual(response.json()["feedback"]["score"], 88)
        self.assertTrue(response.json()["evaluator"]["is_deepseek"])
        stt.assert_awaited_once()
        llm.assert_awaited_once()

        duplicate, stt2, llm2 = self.submit(session)
        self.assertEqual(duplicate.status_code, 200)
        self.assertEqual(duplicate.json()["attempt_id"], response.json()["attempt_id"])
        stt2.assert_not_awaited()
        llm2.assert_not_awaited()

        self.app.dependency_overrides[get_current_user] = lambda: User(openid="other")
        foreign = self.client.get(f"/api/v1/speaking/sessions/{session['session_id']}")
        self.assertEqual(foreign.status_code, 404)
        self.assertNotIn("I could be", foreign.text)

    def test_ten_prompt_flow_uses_best_scores_and_retryable_summary(self):
        session = self.start()
        scores = [70, 72, 74, 76, 78, 80, 82, 84, 86, 88]
        async def fake_summary(_db, _scene, deterministic, _best):
            return {**deterministic, "narrative_status": "ready"}, "deepseek-chat"

        with patch.object(
            speaking.speaking_evaluator,
            "generate_summary",
            side_effect=fake_summary,
        ) as summary:
            for index, score in enumerate(scores):
                current, _, _ = self.submit(
                    session,
                    feedback=feedback_from_payload(payload_for(score, modal=index == 0)),
                    client_id=f"00000000-0000-4000-8000-{index + 1:012d}",
                )
                self.assertEqual(current.status_code, 200, current.text)
                advanced = self.client.post(
                    f"/api/v1/speaking/sessions/{session['session_id']}/advance",
                )
                self.assertEqual(advanced.status_code, 200, advanced.text)
                session = advanced.json()
            summary.assert_awaited_once()
        self.assertEqual(session["status"], "completed")
        self.assertEqual(session["summary"]["score"], 79)
        self.assertEqual(session["summary_status"], "ready")
        self.assertEqual(session["summary_model"], "deepseek-chat")
        self.assertEqual(len(session["summary"]["recap_prompts"]), 3)

    def test_playback_selects_only_saved_variants_and_uses_elevenlabs(self):
        session = self.start()
        response, _, _ = self.submit(session)
        attempt_id = response.json()["attempt_id"]
        with patch.object(
            speaking.speaking_audio,
            "synthesize_speech",
            AsyncMock(return_value=b"ID3" + b"\x00" * 700),
        ) as tts:
            audio = self.client.post(
                f"/api/v1/speaking/attempts/{attempt_id}/playback",
                json={"variant": "natural"},
            )
            self.assertEqual(audio.status_code, 200, audio.text)
            self.assertEqual(audio.headers["cache-control"], "no-store")
            self.assertEqual(audio.headers["content-type"], "audio/mpeg")
            tts.assert_awaited_once()
            self.assertEqual(tts.await_args.args[1], "I'd really appreciate it if you could help me.")
        self.app.dependency_overrides[get_current_user] = lambda: User(openid="other")
        self.assertEqual(self.client.post(
            f"/api/v1/speaking/attempts/{attempt_id}/playback",
            json={"variant": "natural"},
        ).status_code, 404)

    def test_would_could_contrast_and_audio_claims_are_enforced(self):
        feedback = feedback_from_payload(payload_for(modal=True))
        contrast = feedback["diagnoses"][0]["contrast"]
        self.assertEqual(contrast["correct_option"], "would")
        self.assertIn("假设结果", contrast["difference_zh"])
        bad = payload_for().model_dump()
        bad["overall_comment_zh"] = "你的发音很标准。"
        with self.assertRaises(Exception):
            EvaluationPayload.model_validate(bad)

    def test_summary_can_choose_any_two_or_three_practice_sequences(self):
        attempts = {
            sequence: SimpleNamespace(
                sequence=sequence,
                score=60 + sequence,
                id=sequence,
                feedback_json=feedback_from_payload(payload_for(70)),
            )
            for sequence in range(1, 11)
        }
        deterministic = deterministic_summary(HOTEL_CHECK_IN_SCENE, attempts)
        summary = apply_summary_payload(
            deterministic,
            SummaryPayload(
                strengths=["句子组织清楚"],
                recurring_problems=[],
                recap_sequences=[1, 9],
            ),
            scene=HOTEL_CHECK_IN_SCENE,
            attempts_by_sequence=attempts,
        )
        self.assertEqual([item["sequence"] for item in summary["recap_prompts"]], [1, 9])
        self.assertEqual(
            summary["recap_prompts"][1]["chinese_text"],
            "没问题，我给您安排一间不临街的。",
        )
        self.assertEqual(summary["recap_prompts"][1]["score"], 69)

    def test_elevenlabs_stt_request_shape_is_exact(self):
        captured = {}

        class FakeResponse:
            status_code = 200
            def json(self):
                return {
                    "text": "I would like to check in.",
                    "language_code": "en",
                    "language_probability": 0.98,
                    "audio_duration_secs": 1.4,
                }

        class FakeClient:
            def __init__(self, *args, **kwargs):
                pass
            async def __aenter__(self):
                return self
            async def __aexit__(self, *args):
                return False
            async def post(self, url, **kwargs):
                captured["url"] = url
                captured.update(kwargs)
                return FakeResponse()

        with patch.object(speaking.speaking_audio.httpx, "AsyncClient", FakeClient):
            result = asyncio.run(speaking.speaking_audio.transcribe_audio(
                self.settings,
                WEBM,
                filename="speech.webm",
                content_type="audio/webm",
            ))
        self.assertEqual(result.text, "I would like to check in.")
        self.assertEqual(captured["url"], "https://api.elevenlabs.io/v1/speech-to-text")
        self.assertEqual(captured["headers"], {"xi-api-key": "eleven-secret"})
        self.assertEqual(captured["data"], {
            "model_id": "scribe_v3",
            "language_code": "en",
            "no_verbatim": "true",
            "tag_audio_events": "false",
            "diarize": "false",
        })
        self.assertEqual(captured["files"]["file"][0], "speech.webm")
        self.assertNotIn("fish", captured["url"].lower())
        self.assertNotIn("fish", json.dumps(captured["data"]).lower())

    def test_elevenlabs_tts_request_shape_is_exact(self):
        speaking.speaking_audio._tts_cache.clear()
        captured = {}
        audio = b"ID3" + b"\x00" * 700

        class FakeResponse:
            status_code = 200
            content = audio

        class FakeClient:
            def __init__(self, *args, **kwargs):
                pass
            async def __aenter__(self):
                return self
            async def __aexit__(self, *args):
                return False
            async def post(self, url, **kwargs):
                captured["url"] = url
                captured.update(kwargs)
                return FakeResponse()

        with patch.object(speaking.speaking_audio.httpx, "AsyncClient", FakeClient):
            result = asyncio.run(speaking.speaking_audio.synthesize_speech(
                self.settings,
                "I'd really appreciate it if you could help me.",
            ))
        self.assertEqual(result, audio)
        self.assertEqual(
            captured["url"],
            "https://api.elevenlabs.io/v1/text-to-speech/voice-1",
        )
        self.assertEqual(captured["params"], {"output_format": "mp3_44100_128"})
        self.assertEqual(captured["headers"]["xi-api-key"], "eleven-secret")
        self.assertEqual(captured["headers"]["Content-Type"], "application/json")
        self.assertEqual(captured["json"], {
            "text": "I'd really appreciate it if you could help me.",
            "model_id": "eleven_multilingual_v2",
        })
        self.assertNotIn("fish", captured["url"].lower())

    def test_invalid_elevenlabs_models_and_voice_ids_fail_closed(self):
        invalid_cases = [
            ("unsupported-stt", "eleven_multilingual_v2", "voice-1"),
            ("scribe_v3", "unsupported-tts", "voice-1"),
            ("scribe_v3", "eleven_multilingual_v2", "../voice"),
        ]
        for stt_model, tts_model, voice_id in invalid_cases:
            with self.subTest(stt_model=stt_model, tts_model=tts_model, voice_id=voice_id):
                self.settings.ELEVENLABS_STT_MODEL = stt_model
                self.settings.ELEVENLABS_TTS_MODEL = tts_model
                self.settings.ELEVENLABS_TTS_VOICE_ID = voice_id
                response = self.client.get("/api/v1/speaking/scenes")
                self.assertEqual(response.status_code, 503)
                self.assertEqual(response.json()["detail"]["code"], "speaking_unavailable")

    def test_concurrent_duplicate_attempt_calls_provider_once(self):
        session = self.start()
        started = threading.Event()
        release = threading.Event()
        stt_calls = 0
        llm_calls = 0
        client_id = "33333333-3333-4333-8333-333333333333"
        transcript = TranscriptResult(
            text="I could be very grateful if you can help me.",
            language_code="en",
            language_probability=0.99,
            audio_duration_seconds=2.2,
        )
        feedback = feedback_from_payload(payload_for(modal=True))

        async def slow_transcribe(*_args, **_kwargs):
            nonlocal stt_calls
            stt_calls += 1
            started.set()
            await asyncio.to_thread(release.wait, 5)
            return transcript

        async def fake_evaluate(*_args, **_kwargs):
            nonlocal llm_calls
            llm_calls += 1
            return feedback, {"model": "deepseek-chat", "is_deepseek": True}

        def post_attempt():
            with TestClient(self.app) as client:
                return client.post(
                    f"/api/v1/speaking/sessions/{session['session_id']}/attempts",
                    data={
                        "prompt_id": str(session["prompt"]["prompt_id"]),
                        "client_attempt_id": client_id,
                        "duration_ms": "2200",
                    },
                    files={"audio": ("speech.webm", WEBM, "audio/webm")},
                )

        with patch.object(
            speaking.speaking_audio,
            "transcribe_audio",
            side_effect=slow_transcribe,
        ), patch.object(
            speaking.speaking_evaluator,
            "evaluate_transcript",
            side_effect=fake_evaluate,
        ):
            with ThreadPoolExecutor(max_workers=1) as pool:
                first = pool.submit(post_attempt)
                self.assertTrue(started.wait(3))
                duplicate = post_attempt()
                self.assertEqual(duplicate.status_code, 409, duplicate.text)
                self.assertEqual(duplicate.json()["detail"]["code"], "attempt_in_progress")
                release.set()
                completed = first.result(timeout=5)
        self.assertEqual(completed.status_code, 200, completed.text)
        self.assertEqual(stt_calls, 1)
        self.assertEqual(llm_calls, 1)


if __name__ == "__main__":
    unittest.main()

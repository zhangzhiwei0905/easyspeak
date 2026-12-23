"""Offline contracts for scenario translation practice."""
import asyncio
import json
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from random import Random
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch
from uuid import uuid4

import httpx
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

import app.models  # noqa: F401
from app.categories import CATEGORY_LABELS
from app.database import Base, get_db
from app.models.memory import MemoryState
from app.models.speaking import SpeakingAttempt, SpeakingPrompt, SpeakingScene, SpeakingSession
from app.models.user import User, UserProgress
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
from app.utils.speaking_question_bank import select_round_questions
from app.utils.speaking_seed import ensure_speaking_schema
from app.utils.speaking_text import LOW_SCORE_THRESHOLD, REQUIRED_QUESTIONS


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
    def add_questions(self, db, category_key: str, count: int, *, status: str = "published"):
        scene = db.query(SpeakingScene).filter(SpeakingScene.slug == category_key).one()
        start = db.query(SpeakingPrompt).filter(
            SpeakingPrompt.scene_id == scene.id,
        ).count()
        for offset in range(1, count + 1):
            sequence = start + offset
            db.add(SpeakingPrompt(
                scene_id=scene.id,
                sequence=sequence,
                chinese_text=f"{CATEGORY_LABELS[category_key]}练习题 {sequence}",
                communicative_intent="用自然英文完成日常表达",
                reference_answers_json=["Here is a natural everyday expression."],
                key_language_json=["everyday expression"],
                status=status,
                source="ai",
                difficulty=("basic", "intermediate", "advanced")[(sequence - 1) % 3],
                subscene_tags_json=[f"子场景{sequence % 4}"],
                register="neutral",
                normalized_chinese=f"{category_key}{sequence}",
                version=1,
            ))
        db.commit()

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
            self.add_questions(db, "life", REQUIRED_QUESTIONS)
            self.add_questions(db, "travel", 15)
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
        categories = self.client.get("/api/v1/speaking/categories")
        self.assertEqual(categories.status_code, 200, categories.text)
        self.assertEqual(categories.headers["cache-control"], "no-store")
        available = [
            item for item in categories.json()["categories"]
            if item["status"] == "available"
        ]
        self.assertEqual([item["key"] for item in available], ["life"])
        started = self.client.post(
            "/api/v1/speaking/sessions",
            json={"category_key": available[0]["key"]},
        )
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

    def session_snapshot(self, session_id: str) -> dict:
        with self.Session() as db:
            row = db.query(SpeakingSession).filter(
                SpeakingSession.session_id == session_id,
            ).one()
            return dict(row.scene_snapshot_json)

    def record_practice(
        self,
        db,
        scene: SpeakingScene,
        prompt: SpeakingPrompt,
        *,
        score: int,
        last_at: datetime,
    ) -> SpeakingSession:
        session = SpeakingSession(
            openid="learner",
            scene_id=scene.id,
            scene_version=scene.version,
            scene_snapshot_json={"title": scene.title, "prompts": []},
            current_sequence=1,
            status="completed",
            started_at=last_at,
            completed_at=last_at,
            best_attempt_ids_json={},
        )
        db.add(session)
        db.flush()
        db.add(SpeakingAttempt(
            client_attempt_id=str(uuid4()),
            status="ready",
            session_id=session.session_id,
            openid="learner",
            prompt_id=prompt.id,
            sequence=1,
            attempt_number=1,
            transcript="A saved spoken translation.",
            stt_provider="elevenlabs",
            stt_model="scribe_v3",
            audio_duration_seconds=2.0,
            evaluator_provider="https://text.example/v1",
            evaluator_model="deepseek-chat",
            evaluator_is_deepseek=True,
            feedback_json=feedback_from_payload(payload_for(score)),
            score=score,
            created_at=last_at,
        ))
        return session

    def test_category_seed_is_exact_and_provider_failure_is_quiet(self):
        with self.Session() as db:
            scenes = db.query(SpeakingScene).order_by(SpeakingScene.id).all()
            self.assertEqual({scene.slug for scene in scenes}, set(CATEGORY_LABELS))
            self.assertFalse(any(scene.slug == "hotel-check-in" for scene in scenes))
            legacy_prompts = db.query(SpeakingPrompt).filter(
                SpeakingPrompt.status == "legacy",
            ).count()
            self.assertEqual(legacy_prompts, 0)
        categories = self.client.get("/api/v1/speaking/categories")
        self.assertEqual(categories.status_code, 200)
        by_key = {item["key"]: item for item in categories.json()["categories"]}
        self.assertEqual(by_key["life"]["status"], "available")
        self.assertEqual(by_key["travel"]["status"], "preparing")
        self.assertEqual(by_key["travel"]["published_count"], 15)
        self.assertEqual(by_key["travel"]["required_count"], 20)
        self.assertEqual(by_key["work"]["status"], "preparing")
        self.settings.ELEVENLABS_API_KEY = ""
        response = self.client.get("/api/v1/speaking/scenes")
        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.json()["detail"]["code"], "speaking_unavailable")
        self.assertNotIn("eleven-secret", response.text)
        unavailable = self.client.get("/api/v1/speaking/categories")
        self.assertEqual(unavailable.status_code, 200)
        self.assertTrue(all(
            item["status"] == "service_unavailable"
            for item in unavailable.json()["categories"]
        ))

    def test_category_gate_and_session_snapshot_survive_bank_edits(self):
        preparing = self.client.post(
            "/api/v1/speaking/sessions",
            json={"category_key": "travel"},
        )
        self.assertEqual(preparing.status_code, 409)
        self.assertEqual(preparing.json()["detail"]["code"], "category_preparing")
        self.assertEqual(preparing.json()["detail"]["published_count"], 15)

        session = self.start()
        prompt = session["prompt"]
        original_text = prompt["chinese_text"]
        self.assertEqual(len({
            item["prompt_id"]
            for item in self.session_snapshot(session["session_id"])["prompts"]
        }), 10)
        with self.Session() as db:
            row = db.get(SpeakingPrompt, prompt["prompt_id"])
            row.chinese_text = "管理员修改后的新题面"
            row.status = "disabled"
            row.updated_at = datetime.now(timezone.utc)
            db.commit()
        current = self.client.get(
            f"/api/v1/speaking/sessions/{session['session_id']}",
        )
        self.assertEqual(current.status_code, 200)
        self.assertEqual(current.json()["prompt"]["chinese_text"], original_text)

    def test_round_prioritizes_new_then_low_then_oldest_stale(self):
        now = datetime.now(timezone.utc)
        with self.Session() as db:
            scene = db.query(SpeakingScene).filter(SpeakingScene.slug == "life").one()
            questions = db.query(SpeakingPrompt).filter(
                SpeakingPrompt.scene_id == scene.id,
            ).order_by(SpeakingPrompt.sequence).all()
            for question in questions:
                question.difficulty = "basic"
                question.subscene_tags_json = ["日常"]
            for index, question in enumerate(questions[3:7]):
                self.record_practice(
                    db,
                    scene,
                    question,
                    score=70,
                    last_at=now - timedelta(hours=index + 1),
                )
            for index, question in enumerate(questions[7:]):
                self.record_practice(
                    db,
                    scene,
                    question,
                    score=85,
                    last_at=now - timedelta(days=20 - index),
                )
            db.commit()
            selected = select_round_questions(
                db,
                "learner",
                scene,
                rng=Random(7),
            )
        selected_ids = {question.id for question in selected}
        self.assertEqual(len(selected), 10)
        self.assertEqual(len(selected_ids), 10)
        self.assertEqual(selected_ids & {question.id for question in questions[:3]}, {
            question.id for question in questions[:3]
        })
        self.assertEqual(selected_ids & {question.id for question in questions[3:7]}, {
            question.id for question in questions[3:7]
        })
        self.assertEqual(selected_ids & {question.id for question in questions[7:]}, {
            question.id for question in questions[7:10]
        })

    def test_old_legacy_session_can_continue_and_complete(self):
        with self.Session() as db:
            scene = SpeakingScene(
                slug="hotel-check-in",
                title="酒店入住",
                description="历史会话兼容",
                setting="酒店前台",
                user_role="住客",
                counterpart_role="前台",
                register="礼貌",
                difficulty="basic",
                communicative_goal="完成入住",
                objectives_json=[],
                version=1,
                enabled=False,
            )
            db.add(scene)
            db.flush()
            prompts = []
            for sequence in range(1, 11):
                prompt = SpeakingPrompt(
                    scene_id=scene.id,
                    sequence=sequence,
                    chinese_text=f"历史酒店题 {sequence}",
                    communicative_intent="完成入住沟通",
                    reference_answers_json=["I have a reservation."],
                    key_language_json=["reservation"],
                    status="legacy",
                    source="legacy",
                    difficulty="basic",
                    subscene_tags_json=["酒店"],
                    register="polite",
                    normalized_chinese=f"历史酒店题{sequence}",
                    version=1,
                )
                db.add(prompt)
                db.flush()
                prompts.append(prompt)
            snapshot = {
                "scene_id": scene.id,
                "slug": scene.slug,
                "title": scene.title,
                "description": scene.description,
                "setting": scene.setting,
                "user_role": scene.user_role,
                "counterpart_role": scene.counterpart_role,
                "register": scene.register,
                "difficulty": scene.difficulty,
                "communicative_goal": scene.communicative_goal,
                "objectives": [],
                "version": scene.version,
                "prompts": [
                    {
                        "prompt_id": prompt.id,
                        "sequence": sequence,
                        "chinese_text": prompt.chinese_text,
                        "communicative_intent": prompt.communicative_intent,
                        "reference_answers": ["I have a reservation."],
                        "key_language": ["reservation"],
                    }
                    for sequence, prompt in enumerate(prompts, start=1)
                ],
            }
            session_row = SpeakingSession(
                openid="learner",
                scene_id=scene.id,
                scene_version=1,
                scene_snapshot_json=snapshot,
                current_sequence=1,
                status="in_progress",
                best_attempt_ids_json={},
            )
            db.add(session_row)
            db.commit()
            session_id = session_row.session_id

        session = self.client.get(
            f"/api/v1/speaking/sessions/{session_id}",
        )
        self.assertEqual(session.status_code, 200, session.text)
        self.assertEqual(session.json()["scene"]["title"], "酒店入住")

        async def fake_summary(_db, _scene, deterministic, _best):
            return {**deterministic, "narrative_status": "ready"}, "deepseek-chat"

        with patch.object(
            speaking.speaking_evaluator,
            "generate_summary",
            side_effect=fake_summary,
        ):
            current = session.json()
            for index in range(10):
                submitted, _, _ = self.submit(
                    current,
                    client_id=f"44444444-4444-4444-8444-{index + 1:012d}",
                )
                self.assertEqual(submitted.status_code, 200, submitted.text)
                advanced = self.client.post(
                    f"/api/v1/speaking/sessions/{session_id}/advance",
                )
                self.assertEqual(advanced.status_code, 200, advanced.text)
                current = advanced.json()
        self.assertEqual(current["status"], "completed")

    def test_speaking_does_not_write_memory_or_course_progress(self):
        session = self.start()
        response, _, _ = self.submit(session)
        self.assertEqual(response.status_code, 200, response.text)
        self.client.post(
            f"/api/v1/speaking/sessions/{session['session_id']}/advance",
        )
        with self.Session() as db:
            self.assertEqual(db.query(MemoryState).count(), 0)
            self.assertEqual(db.query(UserProgress).count(), 0)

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

        from app.utils import speaking_evaluator

        noisy_payload = payload_for(modal=False).model_dump()
        noisy_payload["score"] = 99
        noisy_payload["verdict"] = "excellent"
        noisy_payload["total"] = 99
        noisy_payload["dimension_scores"]["semantic_accuracy"] = 27.6
        noisy_payload["dimension_scores"]["naturalness"] = 18
        noisy_payload["dimension_scores"]["context_fit"] = 12
        noisy_payload["alternative_versions"] = ["Alt one.", "", "Alt two.", "Alt three."]
        noisy_payload["diagnoses"] = [
            {"original": "   ", "issue_type": "grammar", "problem_zh": "空原文应丢弃", "contrast": None},
            {"original": "a", "issue_type": "vocabulary", "problem_zh": "p1", "contrast": {}},
            {"original": "b", "issue_type": "fluency", "problem_zh": "p2", "contrast": None},
            {"original": "c", "issue_type": "word_choice", "problem_zh": "p3", "contrast": None},
            {"original": "d", "issue_type": "structure", "problem_zh": "p4", "contrast": None},
        ]
        parsed_noisy = speaking_evaluator._parse_payload(json.dumps(noisy_payload, ensure_ascii=False))
        self.assertEqual(parsed_noisy.dimension_scores.semantic_accuracy, 28)
        self.assertEqual(parsed_noisy.dimension_scores.naturalness, 15)
        self.assertEqual(parsed_noisy.dimension_scores.context_fit, 10)
        self.assertEqual(parsed_noisy.alternative_versions, ["Alt one.", "Alt two."])
        self.assertEqual(len(parsed_noisy.diagnoses), 3)
        self.assertEqual(parsed_noisy.diagnoses[0].issue_type, "word_choice")
        self.assertEqual(parsed_noisy.diagnoses[1].issue_type, "other")
        self.assertIsNone(parsed_noisy.diagnoses[0].contrast)

        audio_claim = payload_for().model_dump()
        audio_claim["overall_comment_zh"] = "你的发音和语速都很棒。"
        with self.assertRaises(speaking_evaluator.SpeakingEvaluatorError):
            speaking_evaluator._parse_payload(json.dumps(audio_claim, ensure_ascii=False))

        bad_first = json.dumps(payload_for(modal=False).model_dump() | {
            "diagnoses": [{"original": "I can go", "issue_type": "modal_verb", "problem_zh": "错误"}],
        }, ensure_ascii=False)
        good_second = json.dumps(payload_for(modal=True).model_dump(), ensure_ascii=False)
        mock_cfg = SimpleNamespace(api_key="k", model="glm-5.3-flash", protocol="openai_compatible")
        with self.Session() as db, \
             patch.object(speaking_evaluator, "resolve_provider", return_value=mock_cfg), \
             patch.object(speaking_evaluator, "chat_completion", AsyncMock(side_effect=[bad_first, good_second])) as eval_chat:
            fb, _ = asyncio.run(speaking_evaluator.evaluate_transcript(
                db,
                {"category_title": "旅行", "category_description": "机场", "communicative_goal": "问路"},
                {"sequence": 1, "chinese_text": "请问怎么去登机口", "communicative_intent": "问路", "reference_answers": ["Where is the gate?"]},
                "Where is the gate?",
            ))
        self.assertGreater(fb["score"], 0)
        self.assertTrue(eval_chat.call_args_list[0].kwargs.get("json_mode"))
        self.assertTrue(eval_chat.call_args_list[1].kwargs.get("json_mode"))
        self.assertIn("校验失败原因", eval_chat.call_args_list[1].args[1][-1]["content"])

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
        category_snapshot = {
            "category_key": "life",
            "category_title": "生活场景",
            "category_description": "租房、家务、日程和日常沟通",
            "prompts": [
                {
                    "sequence": sequence,
                    "chinese_text": f"生活场景第 {sequence} 句",
                }
                for sequence in range(1, 11)
            ],
        }
        deterministic = deterministic_summary(category_snapshot, attempts)
        summary = apply_summary_payload(
            deterministic,
            SummaryPayload(
                strengths=["句子组织清楚"],
                recurring_problems=[],
                recap_sequences=[1, 9],
            ),
            scene=category_snapshot,
            attempts_by_sequence=attempts,
        )
        self.assertEqual([item["sequence"] for item in summary["recap_prompts"]], [1, 9])
        self.assertEqual(
            summary["recap_prompts"][1]["chinese_text"],
            "生活场景第 9 句",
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
        for valid_model in ("eleven_v4", "eleven_v4_turbo"):
            with self.subTest(valid_model=valid_model):
                self.settings.ELEVENLABS_STT_MODEL = "scribe_v3"
                self.settings.ELEVENLABS_TTS_MODEL = valid_model
                self.settings.ELEVENLABS_TTS_VOICE_ID = "voice-1"
                self.assertTrue(speaking.speaking_audio.provider_ready(self.settings))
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

    def test_elevenlabs_stt_accepts_iso639_3_eng_and_strips_mime_params(self):
        captured = {}

        class FakeResponse:
            status_code = 200
            def json(self):
                return {
                    "text": "Thank you.",
                    "language_code": "eng",
                    "language_probability": 0.99,
                    "audio_duration_secs": 0.65,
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
                content_type="audio/webm;codecs=opus",
            ))
        self.assertEqual(result.text, "Thank you.")
        self.assertEqual(result.language_code, "en")
        self.assertEqual(captured["files"]["file"][2], "audio/webm")

    def test_elevenlabs_stt_rejects_chinese_echo_and_empty_punctuation(self):
        cases = [
            ({"text": "你好，请问附近有地铁站吗？", "language_code": "eng", "language_probability": 1.0}, "unsupported_language"),
            ({"text": "Thank you.", "language_code": "zho", "language_probability": 0.95}, "unsupported_language"),
            ({"text": " ... 。 ", "language_code": "eng", "language_probability": 0.2}, "empty_transcript"),
        ]
        for payload, expected_code in cases:
            with self.subTest(expected_code=expected_code, payload=payload):
                class FakeResponse:
                    status_code = 200
                    def json(self):
                        return payload

                class FakeClient:
                    def __init__(self, *args, **kwargs):
                        pass
                    async def __aenter__(self):
                        return self
                    async def __aexit__(self, *args):
                        return False
                    async def post(self, url, **kwargs):
                        return FakeResponse()

                with patch.object(speaking.speaking_audio.httpx, "AsyncClient", FakeClient):
                    with self.assertRaises(speaking.speaking_audio.SpeakingAudioError) as ctx:
                        asyncio.run(speaking.speaking_audio.transcribe_audio(
                            self.settings,
                            WEBM,
                            filename="speech.webm",
                            content_type="audio/webm",
                        ))
                self.assertEqual(ctx.exception.code, expected_code)

    def test_submit_attempt_and_evaluator_release_idle_transactions_before_await(self):
        session = self.start()
        rollbacks_before_stt = []
        rollbacks_before_llm = []
        orig_evaluate = speaking.speaking_evaluator.evaluate_transcript

        async def spying_stt(*_args, **_kwargs):
            return TranscriptResult(
                text="Excuse me, where is the restroom?",
                language_code="en",
                language_probability=0.99,
                audio_duration_seconds=1.1,
            )

        async def spying_chat(_cfg, _messages, **_kwargs):
            return json.dumps(payload_for(modal=False).model_dump())

        with self.Session() as db:
            rollback_calls = {"n": 0}
            orig_rollback = db.rollback

            def spy_rollback():
                rollback_calls["n"] += 1
                return orig_rollback()

            db.rollback = spy_rollback

            async def wrapped_stt(*args, **kwargs):
                rollbacks_before_stt.append(rollback_calls["n"])
                return await spying_stt(*args, **kwargs)

            async def wrapped_chat(*args, **kwargs):
                rollbacks_before_llm.append(rollback_calls["n"])
                return await spying_chat(*args, **kwargs)

            self.app.dependency_overrides[get_db] = lambda: db
            with patch.object(
                speaking.speaking_audio, "transcribe_audio", side_effect=wrapped_stt,
            ), patch.object(
                speaking.speaking_evaluator, "chat_completion", side_effect=wrapped_chat,
            ):
                response = self.client.post(
                    f"/api/v1/speaking/sessions/{session['session_id']}/attempts",
                    data={
                        "prompt_id": str(session["prompt"]["prompt_id"]),
                        "client_attempt_id": "55555555-5555-4555-8555-555555555555",
                        "duration_ms": "950",
                    },
                    files={"audio": ("speech.webm", WEBM, "audio/webm")},
                )
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(rollbacks_before_stt, [1])
        self.assertEqual(rollbacks_before_llm, [2])
        self.assertIsNotNone(orig_evaluate)

    def test_text_attempt_skips_stt_is_idempotent_and_works_without_elevenlabs(self):
        session = self.start()
        # Text submission only requires the evaluator, not ElevenLabs STT/TTS keys.
        self.settings.ELEVENLABS_API_KEY = ""
        evaluator = {"model": "deepseek-chat", "is_deepseek": True}
        with patch.object(
            speaking.speaking_audio, "transcribe_audio", AsyncMock(),
        ) as stt, patch.object(
            speaking.speaking_evaluator,
            "evaluate_transcript",
            AsyncMock(return_value=(feedback_from_payload(payload_for(89, modal=True)), evaluator)),
        ) as llm:
            resp = self.client.post(
                f"/api/v1/speaking/sessions/{session['session_id']}/attempts",
                data={
                    "prompt_id": str(session["prompt"]["prompt_id"]),
                    "client_attempt_id": "66666666-6666-4666-8666-666666666666",
                    "text": "  Could you send me the file today?  ",
                },
            )
            self.assertEqual(resp.status_code, 200, resp.text)
            body = resp.json()
            self.assertEqual(body["input_mode"], "text")
            self.assertEqual(body["transcript"], "Could you send me the file today?")
            self.assertEqual(body["feedback"]["score"], 89)
            stt.assert_not_awaited()
            llm.assert_awaited_once()
            self.assertEqual(llm.await_args.args[3], "Could you send me the file today?")

            # Duplicate client_attempt_id returns stored result idempotently.
            dup = self.client.post(
                f"/api/v1/speaking/sessions/{session['session_id']}/attempts",
                data={
                    "prompt_id": str(session["prompt"]["prompt_id"]),
                    "client_attempt_id": "66666666-6666-4666-8666-666666666666",
                    "text": "Could you send me the file today?",
                },
            )
            self.assertEqual(dup.status_code, 200)
            self.assertEqual(dup.json()["attempt_id"], body["attempt_id"])
            self.assertEqual(dup.json()["input_mode"], "text")
            llm.assert_awaited_once()

        with self.Session() as db:
            row = db.query(SpeakingAttempt).filter_by(attempt_id=body["attempt_id"]).one()
            self.assertEqual(row.stt_provider, "text")
            self.assertEqual(row.stt_model, "text_input")
            self.assertEqual(row.stt_language, "en")
            self.assertEqual(row.audio_duration_seconds, 0.0)

        # Advance continues smoothly to sentence 2.
        self.settings.ELEVENLABS_API_KEY = "eleven-secret"
        adv = self.client.post(f"/api/v1/speaking/sessions/{session['session_id']}/advance")
        self.assertEqual(adv.status_code, 200, adv.text)
        self.assertEqual(adv.json()["current_sequence"], 2)

    def test_text_attempt_validation_and_idle_tx_release(self):
        session = self.start()
        with patch.object(
            speaking.speaking_evaluator, "evaluate_transcript", AsyncMock(),
        ) as llm:
            for bad_text, expected_code in [
                ("   ", "empty_transcript"),
                ("... !", "empty_transcript"),
                ("你好世界", "not_english"),
                ("a" * 2001, "transcript_too_long"),
            ]:
                with self.subTest(expected_code=expected_code):
                    res = self.client.post(
                        f"/api/v1/speaking/sessions/{session['session_id']}/attempts",
                        data={
                            "prompt_id": str(session["prompt"]["prompt_id"]),
                            "client_attempt_id": str(uuid4()),
                            "text": bad_text,
                        },
                    )
                    self.assertEqual(res.status_code, 422, res.text)
                    self.assertEqual(res.json()["detail"]["code"], expected_code)

            # Neither audio nor text
            neither = self.client.post(
                f"/api/v1/speaking/sessions/{session['session_id']}/attempts",
                data={
                    "prompt_id": str(session["prompt"]["prompt_id"]),
                    "client_attempt_id": str(uuid4()),
                },
            )
            self.assertEqual(neither.status_code, 422)
            self.assertEqual(neither.json()["detail"]["code"], "empty_input")

            # Both audio and non-empty text
            both = self.client.post(
                f"/api/v1/speaking/sessions/{session['session_id']}/attempts",
                data={
                    "prompt_id": str(session["prompt"]["prompt_id"]),
                    "client_attempt_id": str(uuid4()),
                    "duration_ms": "1200",
                    "text": "Hello there",
                },
                files={"audio": ("speech.webm", WEBM, "audio/webm")},
            )
            self.assertEqual(both.status_code, 422)
            self.assertEqual(both.json()["detail"]["code"], "invalid_input")
            llm.assert_not_awaited()

        # Confirm text mode releases idle DB transactions before awaiting evaluator LLM.
        rollbacks_before_llm = []
        async def spying_chat(_cfg, _messages, **_kwargs):
            return json.dumps(payload_for(modal=False).model_dump())

        with self.Session() as db:
            rollback_calls = {"n": 0}
            orig_rollback = db.rollback

            def spy_rollback():
                rollback_calls["n"] += 1
                return orig_rollback()

            db.rollback = spy_rollback

            async def wrapped_chat(*args, **kwargs):
                rollbacks_before_llm.append(rollback_calls["n"])
                return await spying_chat(*args, **kwargs)

            self.app.dependency_overrides[get_db] = lambda: db
            with patch.object(
                speaking.speaking_evaluator, "chat_completion", side_effect=wrapped_chat,
            ):
                ok = self.client.post(
                    f"/api/v1/speaking/sessions/{session['session_id']}/attempts",
                    data={
                        "prompt_id": str(session["prompt"]["prompt_id"]),
                        "client_attempt_id": "77777777-7777-4777-8777-777777777777",
                        "text": "Excuse me, could you help me?",
                    },
                )
        self.assertEqual(ok.status_code, 200, ok.text)
        self.assertEqual(rollbacks_before_llm, [2])


if __name__ == "__main__":
    unittest.main()

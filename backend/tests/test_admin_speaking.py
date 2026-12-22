"""Admin contracts for the reviewed speaking question bank."""
import asyncio
import tempfile
import threading
import time
import unittest
from datetime import datetime, timezone
from unittest.mock import AsyncMock, patch

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

import app.models  # noqa: F401
from app.database import Base, get_db
from app.models.speaking import SpeakingPrompt, SpeakingScene
from app.routers import admin_speaking
from app.schemas.speaking import SpeakingGenerationPayload
from app.utils import speaking_gen_jobs
from app.utils.provider import set_setting
from app.utils.speaking_seed import ensure_speaking_schema


ADMIN_KEY = {"X-API-Key": "change-me-in-production"}


def generation_payload(count: int = 20) -> SpeakingGenerationPayload:
    return SpeakingGenerationPayload.model_validate({
        "questions": [
            {
                "chinese_text": f"请把这句话自然地翻成英文 {index}",
                "communicative_intent": "完成一次日常表达",
                "reference_answers": [
                    f"Please say this naturally in English {index}.",
                    f"Could you say this naturally in English {index}?",
                ],
                "key_language": ["naturally"],
                "difficulty": ("basic", "intermediate", "advanced")[(index - 1) % 3],
                "subscene_tags": [f"日常子场景{(index - 1) % 4 + 1}"],
                "register": ("casual", "neutral", "polite")[(index - 1) % 3],
            }
            for index in range(1, count + 1)
        ],
    })


def question_update(text: str = "我想确认一下明天的时间可以吗？") -> dict:
    return {
        "chinese_text": text,
        "communicative_intent": "礼貌确认明天的安排",
        "reference_answers": [
            "Can I just confirm tomorrow's time?",
            "Could I check the time for tomorrow?",
        ],
        "key_language": ["confirm", "tomorrow's time"],
        "difficulty": "intermediate",
        "subscene_tags": ["约时间", "确认安排"],
        "register": "polite",
    }


class AdminSpeakingApiTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.engine = create_engine(
            f"sqlite:///{self.tmp.name}/admin-speaking.db",
            connect_args={"check_same_thread": False},
        )
        self.addCleanup(self.engine.dispose)
        Base.metadata.create_all(self.engine)
        ensure_speaking_schema(self.engine)
        self.Session = sessionmaker(bind=self.engine, autoflush=False)
        with self.Session() as db:
            set_setting(db, "ai.base_url", "https://text.example/v1")
            set_setting(db, "ai.api_key", "text-secret")
            set_setting(db, "ai.model", "deepseek-chat")
            db.commit()

        self._original_jobs_session = speaking_gen_jobs.SessionLocal
        speaking_gen_jobs.SessionLocal = self.Session
        speaking_gen_jobs.reset()
        self.addCleanup(self._restore_generation)

        self.app = FastAPI()
        self.app.include_router(admin_speaking.router, prefix="/api/v1/admin")

        def database():
            with self.Session() as db:
                yield db

        self.app.dependency_overrides[get_db] = database
        self.client = TestClient(self.app)

    def _restore_generation(self):
        speaking_gen_jobs.SessionLocal = self._original_jobs_session
        speaking_gen_jobs.reset()

    def add_question(
        self,
        db,
        *,
        key: str = "life",
        status: str = "pending",
        text: str = "明天下午三点方便吗？",
    ) -> SpeakingPrompt:
        scene = db.query(SpeakingScene).filter(SpeakingScene.slug == key).one()
        sequence = db.query(SpeakingPrompt).filter(
            SpeakingPrompt.scene_id == scene.id,
        ).count() + 1
        prompt = SpeakingPrompt(
            scene_id=scene.id,
            sequence=sequence,
            chinese_text=text,
            communicative_intent="确认一个方便的时间",
            reference_answers_json=["Is three tomorrow afternoon okay?"],
            key_language_json=["be okay"],
            status=status,
            source="ai",
            difficulty="basic",
            subscene_tags_json=["约时间"],
            register="neutral",
            normalized_chinese=f"候选{sequence}",
            version=1,
            created_at=datetime.now(timezone.utc),
            updated_at=datetime.now(timezone.utc),
        )
        db.add(prompt)
        db.commit()
        db.refresh(prompt)
        return prompt

    def wait_job(self, job_id: str) -> dict:
        deadline = time.time() + 5
        thread = next(
            (
                item for item in threading.enumerate()
                if item.name == f"speaking-generation-{job_id}"
            ),
            None,
        )
        while thread and thread.is_alive() and time.time() < deadline:
            time.sleep(0.02)
        if thread and thread.is_alive():
            self.fail(f"speaking generation job {job_id} did not finish")
        response = self.client.get(
            f"/api/v1/admin/speaking/generate/jobs/{job_id}",
            headers=ADMIN_KEY,
        )
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def test_category_stats_and_question_pagination(self):
        with self.Session() as db:
            for index in range(20):
                self.add_question(
                    db,
                    status="published",
                    text=f"已发布日常题 {index + 1}",
                )
            self.add_question(db, status="pending", text="待审核的确认时间题")
            self.add_question(db, status="rejected", text="已经驳回的题目")

        categories = self.client.get(
            "/api/v1/admin/speaking/categories",
            headers=ADMIN_KEY,
        )
        self.assertEqual(categories.status_code, 200, categories.text)
        life = next(
            item for item in categories.json()["categories"]
            if item["key"] == "life"
        )
        self.assertTrue(life["ready"])
        self.assertEqual(life["published_count"], 20)
        self.assertEqual(life["pending_count"], 1)
        self.assertEqual(life["rejected_count"], 1)

        pending = self.client.get(
            "/api/v1/admin/speaking/questions",
            headers=ADMIN_KEY,
            params={"category": "life", "status": "pending", "q": "确认"},
        )
        self.assertEqual(pending.status_code, 200, pending.text)
        self.assertEqual(pending.json()["total"], 1)
        self.assertEqual(
            pending.json()["items"][0]["status"],
            "pending",
        )

    def test_publish_edit_reject_preserves_review_lifecycle(self):
        with self.Session() as db:
            prompt = self.add_question(db)
            prompt_id = prompt.id

        published = self.client.post(
            f"/api/v1/admin/speaking/questions/{prompt_id}/publish",
            headers=ADMIN_KEY,
        )
        self.assertEqual(published.status_code, 200, published.text)
        self.assertEqual(published.json()["status"], "published")
        self.assertIsNotNone(published.json()["reviewed_at"])

        edited = self.client.put(
            f"/api/v1/admin/speaking/questions/{prompt_id}",
            headers=ADMIN_KEY,
            json=question_update(),
        )
        self.assertEqual(edited.status_code, 200, edited.text)
        self.assertEqual(edited.json()["status"], "pending")
        self.assertEqual(edited.json()["version"], 2)
        self.assertIsNone(edited.json()["reviewed_at"])

        empty_reason = self.client.post(
            f"/api/v1/admin/speaking/questions/{prompt_id}/reject",
            headers=ADMIN_KEY,
            json={"reason": ""},
        )
        self.assertEqual(empty_reason.status_code, 422)
        rejected = self.client.post(
            f"/api/v1/admin/speaking/questions/{prompt_id}/reject",
            headers=ADMIN_KEY,
            json={"reason": "中文表达不够日常，请重写。"},
        )
        self.assertEqual(rejected.status_code, 200, rejected.text)
        self.assertEqual(rejected.json()["status"], "rejected")
        self.assertIn("不够日常", rejected.json()["rejection_reason"])

    def test_batch_publish_updates_all_rows_and_bumps_each_category_once(self):
        with self.Session() as db:
            life_one = self.add_question(db, text="生活题一")
            life_two = self.add_question(db, text="生活题二")
            travel_one = self.add_question(db, key="travel", text="旅行题一")
            ids = [life_one.id, life_two.id, life_one.id, travel_one.id]
            life = db.query(SpeakingScene).filter(SpeakingScene.slug == "life").one()
            travel = db.query(SpeakingScene).filter(SpeakingScene.slug == "travel").one()
            life_version = life.version
            travel_version = travel.version

        response = self.client.post(
            "/api/v1/admin/speaking/questions/batch-review",
            headers=ADMIN_KEY,
            json={"ids": ids, "action": "publish"},
        )
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["updated_count"], 3)
        self.assertEqual(response.json()["question_ids"], ids[:2] + [travel_one.id])

        with self.Session() as db:
            prompts = db.query(SpeakingPrompt).filter(
                SpeakingPrompt.id.in_(ids),
            ).all()
            self.assertEqual(len(prompts), 3)
            self.assertTrue(all(prompt.status == "published" for prompt in prompts))
            self.assertTrue(all(prompt.reviewed_at is not None for prompt in prompts))
            self.assertTrue(all(prompt.published_at is not None for prompt in prompts))
            self.assertTrue(all(prompt.rejection_reason is None for prompt in prompts))
            life = db.query(SpeakingScene).filter(SpeakingScene.slug == "life").one()
            travel = db.query(SpeakingScene).filter(SpeakingScene.slug == "travel").one()
            self.assertEqual(life.version, life_version + 1)
            self.assertEqual(travel.version, travel_version + 1)

    def test_batch_reject_requires_and_applies_one_shared_reason(self):
        with self.Session() as db:
            first = self.add_question(db, text="驳回题一")
            second = self.add_question(db, text="驳回题二")
            ids = [first.id, second.id]

        empty_reason = self.client.post(
            "/api/v1/admin/speaking/questions/batch-review",
            headers=ADMIN_KEY,
            json={"ids": ids, "action": "reject", "reason": "   "},
        )
        self.assertEqual(empty_reason.status_code, 422)

        rejected = self.client.post(
            "/api/v1/admin/speaking/questions/batch-review",
            headers=ADMIN_KEY,
            json={
                "ids": ids,
                "action": "reject",
                "reason": "  中文表达不够日常，请统一重写。  ",
            },
        )
        self.assertEqual(rejected.status_code, 200, rejected.text)
        self.assertEqual(rejected.json()["updated_count"], 2)
        with self.Session() as db:
            prompts = db.query(SpeakingPrompt).filter(
                SpeakingPrompt.id.in_(ids),
            ).all()
            self.assertTrue(all(prompt.status == "rejected" for prompt in prompts))
            self.assertTrue(all(
                prompt.rejection_reason == "中文表达不够日常，请统一重写。"
                for prompt in prompts
            ))
            self.assertTrue(all(prompt.reviewed_at is not None for prompt in prompts))

    def test_batch_review_rejects_invalid_batches_without_partial_updates(self):
        with self.Session() as db:
            pending = self.add_question(db, text="合法待审核题")
            published = self.add_question(db, status="published", text="已经发布的题")
            pending_id = pending.id
            published_id = published.id

        mixed = self.client.post(
            "/api/v1/admin/speaking/questions/batch-review",
            headers=ADMIN_KEY,
            json={"ids": [pending_id, published_id], "action": "publish"},
        )
        self.assertEqual(mixed.status_code, 409, mixed.text)
        with self.Session() as db:
            pending = db.get(SpeakingPrompt, pending_id)
            published = db.get(SpeakingPrompt, published_id)
            self.assertEqual(pending.status, "pending")
            self.assertIsNone(pending.reviewed_at)
            self.assertEqual(published.status, "published")

        missing = self.client.post(
            "/api/v1/admin/speaking/questions/batch-review",
            headers=ADMIN_KEY,
            json={"ids": [pending_id, 999999], "action": "publish"},
        )
        self.assertEqual(missing.status_code, 404, missing.text)
        with self.Session() as db:
            self.assertEqual(db.get(SpeakingPrompt, pending_id).status, "pending")

        too_many = self.client.post(
            "/api/v1/admin/speaking/questions/batch-review",
            headers=ADMIN_KEY,
            json={"ids": list(range(1, 52)), "action": "publish"},
        )
        self.assertEqual(too_many.status_code, 422)

    def test_generation_creates_exactly_twenty_pending_candidates(self):
        payload = generation_payload()

        async def fake_generate(_db, _category, _existing, _focus):
            return payload, "deepseek-chat"

        with patch.object(
            speaking_gen_jobs,
            "_generate_questions",
            side_effect=fake_generate,
        ):
            started = self.client.post(
                "/api/v1/admin/speaking/categories/life/generate",
                headers=ADMIN_KEY,
                json={"focus": "约时间、租房和邻里沟通"},
            )
            self.assertEqual(started.status_code, 200, started.text)
            self.assertGreaterEqual(started.json()["job"]["progress"], 8)
            self.assertLessEqual(started.json()["job"]["progress"], 20)
            job_id = started.json()["job"]["id"]
            finished = self.wait_job(job_id)

        self.assertEqual(finished["status"], "done", finished)
        self.assertEqual(finished["progress"], 100)
        self.assertEqual(finished["result"]["candidate_count"], 20)
        with self.Session() as db:
            pending = db.query(SpeakingPrompt).filter(
                SpeakingPrompt.status == "pending",
                SpeakingPrompt.source == "ai",
                SpeakingPrompt.source_job_id == job_id,
            ).all()
            self.assertEqual(len(pending), 20)
            self.assertTrue(all(item.status == "pending" for item in pending))
            self.assertEqual(
                db.query(SpeakingPrompt).filter(
                    SpeakingPrompt.status == "published",
                ).count(),
                0,
            )

    def test_generation_jobs_run_in_parallel_across_categories(self):
        payload = generation_payload()
        release = threading.Event()
        both_started = threading.Event()
        state_lock = threading.Lock()
        active = 0

        async def coordinated_generate(_db, _category, _existing, _focus):
            nonlocal active
            with state_lock:
                active += 1
                if active == 2:
                    both_started.set()
            while not release.is_set():
                await asyncio.sleep(0.01)
            return payload, "deepseek-chat"

        try:
            with patch.object(
                speaking_gen_jobs,
                "_generate_questions",
                side_effect=coordinated_generate,
            ):
                life_started = self.client.post(
                    "/api/v1/admin/speaking/categories/life/generate",
                    headers=ADMIN_KEY,
                    json={"focus": "日常生活"},
                )
                travel_started = self.client.post(
                    "/api/v1/admin/speaking/categories/travel/generate",
                    headers=ADMIN_KEY,
                    json={"focus": "旅行问路"},
                )
                self.assertEqual(life_started.status_code, 200, life_started.text)
                self.assertEqual(travel_started.status_code, 200, travel_started.text)
                life_job = life_started.json()["job"]
                travel_job = travel_started.json()["job"]
                self.assertNotEqual(life_job["id"], travel_job["id"])
                self.assertEqual(life_job["category_key"], "life")
                self.assertEqual(travel_job["category_key"], "travel")
                self.assertTrue(
                    both_started.wait(2),
                    "both category jobs should enter generation concurrently",
                )

                release.set()
                life_finished = self.wait_job(life_job["id"])
                travel_finished = self.wait_job(travel_job["id"])
        finally:
            release.set()

        self.assertEqual(life_finished["status"], "done")
        self.assertEqual(travel_finished["status"], "done")
        with self.Session() as db:
            self.assertEqual(
                db.query(SpeakingPrompt).filter(
                    SpeakingPrompt.source_job_id == life_job["id"],
                ).count(),
                20,
            )
            self.assertEqual(
                db.query(SpeakingPrompt).filter(
                    SpeakingPrompt.source_job_id == travel_job["id"],
                ).count(),
                20,
            )

    def test_failed_generation_can_be_retried_without_partial_rows(self):
        payload = generation_payload()

        async def failing_generate(_db, _category, _existing, _focus):
            raise RuntimeError("provider response failed")

        async def successful_generate(_db, _category, _existing, _focus):
            return payload, "deepseek-chat"

        with patch.object(
            speaking_gen_jobs,
            "_generate_questions",
            side_effect=failing_generate,
        ):
            started = self.client.post(
                "/api/v1/admin/speaking/categories/life/generate",
                headers=ADMIN_KEY,
                json={},
            )
            failed_job_id = started.json()["job"]["id"]
            failed = self.wait_job(failed_job_id)
        self.assertEqual(failed["status"], "failed")
        with self.Session() as db:
            self.assertEqual(db.query(SpeakingPrompt).count(), 0)

        with patch.object(
            speaking_gen_jobs,
            "_generate_questions",
            side_effect=successful_generate,
        ):
            retried = self.client.post(
                f"/api/v1/admin/speaking/generate/jobs/{failed_job_id}/retry",
                headers=ADMIN_KEY,
            )
            self.assertEqual(retried.status_code, 200, retried.text)
            retry_job = retried.json()["job"]
            self.assertEqual(retry_job["retry_of"], failed_job_id)
            finished = self.wait_job(retry_job["id"])
        self.assertEqual(finished["status"], "done")
        with self.Session() as db:
            self.assertEqual(
                db.query(SpeakingPrompt).filter(
                    SpeakingPrompt.source_job_id == retry_job["id"],
                ).count(),
                20,
            )

    def test_generation_requires_text_llm(self):
        with self.Session() as db:
            set_setting(db, "ai.api_key", "")
            db.commit()
        response = self.client.post(
            "/api/v1/admin/speaking/categories/life/generate",
            headers=ADMIN_KEY,
            json={},
        )
        self.assertEqual(response.status_code, 503)
        self.assertEqual(
            response.json()["detail"]["code"],
            "text_llm_unavailable",
        )

    def test_speaking_generation_ends_transaction_before_llm_wait(self):
        payload = generation_payload(20).model_dump_json()
        rollback_count_during_llm = []

        with self.Session() as db:
            category = db.query(SpeakingScene).first()
            orig_rollback = db.rollback
            calls = {"n": 0}

            def spy_rollback():
                calls["n"] += 1
                return orig_rollback()

            db.rollback = spy_rollback

            async def fake_chat(*args, **kwargs):
                rollback_count_during_llm.append(calls["n"])
                return payload

            with patch.object(speaking_gen_jobs, "chat_completion", new=fake_chat):
                result, model = asyncio.run(
                    speaking_gen_jobs._generate_questions(db, category, [], "点餐"),
                )

        self.assertGreaterEqual(rollback_count_during_llm[0], 1)
        self.assertEqual(len(result.questions), 20)
        self.assertEqual(model, "deepseek-chat")

    def test_start_job_records_scene_routed_model_name(self):
        with self.Session() as db:
            category = db.query(SpeakingScene).first()
            category_id = category.id
            set_setting(
                db,
                "ai.scene_models",
                '{"speaking_question_gen":{"provider_id":"default","model":"gemini-4-helium","thinking_enabled":true}}',
            )
            db.commit()

        with (
            patch.object(speaking_gen_jobs, "_run_job"),
            patch.object(speaking_gen_jobs, "_report_progress"),
        ):
            job = speaking_gen_jobs.start_generation_job(category_id, focus="点餐")

        self.assertEqual(job["model"], "gemini-4-helium")


if __name__ == "__main__":
    unittest.main()

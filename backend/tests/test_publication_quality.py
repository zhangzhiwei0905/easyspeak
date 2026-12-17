import json
import time
import unittest
from datetime import date, datetime, timedelta, timezone
from unittest.mock import AsyncMock, patch
from types import SimpleNamespace

from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import app.models
from app.database import Base, get_db
from app.models.content_revision import ContentRevision
from app.models.daily import DailyContent
from app.models.dict_word import DictWord
from app.models.favorite import Favorite
from app.models.phrase import Phrase
from app.models.user import User, UserProgress
from app.models.word import Word
from app.routers import admin, daily, favorites, learn, quiz, review
from app.routers.auth import get_current_user
from app.schemas.daily import ContentImport
from app.utils import gen_jobs, publication
from app.utils.activity import shanghai_today, utc_iso

ADMIN = {"X-API-Key": "change-me-in-production"}


class PublicationQualityTest(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
        self.sessions = sessionmaker(bind=self.engine, autoflush=False)
        Base.metadata.create_all(self.engine)
        self.db = self.sessions()
        self.today = shanghai_today()
        self.db.add(User(openid="quality"))
        self.db.add(DailyContent(
            id=1, date=self.today - timedelta(days=1), theme_zh="旧版", theme_en="Old",
            category="life", category_zh="生活", status="published",
        ))
        self.db.flush()
        self.db.add_all([
            Phrase(id=1, content_id=1, phrase="check in", meaning="登记", explanation="办理登记"),
            Word(id=1, content_id=1, word="refill", meaning="续杯"),
            DictWord(id=1, word="refill", translation="n. 续杯"),
        ])
        self.db.commit()
        app = FastAPI()
        for name, router in (
            ("admin", admin.router), ("daily", daily.router), ("learn", learn.router),
            ("quiz", quiz.router), ("review", review.router), ("favorites", favorites.router),
        ):
            app.include_router(router, prefix=f"/api/v1/{name}",
                               dependencies=[] if name == "admin" else [Depends(publication.prepare_public_content)])

        def database():
            with self.sessions() as db:
                yield db

        def user():
            return self.db.get(User, "quality")

        app.dependency_overrides[get_db] = database
        app.dependency_overrides[get_current_user] = user
        self.client = TestClient(app)
        self.old_jobs_db = gen_jobs.SessionLocal
        gen_jobs.SessionLocal = self.sessions
        # 开放兜底会按需启动干扰项预热线程；发布流测试不关心它，显式隔离
        self._prewarm_patch = patch.object(gen_jobs, "start_distractor_prewarm_job", lambda *a, **k: None)
        self._prewarm_patch.start()

    def tearDown(self):
        self._prewarm_patch.stop()
        gen_jobs.SessionLocal = self.old_jobs_db
        gen_jobs.reset()
        self.db.close()
        self.engine.dispose()

    def draft(self, target=None, theme="新版"):
        return ContentImport(
            date=target or self.today - timedelta(days=1),
            theme_zh=theme, theme_en="New", category="life", category_zh="生活",
            phrases=[{"phrase": "check in", "meaning": "入住", "explanation": "新版解释",
                      "examples": [{"en": "Check in here.", "cn": "在此登记。"}]}],
            words=[{"word": "refill", "meaning": "续杯", "example_cn": "请续杯。"}],
        )

    def test_draft_preserves_live_and_requires_authenticated_review(self):
        revision = publication.stage_content(self.db, self.draft())
        before = self.client.get("/api/v1/daily/content/1")
        self.assertEqual(before.json()["theme_zh"], "旧版")
        self.assertIn(self.client.post(f"/api/v1/admin/content/revisions/{revision.id}/publish").status_code, (403, 422))
        response = self.client.post(f"/api/v1/admin/content/revisions/{revision.id}/publish", headers=ADMIN)
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["status"], "released")
        self.assertIn("+00:00", response.json()["reviewed_at"])
        live = self.client.get("/api/v1/daily/content/1").json()
        self.assertEqual(live["theme_zh"], "新版")
        self.assertEqual(live["phrases"][0]["id"], 1)
        self.assertEqual(live["words"][0]["id"], 1)
        self.assertEqual(live["words"][0]["example_cn"], "请续杯。")
        duplicate = self.client.post(f"/api/v1/admin/content/revisions/{revision.id}/publish", headers=ADMIN)
        self.assertEqual(duplicate.json()["released_at"], response.json()["released_at"])

    def test_existing_twenty_word_lesson_remains_readable(self):
        self.db.add_all([
            Word(
                id=index,
                content_id=1,
                word=f"compatword{index}",
                meaning=f"兼容词{index}",
                phonetic="/test/",
            )
            for index in range(2, 21)
        ])
        self.db.commit()

        response = self.client.get("/api/v1/daily/content/1")
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(len(response.json()["words"]), 20)
        self.assertIn("refill", [word["word"] for word in response.json()["words"]])

    def test_future_approval_waits_until_nine_and_unapproved_never_releases(self):
        target = self.today + timedelta(days=3)
        revision = publication.stage_content(self.db, self.draft(target))
        unpublished = publication.stage_content(self.db, self.draft(target + timedelta(days=1)))
        approved = self.client.post(f"/api/v1/admin/content/revisions/{revision.id}/publish", headers=ADMIN)
        self.assertEqual(approved.json()["status"], "approved")
        boundary = publication.release_time(target)
        self.assertEqual(boundary.astimezone(publication.SHANGHAI_TZ).hour, 9)
        publication.release_due_content(self.db, boundary - timedelta(seconds=1))
        self.assertIsNone(self.db.query(DailyContent).filter_by(date=target).first())
        publication.release_due_content(self.db, boundary)
        self.db.expire_all()
        self.assertEqual(self.db.get(ContentRevision, revision.id).status, "released")
        self.assertIsNotNone(self.db.query(DailyContent).filter_by(date=target).first())
        publication.release_due_content(self.db, boundary + timedelta(days=2))
        self.assertEqual(self.db.get(ContentRevision, unpublished.id).status, "pending")
        self.assertIsNone(self.db.query(DailyContent).filter_by(date=unpublished.target_date).first())

    def test_today_before_nine_reports_release_state_without_future_content(self):
        target = self.today
        content = DailyContent(
            id=2, date=target, theme_zh="今日待开放", theme_en="Today",
            category="life", category_zh="生活", status="published",
        )
        self.db.add(content)
        self.db.flush()
        self.db.add_all([
            Phrase(id=2, content_id=2, phrase="today only", meaning="今日内容", explanation="今日"),
            Word(id=2, content_id=2, word="todayword", meaning="今日单词"),
        ])
        self.db.commit()

        class FixedDateTime(datetime):
            @classmethod
            def now(cls, tz=None):
                value = datetime.combine(
                    target, datetime.min.time().replace(hour=8, minute=59, second=59),
                    tzinfo=publication.SHANGHAI_TZ,
                )
                return value.astimezone(tz) if tz else value.replace(tzinfo=None)

        with patch.object(daily, "datetime", FixedDateTime):
            response = self.client.get("/api/v1/daily/today")
        self.assertEqual(response.status_code, 200, response.text)
        body = response.json()
        self.assertEqual(body["availability"], "before_release")
        self.assertIsNone(body["content"])
        self.assertEqual(body["release_at"], f"{target.isoformat()}T01:00:00Z")
        self.assertEqual(body["today_preview"]["theme_zh"], "今日待开放")
        self.assertEqual(body["today_preview"]["theme_en"], "Today")
        self.assertEqual(body["today_preview"]["category_zh"], "生活")
        self.assertNotIn("today only", response.text)
        self.assertNotIn("todayword", response.text)

        class ReleasedDateTime(datetime):
            @classmethod
            def now(cls, tz=None):
                value = datetime.combine(
                    target, datetime.min.time().replace(hour=9),
                    tzinfo=publication.SHANGHAI_TZ,
                )
                return value.astimezone(tz) if tz else value.replace(tzinfo=None)

        with patch.object(daily, "datetime", ReleasedDateTime):
            released = self.client.get("/api/v1/daily/today")
        self.assertEqual(released.json()["availability"], "available")
        self.assertEqual(released.json()["content"]["id"], 2)

    def test_today_before_nine_previews_approved_revision_only_without_leaking_items(self):
        target = self.today
        class FixedDateTime(datetime):
            @classmethod
            def now(cls, tz=None):
                value = datetime.combine(
                    target, datetime.min.time().replace(hour=8, minute=30),
                    tzinfo=publication.SHANGHAI_TZ,
                )
                return value.astimezone(tz) if tz else value.replace(tzinfo=None)

        pending_payload = {
            "date": target.isoformat(),
            "theme_zh": "未审批主题",
            "theme_en": "Pending Theme",
            "category": "life",
            "category_zh": "生活",
            "difficulty": "intermediate",
            "phrases": [{"phrase": "secret pending phrase", "meaning": "待审批短语", "explanation": "说明"}],
            "words": [{"word": "secretpendingword", "meaning": "待审批单词"}],
        }
        self.db.add(ContentRevision(
            id="rev-pending-preview",
            target_date=target,
            difficulty="intermediate",
            cefr_level="B1-B2",
            payload_json=json.dumps(pending_payload, ensure_ascii=False),
            base_hash="absent",
            status="pending",
        ))
        self.db.commit()

        with patch.object(daily, "datetime", FixedDateTime):
            pending_resp = self.client.get("/api/v1/daily/today")
        self.assertEqual(pending_resp.status_code, 200)
        self.assertIsNone(pending_resp.json()["today_preview"])
        self.assertNotIn("secret pending phrase", pending_resp.text)
        self.assertNotIn("未审批主题", pending_resp.text)

        approved_payload = {
            "date": target.isoformat(),
            "theme_zh": "今日已审批预览",
            "theme_en": "Approved Preview",
            "category": "travel",
            "category_zh": "旅行出行",
            "difficulty": "intermediate",
            "phrases": [{"phrase": "unreleased secret phrase", "meaning": "未发布短语", "explanation": "说明"}],
            "words": [{"word": "unreleasedword", "meaning": "未发布单词"}],
        }
        self.db.add(ContentRevision(
            id="rev-approved-preview",
            target_date=target,
            difficulty="intermediate",
            cefr_level="B1-B2",
            payload_json=json.dumps(approved_payload, ensure_ascii=False),
            base_hash="absent",
            status="approved",
        ))
        self.db.commit()

        with patch.object(daily, "datetime", FixedDateTime):
            approved_resp = self.client.get("/api/v1/daily/today")
        self.assertEqual(approved_resp.status_code, 200)
        body = approved_resp.json()
        self.assertEqual(body["availability"], "before_release")
        self.assertEqual(body["today_preview"]["theme_zh"], "今日已审批预览")
        self.assertEqual(body["today_preview"]["theme_en"], "Approved Preview")
        self.assertEqual(body["today_preview"]["category_zh"], "旅行出行")
        self.assertNotIn("unreleased secret phrase", approved_resp.text)
        self.assertNotIn("unreleasedword", approved_resp.text)

    def test_quiz_never_uses_future_content_for_question_or_distractor_pool(self):
        target = self.today + timedelta(days=1)
        self.db.add(DailyContent(
            id=2, date=target, theme_zh="明日机密", theme_en="Future",
            category="life", category_zh="生活", status="published",
        ))
        self.db.flush()
        self.db.add_all([
            Phrase(id=2, content_id=2, phrase="future phrase", meaning="未来短语", explanation="未来"),
            Word(id=2, content_id=2, word="futureword", meaning="未来单词", phonetic="/future/"),
        ])
        self.db.commit()

        with patch.object(quiz, "get_challenging_distractors", new=AsyncMock(return_value=[])) as distractors:
            response = self.client.post("/api/v1/quiz/generate", json={
                "mode": "theme",
                "content_ids": [2],
                "question_count": 10,
            })
        self.assertEqual(response.status_code, 422, response.text)
        self.assertNotIn("future phrase", response.text)
        self.assertNotIn("futureword", response.text)
        distractors.assert_not_awaited()
        categories = self.client.get("/api/v1/quiz/categories").json()
        themes = self.client.get("/api/v1/quiz/themes").json()
        self.assertNotIn(2, [item["content_id"] for item in themes])
        self.assertTrue(all(item["content_count"] == 1 for item in categories))

    def test_available_quizzes_only_contain_public_targets_and_options(self):
        self.db.add(DailyContent(
            id=2, date=self.today + timedelta(days=1), theme_zh="未来", theme_en="Future",
            category="life", category_zh="生活", status="published",
        ))
        self.db.flush()
        self.db.add(Word(id=2, content_id=2, word="futureword", meaning="未来单词"))
        for index, word, meaning in (
            (3, "hotel", "酒店"), (4, "ticket", "车票"), (5, "coffee", "咖啡"),
        ):
            self.db.add(Word(id=index, content_id=1, word=word, meaning=meaning))
        self.db.commit()
        for mode in ("random", "theme"):
            with self.subTest(mode=mode), patch(
                "app.utils.distractors.generate_hard_distractors",
                new=AsyncMock(return_value=["futureword", "unreleased", "hiddenword"]),
            ):
                response = self.client.post("/api/v1/quiz/generate", json={
                    "mode": mode, "content_ids": [1, 2], "question_count": 4,
                    "question_types": ["meaning_to_word_choice"],
                })
            self.assertEqual(response.status_code, 200, response.text)
            self.assertTrue(response.json())
            for question in response.json():
                self.assertIn(question["question_id"], (1, 3, 4, 5))
                self.assertTrue(all(option["text"] in {"refill", "hotel", "ticket", "coffee"}
                                    for option in question["options"]))

    def test_today_after_nine_without_content_is_unavailable(self):
        with patch.object(daily, "_now_shanghai", return_value=publication.release_time(self.today).astimezone(
            publication.SHANGHAI_TZ,
        )):
            response = self.client.get("/api/v1/daily/today")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["availability"], "unavailable")
        self.assertIsNone(response.json()["content"])

    def test_word_submission_does_not_read_a_phrase_with_the_same_numeric_id(self):
        response = self.client.post("/api/v1/quiz/submit", json={
            "answers": [{"question_id": 1, "question_type": "word_meaning_choice", "answer": "续杯"}],
        })
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["correct"], 1)
        self.assertEqual(response.json()["details"][0]["correct_answer"], "续杯")
        self.assertIn("refill", response.json()["details"][0]["prompt"])

    def test_only_one_scheduled_revision_per_date_and_approval_can_be_withdrawn(self):
        target = self.today + timedelta(days=2)
        first = publication.stage_content(self.db, self.draft(target))
        second = publication.stage_content(self.db, self.draft(target, theme="另一个版本"))
        self.assertEqual(self.client.post(f"/api/v1/admin/content/revisions/{first.id}/publish", headers=ADMIN).status_code, 200)
        self.assertEqual(self.client.post(f"/api/v1/admin/content/revisions/{second.id}/publish", headers=ADMIN).status_code, 409)
        withdrawn = self.client.post(f"/api/v1/admin/content/revisions/{first.id}/reject?reason=撤回重新审核", headers=ADMIN)
        self.assertEqual(withdrawn.json()["status"], "rejected")
        self.assertEqual(self.client.post(f"/api/v1/admin/content/revisions/{second.id}/publish", headers=ADMIN).status_code, 200)
        publication.release_due_content(self.db, publication.release_time(target))
        self.db.expire_all()
        self.assertEqual(self.db.query(DailyContent).filter_by(date=target).one().theme_zh, "另一个版本")

    def test_all_nine_question_types_carry_the_target_pronunciation(self):
        phrases = [
            Phrase(id=i, content_id=1, phrase=text, meaning=meaning, explanation=meaning,
                   example_1=f"We can {text} at the hotel reception desk.")
            for i, (text, meaning) in enumerate([
                ("check in", "办理入住"), ("check out", "办理退房"),
                ("come back", "回来"), ("head out", "出发"),
            ], 1)
        ]
        words = [Word(id=i, content_id=1, word=word, meaning=meaning, phonetic="/test/") for i, (word, meaning) in enumerate([
            ("refill", "续杯"), ("coffee", "咖啡"), ("hotel", "酒店"), ("ticket", "票"),
        ], 1)]
        builders = [
            lambda: quiz._build_phrase_meaning_question(phrases[0], phrases),
            lambda: quiz._build_phrase_listening_question(phrases[0], phrases),
            lambda: quiz._build_meaning_to_phrase_question(phrases[0], phrases),
            lambda: quiz._build_phrase_fill_input_question(phrases[0], phrases),
            lambda: quiz._build_phrase_reorder_question(phrases[0]),
            lambda: quiz._build_word_meaning_question(words[0], words),
            lambda: quiz._build_word_phonetic_question(words[0], words),
            lambda: quiz._build_meaning_to_word_question(words[0], words),
            lambda: quiz._build_word_context_question(words[0], words),
        ]
        questions = [build() for build in builders]
        self.assertTrue(all(question is not None for question in questions))
        self.assertEqual(len({question.question_type for question in questions}), 9)
        for question in questions:
            self.assertEqual(question.tts_text, "check in" if question.item_type == "phrase" else "refill")

    def test_reject_and_stale_review_preserve_old_version(self):
        revision = publication.stage_content(self.db, self.draft())
        rejected = self.client.post(f"/api/v1/admin/content/revisions/{revision.id}/reject?reason=释义需修改", headers=ADMIN)
        self.assertEqual(rejected.json()["status"], "rejected")
        self.assertEqual(self.client.post(f"/api/v1/admin/content/revisions/{revision.id}/publish", headers=ADMIN).status_code, 409)
        newer = publication.stage_content(self.db, self.draft())
        self.db.get(DailyContent, 1).introduction = "管理端后来改动"
        self.db.commit()
        stale = self.client.post(f"/api/v1/admin/content/revisions/{newer.id}/publish", headers=ADMIN)
        self.assertEqual(stale.status_code, 409)
        self.assertEqual(self.client.get("/api/v1/daily/content/1").json()["theme_zh"], "旧版")

    def test_publication_cannot_delete_referenced_word(self):
        self.db.add(UserProgress(openid="quality", word_id=1, mastery=4))
        self.db.commit()
        draft = self.draft()
        draft.words = []
        revision = publication.stage_content(self.db, draft)
        response = self.client.post(f"/api/v1/admin/content/revisions/{revision.id}/publish", headers=ADMIN)
        self.assertEqual(response.status_code, 409)
        self.db.expire_all()
        self.assertEqual(self.db.get(Word, 1).word, "refill")
        self.assertEqual(self.db.get(DailyContent, 1).theme_zh, "旧版")

    def test_legacy_migration_is_idempotent_and_hides_future_until_reviewed(self):
        self.db.add(DailyContent(
            id=2, date=self.today + timedelta(days=1), theme_zh="未推送", theme_en="Future",
            category="travel", category_zh="旅行", status="scheduled",
        ))
        self.db.commit()
        publication.bootstrap_publication(self.db)
        publication.bootstrap_publication(self.db)
        self.assertEqual(self.db.query(ContentRevision).count(), 1)
        self.assertEqual(self.db.get(DailyContent, 2).status, "hidden")
        self.assertEqual(self.db.get(DailyContent, 1).status, "published")

    def test_real_app_startup_creates_publication_state_without_generation_calls(self):
        from app.main import create_app
        with patch("app.main.engine", self.engine), patch("app.database.SessionLocal", self.sessions), patch(
            "app.utils.autofill.autofill_loop", new=AsyncMock(return_value=None),
        ):
            with TestClient(create_app()) as client:
                self.assertEqual(client.get("/api/v1/health").status_code, 200)
        from app.utils.provider import get_setting
        self.assertEqual(get_setting(self.db, "publication.legacy_migrated.v1"), "1")

    def test_hidden_content_cannot_leak_through_public_entry_points(self):
        self.db.add(DailyContent(
            id=2, date=self.today - timedelta(days=2), theme_zh="机密草稿", theme_en="Secret",
            category="secret", category_zh="待审", status="hidden",
        ))
        self.db.flush()
        self.db.add_all([
            Phrase(id=2, content_id=2, phrase="secret phrase", meaning="机密草稿", explanation="未审核"),
            Word(id=2, content_id=2, word="secretword", meaning="机密草稿"),
            Favorite(openid="quality", word_id=2),
            UserProgress(openid="quality", word_id=2, next_review=datetime.now(timezone.utc)),
        ])
        self.db.commit()
        for path in (
            "/daily/list", "/daily/search?q=secret", "/daily/themes",
            f"/daily/calendar?year={self.today.year}&month={self.today.month}",
            "/quiz/themes", "/quiz/categories", "/favorites?type=word", "/review/due",
        ):
            response = self.client.get(f"/api/v1{path}")
            self.assertEqual(response.status_code, 200, response.text)
            self.assertNotIn("机密草稿", response.text)
            self.assertNotIn("secretword", response.text)
        self.assertEqual(self.client.get("/api/v1/daily/content/2").status_code, 404)
        self.assertEqual(self.client.post("/api/v1/learn/session", json={"content_id": 2}).status_code, 404)
        submission = self.client.post("/api/v1/quiz/submit", json={
            "answers": [{"question_id": 2, "question_type": "word_meaning_choice", "answer": "机密草稿"}],
        })
        self.assertEqual(submission.status_code, 404)
        bypass = self.client.put(f"/api/v1/admin/content/day/{self.today - timedelta(days=2)}",
                                 json={"status": "published"}, headers=ADMIN)
        self.assertEqual(bypass.status_code, 422)

    def test_job_history_and_failure_survive_memory_reset(self):
        job = gen_jobs.new_job("regenerate", str(self.today), db=self.db)
        gen_jobs.record_done(job, {"phrases": 1}, "待审核", db=self.db)
        gen_jobs.reset()
        saved = gen_jobs.get_job(job["id"], db=self.db)
        self.assertEqual(saved["status"], "done")
        self.assertEqual(saved["started_at"], job["started_at"])
        self.assertIsNotNone(saved["finished_at"])
        running = gen_jobs.new_job("preview", str(self.today), db=self.db)
        gen_jobs.recover_interrupted_jobs(self.db)
        self.assertEqual(gen_jobs.get_job(running["id"], db=self.db)["status"], "failed")

    def test_review_responses_include_linked_generation_times_after_restart(self):
        job = gen_jobs.new_job("autofill", str(self.today), model="test-model", db=self.db)
        revision = publication.stage_content(self.db, self.draft())
        job["revision_id"] = revision.id
        gen_jobs.record_done(job, {"revision_id": revision.id}, "待审核", model="test-model", db=self.db)
        gen_jobs.reset()
        detail = self.client.get(f"/api/v1/admin/content/revisions/{revision.id}", headers=ADMIN).json()
        self.assertEqual(detail["generation_time_source"], "generation_job")
        self.assertEqual(detail["generation_started_at"], job["started_at"])
        self.assertEqual(detail["generation_finished_at"], job["finished_at"])
        self.assertEqual(detail["generation_duration_ms"], job["duration_ms"])
        self.assertEqual(detail["generation_model"], "test-model")
        self.assertEqual(detail["generation_kind"], "autofill")
        self.assertIsNone(detail["original_stored_at"])
        listing = self.client.get("/api/v1/admin/content/revisions", headers=ADMIN).json()["items"]
        for key in ("generation_started_at", "generation_finished_at", "generation_time_source"):
            self.assertEqual(listing[0][key], detail[key])
        self.assertEqual(listing[0]["theme_zh"], "新版")
        published = self.client.post(f"/api/v1/admin/content/revisions/{revision.id}/publish", headers=ADMIN)
        self.assertEqual(published.json()["generation_finished_at"], job["finished_at"])

    def test_review_separates_cover_metadata_and_leaves_history_unbackfilled(self):
        revision = publication.stage_content(self.db, self.draft())
        content_job = gen_jobs.new_job(
            "autofill", str(revision.target_date), model="text-model", db=self.db,
            revision_id=revision.id,
        )
        gen_jobs.record_done(content_job, {"revision_id": revision.id}, "待审核", db=self.db)
        cover_job = gen_jobs.new_job(
            "revision_image", str(revision.target_date), model="image-model", db=self.db,
            revision_id=revision.id,
        )
        gen_jobs.record_fail(cover_job, "provider unavailable", db=self.db)

        detail = self.client.get(f"/api/v1/admin/content/revisions/{revision.id}", headers=ADMIN).json()
        self.assertEqual(detail["generation_kind"], "autofill")
        self.assertEqual(detail["generation_model"], "text-model")
        self.assertEqual(detail["generation_finished_at"], content_job["finished_at"])
        self.assertEqual(detail["cover_status"], "failed")
        self.assertEqual(detail["cover_model"], "image-model")
        self.assertEqual(detail["cover_started_at"], cover_job["started_at"])
        self.assertEqual(detail["cover_finished_at"], cover_job["finished_at"])
        self.assertEqual(detail["cover_error"], "provider unavailable")
        self.assertIsNone(detail["cover_image_url"])
        self.assertEqual(detail["effective_cover_url"], "/api/v1/daily/category-image/life")

        revision.image_path = "draft-cover.webp"
        self.db.commit()
        ready = gen_jobs.new_job(
            "revision_image", str(revision.target_date), model="image-model", db=self.db,
            revision_id=revision.id, retry_of=cover_job["id"],
        )
        gen_jobs.record_done(ready, {"revision_id": revision.id}, "主题封面已就绪", db=self.db)
        detail = self.client.get(f"/api/v1/admin/content/revisions/{revision.id}", headers=ADMIN).json()
        self.assertEqual(detail["cover_status"], "done")
        self.assertEqual(detail["cover_finished_at"], ready["finished_at"])
        self.assertEqual(
            detail["cover_image_url"],
            f"/api/v1/daily/revision-image/{revision.id}/draft-cover.webp",
        )
        self.assertEqual(detail["effective_cover_url"], detail["cover_image_url"])
        self.assertEqual(detail["generation_finished_at"], content_job["finished_at"])

        historical = publication.stage_content(self.db, self.draft(self.today + timedelta(days=8)))
        with patch.object(gen_jobs, "start_revision_image_job") as start:
            old = self.client.get(f"/api/v1/admin/content/revisions/{historical.id}", headers=ADMIN).json()
        self.assertEqual(old["cover_status"], "not_generated")
        self.assertIsNone(old["cover_started_at"])
        self.assertIsNone(old["cover_finished_at"])
        self.assertIsNone(old["cover_image_url"])
        start.assert_not_called()

    def test_revision_cover_retry_is_authenticated_deduplicated_and_gated(self):
        revision = publication.stage_content(self.db, self.draft())
        failed = gen_jobs.new_job(
            "revision_image", str(revision.target_date), model="image-model", db=self.db,
            revision_id=revision.id,
        )
        gen_jobs.record_fail(failed, "provider unavailable", db=self.db)
        path = f"/api/v1/admin/content/revisions/{revision.id}/image/retry"
        self.assertIn(self.client.post(path).status_code, (403, 422))

        enabled = SimpleNamespace(enabled=True, api_key="image-key", model="image-model")
        with patch.object(gen_jobs, "resolve_image_provider", return_value=enabled), patch.object(
            gen_jobs, "_spawn",
        ) as spawn:
            response = self.client.post(path, headers=ADMIN)
            self.assertEqual(response.status_code, 200, response.text)
            retry_id = response.json()["job_id"]
            retry = gen_jobs.get_job(retry_id, db=self.db)
            self.assertEqual(retry["kind"], "revision_image")
            self.assertEqual(retry["revision_id"], revision.id)
            self.assertEqual(retry["date"], str(revision.target_date))
            self.assertEqual(retry["retry_of"], failed["id"])
            self.assertEqual(gen_jobs.start_revision_image_job(revision.id)["id"], retry_id)
            spawn.assert_called_once()
            self.assertEqual(self.client.post(path, headers=ADMIN).status_code, 409)

        gen_jobs.record_done(retry, {"revision_id": revision.id}, "主题封面已就绪", db=self.db)
        self.assertEqual(self.client.post(path, headers=ADMIN).status_code, 409)
        self.assertEqual(self.client.post(
            "/api/v1/admin/content/revisions/missing/image/retry", headers=ADMIN,
        ).status_code, 404)

        other = publication.stage_content(self.db, self.draft(self.today + timedelta(days=8)))
        disabled_failure = gen_jobs.new_job(
            "revision_image", str(other.target_date), model="image-model", db=self.db,
            revision_id=other.id,
        )
        gen_jobs.record_fail(disabled_failure, "provider unavailable", db=self.db)
        disabled = SimpleNamespace(enabled=False, api_key="", model="image-model")
        with patch.object(gen_jobs, "resolve_image_provider", return_value=disabled):
            response = self.client.post(
                f"/api/v1/admin/content/revisions/{other.id}/image/retry", headers=ADMIN,
            )
        self.assertEqual(response.status_code, 503)

    def test_failed_cover_worker_does_not_change_content_job_or_draft(self):
        revision = publication.stage_content(self.db, self.draft())
        content_job = gen_jobs.new_job(
            "preview", str(revision.target_date), model="text-model", db=self.db,
            revision_id=revision.id,
        )
        gen_jobs.record_done(content_job, {"revision_id": revision.id}, "待审核", db=self.db)
        enabled = SimpleNamespace(enabled=True, api_key="image-key", model="image-model")
        with patch.object(gen_jobs, "resolve_image_provider", return_value=enabled), patch.object(
            gen_jobs, "generate_revision_image", new=AsyncMock(return_value=False),
        ) as generate:
            cover_job = gen_jobs.start_revision_image_job(revision.id)
            deadline = time.time() + 5
            while cover_job["status"] == "running" and time.time() < deadline:
                time.sleep(0.02)

        self.assertEqual(cover_job["status"], "failed", cover_job)
        self.assertEqual(generate.await_count, 1)
        self.assertIn("课程审核不受影响", cover_job["error"])
        self.assertEqual(gen_jobs.get_job(content_job["id"], db=self.db)["status"], "done")
        self.assertEqual(self.db.get(ContentRevision, revision.id).status, "pending")
        detail = self.client.get(f"/api/v1/admin/content/revisions/{revision.id}", headers=ADMIN).json()
        self.assertEqual(detail["generation_status"], "done")
        self.assertEqual(detail["cover_status"], "failed")

    def test_rejected_revision_cannot_schedule_or_retry_cover_generation(self):
        revision = publication.stage_content(self.db, self.draft())
        failed = gen_jobs.new_job(
            "revision_image", str(revision.target_date), model="image-model", db=self.db,
            revision_id=revision.id,
        )
        gen_jobs.record_fail(failed, "provider unavailable", db=self.db)
        publication.review_revision(self.db, revision.id, "reject", "不采用这个版本")
        enabled = SimpleNamespace(enabled=True, api_key="image-key", model="image-model")

        with patch.object(gen_jobs, "resolve_image_provider", return_value=enabled), patch.object(
            gen_jobs, "_spawn",
        ) as spawn, patch.object(gen_jobs, "generate_revision_image", new=AsyncMock()) as generate:
            self.assertIsNone(gen_jobs.start_revision_image_job(revision.id))
            response = self.client.post(
                f"/api/v1/admin/content/revisions/{revision.id}/image/retry", headers=ADMIN,
            )

        self.assertEqual(response.status_code, 409, response.text)
        spawn.assert_not_called()
        generate.assert_not_awaited()
        self.assertEqual(self.db.query(app.models.GenerationJob).count(), 1)

    def test_terminal_registry_entry_hands_off_without_old_cleanup_removing_retry(self):
        revision = publication.stage_content(self.db, self.draft())
        enabled = SimpleNamespace(enabled=True, api_key="image-key", model="image-model")
        workers = []

        def capture_worker(_name, run):
            workers.append(run)

        with patch.object(gen_jobs, "resolve_image_provider", return_value=enabled), patch.object(
            gen_jobs, "_spawn", side_effect=capture_worker,
        ), patch.object(gen_jobs, "generate_revision_image", new=AsyncMock(return_value=False)):
            first = gen_jobs.start_revision_image_job(revision.id)
            old_worker = workers[0]
            gen_jobs.record_fail(first, "provider unavailable", db=self.db)

            # The old worker is terminal but has not reached finally yet.
            response = self.client.post(
                f"/api/v1/admin/content/revisions/{revision.id}/image/retry", headers=ADMIN,
            )
            self.assertEqual(response.status_code, 200, response.text)
            retry_id = response.json()["job_id"]
            self.assertNotEqual(retry_id, first["id"])
            retry = gen_jobs.get_job(retry_id, db=self.db)
            self.assertEqual(retry["retry_of"], first["id"])
            registry_retry = gen_jobs._revision_image_running[revision.id]
            self.assertEqual(registry_retry["id"], retry_id)

            old_worker()

        self.assertIs(gen_jobs._revision_image_running.get(revision.id), registry_retry)
        self.assertEqual(gen_jobs._revision_image_running[revision.id]["id"], retry_id)

    def test_publication_transfers_cover_and_preserves_same_theme_cover(self):
        revision = publication.stage_content(self.db, self.draft())
        revision.image_path = "revision-cover.webp"
        self.db.commit()
        response = self.client.post(f"/api/v1/admin/content/revisions/{revision.id}/publish", headers=ADMIN)
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(self.db.get(DailyContent, 1).image_path, "revision-cover.webp")

        same_theme = publication.stage_content(self.db, self.draft())
        response = self.client.post(f"/api/v1/admin/content/revisions/{same_theme.id}/publish", headers=ADMIN)
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(self.db.get(DailyContent, 1).image_path, "revision-cover.webp")

        changed_theme = publication.stage_content(self.db, self.draft(theme="不同主题"))
        response = self.client.post(f"/api/v1/admin/content/revisions/{changed_theme.id}/publish", headers=ADMIN)
        self.assertEqual(response.status_code, 200, response.text)
        self.assertIsNone(self.db.get(DailyContent, 1).image_path)

    def test_legacy_review_exposes_storage_time_without_fabricating_generation_time(self):
        content = self.db.get(DailyContent, 1)
        content.created_at = datetime(2026, 11, 6, 0, 56, 8, tzinfo=timezone.utc)
        self.db.commit()
        revision = publication.stage_content(self.db, self.draft())
        revision.content_id = 1
        revision.created_at = datetime(2026, 11, 6, 2, 41, 51, tzinfo=timezone.utc)
        self.db.commit()
        detail = self.client.get(f"/api/v1/admin/content/revisions/{revision.id}", headers=ADMIN).json()
        self.assertEqual(detail["generation_time_source"], "legacy_content")
        self.assertEqual(detail["original_stored_at"], "2026-11-06T00:56:08+00:00")
        self.assertIsNone(detail["generation_started_at"])
        self.assertIsNone(detail["generation_finished_at"])
        self.assertEqual(detail["created_at"], "2026-11-06T02:41:51+00:00")

    def test_review_without_provenance_does_not_treat_draft_creation_as_generation(self):
        revision = publication.stage_content(self.db, self.draft())
        detail = self.client.get(f"/api/v1/admin/content/revisions/{revision.id}", headers=ADMIN).json()
        self.assertEqual(detail["generation_time_source"], "unknown")
        self.assertIsNone(detail["generation_started_at"])
        self.assertIsNone(detail["generation_finished_at"])
        self.assertIsNone(detail["original_stored_at"])
        self.assertIsNotNone(detail["created_at"])

    def test_existing_generation_table_upgrade_and_link_backfill_are_idempotent(self):
        from app import main
        engine = create_engine("sqlite://")
        snapshot = {
            "id": "previous-job", "revision_id": "previous-revision", "kind": "autofill",
            "started_at": "2026-11-06T00:00:00+00:00", "status": "done",
        }
        try:
            with engine.begin() as connection:
                connection.execute(text(
                    "CREATE TABLE generation_jobs (id VARCHAR(32) PRIMARY KEY, "
                    "started_at DATETIME NOT NULL, snapshot_json TEXT NOT NULL)"
                ))
                connection.execute(text(
                    "INSERT INTO generation_jobs (id, started_at, snapshot_json) "
                    "VALUES (:id, :started, :snapshot)"
                ), {"id": "previous-job", "started": "2026-11-06 00:00:00", "snapshot": json.dumps(snapshot)})
            with patch.object(main, "engine", engine):
                main._ensure_generation_revision_column()
                main._ensure_generation_revision_column()
            with sessionmaker(bind=engine)() as db:
                gen_jobs.backfill_revision_links(db)
                gen_jobs.backfill_revision_links(db)
                row = db.get(app.models.GenerationJob, "previous-job")
                self.assertEqual(row.revision_id, "previous-revision")
                self.assertEqual(json.loads(row.snapshot_json), snapshot)
            self.assertIn("revision_id", {column["name"] for column in inspect(engine).get_columns("generation_jobs")})
            self.assertIn("ix_generation_jobs_revision_id", {index["name"] for index in inspect(engine).get_indexes("generation_jobs")})
        finally:
            engine.dispose()

    def test_v2_quiz_updates_unified_memory_without_mutating_legacy_schedule(self):
        from app.models.memory import MemoryPolicy, MemoryState
        from app.models.quiz import QuizRecord
        fixed = datetime.combine(self.today, datetime.min.time(), tzinfo=timezone.utc) + timedelta(hours=4)

        class Frozen(datetime):
            @classmethod
            def now(cls, tz=None):
                return fixed.astimezone(tz) if tz else fixed.replace(tzinfo=None)

        future = fixed + timedelta(days=8)
        self.db.add(UserProgress(openid="quality", word_id=1, mastery=4, review_count=3, next_review=future))
        self.db.add(MemoryPolicy(id=1, mode="active"))
        self.db.add_all([Word(id=i, content_id=1, word=f"alternative{i}", meaning=f"其他含义{i}") for i in (2, 3, 4)])
        self.db.commit()
        before = [(r.id, r.mastery, r.review_count, r.next_review, r.last_review) for r in self.db.query(UserProgress)]
        with patch.object(publication, "datetime", Frozen), patch.object(quiz, "datetime", Frozen), \
                patch.object(quiz, "_enhance_with_ai", AsyncMock(side_effect=lambda questions, *_: questions)):
            generated = self.client.post("/api/v1/quiz/generate", json={
                "mode": "random", "question_count": 1, "question_types": ["word_meaning_choice"],
                "memory_version": 2, "activity_id": "publication-quiz",
            })
            self.assertEqual(generated.status_code, 200, generated.text)
            question = generated.json()[0]
            payload = {"answers": [{"question_id": question["question_id"], "question_type": question["question_type"],
                "answer": question["accepted_answers"][0]}], "memory": {**question["memory_activity"], "items": [{
                    "item_type": "word", "item_id": question["question_id"], "answers": [{
                        "check_id": question["check_id"], "answer": question["accepted_answers"][0]}]}]}}
            for _ in range(2):
                response = self.client.post("/api/v1/quiz/submit", json=payload)
                self.assertEqual(response.status_code, 200, response.text)
                self.assertEqual(response.json()["correct"], 1)
        self.db.expire_all()
        after = [(r.id, r.mastery, r.review_count, r.next_review, r.last_review) for r in self.db.query(UserProgress)]
        self.assertEqual(after, before)
        state = self.db.query(MemoryState).one()
        self.assertEqual((state.item_type, state.item_id, state.step), ("word", question["question_id"], 0))
        self.assertEqual(state.due_on, self.today + timedelta(days=1))
        self.assertEqual(self.db.query(QuizRecord).count(), 1)

    def test_word_favorites_share_spelling_across_dictionary_and_course(self):
        self.assertEqual(self.client.post("/api/v1/favorites/dict?word=REFILL").status_code, 200)
        ids = self.client.get("/api/v1/favorites/ids").json()
        self.assertEqual(ids["word_forms"], ["refill"])
        self.assertEqual(self.client.post("/api/v1/favorites?item_type=word&item_id=1").status_code, 200)
        self.db.expire_all()
        self.assertEqual(self.db.query(Favorite).count(), 1)
        self.client.delete("/api/v1/favorites/word/1")
        self.assertEqual(self.client.get("/api/v1/favorites/ids").json()["word_forms"], [])
        self.client.post("/api/v1/favorites?item_type=word&item_id=1")
        self.client.delete("/api/v1/favorites/dict/refill")
        self.assertEqual(self.client.get("/api/v1/favorites/ids").json()["word_forms"], [])

    def test_shanghai_day_changes_at_sixteen_utc_and_naive_utc_is_explicit(self):
        from app.utils.activity import _shanghai_date
        self.assertEqual(_shanghai_date(datetime(2026, 11, 6, 15, 59, 59, tzinfo=timezone.utc)), date(2026, 11, 6))
        self.assertEqual(_shanghai_date(datetime(2026, 11, 6, 16, tzinfo=timezone.utc)), date(2026, 11, 7))
        self.assertEqual(utc_iso(datetime(2026, 11, 6, 16)), "2026-11-06T16:00:00+00:00")

    def test_review_is_release_ascending_across_pages_not_creation_order(self):
        for offset in (5, 1, 3, 2):
            revision = publication.stage_content(self.db, self.draft(self.today + timedelta(days=offset)))
            revision.created_at = datetime(2026, 1, 10 - offset, tzinfo=timezone.utc)
            self.db.commit()
        first = self.client.get("/api/v1/admin/content/revisions?status=pending&limit=2&page=1", headers=ADMIN).json()
        second = self.client.get("/api/v1/admin/content/revisions?status=pending&limit=2&page=2", headers=ADMIN).json()
        dates = [row["date"] for row in first["items"] + second["items"]]
        self.assertEqual(dates, [str(self.today + timedelta(days=i)) for i in (1, 2, 3, 5)])
        self.assertEqual(first["total"], 4)
        last = self.client.get("/api/v1/admin/content/revisions?limit=2&page=100", headers=ADMIN).json()
        self.assertEqual(last["page"], 2)

    def test_review_active_filter_includes_pending_and_approved_only(self):
        pending = publication.stage_content(self.db, self.draft(self.today + timedelta(days=1), "待审核"))
        approved = publication.stage_content(self.db, self.draft(self.today + timedelta(days=2), "待开放"))
        rejected = publication.stage_content(self.db, self.draft(self.today + timedelta(days=3), "已驳回"))
        released = publication.stage_content(self.db, self.draft(self.today + timedelta(days=4), "已发布"))
        approved.status = "approved"
        rejected.status = "rejected"
        released.status = "released"
        self.db.commit()

        active = self.client.get("/api/v1/admin/content/revisions?status=active", headers=ADMIN).json()
        self.assertEqual(active["total"], 2)
        self.assertEqual([row["id"] for row in active["items"]], [pending.id, approved.id])
        self.assertEqual([row["status"] for row in active["items"]], ["pending", "approved"])
        exact = self.client.get("/api/v1/admin/content/revisions?status=approved", headers=ADMIN).json()
        self.assertEqual([row["id"] for row in exact["items"]], [approved.id])
        self.assertEqual(
            self.client.get("/api/v1/admin/content/revisions?status=invalid", headers=ADMIN).status_code,
            422,
        )

    def test_library_paginates_and_combines_major_theme_visibility_and_search(self):
        for index in range(25):
            self.db.add(DailyContent(
                date=self.today - timedelta(days=index + 2), theme_zh=f"旅行课程 {index}", theme_en=f"Travel {index}",
                category="travel", category_zh="旅行", status="published" if index % 2 else "hidden",
            ))
        self.db.commit()
        base = "/api/v1/admin/content/library"
        first = self.client.get(base + "?category=travel&size=20", headers=ADMIN).json()
        self.assertEqual(first["total"], 25)
        self.assertEqual(len(first["items"]), 20)
        second = self.client.get(base + "?category=travel&size=20&page=2", headers=ADMIN).json()
        self.assertEqual(len(second["items"]), 5)
        self.assertFalse({item["id"] for item in first["items"]} & {item["id"] for item in second["items"]})
        visible = self.client.get(base + "?category=travel&state=public&q=Travel", headers=ADMIN).json()
        self.assertEqual(visible["total"], 12)
        self.assertTrue(all(item["state"] == "public" for item in visible["items"]))
        hidden = self.client.get(base + "?category=travel&state=hidden", headers=ADMIN).json()
        self.assertEqual(hidden["total"], 13)
        self.assertEqual(self.client.get(base + "?q=refill", headers=ADMIN).json()["items"][0]["id"], 1)
        self.assertEqual(self.client.get(base + "?q=check%20in", headers=ADMIN).json()["items"][0]["id"], 1)
        self.assertEqual(self.client.get(base + "?q=%25", headers=ADMIN).json()["total"], 0)
        dated = self.client.get(base + "?q=" + str(self.today - timedelta(days=1)), headers=ADMIN).json()
        self.assertEqual(dated["total"], 1)
        self.assertEqual(dated["items"][0]["phrase_count"], 1)
        self.assertEqual(dated["items"][0]["word_count"], 1)
        self.assertEqual(self.client.get(base + "?page=100", headers=ADMIN).json()["page"], 2)
        self.assertIn(self.client.get(base).status_code, (403, 422))
        categories = self.client.get("/api/v1/admin/content/categories", headers=ADMIN).json()
        self.assertEqual(len(categories), 10)
        self.assertIn({"key": "travel", "label": "旅行出行"}, categories)

    def test_generation_issues_show_only_latest_unresolved_attempt_per_date(self):
        target = self.today + timedelta(days=4)
        failed = gen_jobs.new_job("autofill", str(target), db=self.db)
        gen_jobs.record_fail(failed, "provider failed", db=self.db)
        latest = gen_jobs.new_job("regenerate", str(target), db=self.db)
        gen_jobs.record_done(latest, {}, "待审核", db=self.db)
        other = gen_jobs.new_job("autofill", str(target + timedelta(days=1)), db=self.db)
        gen_jobs.record_fail(other, "bad " + admin.settings.ADMIN_API_KEY, db=self.db)
        running = gen_jobs.new_job("regenerate", str(target + timedelta(days=2)), db=self.db)
        result = self.client.get("/api/v1/admin/generate/issues?size=1", headers=ADMIN).json()
        self.assertEqual(result["total"], 2)
        self.assertEqual(result["failed_count"], 1)
        self.assertEqual(result["running_count"], 1)
        self.assertEqual(result["items"][0]["id"], running["id"])
        next_page = self.client.get("/api/v1/admin/generate/issues?size=1&page=2", headers=ADMIN).json()
        self.assertEqual(next_page["items"][0]["id"], other["id"])
        self.assertIn("[redacted]", next_page["items"][0]["error"])
        self.assertNotIn(admin.settings.ADMIN_API_KEY, next_page["items"][0]["error"])
        self.assertNotIn("result", next_page["items"][0])
        gen_jobs.reset()
        self.assertEqual(self.client.get("/api/v1/admin/generate/issues", headers=ADMIN).json()["total"], 2)

    def test_failed_generation_retry_is_authenticated_deduplicated_and_never_publishes(self):
        target = self.today + timedelta(days=5)
        failed = gen_jobs.new_job("autofill", str(target), db=self.db)
        gen_jobs.record_fail(failed, "network failed", db=self.db)
        path = f"/api/v1/admin/generate/job/{failed['id']}/retry"
        self.assertIn(self.client.post(path).status_code, (403, 422))
        with patch.object(gen_jobs, "_spawn") as spawn:
            first = self.client.post(path, headers=ADMIN)
            second = self.client.post(path, headers=ADMIN)
            self.assertEqual(first.status_code, 200, first.text)
            self.assertEqual(first.json()["job_id"], second.json()["job_id"])
            spawn.assert_called_once()
        retry = gen_jobs.get_job(first.json()["job_id"], db=self.db)
        self.assertEqual(retry["retry_of"], failed["id"])
        self.assertEqual(retry["date"], str(target))
        self.assertEqual(self.db.query(DailyContent).count(), 1)
        self.assertEqual(self.db.query(ContentRevision).count(), 0)
        gen_jobs.record_done(retry, {}, "待审核", db=self.db)
        self.assertEqual(self.client.get("/api/v1/admin/generate/issues", headers=ADMIN).json()["total"], 0)
        self.assertEqual(self.client.post(f"/api/v1/admin/generate/job/{retry['id']}/retry", headers=ADMIN).status_code, 409)
        self.assertEqual(self.client.post("/api/v1/admin/generate/job/missing/retry", headers=ADMIN).status_code, 404)

    def test_library_reports_approved_future_then_published_at_release_boundary(self):
        target = self.today + timedelta(days=1)
        content = DailyContent(date=target, theme_zh="酒店入住", theme_en="Hotel",
                               category="travel", category_zh="旅行", status="hidden")
        self.db.add(content)
        self.db.commit()
        content_id = content.id
        revision = publication.stage_content(self.db, self.draft(target, theme="酒店入住"))
        self.assertEqual(self.client.post(f"/api/v1/admin/content/revisions/{revision.id}/publish", headers=ADMIN).status_code, 200)
        base = "/api/v1/admin/content/library"
        waiting = self.client.get(base + "?publication_state=approved", headers=ADMIN).json()
        self.assertEqual(waiting["total"], 1)
        row = waiting["items"][0]
        self.assertEqual(row["id"], content_id)
        self.assertEqual(row["state"], "hidden")
        self.assertEqual(row["publication_state"], "approved")
        self.assertIsNotNone(row["reviewed_at"])
        self.assertEqual(row["release_at"], publication.release_time(target).isoformat())
        editor = self.client.get(f"/api/v1/admin/content/day/{target}", headers=ADMIN).json()
        self.assertEqual(editor["publication_state"], "approved")
        self.assertEqual(editor["release_at"], row["release_at"])
        self.assertEqual(self.client.get(f"/api/v1/daily/content/{content_id}").status_code, 404)
        boundary = publication.release_time(target)

        class FixedDateTime(datetime):
            @classmethod
            def now(cls, tz=None):
                return boundary.astimezone(tz) if tz else boundary.replace(tzinfo=None)

        with patch.object(publication, "datetime", FixedDateTime):
            ready = self.client.get(base + "?publication_state=published", headers=ADMIN).json()
            self.assertIn(content_id, [item["id"] for item in ready["items"]])
            released = next(item for item in ready["items"] if item["id"] == content_id)
            self.assertEqual(released["state"], "public")
            self.assertEqual(released["publication_state"], "published")
            self.assertEqual(self.client.get(base + "?publication_state=approved", headers=ADMIN).json()["total"], 0)

    def test_unapproved_rejected_and_hidden_library_states_are_distinct(self):
        ids = {}
        for offset, status in ((2, "pending"), (3, "rejected"), (4, "hidden")):
            target = self.today + timedelta(days=offset)
            content = DailyContent(date=target, theme_zh=status, theme_en=status,
                                   category="education", category_zh="学习", status="hidden")
            self.db.add(content)
            self.db.commit()
            ids[status] = content.id
            if status != "hidden":
                revision = publication.stage_content(self.db, self.draft(target))
                if status == "rejected":
                    publication.review_revision(self.db, revision.id, "reject", "需要修改")
        for status, content_id in ids.items():
            result = self.client.get(
                f"/api/v1/admin/content/library?publication_state={status}&category=education", headers=ADMIN,
            ).json()
            self.assertEqual(result["total"], 1)
            self.assertEqual(result["items"][0]["id"], content_id)
            self.assertEqual(result["items"][0]["publication_state"], status)
        legacy = self.client.get("/api/v1/admin/content/library?state=hidden", headers=ADMIN).json()
        self.assertEqual(legacy["total"], 3)

    def test_active_approval_outranks_newer_rejected_draft_and_live_content_stays_published(self):
        target = self.today + timedelta(days=1)
        content = DailyContent(date=target, theme_zh="future", theme_en="Future",
                               category="life", category_zh="生活", status="hidden")
        self.db.add(content)
        self.db.commit()
        approved = publication.stage_content(self.db, self.draft(target))
        publication.review_revision(self.db, approved.id, "publish")
        newer = publication.stage_content(self.db, self.draft(target, theme="未采用"))
        publication.review_revision(self.db, newer.id, "reject", "不采用这个版本")
        row = self.client.get("/api/v1/admin/content/library?publication_state=approved", headers=ADMIN).json()["items"][0]
        self.assertEqual(row["approval_revision_id"], approved.id)
        publication.stage_content(self.db, self.draft())  # pending replacement for the already public lesson
        live = self.client.get("/api/v1/admin/content/library?publication_state=published", headers=ADMIN).json()
        self.assertEqual([item["id"] for item in live["items"]], [1])

    def test_library_days_aggregates_tiers_paginates_by_date_and_marks_search_matches(self):
        # Create 3 tiers on day D1, 2 tiers on D2, and 3 tiers on D3 (different category)
        d1 = self.today - timedelta(days=2)
        d2 = self.today - timedelta(days=3)
        d3 = self.today - timedelta(days=4)
        rows = []
        for idx, (target, diff, cefr, cat, cat_zh, theme_zh, theme_en) in enumerate([
            (d1, "beginner", "A1-A2", "travel", "旅行出行", "机场安检", "Airport Security"),
            (d1, "intermediate", "B1-B2", "travel", "旅行出行", "机场安检", "Airport Security"),
            (d1, "advanced", "C1-C2", "travel", "旅行出行", "机场安检", "Airport Security"),
            (d2, "beginner", "A1-A2", "travel", "旅行出行", "酒店入住", "Hotel Check-in"),
            (d2, "advanced", "C1-C2", "travel", "旅行出行", "酒店入住", "Hotel Check-in"),
            (d3, "beginner", "A1-A2", "work", "职场沟通", "项目汇报", "Project Update"),
            (d3, "intermediate", "B1-B2", "work", "职场沟通", "项目汇报", "Project Update"),
            (d3, "advanced", "C1-C2", "work", "职场沟通", "项目汇报", "Project Update"),
        ], start=100):
            dc = DailyContent(
                id=idx, date=target, difficulty=diff, cefr_level=cefr,
                theme_zh=theme_zh, theme_en=theme_en, category=cat, category_zh=cat_zh,
                introduction=f"{theme_zh} 导语", status="published",
            )
            self.db.add(dc)
            rows.append((dc, idx))
        self.db.flush()
        for dc, idx in rows:
            phrase_txt = "expedite screening" if (dc.date == d1 and dc.difficulty == "advanced") else f"phrase-{idx}"
            word_txt = "boarding" if (dc.date == d1 and dc.difficulty == "beginner") else f"word-{idx}"
            self.db.add(Phrase(content_id=dc.id, phrase=phrase_txt, meaning=f"释义 {idx}", explanation="说明", sort_order=0))
            self.db.add(Word(content_id=dc.id, word=word_txt, part_of_speech="n.", meaning=f"词义 {idx}", sort_order=0))
        self.db.commit()

        url = "/api/v1/admin/content/library/days"
        # Page 1 with size=2 returns 2 distinct days (today-1 from setUp + d1), keeping all 3 tiers of d1 together
        p1 = self.client.get(f"{url}?size=2&page=1", headers=ADMIN).json()
        self.assertEqual(p1["total"], 4)
        self.assertEqual(p1["total_items"], 9)
        self.assertEqual(p1["pages"], 2)
        self.assertEqual(len(p1["items"]), 2)
        d1_item = p1["items"][1]
        self.assertEqual(d1_item["date"], str(d1))
        self.assertEqual(d1_item["tier_count"], 3)
        self.assertEqual([t["difficulty"] for t in d1_item["tiers"]], ["beginner", "intermediate", "advanced"])
        self.assertEqual(d1_item["tiers"][0]["words_preview"][0]["word"], "boarding")
        self.assertEqual(d1_item["tiers"][2]["phrases_preview"][0]["phrase"], "expedite screening")

        # Stale page clamps to last page (d2, d3)
        p_last = self.client.get(f"{url}?size=2&page=99", headers=ADMIN).json()
        self.assertEqual(p_last["page"], 2)
        self.assertEqual([it["date"] for it in p_last["items"]], [str(d2), str(d3)])

        # Phrase search keeps sibling tiers of d1 visible and marks matched=True only on matching tier
        searched = self.client.get(f"{url}?q=expedite%20screening", headers=ADMIN).json()
        self.assertEqual(searched["total"], 1)
        self.assertEqual(searched["total_items"], 1)
        self.assertEqual(searched["items"][0]["tier_count"], 3)
        matched_map = {t["difficulty"]: t["matched"] for t in searched["items"][0]["tiers"]}
        self.assertEqual(matched_map, {"beginner": False, "intermediate": False, "advanced": True})

        # Difficulty filter narrows tiers inside each day card
        adv_only = self.client.get(f"{url}?category=travel&difficulty=advanced", headers=ADMIN).json()
        self.assertEqual(adv_only["total"], 2)
        for day_card in adv_only["items"]:
            self.assertEqual([t["difficulty"] for t in day_card["tiers"]], ["advanced"])

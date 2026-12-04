"""Tests for asyncio/PostgreSQL FOR UPDATE deadlock prevention & connection timeouts."""
import inspect
import os
import sys
import unittest
from datetime import date, datetime, timezone
from pathlib import Path
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

os.environ.setdefault("DATABASE_URL", "sqlite://")

import app.models  # noqa: F401
from app.database import Base, build_engine_kwargs, get_db
from app.models.daily import DailyContent
from app.models.phrase import Phrase
from app.models.user import User
from app.models.word import Word
from app.routers import admin, feedback, memory_activity, quiz, review, user
from app.routers.auth import create_token
from app.utils.memory_activity import activity_transaction


class DeadlockGuardsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        Base.metadata.create_all(cls.engine)
        cls.SessionLocal = sessionmaker(bind=cls.engine, expire_on_commit=False)

        app = FastAPI()
        app.include_router(quiz.router, prefix="/api/v1/quiz")

        def override_get_db():
            db = cls.SessionLocal()
            try:
                yield db
            finally:
                db.close()

        app.dependency_overrides[get_db] = override_get_db
        cls.client = TestClient(app)

    def setUp(self):
        self.db = self.SessionLocal()
        self.db.query(Phrase).delete()
        self.db.query(Word).delete()
        self.db.query(DailyContent).delete()
        self.db.query(User).delete()
        self.db.commit()

    def tearDown(self):
        self.db.close()

    def test_postgres_engine_kwargs_enable_lock_and_idle_tx_timeouts(self):
        pg = build_engine_kwargs("postgresql://user:pass@db:5432/easyspeak", debug=False)
        options = pg["connect_args"]["options"]
        self.assertIn("lock_timeout=8000", options)
        self.assertIn("idle_in_transaction_session_timeout=25000", options)

        sqlite_cfg = build_engine_kwargs("sqlite://", debug=False)
        self.assertNotIn("connect_args", sqlite_cfg)

    def test_sync_db_locking_handlers_use_threadpool_not_event_loop(self):
        sync_handlers = (
            user.get_achievements,
            quiz.submit_quiz,
            review.get_due_reviews,
            review.complete_review,
            memory_activity.checkpoint,
            feedback.admin_accept_feedback,
            feedback.admin_reject_feedback,
            admin.delete_user,
        )
        for handler in sync_handlers:
            self.assertFalse(inspect.iscoroutinefunction(handler), f"{handler.__name__} must be sync def")

        @activity_transaction
        def _sync_sample(db):
            return "ok"

        @activity_transaction
        async def _async_sample(db):
            return "ok"

        self.assertFalse(inspect.iscoroutinefunction(_sync_sample))
        self.assertTrue(inspect.iscoroutinefunction(_async_sample))

    def test_generate_quiz_defers_user_lock_until_after_ai_await(self):
        today = date(2026, 12, 3)
        content = DailyContent(
            date=today,
            difficulty="intermediate",
            cefr_level="B1-B2",
            theme_zh="测试主题",
            theme_en="Test Theme",
            category="daily",
            category_zh="日常生活",
            introduction="导语",
            status="published",
        )
        self.db.add(content)
        self.db.flush()
        self.db.add(Phrase(content_id=content.id, phrase="break a leg", meaning="祝好运", explanation="解释", sort_order=1))
        self.db.add(Phrase(content_id=content.id, phrase="call it a day", meaning="收工", explanation="解释", sort_order=2))
        self.db.add(Word(content_id=content.id, word="resilient", phonetic="/rɪˈzɪl.jənt/", meaning="有韧性的", sort_order=1))
        self.db.add(Word(content_id=content.id, word="candid", phonetic="/ˈkæn.dɪd/", meaning="坦率的", sort_order=2))
        u = User(openid="sms:13800000001")
        self.db.add(u)
        self.db.commit()

        call_order: list[str] = []
        orig_lock = quiz.lock_achievement_user

        async def tracked_enhance(questions, phrase_pool, word_pool, db):
            call_order.append("enhance_start")
            call_order.append("enhance_end")
            return questions

        def tracked_lock(user_obj, db):
            call_order.append("lock_user")
            return orig_lock(user_obj, db)

        headers = {"Authorization": f"Bearer {create_token(u.openid)}"}
        with patch.object(quiz, "_enhance_with_ai", side_effect=tracked_enhance), patch.object(
            quiz, "lock_achievement_user", side_effect=tracked_lock,
        ):
            res = self.client.post(
                "/api/v1/quiz/generate",
                headers=headers,
                json={"mode": "random", "question_count": 2},
            )
            self.assertEqual(res.status_code, 200, res.text)
            self.assertEqual(call_order, ["enhance_start", "enhance_end", "lock_user"])


if __name__ == "__main__":
    unittest.main()

"""SQLAlchemy query-count and event-loop guards against O(N) N+1 regressions."""
from datetime import date, datetime, timedelta, timezone
import os
import sys
import unittest
from pathlib import Path

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

os.environ.setdefault("DATABASE_URL", "sqlite://")

import app.models  # noqa: F401,E402
from app.database import Base, get_db  # noqa: E402
from app.models.daily import DailyContent  # noqa: E402
from app.models.feedback import UserFeedback, UserFeedbackMessage  # noqa: E402
from app.models.phrase import Phrase  # noqa: E402
from app.models.speaking import SpeakingPrompt, SpeakingScene  # noqa: E402
from app.models.user import User  # noqa: E402
from app.models.word import Word  # noqa: E402
from app.routers import auth, daily, feedback, quiz, review, speaking  # noqa: E402

ADMIN_HEADERS = {"X-API-Key": "change-me-in-production"}


class QueryCounter:
    def __init__(self, engine):
        self.engine = engine
        self.count = 0

    def _on_before(self, conn, cursor, statement, parameters, context, executemany):
        if statement.lstrip().upper().startswith(("SELECT", "WITH")):
            self.count += 1

    def __enter__(self):
        self.count = 0
        event.listen(self.engine, "before_cursor_execute", self._on_before)
        return self

    def __exit__(self, exc_type, exc, tb):
        event.remove(self.engine, "before_cursor_execute", self._on_before)


class PerformanceGuardsTest(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        self.SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=self.engine)
        Base.metadata.create_all(bind=self.engine)

        self.openid = "sms:13800138001"
        with self.SessionLocal() as db:
            db.add(User(openid=self.openid, difficulty_preference="intermediate"))
            db.commit()

        app = FastAPI()
        app.include_router(daily.router, prefix="/api/v1/daily")
        app.include_router(review.router, prefix="/api/v1/review")
        app.include_router(quiz.router, prefix="/api/v1/quiz")
        app.include_router(speaking.router, prefix="/api/v1/speaking")
        app.include_router(feedback.admin_router, prefix="/api/v1/admin")

        def override_get_db():
            db = self.SessionLocal()
            try:
                yield db
            finally:
                db.close()

        def override_current_user():
            with self.SessionLocal() as db:
                return db.query(User).filter(User.openid == self.openid).one()

        app.dependency_overrides[get_db] = override_get_db
        app.dependency_overrides[auth.get_current_user] = override_current_user
        app.dependency_overrides[daily.get_optional_user] = override_current_user
        self.client = TestClient(app)

    def tearDown(self):
        self.engine.dispose()

    def _seed_lessons(self, count: int) -> None:
        base_day = date(2026, 10, 1)
        with self.SessionLocal() as db:
            for i in range(count):
                dc = DailyContent(
                    date=base_day + timedelta(days=i),
                    theme_zh=f"主题 {i}",
                    theme_en=f"Theme {i}",
                    category="life",
                    category_zh="生活",
                    difficulty="intermediate",
                    cefr_level="B1-B2",
                    status="published",
                )
                db.add(dc)
                db.flush()
                db.add_all([
                    Phrase(
                        content_id=dc.id,
                        phrase=f"take it easy {i}-{j}",
                        meaning=f"放轻松 {i}-{j}",
                        explanation="日常口语",
                        sort_order=j,
                    )
                    for j in range(4)
                ])
                db.add_all([
                    Word(
                        content_id=dc.id,
                        word=f"word{i}_{j}",
                        meaning=f"词汇释义 {i}-{j}",
                        phonetic="/wɜːd/",
                        sort_order=j,
                    )
                    for j in range(4)
                ])
            db.commit()

    def test_daily_list_and_review_overview_queries_are_o1_bounded(self):
        self._seed_lessons(3)
        with QueryCounter(self.engine) as qc_small:
            r1 = self.client.get("/api/v1/daily/list?page=1&size=20")
            self.assertEqual(r1.status_code, 200)
        with QueryCounter(self.engine) as ov_small:
            o1 = self.client.get("/api/v1/review/overview?year=2026&month=10")
            self.assertEqual(o1.status_code, 200)

        # Clear and re-seed 15 lessons: query count must NOT scale with N!
        with self.SessionLocal() as db:
            db.query(Phrase).delete()
            db.query(Word).delete()
            db.query(DailyContent).delete()
            db.commit()
        self._seed_lessons(15)

        with QueryCounter(self.engine) as qc_large:
            r2 = self.client.get("/api/v1/daily/list?page=1&size=20")
            self.assertEqual(r2.status_code, 200)
            self.assertEqual(len(r2.json()["items"]), 15)
        with QueryCounter(self.engine) as ov_large:
            o2 = self.client.get("/api/v1/review/overview?year=2026&month=10")
            self.assertEqual(o2.status_code, 200)

        self.assertEqual(qc_small.count, qc_large.count)
        self.assertLessEqual(qc_large.count, 10)
        self.assertEqual(ov_small.count, ov_large.count)
        self.assertLessEqual(ov_large.count, 20)

    def test_quiz_generate_queries_are_o1_bounded(self):
        self._seed_lessons(15)
        with QueryCounter(self.engine) as qc_10:
            r10 = self.client.post("/api/v1/quiz/generate", json={"mode": "random", "question_count": 10})
            self.assertEqual(r10.status_code, 200, r10.text)
            self.assertEqual(len(r10.json()), 10)
        with QueryCounter(self.engine) as qc_50:
            r50 = self.client.post("/api/v1/quiz/generate", json={"mode": "random", "question_count": 50})
            self.assertEqual(r50.status_code, 200, r50.text)
            self.assertEqual(len(r50.json()), 50)

        self.assertLessEqual(abs(qc_50.count - qc_10.count), 1)
        self.assertLessEqual(qc_50.count, 12)

    def test_speaking_categories_and_admin_feedback_queries_are_o1_bounded(self):
        with self.SessionLocal() as db:
            for idx, slug in enumerate(("life", "travel", "work", "social", "shopping")):
                scene = SpeakingScene(
                    slug=slug,
                    title=f"分类 {idx}",
                    description="desc",
                    setting="setting",
                    user_role="user",
                    counterpart_role="partner",
                    register="neutral",
                    communicative_goal="goal",
                    objectives_json=[],
                    enabled=True,
                    version=1,
                )
                db.add(scene)
                db.flush()
                for q in range(3):
                    db.add(SpeakingPrompt(
                        scene_id=scene.id,
                        sequence=q + 1,
                        chinese_text=f"句子 {idx}-{q}",
                        normalized_chinese=f"句子{idx}{q}",
                        communicative_intent="intent",
                        reference_answers_json=["Hello there."],
                        key_language_json=["hello"],
                        difficulty="intermediate",
                        subscene_tags_json=[],
                        register="neutral",
                        status="published",
                        source="ai",
                        version=1,
                    ))

            now = datetime.utcnow()
            for idx in range(10):
                fb = UserFeedback(
                    openid=self.openid,
                    account_type="sms",
                    account_label="sms:138****8001",
                    phone="13800138001",
                    content=f"测试反馈内容 {idx}",
                    status="pending",
                    reward_seconds=0,
                    created_at=now,
                    last_message_at=now,
                )
                db.add(fb)
                db.flush()
                db.add(UserFeedbackMessage(
                    feedback_id=fb.id,
                    sender_role="admin",
                    content=f"回复 {idx}",
                    created_at=now,
                ))
            db.commit()

        old_val = os.environ.get("SPEAKING_ENABLED")
        from app.config import get_settings
        settings = get_settings()
        old_flag = settings.SPEAKING_ENABLED
        settings.SPEAKING_ENABLED = True
        try:
            with QueryCounter(self.engine) as sp_qc:
                resp = self.client.get("/api/v1/speaking/categories")
                self.assertEqual(resp.status_code, 200)
                self.assertGreaterEqual(len(resp.json()["categories"]), 5)
            # 1 auth + scenes + pub_counts + practiced_counts (+ providers setting) <= 8
            self.assertLessEqual(sp_qc.count, 10)
        finally:
            settings.SPEAKING_ENABLED = old_flag
            if old_val is not None:
                os.environ["SPEAKING_ENABLED"] = old_val

        with QueryCounter(self.engine) as fb_qc:
            fb_resp = self.client.get("/api/v1/admin/feedback?status=all&page=1&page_size=20", headers=ADMIN_HEADERS)
            self.assertEqual(fb_resp.status_code, 200)
            self.assertEqual(len(fb_resp.json()["items"]), 10)
        # No N+1 over 10 threads
        self.assertLessEqual(fb_qc.count, 8)


if __name__ == "__main__":
    unittest.main()

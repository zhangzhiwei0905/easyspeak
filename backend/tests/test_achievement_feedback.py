"""Transactional, permanent achievement feedback without AI or external services."""

import sys
import unittest
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import app.models  # noqa: F401
from app.database import Base, get_db
from app.models.daily import DailyContent
from app.models.learn_session import LearnSession
from app.models.phrase import Phrase
from app.models.quiz import QuizRecord
from app.models.review_log import ReviewLog
from app.models.user import User, UserAchievement, UserProgress
from app.models.word import Word
from app.routers import learn, quiz, review, user
from app.routers.auth import get_current_user
from app.schemas.achievement import AchievementFeedback
from app.schemas.learn import LearnReportResponse
from app.schemas.quiz import QuizResult
from app.schemas.user import ReviewCompleteResponse
from app.utils.achievements import (
    ACHIEVEMENTS, STANDARD_ACHIEVEMENTS, ULTIMATE_ACHIEVEMENT_ID, AchievementEvent,
)
from app.utils.activity import (
    SHANGHAI_TZ,
    _as_utc_datetime,
    _shanghai_date,
    activity_snapshot,
    update_legacy_study_day,
)
from app.utils.publication import public_filters as actual_public_filters

NOW = datetime(2026, 11, 2, 20, 5, tzinfo=timezone.utc)  # Nov 3, 04:05 in Shanghai.
OPENID = "achievement-user"
REPORT = {
    "content_id": 1, "learn_type": "word", "total_items": 10,
    "first_pass_correct": 10, "retry_correct": 0, "duration_seconds": 30,
    "mastery_distribution": {"solid": 10},
}
ANSWER = {"question_id": 1, "question_type": "word_meaning_choice", "answer": "meaning"}


class FixedDateTime(datetime):
    current = NOW

    @classmethod
    def now(cls, tz=None):
        return cls.current.astimezone(tz) if tz else cls.current.replace(tzinfo=None)


class AchievementFeedbackTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.engine = create_engine(
            "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool,
        )
        cls.sessions = sessionmaker(bind=cls.engine, autoflush=False)
        app = FastAPI()
        for name, module in (("learn", learn), ("quiz", quiz), ("review", review), ("user", user)):
            app.include_router(module.router, prefix=f"/{name}")

        def override_db():
            with cls.sessions() as db:
                try:
                    yield db
                except Exception:
                    db.rollback()
                    raise

        def override_user():
            with cls.sessions() as db:
                return db.get(User, OPENID)

        app.dependency_overrides[get_db] = override_db
        app.dependency_overrides[get_current_user] = override_user
        cls.client = TestClient(app, raise_server_exceptions=False)

    @classmethod
    def tearDownClass(cls):
        cls.client.close()
        cls.engine.dispose()

    def setUp(self):
        Base.metadata.drop_all(self.engine)
        Base.metadata.create_all(self.engine)
        FixedDateTime.current = NOW
        for module in (learn, quiz, review, user):
            p = patch.object(module, "datetime", FixedDateTime)
            p.start()
            self.addCleanup(p.stop)
        # Keep the activity clock at 04:05 while making the day's 09:00 release visible.
        p = patch.object(
            learn, "public_filters",
            lambda now=None: actual_public_filters(FixedDateTime.current + timedelta(hours=5)),
        )
        p.start()
        self.addCleanup(p.stop)
        with self.sessions() as db:
            db.add(User(openid=OPENID, study_streak=99, total_study_days=0))
            db.add(DailyContent(
                id=1, date=date(2026, 11, 3), theme_zh="test", theme_en="test",
                category="life", category_zh="test",
            ))
            db.flush()
            db.add_all([Word(id=i, content_id=1, word=f"word{i}", meaning="meaning")
                        for i in range(1, 11)])
            db.add_all([Phrase(id=i, content_id=1, phrase=f"phrase {i}", meaning="meaning", explanation="meaning")
                        for i in range(1, 11)])
            db.commit()

    def seed_lesson_progress(self, item_type="word", mastery=0):
        fk = "word_id" if item_type == "word" else "phrase_id"
        with self.sessions() as db:
            db.add_all([
                UserProgress(openid=OPENID, mastery=mastery, **{fk: item_id})
                for item_id in range(1, 11)
            ])
            db.commit()

    def post(self, path, payload):
        response = self.client.post(path, json=payload)
        self.assertEqual(response.status_code, 200, response.text)
        feedback = response.json()["achievement_feedback"]
        self.assertEqual(set(feedback), {"newly_unlocked", "daily_completed", "active_streak_days"})
        return feedback

    def awards(self):
        with self.sessions() as db:
            return {row.achievement_id: _as_utc_datetime(row.unlocked_at)
                    for row in db.query(UserAchievement).all()}

    def collection(self):
        response = self.client.get("/user/achievements")
        self.assertEqual(response.status_code, 200, response.text)
        return {row["id"]: row for row in response.json()["achievements"]}

    def seed_standard_awards(self, *, exclude=()):
        with self.sessions() as db:
            db.add_all([UserAchievement(
                openid=OPENID, achievement_id=award["id"],
                unlocked_at=NOW - timedelta(days=90),
            ) for award in STANDARD_ACHIEVEMENTS if award["id"] not in exclude])
            db.commit()

    def seed_two_days(self):
        with self.sessions() as db:
            db.add(ReviewLog(
                openid=OPENID, item_type="word", item_id=1, mastery=1,
                reviewed_at=datetime(2026, 11, 1, 19, 59, tzinfo=timezone.utc),  # Nov 2 03:59 Shanghai -> Nov 1
            ))
            db.add(QuizRecord(
                openid=OPENID, quiz_type="word_meaning_choice", question_id=1, correct=False,
                answered_at=datetime(2026, 11, 1, 20, 1, tzinfo=timezone.utc),  # Nov 2 04:01 Shanghai -> Nov 2
            ))
            db.commit()

    def test_first_learn_and_three_day_streak_committed_before_response(self):
        self.seed_two_days()
        self.seed_lesson_progress()
        feedback = self.post("/learn/report", REPORT)
        self.assertEqual([a["id"] for a in feedback["newly_unlocked"]], ["first_learn", "streak_3"])
        self.assertTrue(feedback["daily_completed"])
        self.assertEqual(feedback["active_streak_days"], 3)
        self.assertEqual(self.awards(), {"first_learn": NOW, "streak_3": NOW})
        with self.sessions() as db:
            self.assertEqual(db.query(LearnSession).count(), 1)
            self.assertEqual(db.get(User, OPENID).last_study_date, date(2026, 11, 3))
        for award in feedback["newly_unlocked"]:
            self.assertEqual(set(award), {
                "id", "name", "icon", "desc", "category", "category_zh",
                "unlocked", "unlocked_at", "progress", "target", "suffix",
            })
        again = self.post("/learn/report", REPORT)
        self.assertEqual(again["newly_unlocked"], [])
        self.assertFalse(again["daily_completed"])
        self.assertEqual(self.awards(), {"first_learn": NOW, "streak_3": NOW})
        FixedDateTime.current = NOW + timedelta(days=20)
        self.assertTrue(self.collection()["streak_3"]["unlocked"])
        summary = self.client.get("/review/progress/summary").json()
        self.assertEqual(summary["active_streak_days"], 0)
        self.assertEqual(self.awards(), {"first_learn": NOW, "streak_3": NOW})

    def test_profile_and_awards_share_mixed_sources_and_shanghai_boundary(self):
        self.seed_two_days()
        self.seed_lesson_progress()
        self.post("/learn/report", REPORT)
        with self.sessions() as db:
            # Tomorrow cannot extend today's current or historical streak.
            db.add(QuizRecord(
                openid=OPENID, quiz_type="word_meaning_choice", question_id=1, correct=True,
                answered_at=datetime(2026, 11, 3, 20, 0, tzinfo=timezone.utc),  # Nov 4 04:00 Shanghai
            ))
            db.commit()
            snapshot = activity_snapshot(OPENID, db, NOW)
            self.assertEqual(snapshot.current_streak, 3)
            self.assertEqual(snapshot.longest_streak, 3)
        summary = self.client.get("/review/progress/summary").json()
        self.assertEqual(summary["active_streak_days"], 3)
        self.assertEqual(summary["last_active_date"], "2026-11-03")
        self.assertEqual(summary["streak_sources"], ["learn"])
        self.assertEqual(summary["today_activity"], {
            "learn_sessions": 1,
            "review_items": 0,
            "quiz_answers": 0,
            "camp_activities": 0,
            "speaking_attempts": 0,
            "conversation_sessions": 0,
            "checkins": 0,
        })
        self.assertEqual(self.collection()["streak_7"]["progress"], 3)

    def test_legacy_streak_is_not_evidence_and_future_days_do_not_count(self):
        with self.sessions() as db:
            db.add_all([LearnSession(
                openid=OPENID, created_at=NOW + timedelta(days=offset), total_items=1,
            ) for offset in range(1, 31)])
            db.commit()
        rows = self.collection()
        self.assertFalse(rows["first_learn"]["unlocked"])
        self.assertFalse(rows["streak_3"]["unlocked"])
        self.assertEqual(rows["streak_30"]["progress"], 0)
        summary = self.client.get("/review/progress/summary").json()
        self.assertEqual(summary["active_streak_days"], 0)
        self.assertIsNone(summary["last_active_date"])

    def test_oldest_longest_run_backfills_silently_before_event(self):
        with self.sessions() as db:
            for offset in range(7):
                db.add(ReviewLog(
                    openid=OPENID, item_type="word", item_id=1, mastery=0,
                    reviewed_at=NOW - timedelta(days=80 - offset),
                ))
            # More recent but shorter activity must not hide the old seven-day run.
            db.add(QuizRecord(
                openid=OPENID, quiz_type="word_meaning_choice", question_id=1, correct=False,
                answered_at=NOW - timedelta(days=3),
            ))
            db.commit()
        feedback = self.post("/quiz/submit", {"answers": [ANSWER]})
        self.assertEqual(feedback["newly_unlocked"], [])
        self.assertTrue(feedback["daily_completed"])
        self.assertEqual(feedback["active_streak_days"], 1)
        self.assertEqual(self.awards(), {"streak_3": NOW, "streak_7": NOW})
        rows = self.collection()
        self.assertTrue(rows["streak_7"]["unlocked"])
        self.assertFalse(rows["streak_14"]["unlocked"])
        self.assertEqual(rows["streak_14"]["progress"], 1)

    def test_get_backfills_history_idempotently_with_backfill_timestamp(self):
        with self.sessions() as db:
            db.add_all([LearnSession(openid=OPENID, created_at=NOW - timedelta(days=i))
                        for i in range(40, 10, -1)])
            db.commit()
        rows = self.collection()
        self.assertEqual(len(rows), 18)
        self.assertTrue(rows["learn_30"]["unlocked"])
        self.assertTrue(rows["streak_30"]["unlocked"])
        self.assertEqual(rows["learn_30"]["name"], "知识成林")
        self.assertEqual(rows["streak_30"]["name"], "一月长明")
        before = self.awards()
        self.assertTrue(all(at == NOW for at in before.values()))
        self.collection()
        self.assertEqual(self.awards(), before)

    def test_existing_persisted_award_is_authoritative_after_gap(self):
        old = NOW - timedelta(days=90)
        with self.sessions() as db:
            db.add(UserAchievement(openid=OPENID, achievement_id="streak_30", unlocked_at=old))
            db.commit()
        rows = self.collection()
        self.assertTrue(rows["streak_30"]["unlocked"])
        self.assertEqual(_as_utc_datetime(datetime.fromisoformat(rows["streak_30"]["unlocked_at"])), old)
        self.assertEqual(rows["streak_14"]["progress"], 0)
        summary = self.client.get("/review/progress/summary").json()
        self.assertEqual(summary["active_streak_days"], 0)

    def test_accuracy_requires_twenty_and_eighty_percent_then_stays_permanent(self):
        with self.sessions() as db:
            db.add_all([QuizRecord(
                openid=OPENID, quiz_type="word_meaning_choice", question_id=1,
                correct=i < 15, answered_at=NOW - timedelta(days=1),
            ) for i in range(19)])
            db.commit()
        self.assertFalse(self.collection()["quiz_accuracy"]["unlocked"])
        feedback = self.post("/quiz/submit", {"answers": [ANSWER]})
        self.assertEqual([a["id"] for a in feedback["newly_unlocked"]], ["quiz_20", "quiz_accuracy"])
        self.assertTrue(feedback["daily_completed"])
        earned = self.awards()
        FixedDateTime.current = NOW + timedelta(days=20)
        wrong = dict(ANSWER, answer="wrong")
        feedback = self.post("/quiz/submit", {"answers": [wrong] * 20})
        self.assertEqual(feedback["newly_unlocked"], [])
        rows = self.collection()
        self.assertTrue(rows["quiz_accuracy"]["unlocked"])
        self.assertEqual(rows["quiz_accuracy"]["name"], "认真又准确")
        self.assertIn("20", rows["quiz_accuracy"]["desc"])
        self.assertIn("80%", rows["quiz_accuracy"]["desc"])
        self.assertEqual(self.awards(), earned)

    def test_rounded_accuracy_below_eighty_does_not_qualify(self):
        with self.sessions() as db:
            db.add_all([QuizRecord(
                openid=OPENID, quiz_type="word_meaning_choice", question_id=1,
                correct=i < 159, answered_at=NOW,
            ) for i in range(200)])
            db.commit()
        self.assertFalse(self.collection()["quiz_accuracy"]["unlocked"])

    def test_progress_awards_mastery_but_report_awards_activity(self):
        for item_type, fk, award in (("word", "word_id", "word_10"), ("phrase", "phrase_id", "phrase_10")):
            with self.subTest(item_type=item_type):
                with self.sessions() as db:
                    db.add_all([UserProgress(openid=OPENID, mastery=4, **{fk: i})
                                for i in range(1, 10)])
                    db.commit()
                feedback = self.post("/learn/progress", {
                    "content_id": 1, "learn_type": item_type,
                    "items": [{"item_type": item_type, "item_id": 10, "mastery": 4}],
                })
                self.assertEqual([a["id"] for a in feedback["newly_unlocked"]], [award])
                self.assertFalse(feedback["daily_completed"])
                self.assertEqual(feedback["active_streak_days"], 0)
                self.assertIn(award, self.awards())
        self.assertNotIn("first_learn", self.awards())
        feedback = self.post("/learn/report", REPORT)
        self.assertEqual([a["id"] for a in feedback["newly_unlocked"]], ["first_learn"])
        self.assertTrue(feedback["daily_completed"])
        again = self.post("/learn/progress", {
            "content_id": 1, "learn_type": "word",
            "items": [{"item_type": "word", "item_id": 10, "mastery": 0}],
        })
        self.assertEqual(again["newly_unlocked"], [])
        self.assertTrue(self.collection()["word_10"]["unlocked"])

    def test_valid_review_can_unlock_streak_and_mastery_without_daily_duplicates(self):
        self.seed_two_days()
        with self.sessions() as db:
            db.add_all([UserProgress(openid=OPENID, word_id=i, mastery=4 if i < 10 else 0)
                        for i in range(1, 11)])
            db.commit()
        payload = {"item_type": "word", "item_id": 10, "mastery": 4}
        feedback = self.post("/review/complete", payload)
        self.assertEqual([a["id"] for a in feedback["newly_unlocked"]], ["streak_3", "word_10"])
        self.assertTrue(feedback["daily_completed"])
        self.assertEqual(feedback["active_streak_days"], 3)
        self.assertEqual(self.post("/quiz/submit", {"answers": [ANSWER]})["daily_completed"], False)
        self.assertEqual(self.post("/review/complete", payload)["newly_unlocked"], [])
        self.assertEqual(len(self.awards()), 2)

    def test_invalid_review_and_empty_quiz_do_not_change_legacy_or_award(self):
        with self.sessions() as db:
            db.add(UserProgress(openid=OPENID, word_id=1, mastery=0))
            db.commit()
        for payload in (
            {"item_type": "word", "item_id": 999, "mastery": 4},
            {"item_type": "word", "item_id": 1, "mastery": 6},
            {"item_type": "invalid", "item_id": 1, "mastery": 4},
        ):
            response = self.client.post("/review/complete", json=payload)
            self.assertEqual(response.status_code, 200)
            body = response.json()
            self.assertEqual(body["updated"], 0)
            self.assertEqual(body["achievement_feedback"], {
                "newly_unlocked": [], "daily_completed": False, "active_streak_days": 0,
            })
        self.assertEqual(self.post("/quiz/submit", {"answers": []}), {
            "newly_unlocked": [], "daily_completed": False, "active_streak_days": 0,
        })
        with self.sessions() as db:
            self.assertEqual(db.query(QuizRecord).count(), 0)
            self.assertEqual(db.query(ReviewLog).count(), 0)
            self.assertEqual(db.query(UserAchievement).count(), 0)
            owner = db.get(User, OPENID)
            self.assertIsNone(owner.last_study_date)
            self.assertEqual(owner.study_streak, 99)
            self.assertEqual(owner.total_study_days, 0)

    def test_invalid_quiz_batch_rolls_back_earlier_answers_and_history_backfill(self):
        with self.sessions() as db:
            db.add(LearnSession(openid=OPENID, created_at=NOW - timedelta(days=1)))
            db.commit()
        response = self.client.post("/quiz/submit", json={
            "answers": [ANSWER, dict(ANSWER, question_id=999)],
        })
        self.assertEqual(response.status_code, 404)
        with self.sessions() as db:
            self.assertEqual(db.query(QuizRecord).count(), 0)
            self.assertEqual(db.query(UserAchievement).count(), 0)

    def test_partial_or_invalid_first_lesson_progress_is_rejected_without_writes(self):
        with self.sessions() as db:
            db.add_all([UserProgress(openid=OPENID, word_id=i, mastery=4)
                        for i in range(1, 10)])
            db.commit()
        for items in (
            [],
            [{"item_type": "word", "item_id": 999, "mastery": 4}],
            [{"item_type": "invalid", "item_id": 10, "mastery": 4}],
            [{"item_type": "word", "item_id": 10, "mastery": 6}],
        ):
            response = self.client.post("/learn/progress", json={
                "content_id": 1, "learn_type": "word", "items": items,
            })
            self.assertEqual(response.status_code, 422, response.text)
        self.assertEqual(self.awards(), {})
        with self.sessions() as db:
            self.assertEqual(db.query(UserProgress).count(), 9)

    def test_noop_quiz_backfills_collection_without_emitting_old_awards(self):
        with self.sessions() as db:
            db.add(LearnSession(openid=OPENID, created_at=NOW - timedelta(days=10)))
            db.commit()
        feedback = self.post("/quiz/submit", {"answers": []})
        self.assertEqual(feedback, {
            "newly_unlocked": [], "daily_completed": False, "active_streak_days": 0,
        })
        self.assertEqual(self.awards(), {"first_learn": NOW})

    def assert_no_report_applied(self):
        with self.sessions() as db:
            self.assertEqual(db.query(LearnSession).count(), 0)
            self.assertEqual(db.query(UserAchievement).count(), 0)
            owner = db.get(User, OPENID)
            self.assertIsNone(owner.last_study_date)
            self.assertEqual(owner.study_streak, 99)
            self.assertEqual(owner.total_study_days, 0)

    def test_empty_report_and_invalid_report_type_cannot_award(self):
        for payload in (
            {},
            dict(REPORT, total_items=0),
            dict(REPORT, total_items=-1),
            dict(REPORT, learn_type="invalid"),
            dict(REPORT, learn_type=""),
        ):
            with self.subTest(payload=payload):
                with patch.object(AchievementEvent, "begin") as begin:
                    response = self.client.post("/learn/report", json=payload)
                self.assertEqual(response.status_code, 422, response.text)
                begin.assert_not_called()
                self.assert_no_report_applied()

    def test_report_with_missing_content_cannot_award(self):
        with patch.object(AchievementEvent, "begin") as begin:
            response = self.client.post("/learn/report", json=dict(REPORT, content_id=999))
        self.assertEqual(response.status_code, 404, response.text)
        begin.assert_not_called()
        self.assert_no_report_applied()

    def test_report_requires_items_of_selected_type(self):
        with self.sessions() as db:
            db.add_all([DailyContent(
                id=i, date=date(2026, 11, i + 2), theme_zh="test", theme_en="test",
                category="life", category_zh="test",
            ) for i in (2, 3, 4)])
            db.flush()
            db.add(Word(id=11, content_id=2, word="word11", meaning="meaning"))
            db.add(Phrase(
                id=11, content_id=3, phrase="phrase 11", explanation="meaning",
            ))
            db.commit()
        for content_id, learn_type in (
            (2, "phrase"), (3, "word"), (4, "phrase"), (4, "word"),
        ):
            with self.subTest(content_id=content_id, learn_type=learn_type):
                FixedDateTime.current = NOW + timedelta(days=content_id - 1)
                with patch.object(AchievementEvent, "begin") as begin:
                    response = self.client.post("/learn/report", json=dict(
                        REPORT, content_id=content_id, learn_type=learn_type,
                    ))
                self.assertEqual(response.status_code, 422, response.text)
                begin.assert_not_called()
                self.assert_no_report_applied()

    def test_valid_report_does_not_require_strict_stats_consistency(self):
        self.seed_lesson_progress("phrase")
        feedback = self.post("/learn/report", dict(
            REPORT, learn_type="phrase", first_pass_correct=60,
            retry_correct=20, mastery_distribution={},
        ))
        self.assertEqual([a["id"] for a in feedback["newly_unlocked"]], ["first_learn"])
        self.assertTrue(feedback["daily_completed"])

    def test_same_word_repeated_ten_times_only_creates_one_progress_row(self):
        self.seed_lesson_progress()
        payload = {
            "content_id": 1, "learn_type": "word",
            "items": [{"item_type": "word", "item_id": 1, "mastery": 4}] * 10,
        }
        for _ in range(2):
            response = self.client.post("/learn/progress", json=payload)
            self.assertEqual(response.status_code, 200, response.text)
            body = response.json()
            self.assertEqual(body["updated"], 1)
            self.assertEqual(body["achievement_feedback"]["newly_unlocked"], [])
        with self.sessions() as db:
            self.assertEqual(db.query(UserProgress).count(), 10)
            repeated = db.query(UserProgress).filter_by(openid=OPENID, word_id=1).one()
            self.assertEqual(repeated.review_count, 2)
            self.assertEqual(db.query(UserProgress).filter(UserProgress.word_id != 1).count(), 9)
        word_award = self.collection()["word_10"]
        self.assertEqual(word_award["progress"], 1)
        self.assertFalse(word_award["unlocked"])

    def test_mixed_type_and_invalid_first_lesson_batch_is_rejected(self):
        response = self.client.post("/learn/progress", json={
            "content_id": 1, "learn_type": "word",
            "items": [
                {"item_type": "word", "item_id": 1, "mastery": 4},
                {"item_type": "phrase", "item_id": 1, "mastery": 4},
                {"item_type": "word", "item_id": 1, "mastery": 1},
                {"item_type": "word", "item_id": 1, "mastery": 6},
            ],
        })
        self.assertEqual(response.status_code, 422, response.text)
        with self.sessions() as db:
            self.assertEqual(db.query(UserProgress).count(), 0)

    def test_historical_duplicate_progress_rows_count_distinct_word_and_phrase_ids(self):
        with self.sessions() as db:
            db.add_all([UserProgress(openid=OPENID, word_id=1, mastery=4) for _ in range(10)])
            db.add_all([UserProgress(openid=OPENID, word_id=i, mastery=0)
                        for i in range(2, 11)])
            db.add_all([UserProgress(openid=OPENID, phrase_id=1, mastery=4) for _ in range(10)])
            db.commit()
        rows = self.collection()
        for aid in ("word_10", "phrase_10"):
            self.assertEqual(rows[aid]["progress"], 1)
            self.assertFalse(rows[aid]["unlocked"])
        feedback = self.post("/learn/progress", {
            "content_id": 1, "learn_type": "word",
            "items": [{"item_type": "word", "item_id": 2, "mastery": 4}],
        })
        self.assertEqual(feedback["newly_unlocked"], [])
        self.assertEqual(self.collection()["word_10"]["progress"], 2)
        self.assertEqual(self.awards(), {})

    def test_unlock_timestamp_remains_utc_aware_after_database_readback(self):
        self.seed_lesson_progress()
        feedback = self.post("/learn/report", REPORT)
        expected = feedback["newly_unlocked"][0]["unlocked_at"]
        self.assertEqual(expected, NOW.isoformat())
        for _ in range(2):
            actual = self.collection()["first_learn"]["unlocked_at"]
            parsed = datetime.fromisoformat(actual)
            self.assertIsNotNone(parsed.tzinfo)
            self.assertEqual(parsed.utcoffset(), timedelta(0))
            self.assertEqual(actual, expected)
            self.assertEqual(parsed.astimezone(SHANGHAI_TZ).date(), date(2026, 11, 3))

    def test_commit_failure_rolls_back_event_and_awards_for_all_post_paths(self):
        paths = (
            ("/learn/report", REPORT),
            ("/learn/progress", {"content_id": 1, "learn_type": "word",
                                "items": [{"item_type": "word", "item_id": 10, "mastery": 4}]}),
            ("/review/complete", {"item_type": "word", "item_id": 10, "mastery": 4}),
            ("/quiz/submit", {"answers": [ANSWER]}),
        )
        self.seed_two_days()
        with self.sessions() as db:
            db.add_all([UserProgress(openid=OPENID, word_id=i, mastery=4 if i < 10 else 0)
                        for i in range(1, 11)])
            db.add_all([QuizRecord(
                openid=OPENID, quiz_type="word_meaning_choice", question_id=1,
                correct=True, answered_at=NOW - timedelta(days=1),
            ) for _ in range(18)])
            db.commit()
        for path, payload in paths:
            with self.subTest(path=path):
                with patch.object(Session, "commit", side_effect=RuntimeError("commit failed")) as commit:
                    response = self.client.post(path, json=payload)
                self.assertEqual(response.status_code, 500)
                self.assertEqual(commit.call_count, 1)
                with self.sessions() as db:
                    self.assertEqual(db.query(UserAchievement).count(), 0)
                    self.assertEqual(db.query(LearnSession).count(), 0)
                    self.assertEqual(db.query(ReviewLog).count(), 1)
                    self.assertEqual(db.query(QuizRecord).count(), 19)
                    self.assertEqual(db.query(UserProgress).filter(UserProgress.word_id == 10).one().mastery, 0)
                    self.assertIsNone(db.get(User, OPENID).last_study_date)

    def test_lock_precedes_evaluation_and_helpers_never_commit(self):
        statements = []

        def record_statement(state):
            statements.append(state.statement)

        with self.sessions() as db:
            owner = db.get(User, OPENID)
            event.listen(db, "do_orm_execute", record_statement)
            with patch.object(db, "commit", wraps=db.commit) as commit:
                award_event = AchievementEvent.begin(owner, db, NOW)
                self.assertEqual(commit.call_count, 0)
                self.assertIsNotNone(statements[0]._for_update_arg)
                db.add(LearnSession(openid=OPENID, created_at=NOW))
                feedback = award_event.finish(db, applied=True)
                self.assertEqual([a.id for a in feedback.newly_unlocked], ["first_learn"])
                self.assertEqual(commit.call_count, 0)
                db.rollback()
        self.assertEqual(self.awards(), {})

    def test_ultimate_progress_counts_only_distinct_known_awards_for_this_user(self):
        empty = self.collection()[ULTIMATE_ACHIEVEMENT_ID]
        self.assertFalse(empty["unlocked"])
        self.assertEqual((empty["progress"], empty["target"], empty["suffix"]), (0, 17, "枚"))
        self.seed_standard_awards(exclude={"word_100"})
        with self.sessions() as db:
            db.add(User(openid="another-collector"))
            db.flush()
            db.add_all([UserAchievement(
                openid="another-collector", achievement_id=award["id"], unlocked_at=NOW,
            ) for award in STANDARD_ACHIEVEMENTS])
            db.add_all([
                UserAchievement(openid=OPENID, achievement_id="first_learn", unlocked_at=NOW),
                UserAchievement(openid=OPENID, achievement_id="unknown_old_award", unlocked_at=NOW),
            ])
            db.commit()
        ultimate = self.collection()[ULTIMATE_ACHIEVEMENT_ID]
        self.assertEqual(ultimate["progress"], 16)
        self.assertFalse(ultimate["unlocked"])
        self.assertIsNone(ultimate["unlocked_at"])
        self.assertNotIn(ULTIMATE_ACHIEVEMENT_ID, self.awards())

    def test_ultimate_backfills_full_permanent_history_and_never_relocks(self):
        self.seed_standard_awards()
        rows = self.collection()
        ultimate = rows[ULTIMATE_ACHIEVEMENT_ID]
        self.assertTrue(all(award["unlocked"] for award in rows.values()))
        self.assertEqual(ultimate["name"], "满载星光")
        self.assertEqual(ultimate["category"], "ultimate")
        self.assertEqual((ultimate["progress"], ultimate["target"]), (17, 17))
        self.assertEqual(ultimate["unlocked_at"], NOW.isoformat())
        FixedDateTime.current = NOW + timedelta(days=60)
        self.assertEqual(self.collection()[ULTIMATE_ACHIEVEMENT_ID], ultimate)
        with self.sessions() as db:
            self.assertEqual(db.query(UserAchievement).count(), 18)
        # Quiet historical backfill at event begin must not masquerade as a new award.
        with self.sessions() as db:
            db.query(UserAchievement).filter(
                UserAchievement.achievement_id == ULTIMATE_ACHIEVEMENT_ID,
            ).delete()
            db.commit()
        feedback = self.post("/quiz/submit", {"answers": [dict(ANSWER, answer="wrong")]})
        self.assertEqual(feedback["newly_unlocked"], [])
        self.assertIn(ULTIMATE_ACHIEVEMENT_ID, self.awards())

    def test_every_activity_path_unlocks_last_prerequisite_and_ultimate_together(self):
        paths = (
            ("/learn/report", REPORT, "first_learn"),
            ("/learn/progress", {"content_id": 1, "learn_type": "word",
                                 "items": [{"item_type": "word", "item_id": 10, "mastery": 4}]}, "word_10"),
            ("/review/complete", {"item_type": "word", "item_id": 10, "mastery": 4}, "word_10"),
            ("/quiz/submit", {"answers": [ANSWER]}, "quiz_accuracy"),
        )
        for path, payload, last_id in paths:
            with self.subTest(path=path):
                with self.sessions() as db:
                    for model in (UserAchievement, UserProgress, LearnSession, ReviewLog, QuizRecord):
                        db.query(model).delete()
                    if last_id == "word_10":
                        db.add_all([UserProgress(openid=OPENID, word_id=i, mastery=4 if i < 10 else 0)
                                    for i in range(1, 11)])
                    if last_id == "first_learn":
                        db.add_all([UserProgress(openid=OPENID, word_id=i, mastery=0)
                                    for i in range(1, 11)])
                    if last_id == "quiz_accuracy":
                        db.add_all([QuizRecord(
                            openid=OPENID, quiz_type="word_meaning_choice", question_id=1,
                            correct=i < 15, answered_at=NOW - timedelta(days=1),
                        ) for i in range(19)])
                    db.commit()
                self.seed_standard_awards(exclude={last_id})
                feedback = self.post(path, payload)
                self.assertEqual([award["id"] for award in feedback["newly_unlocked"]],
                                 [last_id, ULTIMATE_ACHIEVEMENT_ID])
                ultimate = feedback["newly_unlocked"][-1]
                self.assertEqual((ultimate["progress"], ultimate["target"]), (17, 17))
                self.assertEqual(self.awards()[last_id], NOW)
                self.assertEqual(self.awards()[ULTIMATE_ACHIEVEMENT_ID], NOW)
                self.assertEqual(self.post(path, payload)["newly_unlocked"], [])
                with self.sessions() as db:
                    self.assertEqual(db.query(UserAchievement).count(), 18)

    def test_multiple_last_prerequisites_award_ultimate_in_the_same_response(self):
        self.seed_standard_awards(exclude={"quiz_20", "quiz_accuracy"})
        with self.sessions() as db:
            db.add_all([QuizRecord(
                openid=OPENID, quiz_type="word_meaning_choice", question_id=1,
                correct=i < 15, answered_at=NOW - timedelta(days=1),
            ) for i in range(19)])
            db.commit()
        feedback = self.post("/quiz/submit", {"answers": [ANSWER]})
        self.assertEqual([award["id"] for award in feedback["newly_unlocked"]],
                         ["quiz_20", "quiz_accuracy", ULTIMATE_ACHIEVEMENT_ID])
        self.assertTrue(self.collection()[ULTIMATE_ACHIEVEMENT_ID]["unlocked"])

    def test_ultimate_and_last_prerequisite_rollback_on_commit_failure(self):
        self.seed_standard_awards(exclude={"first_learn"})
        self.seed_lesson_progress()
        before = self.awards()
        with patch.object(Session, "commit", side_effect=RuntimeError("commit failed")):
            response = self.client.post("/learn/report", json=REPORT)
        self.assertEqual(response.status_code, 500)
        self.assertEqual(self.awards(), before)
        with self.sessions() as db:
            self.assertEqual(db.query(LearnSession).count(), 0)
        self.assertEqual([award["id"] for award in self.post("/learn/report", REPORT)["newly_unlocked"]],
                         ["first_learn", ULTIMATE_ACHIEVEMENT_ID])

    def test_additive_schemas_have_independent_compatible_defaults(self):
        responses = (
            LearnReportResponse(study_streak=0, total_study_days=0),
            ReviewCompleteResponse(),
            QuizResult(total=0, correct=0, accuracy=0, details=[]),
        )
        for response in responses:
            self.assertEqual(response.achievement_feedback, AchievementFeedback())
        responses[0].achievement_feedback.daily_completed = True
        self.assertFalse(responses[1].achievement_feedback.daily_completed)
        self.assertEqual(len(STANDARD_ACHIEVEMENTS), 17)
        self.assertEqual(len(ACHIEVEMENTS), 18)
        self.assertEqual(ACHIEVEMENTS[-1]["id"], ULTIMATE_ACHIEVEMENT_ID)
        self.assertNotIn(ULTIMATE_ACHIEVEMENT_ID, {award["id"] for award in STANDARD_ACHIEVEMENTS})

    def test_late_night_study_before_four_am_bridges_streak_and_total_study_days(self):
        with self.sessions() as db:
            owner = db.get(User, OPENID)
            owner.study_streak = 2
            owner.total_study_days = 2
            owner.last_study_date = date(2026, 11, 2)
            db.add_all([
                LearnSession(
                    openid=OPENID, content_id=1, learn_type="word", total_items=10,
                    created_at=datetime(2026, 11, 1, 13, 0, tzinfo=timezone.utc),  # Nov 1 21:00 Shanghai
                ),
                LearnSession(
                    openid=OPENID, content_id=1, learn_type="phrase", total_items=10,
                    created_at=datetime(2026, 11, 2, 14, 0, tzinfo=timezone.utc),  # Nov 2 22:00 Shanghai
                ),
                DailyContent(
                    id=2, date=date(2026, 11, 4), theme_zh="day4", theme_en="day4",
                    category="life", category_zh="test",
                ),
            ])
            db.flush()
            db.add(Word(id=11, content_id=2, word="word11", meaning="meaning"))
            db.add(UserProgress(openid=OPENID, word_id=11, mastery=4))
            db.commit()
        self.seed_lesson_progress()

        # Nov 4 00:30 Shanghai still belongs to Nov 3 business day.
        FixedDateTime.current = datetime(2026, 11, 3, 16, 30, tzinfo=timezone.utc)
        feedback = self.post("/learn/report", REPORT)
        self.assertEqual(feedback["active_streak_days"], 3)
        self.assertIn("streak_3", [a["id"] for a in feedback["newly_unlocked"]])

        with self.sessions() as db:
            owner = db.get(User, OPENID)
            self.assertEqual(owner.last_study_date, date(2026, 11, 3))
            self.assertEqual(owner.study_streak, 3)
            self.assertEqual(owner.total_study_days, 3)

        summary_late = self.client.get("/review/progress/summary").json()
        self.assertEqual(summary_late["active_streak_days"], 3)
        self.assertEqual(summary_late["last_active_date"], "2026-11-03")
        self.assertEqual(summary_late["total_study_days"], 3)

        # Nov 4 09:30 Shanghai: streak continues, today has no activity yet.
        FixedDateTime.current = datetime(2026, 11, 4, 1, 30, tzinfo=timezone.utc)
        summary_morning = self.client.get("/review/progress/summary").json()
        self.assertEqual(summary_morning["active_streak_days"], 3)
        self.assertEqual(summary_morning["last_active_date"], "2026-11-03")
        self.assertEqual(summary_morning["today_activity"]["learn_sessions"], 0)
        self.assertEqual(summary_morning["total_study_days"], 3)

        # Nov 4 10:00 Shanghai: completing Nov 4 advances streak and total days to 4.
        FixedDateTime.current = datetime(2026, 11, 4, 2, 0, tzinfo=timezone.utc)
        day4_feedback = self.post("/learn/report", dict(REPORT, content_id=2, total_items=1))
        self.assertEqual(day4_feedback["active_streak_days"], 4)
        summary_day4 = self.client.get("/review/progress/summary").json()
        self.assertEqual(summary_day4["active_streak_days"], 4)
        self.assertEqual(summary_day4["last_active_date"], "2026-11-04")
        self.assertEqual(summary_day4["total_study_days"], 4)

    def test_four_am_cutoff_distinguishes_0359_from_0400_for_streak(self):
        check_now = datetime(2026, 11, 4, 4, 0, tzinfo=timezone.utc)  # Nov 4 12:00 Shanghai
        with self.sessions() as db:
            db.add_all([
                LearnSession(
                    openid=OPENID, content_id=1, learn_type="word", total_items=1,
                    created_at=datetime(2026, 11, 1, 12, 0, tzinfo=timezone.utc),  # Nov 1 20:00 Shanghai
                ),
                LearnSession(
                    openid=OPENID, content_id=1, learn_type="word", total_items=1,
                    created_at=datetime(2026, 11, 2, 12, 0, tzinfo=timezone.utc),  # Nov 2 20:00 Shanghai
                ),
                LearnSession(
                    openid=OPENID, content_id=1, learn_type="word", total_items=1,
                    created_at=datetime(2026, 11, 3, 19, 59, tzinfo=timezone.utc),  # Nov 4 03:59 Shanghai -> Nov 3
                ),
            ])
            db.commit()
            self.assertEqual(activity_snapshot(OPENID, db, check_now).current_streak, 3)

            latest = db.query(LearnSession).order_by(LearnSession.id.desc()).first()
            latest.created_at = datetime(2026, 11, 3, 20, 0, tzinfo=timezone.utc)  # Nov 4 04:00 Shanghai -> Nov 4
            db.commit()
            self.assertEqual(activity_snapshot(OPENID, db, check_now).current_streak, 1)

    def test_late_night_quiz_accuracy_window_matches_activity_snapshot(self):
        FixedDateTime.current = datetime(2026, 11, 3, 16, 30, tzinfo=timezone.utc)  # Nov 4 00:30 Shanghai
        with self.sessions() as db:
            db.add_all([
                QuizRecord(
                    openid=OPENID, quiz_type="word_meaning_choice", question_id=1,
                    correct=i < 15, answered_at=datetime(2026, 11, 2, 12, 0, tzinfo=timezone.utc),
                )
                for i in range(19)
            ])
            db.commit()
        feedback = self.post("/quiz/submit", {"answers": [ANSWER]})
        self.assertEqual([a["id"] for a in feedback["newly_unlocked"]], ["quiz_20", "quiz_accuracy"])

    def test_update_legacy_study_day_monotonic_and_summary_auto_heals_total_days(self):
        with self.sessions() as db:
            owner = db.get(User, OPENID)
            owner.study_streak = 1
            owner.total_study_days = 1
            owner.last_study_date = date(2026, 11, 4)
            db.add_all([
                LearnSession(
                    openid=OPENID, content_id=1, learn_type="word", total_items=1,
                    created_at=datetime(2026, 11, 1, 13, 0, tzinfo=timezone.utc),
                ),
                LearnSession(
                    openid=OPENID, content_id=1, learn_type="word", total_items=1,
                    created_at=datetime(2026, 11, 2, 14, 0, tzinfo=timezone.utc),
                ),
                LearnSession(
                    openid=OPENID, content_id=1, learn_type="word", total_items=1,
                    created_at=datetime(2026, 11, 3, 16, 30, tzinfo=timezone.utc),  # Nov 4 00:30 Shanghai -> Nov 3
                ),
            ])
            update_legacy_study_day(owner, datetime(2026, 11, 3, 17, 0, tzinfo=timezone.utc))
            self.assertEqual(owner.last_study_date, date(2026, 11, 4))
            self.assertEqual(owner.study_streak, 1)
            self.assertEqual(owner.total_study_days, 1)
            db.commit()

        FixedDateTime.current = datetime(2026, 11, 4, 2, 0, tzinfo=timezone.utc)  # Nov 4 10:00 Shanghai
        summary = self.client.get("/review/progress/summary").json()
        self.assertEqual(summary["active_streak_days"], 3)
        self.assertEqual(summary["total_study_days"], 3)


if __name__ == "__main__":
    unittest.main()

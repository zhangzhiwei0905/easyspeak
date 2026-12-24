"""Activity adapter contract: real issued checks, atomic claims, no provider calls.

Disposable file SQLite verifies sequential/API behavior, not PostgreSQL concurrency.
"""
import copy
import tempfile
import unittest
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import AsyncMock, patch

from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

import app.models  # noqa: F401
from app.database import Base, get_db
from app.models.daily import DailyContent
from app.models.memory import MemoryActivityReceipt, MemoryAssessment, MemoryEvent, MemoryPolicy, MemoryState
from app.models.memory_activity import MemoryActivityAnswer
from app.models.phrase import Phrase
from app.models.quiz import QuizRecord
from app.models.review_log import ReviewLog
from app.models.learn_session import LearnSession
from app.models.user import User, UserAchievement, UserProgress
from app.models.word import Word
from app.routers import daily, learn, memory_activity, quiz, review
from app.routers.auth import create_token, get_current_user
from app.utils.achievements import lock_achievement_user
from app.utils.memory_activity import issue_activity

DAY = date(2026, 11, 11)
NOW = datetime(2026, 11, 11, 2, tzinfo=timezone.utc)


class Clock(datetime):
    value = NOW

    @classmethod
    def now(cls, tz=None):
        return cls.value.astimezone(tz) if tz else cls.value.replace(tzinfo=None)


class MemoryActivityTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory(prefix="easyspeak-memory-activity-")
        self.engine = create_engine(f"sqlite:///{Path(self.directory.name) / 'fixture.sqlite'}", connect_args={"check_same_thread": False})
        self.sessions = sessionmaker(bind=self.engine, expire_on_commit=False, autoflush=False)
        Base.metadata.create_all(self.engine)
        self.db = self.sessions()
        self.db.add_all([User(openid="activity-user"), User(openid="other-user"),
            MemoryPolicy(id=1, mode="active"),
            DailyContent(id=1, date=DAY, theme_zh="测试", theme_en="test", category="daily", category_zh="日常", status="published"),
            DailyContent(id=2, date=DAY-timedelta(days=1), theme_zh="隐藏", theme_en="hidden", category="daily", category_zh="日常", status="hidden")])
        self.db.flush()
        self.db.add_all([Word(id=1, content_id=1, word="refill", meaning="续杯", phonetic="/riːˈfɪl/", example="Please refill the cup."),
            Word(id=2, content_id=1, word="water", meaning="水"),
            Word(id=3, content_id=2, word="secret", meaning="隐藏"),
            Word(id=4, content_id=1, word="coffee", meaning="咖啡"),
            Word(id=5, content_id=1, word="table", meaning="桌子"),
            Phrase(id=1, content_id=1, phrase="check in", meaning="登记", explanation="登记")])
        self.db.commit()
        self.auth = "activity-user"
        app = FastAPI()
        for name, module in (("daily", daily), ("learn", learn), ("quiz", quiz), ("review", review), ("memory", memory_activity)):
            app.include_router(module.router, prefix=f"/api/v1/{name}")

        def database():
            with self.sessions() as db:
                yield db

        def user(db=Depends(get_db)):
            return db.get(User, self.auth)

        app.dependency_overrides[get_db] = database
        app.dependency_overrides[get_current_user] = user
        self.client = TestClient(app)
        Clock.value = NOW
        self.patches = [patch(f"app.routers.{name}.datetime", Clock) for name in ("daily", "learn", "quiz", "review", "memory_activity")]
        self.patches += [patch("app.utils.publication.datetime", Clock),
                         patch.object(learn, "_learn_distractors", AsyncMock(return_value=["错误一", "错误二", "错误三"])),
                         patch.object(quiz, "_enhance_with_ai", AsyncMock(side_effect=lambda questions, *_: questions))]
        for item in self.patches:
            item.start()

    def tearDown(self):
        for item in reversed(self.patches):
            item.stop()
        self.client.close()
        self.db.close()
        self.engine.dispose()
        self.directory.cleanup()

    def post(self, path, body, expected=200):
        response = self.client.post(f"/api/v1/{path}", json=body)
        self.assertEqual(response.status_code, expected, response.text)
        self.db.expire_all()
        return response.json()

    def state(self, kind="word", item_id=1, step=3, due=DAY, pending=False, formal=False):
        row = MemoryState(openid=self.auth, item_type=kind, item_id=item_id,
            word_id=item_id if kind == "word" else None, phrase_id=item_id if kind == "phrase" else None,
            step=step, due_on=due, acquired_on=DAY-timedelta(days=30), acquired_at=NOW-timedelta(days=30),
            pending_error=pending, version=1)
        self.db.add(row)
        if formal:
            self.db.add(UserProgress(openid=self.auth, word_id=item_id if kind == "word" else None,
                phrase_id=item_id if kind == "phrase" else None, mastery=step))
        self.db.commit()
        return row

    def issue(self, source="quiz", activity_id="issued", kinds=None):
        checks = []
        for kind, item_id in kinds or [("word", 1)]:
            for index in range(2):
                check = {"check_id": f"{kind}:{item_id}:{index}", "item_type": kind, "item_id": item_id,
                         "kind": "text", "accepted_answers": ["correct"]}
                if source == "quiz":
                    check["question"] = {"question_type": f"{kind}_{'meaning_choice' if index == 0 else 'listening_choice'}",
                        "prompt": f"actual issued prompt {index}", "hint": "context"}
                checks.append(check)
        user = lock_achievement_user(self.db.get(User, self.auth), self.db)
        issue_activity(self.db, user, activity_id, source, checks,
            {"content_id": 1, "learn_type": "word"} if source == "learn" else {}, {}, NOW)
        self.db.commit()
        items = [{"item_type": kind, "item_id": item_id, "answers": [
            {"check_id": c["check_id"], "answer": "correct"} for c in checks
            if (c["item_type"], c["item_id"]) == (kind, item_id)]} for kind, item_id in kinds or [("word", 1)]]
        return {"version": 2, "activity_id": activity_id, "source": source, "items": items}

    def quiz_body(self, envelope):
        answers = []
        for item in envelope["items"]:
            for index, answer in enumerate(item.get("completion_answers", item.get("answers", []))):
                if answer.get("skipped"):
                    continue
                answers.append({"question_id": item["item_id"], "question_type": f"{item['item_type']}_{'meaning_choice' if index == 0 else 'listening_choice'}",
                    "answer": answer["answer"]})
        return {"memory": envelope, "answers": answers}

    def test_quiz_groups_actual_issued_questions_and_preserves_per_question_history(self):
        self.state()
        envelope = self.issue()
        result = self.post("quiz/submit", self.quiz_body(envelope))
        self.assertEqual((result["total"], result["correct"]), (2, 2))
        self.assertEqual(result["details"][0]["prompt"], "actual issued prompt 0")
        self.assertEqual(self.db.query(MemoryState).one().step, 3)
        self.assertEqual(self.db.query(MemoryEvent).count(), 1)
        self.assertEqual(self.db.query(QuizRecord).count(), 2)
        self.assertEqual(self.db.get(User, self.auth).total_study_days or 0, 1)
        self.assertEqual(self.db.query(LearnSession).count(), 0)
        self.assertEqual(self.db.query(UserProgress).count(), 0)
        again = self.post("quiz/submit", self.quiz_body(envelope))
        self.assertTrue(again["memory_results"][0]["duplicate"])
        self.assertEqual(self.db.query(QuizRecord).count(), 2)

    def test_early_failure_checkpoint_has_no_completion_and_final_references_it(self):
        self.state(formal=True)
        envelope = self.issue()
        envelope["items"][0]["answers"][0]["answer"] = "wrong"
        checkpoint = copy.deepcopy(envelope)
        checkpoint["items"][0]["answers"] = checkpoint["items"][0]["answers"][:1]
        early = self.post("memory/checkpoint", checkpoint)
        self.assertEqual(self.db.query(MemoryState).one().step, 0)
        self.assertEqual(self.db.query(QuizRecord).count(), 0)
        self.assertEqual(self.db.query(MemoryActivityReceipt).count(), 0)
        self.assertEqual(self.db.get(User, self.auth).total_study_days or 0, 0)
        item = envelope["items"][0]
        item["receipt_id"] = early["memory_results"][0]["receipt_id"]
        item["completion_answers"] = item.pop("answers")
        final = self.post("quiz/submit", self.quiz_body(envelope))
        self.assertEqual(final["correct"], 1)
        self.assertEqual(self.db.query(QuizRecord).count(), 2)
        self.assertTrue(self.db.query(MemoryState).one().pending_error)
        self.post("quiz/submit", self.quiz_body(envelope))
        self.assertEqual(self.db.query(QuizRecord).count(), 2)

    def test_positive_checkpoint_and_omitted_final_checks_write_nothing(self):
        envelope = self.issue()
        self.post("memory/checkpoint", envelope, 422)
        envelope["items"][0]["answers"] = envelope["items"][0]["answers"][:1]
        envelope["items"][0]["answers"][0]["answer"] = "wrong"
        self.post("quiz/submit", self.quiz_body(envelope), 422)
        self.assertEqual(self.db.query(MemoryState).count(), 0)
        self.assertEqual(self.db.query(MemoryActivityAnswer).count(), 0)
        self.assertEqual(self.db.query(QuizRecord).count(), 0)

    def test_checkpoint_receipt_alone_cannot_fabricate_completed_history(self):
        envelope = self.issue()
        envelope["items"][0]["answers"] = [{"check_id": "word:1:0", "answer": "wrong"}]
        early = self.post("memory/checkpoint", envelope)
        envelope["items"][0] = {"item_type": "word", "item_id": 1, "receipt_id": early["memory_results"][0]["receipt_id"]}
        self.post("quiz/submit", {"memory": envelope, "answers": []}, 422)
        self.assertEqual(self.db.query(QuizRecord).count(), 0)
        self.assertEqual(self.db.query(MemoryActivityReceipt).count(), 0)

    def test_changed_first_answer_and_attached_history_roll_back(self):
        envelope = self.issue()
        original = copy.deepcopy(envelope)
        envelope["items"][0]["answers"][0]["answer"] = "wrong"
        early = copy.deepcopy(envelope)
        early["items"][0]["answers"] = early["items"][0]["answers"][:1]
        receipt = self.post("memory/checkpoint", early)["memory_results"][0]["receipt_id"]
        original["items"][0]["receipt_id"] = receipt
        original["items"][0]["completion_answers"] = original["items"][0].pop("answers")
        self.post("quiz/submit", self.quiz_body(original), 409)
        self.assertEqual(self.db.query(MemoryActivityAnswer).count(), 1)
        self.assertEqual(self.db.query(QuizRecord).count(), 0)

    def test_user_type_hidden_and_unknown_question_rejections_have_no_writes(self):
        envelope = self.issue()
        variants = []
        wrong_type = copy.deepcopy(envelope); wrong_type["items"][0]["item_type"] = "phrase"; variants.append(wrong_type)
        unknown = copy.deepcopy(envelope); unknown["items"][0]["answers"][0]["check_id"] = "not-issued"; variants.append(unknown)
        for invalid in variants:
            self.post("quiz/submit", self.quiz_body(invalid), 422)
        self.auth = "other-user"
        self.post("quiz/submit", self.quiz_body(envelope), 422)
        self.auth = "activity-user"
        self.db.get(DailyContent, 1).status = "hidden"; self.db.commit()
        self.post("quiz/submit", self.quiz_body(envelope), 422)
        self.assertEqual(self.db.query(MemoryState).count(), 0)
        self.assertEqual(self.db.query(MemoryActivityAnswer).count(), 0)
        self.assertEqual(self.db.query(QuizRecord).count(), 0)

    def test_any_attached_write_failure_rolls_back_state_receipts_and_history(self):
        envelope = self.issue()
        with patch.object(quiz.AchievementEvent, "finish", side_effect=RuntimeError("injected failure")):
            with self.assertRaisesRegex(RuntimeError, "injected failure"):
                self.post("quiz/submit", self.quiz_body(envelope))
        for model in (MemoryState, MemoryEvent, MemoryActivityReceipt, MemoryActivityAnswer, QuizRecord):
            self.assertEqual(self.db.query(model).count(), 0, model.__name__)

    def test_frozen_exact_replay_is_read_only_but_new_claim_is_rejected(self):
        envelope = self.issue()
        self.post("quiz/submit", self.quiz_body(envelope))
        other = self.issue(activity_id="not-finalized")
        self.db.get(MemoryPolicy, 1).mode = "frozen"; self.db.commit()
        before = self.db.query(MemoryActivityAnswer).count()
        replay = self.post("quiz/submit", self.quiz_body(envelope))
        self.assertTrue(replay["memory_results"][0]["duplicate"])
        self.post("quiz/submit", self.quiz_body(other), 409)
        self.assertEqual(self.db.query(QuizRecord).count(), 2)
        self.assertEqual(self.db.query(MemoryActivityAnswer).count(), before)

    def test_receipt_returns_original_acceptance_and_newer_current_state(self):
        self.state()
        good = self.issue(activity_id="good")
        first = self.post("quiz/submit", self.quiz_body(good))["memory_results"][0]
        bad = self.issue(activity_id="bad")
        bad["items"][0]["answers"][0]["answer"] = "wrong"
        self.post("quiz/submit", self.quiz_body(bad))
        replay = self.post("quiz/submit", self.quiz_body(good))["memory_results"][0]
        self.assertEqual(replay["accepted"], first["accepted"])
        self.assertEqual(replay["current"]["step"], 0)
        self.assertGreater(replay["current"]["version"], first["current"]["version"])

    def test_opened_before_due_cannot_promote_after_midnight(self):
        self.state(step=2, due=DAY+timedelta(days=1), pending=True)
        envelope = self.issue()
        Clock.value = NOW + timedelta(days=1)
        self.post("quiz/submit", self.quiz_body(envelope))
        state = self.db.query(MemoryState).one()
        self.assertEqual(state.step, 2)
        self.assertTrue(state.pending_error)

    def test_enabled_legacy_positive_is_unknown_and_negative_resets_without_old_schedule(self):
        self.state(step=3, pending=True, formal=True)
        with patch.object(learn, "calculate_next_review_at", side_effect=AssertionError("legacy scheduler called")) as scheduler:
            self.post("review/complete", {"item_type": "word", "item_id": 1, "mastery": 4})
            self.assertEqual(self.db.query(MemoryState).one().step, 3)
            self.assertTrue(self.db.query(MemoryState).one().pending_error)
            result = self.post("learn/progress", {"content_id": 1, "learn_type": "word", "items": [
                {"item_type": "word", "item_id": item_id, "mastery": 0 if item_id == 1 else 4}
                for item_id in (1, 2, 4, 5)
            ]})
        scheduler.assert_not_called()
        self.assertTrue(result["capability_refresh"])
        self.assertEqual(self.db.query(MemoryState).filter_by(item_type="word", item_id=1).one().step, 0)
        progress = self.db.query(UserProgress).filter_by(word_id=1).one()
        self.assertEqual((progress.word_id, progress.mastery, progress.review_count), (1, 0, 1))
        self.assertIsNotNone(progress.next_review)

    def test_disabled_policy_preserves_legacy_quiz_history_without_memory(self):
        self.db.get(MemoryPolicy, 1).mode = "disabled"; self.db.commit()
        self.post("quiz/submit", {"answers": [{"question_id": 1, "question_type": "word_meaning_choice", "answer": "续杯"}]})
        self.assertEqual(self.db.query(MemoryState).count(), 0)
        self.assertEqual(self.db.query(QuizRecord).count(), 1)

    def test_learn_actual_issuance_is_stable_and_progress_report_ack_independently(self):
        session = self.post("learn/session", {"content_id": 1, "learn_type": "word", "memory_version": 2, "activity_id": "lesson"})
        replay = self.post("learn/session", {"content_id": 1, "learn_type": "word", "memory_version": 2, "activity_id": "lesson"})
        self.assertEqual(session, replay)
        items = []
        for item in session["items"]:
            items.append({"item_type": item["type"], "item_id": item["id"], "answers": [
                {"check_id": f"word:{item['id']}:stage2", "answer": item["stage2_quiz"]["answer"]},
                {"check_id": f"word:{item['id']}:stage3", "answer": item["stage3_quiz"]["answer"]},
                {"check_id": f"word:{item['id']}:stage4", "answer": item["stage4_quiz"]["correct_phrase"] if item["stage4_quiz"] else True}]})
        memory = {**session["memory_activity"], "items": items}
        progress = {"content_id": 1, "learn_type": "word", "memory": memory,
            "items": [{"item_type": "word", "item_id": item["id"], "mastery": 4} for item in session["items"]]}
        report = {"content_id": 1, "learn_type": "word", "memory": memory, "total_items": len(items),
            "first_pass_correct": len(items), "retry_correct": 0, "duration_seconds": 10,
            "mastery_distribution": {"solid": len(items)}}
        self.post("learn/report", report, 422)
        self.assertEqual(self.db.query(MemoryState).count(), 0)
        self.post("learn/progress", progress)
        self.assertEqual(self.db.query(LearnSession).count(), 0)
        self.assertEqual(self.db.get(User, self.auth).total_study_days or 0, 0)
        self.post("learn/progress", progress)
        self.post("learn/report", report)
        self.post("learn/report", report)
        self.assertEqual(self.db.query(LearnSession).count(), 1)
        self.assertEqual(self.db.get(User, self.auth).total_study_days, 1)
        self.assertEqual(self.db.query(MemoryActivityReceipt).count(), 2)
        self.assertTrue(all(s.step == 0 for s in self.db.query(MemoryState)))
        self.assertEqual(self.db.query(UserProgress).count(), len(items))
        self.assertTrue(all(row.review_count == 1 for row in self.db.query(UserProgress)))

    def test_phrase_learning_updates_daily_rhythm_exactly_once(self):
        session = self.post("learn/session", {
            "content_id": 1, "learn_type": "phrase",
            "memory_version": 2, "activity_id": "phrase-rhythm",
        })
        item = session["items"][0]
        memory = {**session["memory_activity"], "items": [{
            "item_type": "phrase", "item_id": item["id"], "answers": [
                {"check_id": f"phrase:{item['id']}:stage2", "answer": item["stage2_quiz"]["answer"]},
                {"check_id": f"phrase:{item['id']}:stage3", "answer": item["stage3_quiz"]["answer"]},
                {"check_id": f"phrase:{item['id']}:stage4", "answer": item["stage4_quiz"]["correct_phrase"]},
            ],
        }]}
        progress = {"content_id": 1, "learn_type": "phrase", "memory": memory,
            "items": [{"item_type": "phrase", "item_id": item["id"], "mastery": 4}]}
        report = {"content_id": 1, "learn_type": "phrase", "memory": memory, "total_items": 1,
            "first_pass_correct": 1, "retry_correct": 0, "duration_seconds": 10,
            "mastery_distribution": {"solid": 1}}
        headers = {"Authorization": "Bearer " + create_token(self.auth)}

        def rhythm():
            response = self.client.get(f"/api/v1/daily/today?target_date={DAY.isoformat()}", headers=headers)
            self.assertEqual(response.status_code, 200, response.text)
            return response.json()["progress"]

        self.assertEqual(rhythm(), {
            "phrases_learned": 0, "phrases_total": 1,
            "words_learned": 0, "words_total": 4,
        })
        with patch.object(learn, "calculate_next_review_at", side_effect=AssertionError("legacy scheduler called")) as scheduler:
            first = self.post("learn/progress", progress)
            replay = self.post("learn/progress", progress)
            self.post("learn/report", report)
            self.post("learn/report", report)
        scheduler.assert_not_called()

        self.assertEqual((first["created"], first["updated"]), (1, 1))
        self.assertEqual((replay["created"], replay["updated"]), (0, 0))
        row = self.db.query(UserProgress).one()
        self.assertEqual((row.phrase_id, row.mastery, row.review_count), (item["id"], 0, 1))
        self.assertIsNotNone(row.next_review)
        state = self.db.query(MemoryState).one()
        self.assertEqual((state.item_type, state.item_id, state.step, state.due_on),
                         ("phrase", item["id"], 0, DAY + timedelta(days=1)))
        self.assertEqual(self.db.query(LearnSession).count(), 1)
        self.assertEqual(rhythm(), {
            "phrases_learned": 1, "phrases_total": 1,
            "words_learned": 0, "words_total": 4,
        })

    def test_old_learn_receipt_repairs_only_missing_progress_without_replaying_activity(self):
        self.db.add(Phrase(id=2, content_id=1, phrase="check out", meaning="退房", explanation="退房"))
        self.db.commit()
        session = self.post("learn/session", {
            "content_id": 1, "learn_type": "phrase",
            "memory_version": 2, "activity_id": "old-phrase-receipt",
        })
        memory = {**session["memory_activity"], "items": [{
            "item_type": "phrase", "item_id": item["id"], "answers": [
                {"check_id": f"phrase:{item['id']}:stage2", "answer": item["stage2_quiz"]["answer"]},
                {"check_id": f"phrase:{item['id']}:stage3", "answer": item["stage3_quiz"]["answer"]},
                {"check_id": f"phrase:{item['id']}:stage4", "answer": item["stage4_quiz"]["correct_phrase"]},
            ],
        } for item in session["items"]]}
        progress = {"content_id": 1, "learn_type": "phrase", "memory": memory,
            "items": [{"item_type": "phrase", "item_id": item["id"], "mastery": 4}
                      for item in session["items"]]}

        first = self.post("learn/progress", progress)
        self.assertEqual((first["created"], first["updated"]), (2, 2))
        self.db.query(UserProgress).delete()
        self.db.commit()
        Clock.value = NOW + timedelta(days=1)

        with patch.object(learn, "calculate_next_review_at", side_effect=AssertionError("legacy scheduler called")) as scheduler:
            repaired = self.post("learn/progress", progress)
        scheduler.assert_not_called()
        self.assertEqual((repaired["created"], repaired["updated"]), (2, 0))
        rows = self.db.query(UserProgress).order_by(UserProgress.phrase_id).all()
        self.assertEqual(len(rows), 2)
        for row in rows:
            self.assertEqual((row.review_count, row.last_review, row.created_at),
                             (1, NOW.replace(tzinfo=None), NOW.replace(tzinfo=None)))

        existing, missing = rows
        existing.mastery = 3
        existing.review_count = 7
        existing.last_review = NOW.replace(tzinfo=None) - timedelta(days=2)
        existing.next_review = NOW.replace(tzinfo=None) + timedelta(days=99)
        self.db.delete(missing)
        self.db.commit()
        existing_before = (existing.mastery, existing.review_count, existing.last_review,
                           existing.next_review, existing.created_at)
        awards_before = self.db.query(UserAchievement).count()
        sessions_before = self.db.query(LearnSession).count()
        Clock.value = NOW + timedelta(days=1, hours=2)

        partial = self.post("learn/progress", progress)
        self.assertEqual((partial["created"], partial["updated"]), (1, 0))
        self.db.refresh(existing)
        self.assertEqual((existing.mastery, existing.review_count, existing.last_review,
                          existing.next_review, existing.created_at), existing_before)
        repaired_missing = self.db.query(UserProgress).filter_by(phrase_id=missing.phrase_id).one()
        self.assertEqual((repaired_missing.review_count, repaired_missing.last_review,
                          repaired_missing.created_at),
                         (1, NOW.replace(tzinfo=None), NOW.replace(tzinfo=None)))
        self.assertEqual(self.db.query(UserAchievement).count(), awards_before)
        self.assertEqual(self.db.query(LearnSession).count(), sessions_before)

        snapshot = [(row.phrase_id, row.mastery, row.review_count, row.last_review,
                     row.next_review, row.created_at)
                    for row in self.db.query(UserProgress).order_by(UserProgress.phrase_id)]
        replay = self.post("learn/progress", progress)
        self.assertEqual((replay["created"], replay["updated"]), (0, 0))
        self.assertEqual([(row.phrase_id, row.mastery, row.review_count, row.last_review,
                           row.next_review, row.created_at)
                          for row in self.db.query(UserProgress).order_by(UserProgress.phrase_id)], snapshot)
        self.assertEqual(self.db.query(UserAchievement).count(), awards_before)
        self.assertEqual(self.db.query(LearnSession).count(), sessions_before)

    def test_review_issued_checkset_and_binary_finalization_not_accuracy(self):
        self.state(step=0, formal=True)
        response = self.client.get("/api/v1/review/due?memory_version=2&activity_id=review-issued")
        self.assertEqual(response.status_code, 200, response.text)
        body = response.json(); item = body["items"][0]
        self.assertEqual(len(item["review_quizzes"]), 1)
        issued_qtype = item["review_quizzes"][0]["question_type"]
        self.assertEqual(item["review_quizzes"][0]["memory_activity"], body["memory_activity"])
        answers = [{"check_id": q["check_id"], "answer": "wrong"} for q in item["review_quizzes"]]
        memory = {**body["memory_activity"], "items": [{"item_type": "word", "item_id": 1, "answers": answers}]}
        final = {"item_type": "word", "item_id": 1, "mastery": 4, "question_type": issued_qtype, "memory": memory}
        self.post("review/complete", final)
        self.assertTrue(self.db.query(MemoryState).one().pending_error)
        log = self.db.query(ReviewLog).one()
        self.assertEqual(log.mastery, 0)
        self.assertEqual(log.question_type, issued_qtype)
        self.post("review/complete", final)
        self.assertEqual(self.db.query(ReviewLog).count(), 1)

    def test_review_v2_switches_question_type_on_next_due_cycle(self):
        self.state(step=0, due=DAY, formal=True)
        day1_due = self.client.get("/api/v1/review/due?memory_version=2&activity_id=review-cycle-1").json()
        day1_item = day1_due["items"][0]
        self.assertEqual(len(day1_item["review_quizzes"]), 1)
        q1 = day1_item["review_quizzes"][0]
        self.post("review/complete", {
            "item_type": "word",
            "item_id": 1,
            "mastery": 4,
            "question_type": q1["question_type"],
            "memory": {**day1_due["memory_activity"], "items": [{
                "item_type": "word",
                "item_id": 1,
                "answers": [{"check_id": q1["check_id"], "answer": q1["accepted_answers"][0]}],
            }]},
        })
        state_after_day1 = self.db.query(MemoryState).filter_by(item_type="word", item_id=1).one()
        self.assertEqual(state_after_day1.step, 1)
        self.assertEqual(state_after_day1.due_on, DAY + timedelta(days=3))

        Clock.value = NOW + timedelta(days=3)
        day4_due = self.client.get("/api/v1/review/due?memory_version=2&activity_id=review-cycle-2").json()
        day4_item = day4_due["items"][0]
        self.assertEqual(len(day4_item["review_quizzes"]), 1)
        q2 = day4_item["review_quizzes"][0]
        self.assertNotEqual(q2["question_type"], q1["question_type"])

    def test_wrongbook_uses_latest_quiz_record_per_typed_item_not_memory_pending(self):
        self.state(pending=True)
        self.state(kind="phrase", pending=True)
        for kind in ("word_meaning_choice", "word_phonetic_choice"):
            self.db.add(QuizRecord(openid=self.auth, quiz_type=kind, question_id=2, correct=False, answered_at=NOW))
        self.db.add(QuizRecord(openid=self.auth, quiz_type="phrase_meaning_choice", question_id=1,
            correct=False, answered_at=NOW))
        self.db.commit()
        stats = self.client.get("/api/v1/quiz/stats").json()
        self.assertEqual(stats["wrong_count"], 2)
        generated = self.post("quiz/generate", {"mode": "wrong_review", "question_count": 10, "memory_version": 2, "activity_id": "wrongbook"})
        self.assertEqual({(q["item_type"], q["question_id"]) for q in generated}, {("word", 2), ("phrase", 1)})
        self.db.add(QuizRecord(openid=self.auth, quiz_type="word_context_choice", question_id=2,
            correct=True, answered_at=NOW + timedelta(seconds=1)))
        self.db.commit()
        self.assertEqual(self.client.get("/api/v1/quiz/stats").json()["wrong_count"], 1)
        remaining = self.post("quiz/generate", {"mode": "wrong_review", "question_count": 10,
            "memory_version": 2, "activity_id": "wrongbook-remaining"})
        self.assertEqual({(q["item_type"], q["question_id"]) for q in remaining}, {("phrase", 1)})

    def test_legacy_partial_lesson_and_dual_type_daily_completion(self):
        self.post("learn/session", {"content_id": 1, "learn_type": "invalid"}, 422)
        partial = {"content_id": 1, "learn_type": "word", "items": [
            {"item_type": "word", "item_id": item_id, "mastery": 4} for item_id in (1, 2)
        ]}
        self.post("learn/progress", partial, 422)
        self.assertEqual(self.db.query(UserProgress).count(), 0)
        self.assertEqual(self.db.query(MemoryState).count(), 0)

        phrase_progress = {"content_id": 1, "learn_type": "phrase", "items": [
            {"item_type": "phrase", "item_id": 1, "mastery": 4},
        ]}
        self.post("learn/progress", phrase_progress)
        phrase_report = self.post("learn/report", {"content_id": 1, "learn_type": "phrase", "total_items": 1,
            "first_pass_correct": 1, "retry_correct": 0, "duration_seconds": 10,
            "mastery_distribution": {"solid": 1}})
        self.assertFalse(phrase_report["daily_completed"])
        self.assertEqual(self.client.get("/api/v1/review/queue?queue_filter=all").json()["counts"]["total"], 1)

        word_progress = {"content_id": 1, "learn_type": "word", "items": [
            {"item_type": "word", "item_id": item_id, "mastery": 4} for item_id in (1, 2, 4, 5)
        ]}
        self.post("learn/progress", word_progress)
        word_report = self.post("learn/report", {"content_id": 1, "learn_type": "word", "total_items": 4,
            "first_pass_correct": 4, "retry_correct": 0, "duration_seconds": 20,
            "mastery_distribution": {"solid": 4}})
        self.assertTrue(word_report["daily_completed"])
        self.assertEqual(self.client.get("/api/v1/review/queue?queue_filter=all").json()["counts"]["total"], 5)

        repeated = self.post("learn/progress", {"content_id": 1, "learn_type": "word", "items": [
            {"item_type": "word", "item_id": 1, "mastery": 3},
        ]})
        self.assertEqual(repeated["updated"], 1)
        self.assertEqual(self.db.query(UserProgress).filter_by(word_id=1).one().review_count, 2)

    def test_expired_unfinished_learn_activity_cannot_write_or_checkpoint(self):
        memory = self.issue(source="learn", activity_id="expired-draft")
        memory["items"][0]["answers"][0]["answer"] = "wrong"
        Clock.value = NOW + timedelta(days=1)
        self.post("memory/checkpoint", memory, 422)
        self.post("learn/progress", {"content_id": 1, "learn_type": "word", "memory": memory,
            "items": [{"item_type": "word", "item_id": 1, "mastery": 0}]}, 422)
        self.assertEqual(self.db.query(UserProgress).count(), 0)
        self.assertEqual(self.db.query(MemoryState).count(), 0)
        self.assertEqual(self.db.query(MemoryEvent).count(), 0)

    def test_expired_accepted_learn_activity_replays_without_rebase_or_duplicate_report(self):
        session = self.post("learn/session", {
            "content_id": 1, "learn_type": "word",
            "memory_version": 2, "activity_id": "accepted-before-expiry",
        })
        memory = {**session["memory_activity"], "items": [{
            "item_type": "word", "item_id": item["id"], "answers": [
                {"check_id": f"word:{item['id']}:stage2", "answer": item["stage2_quiz"]["answer"]},
                {"check_id": f"word:{item['id']}:stage3", "answer": item["stage3_quiz"]["answer"]},
                {"check_id": f"word:{item['id']}:stage4", "answer": item["stage4_quiz"]["correct_phrase"] if item["stage4_quiz"] else True},
            ],
        } for item in session["items"]]}
        progress = {"content_id": 1, "learn_type": "word", "memory": memory,
            "items": [{"item_type": "word", "item_id": item["id"], "mastery": 4}
                      for item in session["items"]]}
        report = {"content_id": 1, "learn_type": "word", "memory": memory,
            "total_items": len(session["items"]), "first_pass_correct": len(session["items"]),
            "retry_correct": 0, "duration_seconds": 30, "mastery_distribution": {"solid": len(session["items"])}}
        self.post("learn/progress", progress)
        self.post("learn/report", report)
        before = [(row.item_id, row.version, row.step, row.due_on)
                  for row in self.db.query(MemoryState).order_by(MemoryState.item_id)]

        Clock.value = NOW + timedelta(days=1)
        replay = self.post("learn/progress", progress)
        self.assertEqual((replay["created"], replay["updated"]), (0, 0))
        repeated = self.post("learn/report", report)
        self.assertFalse(repeated["daily_completed"])
        after = [(row.item_id, row.version, row.step, row.due_on)
                 for row in self.db.query(MemoryState).order_by(MemoryState.item_id)]
        self.assertEqual(after, before)
        self.assertEqual(self.db.query(LearnSession).count(), 1)
        self.assertEqual(self.db.query(UserProgress).count(), len(session["items"]))

    def test_first_formal_legacy_lesson_rebases_quiz_only_state(self):
        old = self.state(step=3, due=DAY, formal=False)
        old_version = old.version
        self.post("learn/progress", {"content_id": 1, "learn_type": "word", "items": [
            {"item_type": "word", "item_id": item_id, "mastery": 4} for item_id in (1, 2, 4, 5)
        ]})
        self.db.expire_all()
        states = self.db.query(MemoryState).all()
        self.assertEqual(len(states), 4)
        self.assertTrue(all(row.step == 0 and row.due_on == DAY + timedelta(days=1) for row in states))
        rebased = self.db.query(MemoryState).filter_by(item_type="word", item_id=1).one()
        self.assertEqual(rebased.version, old_version + 1)
        self.assertFalse(rebased.pending_error)
        self.assertEqual(self.db.query(UserProgress).count(), 4)

    def test_quiz_only_wrong_is_not_review_and_correct_does_not_promote(self):
        envelope = self.issue(activity_id="quiz-only-wrong")
        envelope["items"][0]["answers"][0]["answer"] = "wrong"
        self.post("quiz/submit", self.quiz_body(envelope))
        state = self.db.query(MemoryState).one()
        self.assertEqual((state.step, state.due_on), (0, DAY + timedelta(days=1)))
        original_due = state.due_on
        self.assertEqual(self.db.query(UserProgress).count(), 0)
        self.assertEqual(self.client.get("/api/v1/review/queue?queue_filter=all").json()["counts"]["total"], 0)
        self.assertEqual(self.client.get("/api/v1/quiz/stats").json()["wrong_count"], 1)
        self.post("review/complete", {"item_type": "word", "item_id": 1, "mastery": 4}, 422)

        correction = self.issue(activity_id="quiz-only-correct")
        self.post("quiz/submit", self.quiz_body(correction))
        self.db.expire_all()
        state = self.db.query(MemoryState).one()
        self.assertEqual((state.step, state.due_on), (0, original_due))
        self.assertEqual(self.client.get("/api/v1/quiz/stats").json()["wrong_count"], 0)
        self.assertEqual(self.db.query(UserProgress).count(), 0)
        self.assertEqual(self.db.query(ReviewLog).count(), 0)

    def test_publication_reference_guard_preserves_typed_issued_assessments(self):
        from app.utils.publication import _referenced
        self.assertFalse(_referenced(self.db, self.db.get(Word, 1), "word"))
        self.issue()
        self.assertTrue(_referenced(self.db, self.db.get(Word, 1), "word"))
        self.assertFalse(_referenced(self.db, self.db.get(Phrase, 1), "phrase"))

    def test_learn_failure_checkpoint_then_final_correct_recall_cannot_promote(self):
        self.state()
        memory = self.issue(source="learn")
        memory["items"][0]["answers"][0]["answer"] = "wrong"
        early = copy.deepcopy(memory)
        early["items"][0]["answers"] = early["items"][0]["answers"][:1]
        receipt = self.post("memory/checkpoint", early)["memory_results"][0]["receipt_id"]
        item = memory["items"][0]
        item["receipt_id"] = receipt
        item["completion_answers"] = item.pop("answers")
        self.post("learn/progress", {"content_id": 1, "learn_type": "word", "memory": memory,
            "items": [{"item_type": "word", "item_id": 1, "mastery": 4}]})
        self.assertTrue(self.db.query(MemoryState).one().pending_error)
        self.assertEqual(self.db.query(MemoryState).one().step, 0)
        self.assertEqual(self.db.query(LearnSession).count(), 0)
        self.post("learn/report", {"content_id": 1, "learn_type": "word", "memory": memory, "total_items": 1,
            "first_pass_correct": 0, "retry_correct": 1, "duration_seconds": 12, "mastery_distribution": {"solid": 1}})
        self.assertEqual(self.db.query(LearnSession).count(), 1)
        self.assertEqual(self.db.query(MemoryState).one().step, 0)

    def test_review_fallback_is_fixed_before_answers_and_hidden_states_never_issue(self):
        self.state(step=0, formal=True)
        self.state(item_id=3, step=0, formal=True)
        self.db.query(Word).filter(Word.id.in_([2, 4, 5])).delete(synchronize_session=False)
        self.db.get(Word, 1).phonetic = None
        self.db.get(Word, 1).example = None
        self.db.commit()
        first = self.client.get("/api/v1/review/due?memory_version=2&activity_id=fallback").json()
        self.assertEqual([item["id"] for item in first["items"]], [1])
        self.assertEqual(len(first["items"][0]["review_quizzes"]), 1)
        assessment = self.db.query(MemoryAssessment).one()
        self.assertEqual(len(assessment.required_checks), 1)
        self.db.add(Word(id=6, content_id=1, word="new", meaning="新")); self.db.commit()
        replay = self.client.get("/api/v1/review/due?memory_version=2&activity_id=fallback").json()
        self.assertEqual(replay, first)

    def test_actual_three_adapters_failure_correction_due_pass_and_midnight_receipt_replay(self):
        questions = self.post("quiz/generate", {"question_count": 1, "question_types": ["word_meaning_choice"],
            "memory_version": 2, "activity_id": "cross-quiz"})
        question = questions[0]
        target = question["question_id"]
        failure = {**question["memory_activity"], "items": [{"item_type": "word", "item_id": target,
            "answers": [{"check_id": question["check_id"], "answer": "wrong"}]}]}
        original = self.post("memory/checkpoint", failure)
        receipt = original["memory_results"][0]["receipt_id"]
        final = copy.deepcopy(failure)
        final["items"][0] = {"item_type": "word", "item_id": target, "receipt_id": receipt,
            "completion_answers": failure["items"][0]["answers"]}
        self.post("quiz/submit", {"memory": final, "answers": [{"question_id": target,
            "question_type": question["question_type"], "answer": "wrong"}]})
        session = self.post("learn/session", {"content_id": 1, "learn_type": "word", "memory_version": 2, "activity_id": "cross-learn"})
        items = [{"item_type": "word", "item_id": item["id"], "answers": [
            {"check_id": f"word:{item['id']}:stage2", "answer": item["stage2_quiz"]["answer"]},
            {"check_id": f"word:{item['id']}:stage3", "answer": item["stage3_quiz"]["answer"]},
            {"check_id": f"word:{item['id']}:stage4", "answer": item["stage4_quiz"]["correct_phrase"] if item["stage4_quiz"] else True}]} for item in session["items"]]
        memory = {**session["memory_activity"], "items": items}
        self.post("learn/progress", {"content_id": 1, "learn_type": "word", "memory": memory,
            "items": [{"item_type": "word", "item_id": item["id"], "mastery": 4} for item in session["items"]]})
        row = self.db.query(MemoryState).filter_by(item_type="word", item_id=target).one()
        self.assertFalse(row.pending_error)
        self.assertEqual(row.step, 0)
        self.assertEqual(row.due_on, DAY + timedelta(days=1))
        Clock.value = NOW + timedelta(days=1)
        replay = self.post("memory/checkpoint", failure)
        self.assertEqual(replay["memory_results"][0]["receipt_id"], receipt)
        self.assertEqual(self.db.query(QuizRecord).count(), 1)
        due = self.client.get("/api/v1/review/due?memory_version=2&activity_id=cross-review").json()
        item = next(item for item in due["items"] if item["id"] == target)
        checks = [{"check_id": q["check_id"], "answer": q["accepted_answers"][0]} for q in item["review_quizzes"]]
        complete = {"item_type": "word", "item_id": target, "mastery": 4,
            "memory": {**due["memory_activity"], "items": [{"item_type": "word", "item_id": target, "answers": checks}]}}
        self.post("review/complete", complete)
        self.post("review/complete", complete)
        row = self.db.query(MemoryState).filter_by(item_type="word", item_id=target).one()
        self.assertFalse(row.pending_error)
        self.assertEqual(row.step, 1)
        self.assertEqual(self.db.query(ReviewLog).count(), 1)
        replay_after_pass = self.post("memory/checkpoint", failure)
        self.assertEqual(replay_after_pass["memory_results"][0]["receipt_id"], receipt)
        self.assertFalse(self.db.query(MemoryState).filter_by(item_type="word", item_id=target).one().pending_error)

    def test_learn_known_mastery_skips_checks_excludes_from_review_and_restores(self):
        session = self.post("learn/session", {
            "content_id": 1, "learn_type": "word", "memory_version": 2, "activity_id": "learn-known-v2",
        })
        self.assertFalse(session["other_type_completed"])
        items = session["items"]
        # Word 1: marked known immediately without answering checks;
        # Word 2: failed stage2 checkpoint first, then marked known;
        # Words 4 & 5: completed normally.
        early_fail = {**session["memory_activity"], "items": [{
            "item_type": "word", "item_id": items[1]["id"],
            "answers": [{"check_id": f"word:{items[1]['id']}:stage2", "answer": "wrong"}],
        }]}
        fail_receipt = self.post("memory/checkpoint", early_fail)["memory_results"][0]["receipt_id"]

        memory_items = [
            {"item_type": "word", "item_id": items[0]["id"], "known": True, "answers": []},
            {"item_type": "word", "item_id": items[1]["id"], "known": True, "receipt_id": fail_receipt,
             "completion_answers": [{"check_id": f"word:{items[1]['id']}:stage2", "answer": "wrong"}]},
        ]
        for item in items[2:]:
            memory_items.append({"item_type": "word", "item_id": item["id"], "answers": [
                {"check_id": f"word:{item['id']}:stage2", "answer": item["stage2_quiz"]["answer"]},
                {"check_id": f"word:{item['id']}:stage3", "answer": item["stage3_quiz"]["answer"]},
                {"check_id": f"word:{item['id']}:stage4", "answer": item["stage4_quiz"]["correct_phrase"]},
            ]})
        memory = {**session["memory_activity"], "items": memory_items}
        progress_body = {
            "content_id": 1, "learn_type": "word", "memory": memory,
            "items": [
                {"item_type": "word", "item_id": item["id"], "mastery": 5 if idx < 2 else 4, "known": idx < 2}
                for idx, item in enumerate(items)
            ],
        }
        first_prog = self.post("learn/progress", progress_body)
        self.assertEqual((first_prog["created"], first_prog["updated"]), (4, 4))
        self.post("learn/report", {
            "content_id": 1, "learn_type": "word", "memory": memory, "total_items": len(items),
            "first_pass_correct": 2, "retry_correct": 0, "duration_seconds": 25,
            "mastery_distribution": {"forgot": 0, "fuzzy": 0, "remembered": 0, "solid": 4},
        })

        # Phrase session now sees other_type_completed == True
        phrase_session = self.post("learn/session", {
            "content_id": 1, "learn_type": "phrase", "memory_version": 2, "activity_id": "learn-phrase-after-word",
        })
        self.assertTrue(phrase_session["other_type_completed"])

        # Both known items stay mastered & excluded from review even 100 days later
        Clock.value = NOW + timedelta(days=100)
        overview = self.client.get("/api/v1/review/overview?year=2027&month=2").json()
        self.assertEqual(overview["due_count"], 2)
        self.assertEqual(overview["excluded_count"], 2)
        self.assertEqual(overview["memory"]["mastered"], 2)
        due_ids = {item["id"] for item in self.client.get("/api/v1/review/due?memory_version=2&activity_id=due-check").json()["items"]}
        self.assertEqual(due_ids, {items[2]["id"], items[3]["id"]})

        excluded = self.client.get("/api/v1/review/excluded").json()
        self.assertEqual(excluded["total"], 2)
        self.assertEqual({it["item_id"] for it in excluded["items"]}, {items[0]["id"], items[1]["id"]})

        # Replay progress with missing UserProgress preserves review_excluded
        self.db.query(UserProgress).filter_by(word_id=items[0]["id"]).delete()
        self.db.commit()
        repaired = self.post("learn/progress", progress_body)
        self.assertEqual((repaired["created"], repaired["updated"]), (1, 0))
        repaired_row = self.db.query(UserProgress).filter_by(word_id=items[0]["id"]).one()
        self.assertTrue(repaired_row.review_excluded)
        self.assertIsNone(repaired_row.next_review)

        # Restore word 1 into the review queue (due tomorrow from current Clock)
        restored = self.post("review/restore", {"item_type": "word", "item_id": items[0]["id"]})
        self.assertTrue(restored["restored"])
        self.assertEqual(self.client.get("/api/v1/review/excluded").json()["total"], 1)
        Clock.value = Clock.value + timedelta(days=1)
        due_after_restore = {item["id"] for item in self.client.get("/api/v1/review/due?memory_version=2&activity_id=due-restored").json()["items"]}
        self.assertIn(items[0]["id"], due_after_restore)
        self.assertNotIn(items[1]["id"], due_after_restore)

    def test_legacy_disabled_learn_known_skip_and_restore(self):
        self.db.query(MemoryPolicy).filter_by(id=1).update({"mode": "disabled"})
        self.db.commit()
        session = self.post("learn/session", {"content_id": 1, "learn_type": "word"})
        items = session["items"]
        self.post("learn/progress", {
            "content_id": 1, "learn_type": "word",
            "items": [
                {"item_type": "word", "item_id": item["id"], "mastery": 5 if idx == 0 else 4, "known": idx == 0}
                for idx, item in enumerate(items)
            ],
        })
        excluded_row = self.db.query(UserProgress).filter_by(word_id=items[0]["id"]).one()
        self.assertTrue(excluded_row.review_excluded)
        self.assertIsNone(excluded_row.next_review)

        Clock.value = NOW + timedelta(days=30)
        overview = self.client.get("/api/v1/review/overview?year=2026&month=12").json()
        self.assertEqual(overview["excluded_count"], 1)
        self.assertEqual(overview["due_count"], 3)
        self.assertEqual([it["item_id"] for it in self.client.get("/api/v1/review/excluded").json()["items"]], [items[0]["id"]])

        self.post("review/restore", {"item_type": "word", "item_id": items[0]["id"]})
        self.assertEqual(self.client.get("/api/v1/review/excluded").json()["total"], 0)
        Clock.value = Clock.value + timedelta(days=2)
        due_ids = {item["id"] for item in self.client.get("/api/v1/review/due").json()["items"]}
        self.assertIn(items[0]["id"], due_ids)

    def test_review_checkpoint_requires_formal_progress(self):
        self.state(kind="word", item_id=1, step=0, due=DAY, formal=False)
        envelope = self.issue(source="review", activity_id="review-checkpoint-unlearned", kinds=[("word", 1)])
        envelope["items"][0]["answers"] = [envelope["items"][0]["answers"][0]]
        envelope["items"][0]["answers"][0]["answer"] = "wrong"
        self.post("memory/checkpoint", envelope, expected=422)
        self.assertEqual(self.db.query(MemoryEvent).count(), 0)

    def test_review_mastered_30d_skip_v2_replay_conflict_and_due_again(self):
        self.state(kind="word", item_id=1, step=1, due=DAY, formal=True)
        due = self.client.get("/api/v1/review/due?memory_version=2&activity_id=review-skip-30d").json()
        ctx = due["memory_activity"]
        item = next(it for it in due["items"] if it["item_type"] == "word" and it["id"] == 1)
        payload = {
            "item_type": "word", "item_id": 1, "mastery": 4, "mastered_30d": True,
            "question_type": item["review_quizzes"][0]["question_type"],
            "memory": {**ctx, "items": [{"item_type": "word", "item_id": 1, "mastered_30d": True, "answers": []}]},
        }
        first = self.post("review/complete", payload)
        self.assertEqual(first["updated"], 1)
        state = self.db.query(MemoryState).filter_by(item_type="word", item_id=1).one()
        self.assertEqual(state.step, 4)
        self.assertFalse(state.review_excluded)
        self.assertGreaterEqual((state.due_on - DAY).days, 25)
        self.assertLessEqual((state.due_on - DAY).days, 35)
        self.assertEqual(state.checked_on, DAY)
        self.assertEqual(state.passed_on, DAY)
        # Idempotent replay returns updated=0 and does not duplicate ReviewLog.
        replay = self.post("review/complete", payload)
        self.assertEqual(replay["updated"], 0)
        # Conflicting evidence under same activity_id is rejected (409).
        conflict_payload = {
            **payload,
            "mastered_30d": False,
            "memory": {**ctx, "items": [{
                "item_type": "word", "item_id": 1,
                "answers": [{"check_id": item["review_quizzes"][0]["check_id"], "answer": "wrong"}],
            }]},
        }
        self.post("review/complete", conflict_payload, expected=409)
        # Item becomes due again once the scheduled date arrives.
        from app.utils.activity import SHANGHAI_TZ
        Clock.value = datetime(state.due_on.year, state.due_on.month, state.due_on.day, 10, tzinfo=SHANGHAI_TZ).astimezone(timezone.utc)
        due_again = self.client.get("/api/v1/review/due?memory_version=2&activity_id=review-skip-due-again").json()
        self.assertIn(1, {it["id"] for it in due_again["items"] if it["item_type"] == "word"})

    def test_review_mastered_30d_no_envelope_and_legacy_disabled(self):
        self.state(kind="word", item_id=1, step=0, due=DAY, formal=True)
        res = self.post("review/complete", {"item_type": "word", "item_id": 1, "mastery": 4, "mastered_30d": True})
        self.assertEqual(res["updated"], 1)
        self.assertTrue(res["capability_refresh"])
        state = self.db.query(MemoryState).filter_by(item_type="word", item_id=1).one()
        self.assertEqual(state.step, 4)
        self.assertFalse(state.review_excluded)
        self.assertGreaterEqual((state.due_on - DAY).days, 25)
        self.assertLessEqual((state.due_on - DAY).days, 35)

        # Legacy disabled mode schedules ~30 days out without setting review_excluded.
        self.db.query(MemoryPolicy).filter_by(id=1).update({"mode": "disabled"})
        self.db.add(UserProgress(openid=self.auth, word_id=2, mastery=1, next_review=NOW - timedelta(days=1)))
        self.db.commit()
        legacy_res = self.post("review/complete", {"item_type": "word", "item_id": 2, "mastery": 4, "mastered_30d": True})
        self.assertEqual(legacy_res["updated"], 1)
        prog = self.db.query(UserProgress).filter_by(openid=self.auth, word_id=2).one()
        self.assertFalse(prog.review_excluded)
        self.assertEqual(prog.mastery, 5)
        self.assertGreaterEqual((prog.next_review.replace(tzinfo=timezone.utc) - NOW).days, 29)

    def test_review_due_overview_metadata_and_load_balance_db(self):
        for idx, word_id in enumerate((1, 2, 4, 5)):
            self.state(kind="word", item_id=word_id, step=0, due=DAY, formal=True)
        overview = self.client.get("/api/v1/review/overview?year=2026&month=11").json()
        self.assertEqual(overview["recommended_batch_size"], 20)
        self.assertEqual(overview["daily_target"], 20)
        # Pre-populate DAY+3 so passing step 0 -> step 1 spreads away to DAY+4 or DAY+2.
        for extra_id in range(100, 105):
            self.db.add(Word(id=extra_id, content_id=1, word=f"lb{extra_id}", meaning=f"平衡{extra_id}"))
        self.db.commit()
        for extra_id in range(100, 105):
            self.state(kind="word", item_id=extra_id, step=1, due=DAY + timedelta(days=3), formal=True)
        env = self.issue(source="review", activity_id="review-lb-test", kinds=[("word", 1)])
        from app.models.memory_activity import MemoryActivity
        ans = self.db.query(MemoryActivity).filter_by(activity_id="review-lb-test").one().manifest["checks"][0]["accepted_answers"][0]
        env["items"][0]["answers"][0]["answer"] = ans
        self.post("review/complete", {
            "item_type": "word", "item_id": 1, "mastery": 4, "memory": env,
        })
        promoted = self.db.query(MemoryState).filter_by(item_type="word", item_id=1).one()
        self.assertEqual(promoted.step, 1)
        self.assertIn((promoted.due_on - DAY).days, (2, 4))


if __name__ == "__main__":
    unittest.main()

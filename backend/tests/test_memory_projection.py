"""Public memory projection and real consumer API contracts (SQLite, not PG locks)."""
import unittest
from datetime import timedelta
from unittest.mock import patch

import tests.test_memory_activity as fixture
from app.models.daily import DailyContent
from app.models.learn_session import LearnSession
from app.models.memory import MemoryState
from app.models.quiz import QuizRecord
from app.models.user import User, UserProgress
from app.models.word import Word
from app.utils.memory_projection import public_memory

DAY, NOW = fixture.DAY, fixture.NOW


class MemoryProjectionTests(unittest.TestCase):
    setUpFixture = fixture.MemoryActivityTests.setUp
    tearDownFixture = fixture.MemoryActivityTests.tearDown
    post = fixture.MemoryActivityTests.post
    issue = fixture.MemoryActivityTests.issue
    quiz_body = fixture.MemoryActivityTests.quiz_body

    def setUp(self):
        self.setUpFixture()
        self.clock = patch("app.utils.memory_projection.datetime", fixture.Clock)
        self.clock.start()

    def tearDown(self):
        self.clock.stop()
        self.tearDownFixture()

    def state(self, *args, **kwargs):
        kwargs.setdefault("formal", True)
        return fixture.MemoryActivityTests.state(self, *args, **kwargs)

    def get(self, path):
        response = self.client.get(f"/api/v1/{path}")
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def overview(self):
        return self.get("review/overview?year=2026&month=11")

    def test_all_steps_exhaustive_phase_and_independent_tasks(self):
        self.state(step=4, due=DAY-timedelta(days=40))
        self.state(kind="phrase", step=0, due=DAY+timedelta(days=1), pending=True)
        self.state(item_id=2, step=1, due=DAY+timedelta(days=3))
        self.state(item_id=4, step=2, due=DAY+timedelta(days=7))
        legacy = self.state(item_id=5, step=3, due=DAY+timedelta(days=15))
        legacy.legacy_pending = True
        self.db.commit()
        data = self.get("review/queue?queue_filter=all")
        counts = data["counts"]
        self.assertEqual((counts["total"], counts["mastered"], counts["consolidating"], counts["unlearned"]), (5, 1, 4, 0))
        self.assertEqual((counts["due"], counts["overdue"], counts["pending_error"], counts["legacy_pending"]), (1, 1, 1, 1))
        self.assertEqual({item["interval_days"] for item in data["items"]}, {1, 3, 7, 15, 30})
        self.assertEqual(data["items"][0]["phase"], "mastered")
        self.assertEqual(self.overview()["memory"], counts)
        schedule = self.overview()["review_schedule"]
        self.assertEqual(schedule, [
            {"interval_days": interval, "count": 1} for interval in (1, 3, 7, 15, 30)
        ])
        self.assertEqual(sum(row["count"] for row in schedule), counts["total"])
        summary = self.get("review/progress/summary")
        self.assertEqual(summary["memory"], counts)
        self.assertEqual(summary["mastered_words"], 1)
        self.assertEqual(summary["total_study_days"], 0)

    def test_public_typed_scope_legacy_inflation_future_and_dictionary_excluded(self):
        self.state(step=4)
        self.state(kind="phrase", step=0)
        self.state(item_id=3, step=4)  # hidden course
        self.db.add(DailyContent(id=3, date=DAY+timedelta(days=1), theme_zh="未来", theme_en="future", category="daily", category_zh="日常", status="published"))
        self.db.flush()
        self.db.add(Word(id=6, content_id=3, word="future", meaning="未来"))
        self.db.commit()
        self.state(item_id=6, step=4)
        self.db.add_all([UserProgress(openid=self.auth, word_id=1, mastery=5), UserProgress(openid=self.auth, word_id=1, mastery=5),
                         UserProgress(openid=self.auth, word_id=2, mastery=5)])
        self.db.commit()
        data = self.get("review/queue?queue_filter=all")
        self.assertEqual({(i["item_type"], i["item_id"]) for i in data["items"]}, {("word", 1), ("phrase", 1)})
        self.assertEqual((data["counts"]["total"], data["counts"]["unlearned"], data["counts"]["mastered"]), (2, 3, 1))
        self.assertEqual(self.get("review/progress/summary")["mastered_words"], 1)
        # Freeze the actual publication helper: same-day course is not visible before 09:00.
        fixture.Clock.value = NOW - timedelta(hours=2)
        self.assertEqual(self.overview()["memory"]["total"], 0)

    def test_full_counts_not_page_size_and_selected_early_practice(self):
        self.db.add_all([Word(id=i, content_id=1, word=f"word{i}", meaning=f"词{i}") for i in range(10, 118)])
        self.db.commit()
        for i in range(10, 118):
            self.state(item_id=i, step=4)
        first = self.get("review/queue")
        second = self.get("review/queue?offset=50")
        self.assertEqual((first["total"], len(first["items"]), len(second["items"])), (108, 50, 50))
        due = self.get("review/due?memory_version=2&activity_id=full")
        self.assertEqual((due["total"], len(due["items"])), (108, 20))
        self.assertTrue(all(len(item["review_quizzes"]) == 1 for item in due["items"]))
        due_max = self.get("review/due?memory_version=2&activity_id=full-max&limit=100")
        self.assertEqual((due_max["total"], len(due_max["items"])), (108, 100))
        self.assertTrue(all(len(item["review_quizzes"]) == 1 for item in due_max["items"]))
        self.state(item_id=1, step=2, due=DAY+timedelta(days=7))
        selected = self.get("review/due?memory_version=2&activity_id=selected&queue_filter=consolidating&item_keys=word:1")
        self.assertEqual([(i["item_type"], i["id"]) for i in selected["items"]], [("word", 1)])
        self.assertEqual(selected["items"][0]["memory"]["due"], False)
        invalid = self.client.get("/api/v1/review/due?memory_version=2&activity_id=bad&item_keys=word:3")
        self.assertEqual(invalid.status_code, 422)

    def test_due_failure_counts_once_and_correction_is_not_a_second_due_check(self):
        self.state()
        envelope = self.issue(activity_id="failure")
        envelope["items"][0]["answers"][0]["answer"] = "wrong"
        self.post("quiz/submit", self.quiz_body(envelope))
        failed = self.db.query(MemoryState).filter_by(item_type="word", item_id=1).one()
        self.assertEqual((failed.step, failed.due_on), (0, DAY + timedelta(days=1)))
        self.assertEqual(self.client.get("/api/v1/quiz/stats").json()["wrong_count"], 1)
        counts = self.overview()["memory"]
        self.assertEqual((counts["checked_today"], counts["passed_today"], counts["due"], counts["correction_today"]), (1, 0, 0, 1))
        self.assertEqual(self.overview()["today_review_count"], 1)
        self.assertEqual(len(self.get("review/due")["items"]), 0)
        self.post("quiz/submit", self.quiz_body(self.issue(activity_id="correction")))
        self.db.expire_all()
        corrected = self.db.query(MemoryState).filter_by(item_type="word", item_id=1).one()
        self.assertEqual((corrected.step, corrected.due_on), (0, DAY + timedelta(days=1)))
        self.assertEqual(self.client.get("/api/v1/quiz/stats").json()["wrong_count"], 0)
        self.assertEqual(self.overview()["memory"], counts)
        self.assertEqual(self.db.query(LearnSession).count(), 0)
        self.assertEqual(self.db.get(User, self.auth).total_study_days or 0, 0)
        correction = self.get("review/queue?queue_filter=correction_today")
        self.assertEqual(correction["total"], 1)
        self.assertEqual(correction["items"][0]["quiz_type_history"], ["word_meaning_choice"])

    def test_later_failure_clears_review_pass_but_not_checked_or_receipt(self):
        self.state()
        envelope = self.issue(source="review", activity_id="pass")
        final = {"item_type": "word", "item_id": 1, "mastery": 4, "memory": envelope}
        accepted = self.post("review/complete", final)
        self.assertEqual(self.overview()["memory"]["passed_today"], 1)
        failure = self.issue(activity_id="later-failure")
        failure["items"][0]["answers"][0]["answer"] = "wrong"
        self.post("quiz/submit", self.quiz_body(failure))
        replay = self.post("review/complete", final)
        self.assertEqual(replay["memory_results"][0]["accepted"], accepted["memory_results"][0]["accepted"])
        self.assertGreater(replay["memory_results"][0]["current"]["version"], replay["memory_results"][0]["accepted"]["state"]["version"])
        counts = self.overview()["memory"]
        self.assertEqual((counts["checked_today"], counts["passed_today"], counts["mastered"]), (1, 0, 0))

    def test_acquisition_and_early_pass_do_not_count_as_due_checks(self):
        self.post("quiz/submit", self.quiz_body(self.issue(activity_id="acquisition")))
        self.state(item_id=2, step=3, due=DAY+timedelta(days=15))
        self.post("quiz/submit", self.quiz_body(self.issue(activity_id="early", kinds=[("word", 2)])))
        counts = self.overview()["memory"]
        self.assertEqual((counts["total"], counts["checked_today"], counts["passed_today"]), (1, 0, 0))
        self.assertEqual(self.db.query(UserProgress).filter_by(word_id=1).count(), 0)

    def test_only_due_review_pass_counts_and_promotes_across_sources(self):
        self.state()
        self.state(kind="phrase")
        for source, kind in (("learn", "word"), ("review", "phrase")):
            envelope = self.issue(source=source, activity_id=f"due-{source}", kinds=[(kind, 1)])
            if source == "learn":
                self.post("learn/progress", {"content_id": 1, "learn_type": "word", "memory": envelope,
                    "items": [{"item_type": kind, "item_id": 1, "mastery": 4}]})
            else:
                self.post("review/complete", {"item_type": kind, "item_id": 1, "mastery": 4, "memory": envelope})
        self.post("quiz/submit", self.quiz_body(self.issue(activity_id="same-day")))
        counts = self.overview()["memory"]
        self.assertEqual((counts["checked_today"], counts["passed_today"]), (1, 1))
        self.assertEqual(self.db.query(LearnSession).count(), 0)  # progress is not formal report
        fixture.Clock.value = NOW + timedelta(days=1)
        self.assertEqual(self.overview()["memory"]["checked_today"], 0)

    def test_legacy_pending_is_not_today_error_wrong_selection_is_one_typed_item(self):
        state = self.state(step=4, due=DAY+timedelta(days=30))
        state.legacy_pending = True
        state.origin = "legacy_mastered"
        self.db.commit()
        self.assertEqual(self.get("review/queue?queue_filter=legacy_pending")["total"], 1)
        self.assertEqual(self.get("review/queue?queue_filter=correction_today")["total"], 0)
        generated = self.post("quiz/generate", {"mode": "wrong_review", "question_count": 5,
            "question_types": ["word_meaning_choice", "word_phonetic_choice"], "memory_version": 2, "activity_id": "wrong"})
        self.assertEqual(len(generated), 0)
        self.assertEqual(self.overview()["memory"]["mastered"], 1)

    def test_achievement_active_public_mastery_and_permanent_awards(self):
        from app.utils.achievements import _achievement_metrics
        from app.utils.activity import activity_snapshot
        self.state(step=4)
        self.state(item_id=3, step=4)
        self.db.add(UserProgress(openid=self.auth, word_id=2, mastery=5))
        self.db.commit()
        metrics = _achievement_metrics(self.db.get(User, self.auth), self.db, activity_snapshot(self.auth, self.db, NOW))
        self.assertEqual(metrics["mastered_words"], 1)

    def test_admin_uses_public_projection_not_legacy_rows_or_editorial_inventory(self):
        import asyncio
        from app.routers.admin import list_users
        self.state(step=4)
        self.state(kind="phrase", step=0)
        self.state(item_id=3, step=4)  # hidden editorial content
        self.db.add(UserProgress(openid=self.auth, word_id=2, mastery=5))
        self.db.commit()
        users = asyncio.run(list_users(db=self.db, _="local-test"))
        user = next(row for row in users.items if row.user_id == self.auth)
        self.assertEqual((user.learned_items, user.avg_mastery), (2, 2.0))

    def test_disabled_compatibility_true_zero_and_invalid_filters(self):
        from app.models.memory import MemoryPolicy
        self.assertEqual(self.overview()["memory"]["mastered"], 0)
        self.assertEqual(self.overview()["review_schedule"], [
            {"interval_days": interval, "count": 0} for interval in (1, 3, 7, 15, 30)
        ])
        policy = self.db.get(MemoryPolicy, 1)
        policy.mode = "disabled"
        self.db.commit()
        self.assertIsNone(self.overview()["memory"])
        self.assertEqual(self.overview()["review_schedule"], [])
        self.assertIsNone(self.get("review/progress/summary")["memory"])
        self.assertEqual(self.get("review/queue")["policy_mode"], "disabled")
        self.assertEqual(self.client.get("/api/v1/review/queue?queue_filter=forgotten").status_code, 422)
        self.assertEqual(self.client.get("/api/v1/review/queue?offset=-1").status_code, 422)

    def test_user_progress_review_excluded_hides_due_even_when_memory_state_not_excluded(self):
        self.state(step=0, due=DAY, formal=True)
        progress = self.db.query(UserProgress).filter_by(openid=self.auth, word_id=1).one()
        progress.review_excluded = True
        self.db.commit()

        overview = self.overview()
        self.assertEqual(overview["due_count"], 0)
        self.assertEqual(overview["excluded_count"], 1)
        self.assertEqual(overview["memory"]["due"], 0)
        self.assertEqual(overview["memory"]["review_excluded"], 1)
        self.assertEqual(overview["memory"]["mastered"], 1)
        self.assertEqual(self.get("review/due?memory_version=2&activity_id=excl")["items"], [])
        self.assertEqual([it["item_id"] for it in self.get("review/excluded")["items"]], [1])

    def test_review_due_excludes_quiz_only_and_prefers_learned_distractors(self):
        from app.models.phrase import Phrase

        self.db.add_all([
            Word(id=6, content_id=1, word="sugar", meaning="糖", phonetic="/ˈʃʊɡər/"),
            Word(id=7, content_id=1, word="milk", meaning="牛奶", phonetic="/mɪlk/"),
            Phrase(id=2, content_id=1, phrase="take off", meaning="起飞", explanation="起飞"),
            Phrase(id=3, content_id=1, phrase="fill out", meaning="填写", explanation="填写"),
            Phrase(id=4, content_id=1, phrase="check out", meaning="退房", explanation="退房"),
        ])
        self.db.commit()

        # Learned words: 1 (due), 4, 5, 6 (not due). Unlearned words: 2 (quiz-only due), 7 (unseen).
        self.state(kind="word", item_id=1, step=0, due=DAY, formal=True)
        self.state(kind="word", item_id=4, step=1, due=DAY + timedelta(days=3), formal=True)
        self.state(kind="word", item_id=5, step=2, due=DAY + timedelta(days=7), formal=True)
        self.state(kind="word", item_id=6, step=3, due=DAY + timedelta(days=15), formal=True)
        self.state(kind="word", item_id=2, step=0, due=DAY, formal=False)  # Quiz-only: must never appear in review
        # Only 1 learned phrase (< 4): still falls back cleanly to public phrases.
        self.state(kind="phrase", item_id=1, step=0, due=DAY, formal=True)

        due = self.get("review/due?memory_version=2&activity_id=learned-only")
        self.assertEqual({(item["item_type"], item["id"]) for item in due["items"]}, {("word", 1), ("phrase", 1)})

        word_item = next(item for item in due["items"] if item["item_type"] == "word")
        allowed_word_options = {"refill", "coffee", "table", "sugar", "续杯", "咖啡", "桌子", "糖"}
        for quiz in [word_item["stage2_quiz"], *word_item["review_quizzes"]]:
            if quiz.get("options"):
                option_texts = {opt["text"] for opt in quiz["options"]}
                self.assertEqual(len(option_texts), 4)
                self.assertTrue(option_texts.issubset(allowed_word_options), option_texts)
                self.assertFalse(option_texts & {"water", "水", "milk", "牛奶"})

        phrase_item = next(item for item in due["items"] if item["item_type"] == "phrase")
        self.assertGreaterEqual(len(phrase_item["review_quizzes"]), 1)
        choice_quiz = next((q for q in phrase_item["review_quizzes"] if q.get("interaction_type") == "choice"), None)
        if choice_quiz is not None:
            self.assertEqual(len(choice_quiz["options"]), 4)

    def test_prioritize_due_items_interleaves_fresh_and_newest_backlog(self):
        from types import SimpleNamespace
        from app.routers.review import _prioritize_due_items

        def fake_item(item_id, due_on, step=0, pending_error=False):
            return SimpleNamespace(state=SimpleNamespace(
                item_type="word", item_id=item_id, due_on=due_on, step=step, pending_error=pending_error,
            ))

        items = [
            fake_item(1, DAY, step=0),
            fake_item(2, DAY, step=1),
            fake_item(3, DAY - timedelta(days=1), step=0),
            fake_item(4, DAY - timedelta(days=2), step=2),
            fake_item(10, DAY - timedelta(days=30), step=1),
            fake_item(11, DAY - timedelta(days=10), step=2),
        ]
        ordered = [it.state.item_id for it in _prioritize_due_items(items, DAY)]
        self.assertEqual(ordered, [1, 2, 3, 11, 4, 10])

        backlog_only = [
            fake_item(20, DAY - timedelta(days=40), step=0),
            fake_item(21, DAY - timedelta(days=12), step=1),
            fake_item(22, DAY - timedelta(days=25), step=3),
        ]
        self.assertEqual(
            [it.state.item_id for it in _prioritize_due_items(backlog_only, DAY)],
            [21, 22, 20],
        )

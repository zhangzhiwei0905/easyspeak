"""Source-named core contract tests; PostgreSQL opt-in uses a disposable local DB only."""
import os
import queue
import tempfile
import threading
import time
import unittest
from datetime import date, datetime, timedelta, timezone
from unittest.mock import patch

from sqlalchemy import create_engine, event, inspect, text
from sqlalchemy.engine import make_url
from sqlalchemy.orm import sessionmaker

import app.models  # noqa: F401
import app.utils.memory as memory_service
from app.database import Base
from app.models.daily import DailyContent
from app.models.memory import (
    MemoryActivityReceipt, MemoryAssessment, MemoryEvent, MemoryMigration, MemoryPolicy, MemoryState,
)
from app.models.phrase import Phrase
from app.models.quiz import QuizRecord
from app.models.user import User, UserAchievement, UserProgress
from app.models.word import Word
from app.utils.activity import _shanghai_date
from app.utils.memory import (
    AssessmentSnapshot, CheckEvidence, MemoryConflict, MemoryDisabled, StateSnapshot,
    apply_memory_outcome, claim_memory_activity, freeze_memory_policy,
    open_memory_assessment, reduce_memory, reference_memory_receipt,
)
from app.utils.memory_migration import (
    MIGRATION_VERSION, fallback_due, finish_memory_migration, memory_migration_report,
    migrate_memory_user, migration_checkpoint,
)
from app.utils.memory_schema import MEMORY_TABLES, ensure_memory_schema

DAY = date(2026, 11, 11)
NOW = datetime(2026, 11, 11, 2, tzinfo=timezone.utc)  # 10:00 Shanghai, public gate open
GOOD = [CheckEvidence("recall", True), CheckEvidence("meaning", True)]
BAD = [CheckEvidence("recall", False)]
ITEMS = {("word", 1): ["recall", "meaning"]}


class MemoryReducerTests(unittest.TestCase):
    def test_shanghai_naive_utc_boundary(self):
        for instant, expected in [
            (datetime(2026, 11, 10, 15, 59, 59), DAY - timedelta(days=1)),
            (datetime(2026, 11, 10, 16), DAY),
            (datetime(2026, 11, 11, 0, tzinfo=timezone(timedelta(hours=8))), DAY),
        ]:
            with self.subTest(instant=instant):
                self.assertEqual(_shanghai_date(instant), expected)

    def test_acquisition_all_sources_cannot_promote(self):
        for passed in (False, True):
            result = reduce_memory(None, AssessmentSnapshot(DAY, 0, None), passed, DAY)
            self.assertEqual((result.state.step, result.state.due_on), (0, DAY + timedelta(days=1)))
            self.assertEqual(result.state.pending_error, not passed)
            self.assertFalse(result.counted_check)

    def test_entire_ladder_only_15_day_pass_masters(self):
        state = reduce_memory(None, AssessmentSnapshot(DAY, 0, None), True, DAY).state
        for expected, wait in [(1, 3), (2, 7), (3, 15), (4, 30), (4, 30)]:
            today = state.due_on
            result = reduce_memory(state, AssessmentSnapshot(today, state.version, state.due_on), True, today)
            self.assertEqual(result.state.step, expected)
            self.assertEqual(result.state.due_on, today + timedelta(days=wait))
            self.assertTrue(result.passed_check)
            state = result.state

    def test_failure_resets_every_step_and_next_fresh_check_clears(self):
        for step in range(5):
            with self.subTest(step=step):
                state = StateSnapshot(step, DAY, DAY - timedelta(days=50), legacy_pending=True)
                failed = reduce_memory(state, AssessmentSnapshot(DAY, 1, DAY), False, DAY)
                self.assertEqual((failed.state.step, failed.state.due_on), (0, DAY + timedelta(days=1)))
                self.assertTrue(failed.counted_check)
                self.assertFalse(failed.passed_check)
                tomorrow = DAY + timedelta(days=1)
                passed = reduce_memory(failed.state, AssessmentSnapshot(tomorrow, 2, tomorrow), True, tomorrow)
                self.assertEqual(passed.state.step, 1)
                self.assertFalse(passed.state.pending_error or passed.state.legacy_pending)

    def test_failure_wins_both_orders_and_checked_fact_survives(self):
        original = StateSnapshot(3, DAY, DAY - timedelta(days=50))
        context = AssessmentSnapshot(DAY, 1, DAY)
        for order in [(True, False), (False, True)]:
            state = original
            for passed in order:
                state = reduce_memory(state, context, passed, DAY).state
            self.assertEqual((state.step, state.due_on, state.pending_error), (0, DAY + timedelta(days=1), True))
            self.assertEqual(state.checked_on, DAY)
            self.assertNotEqual(state.passed_on, DAY)

    def test_early_and_held_context_never_postpone_or_clear(self):
        state = StateSnapshot(2, DAY + timedelta(days=1), DAY - timedelta(days=9), pending_error=True)
        context = AssessmentSnapshot(DAY, 1, state.due_on)
        for accepted_day in (DAY, DAY + timedelta(days=1), DAY + timedelta(days=9)):
            self.assertEqual(reduce_memory(state, context, True, accepted_day).state, state)

    def test_no_overdue_downgrade_or_second_same_day_promotion(self):
        state = StateSnapshot(3, DAY - timedelta(days=20), DAY - timedelta(days=50))
        result = reduce_memory(state, AssessmentSnapshot(DAY, 1, state.due_on), True, DAY)
        self.assertEqual(result.state.step, 4)
        again = reduce_memory(result.state, AssessmentSnapshot(DAY, 2, result.state.due_on), True, DAY)
        self.assertEqual(again.state, result.state)

    def test_calendar_month_year_leap_and_delayed_acceptance(self):
        for today in (date(2024, 2, 28), date(2024, 2, 29), date(2026, 12, 31)):
            with self.subTest(today=today):
                state = StateSnapshot(0, today - timedelta(days=2), today - timedelta(days=10))
                result = reduce_memory(state, AssessmentSnapshot(today, 1, state.due_on), True, today)
                self.assertEqual(result.state.due_on, today + timedelta(days=3))
                failed = reduce_memory(result.state, AssessmentSnapshot(today, 2, result.state.due_on), False, today)
                self.assertEqual(failed.state.due_on, today + timedelta(days=1))

    def test_unknown_legacy_positive_does_not_promote_fail_or_clear(self):
        state = StateSnapshot(4, DAY, DAY - timedelta(days=50), legacy_pending=True)
        self.assertEqual(reduce_memory(state, AssessmentSnapshot(DAY, 1, DAY), None, DAY).state, state)
        acquired = reduce_memory(None, AssessmentSnapshot(DAY, 0, None), None, DAY)
        self.assertEqual(acquired.state.step, 0)
        self.assertFalse(acquired.state.pending_error)

    def test_stale_positive_cannot_hide_newer_failure_even_next_day(self):
        original = StateSnapshot(3, DAY, DAY - timedelta(days=30))
        old = AssessmentSnapshot(DAY, 1, DAY)
        failed = reduce_memory(original, old, False, DAY).state
        self.assertEqual(reduce_memory(failed, old, True, DAY + timedelta(days=1)).state, failed)

    def test_load_balanced_due_windows_and_failure_overflow(self):
        from app.utils.memory import choose_balanced_due_on, LOAD_BALANCE_WINDOWS
        # Empty counts land on exact base interval.
        for step, expected_days in ((1, 3), (2, 7), (3, 15), (4, 30)):
            self.assertEqual(choose_balanced_due_on(DAY, step, {}), DAY + timedelta(days=expected_days))
        # Populated base day spreads inside window to least-loaded day.
        self.assertEqual(
            choose_balanced_due_on(DAY, 1, {DAY + timedelta(days=3): 5, DAY + timedelta(days=4): 0}),
            DAY + timedelta(days=4),
        )
        self.assertEqual(
            choose_balanced_due_on(DAY, 2, {DAY + timedelta(days=5): 1, DAY + timedelta(days=6): 2, DAY + timedelta(days=7): 3, DAY + timedelta(days=8): 2, DAY + timedelta(days=9): 1}),
            DAY + timedelta(days=9),  # tie at count=1 and |offset-7|=2 prefers offset >= base
        )
        low4, high4 = LOAD_BALANCE_WINDOWS[4]
        crowded4 = {DAY + timedelta(days=d): 10 for d in range(low4, high4 + 1)}
        crowded4[DAY + timedelta(days=27)] = 2
        self.assertEqual(choose_balanced_due_on(DAY, 4, crowded4), DAY + timedelta(days=27))
        # Step 0 failure overflows to +2 only when tomorrow >= 20 and day2 < tomorrow.
        self.assertEqual(
            choose_balanced_due_on(DAY, 0, {DAY + timedelta(days=1): 19}, allow_step0_overflow=True),
            DAY + timedelta(days=1),
        )
        self.assertEqual(
            choose_balanced_due_on(DAY, 0, {DAY + timedelta(days=1): 20, DAY + timedelta(days=2): 5}, allow_step0_overflow=True),
            DAY + timedelta(days=2),
        )


class MemorySQLiteTests(unittest.TestCase):
    postgres = False

    def setUp(self):
        if self.postgres:
            url = make_url(os.environ["MEMORY_TEST_POSTGRES_URL"])
            local_host = url.host in ("127.0.0.1", "localhost")
            private_docker_host = (
                os.environ.get("MEMORY_TEST_PRIVATE_DOCKER_HOST") == url.host
                and (url.host or "").startswith("easyspeak-memory-")
            )
            if (url.get_backend_name() != "postgresql" or not (local_host or private_docker_host)
                    or not (url.database or "").startswith("easyspeak_memory_") or url.query):
                self.fail("refusing non-disposable PostgreSQL test URL")
            self.engine = create_engine(url)
            Base.metadata.drop_all(self.engine)
        else:
            self.engine = create_engine("sqlite:///:memory:")
            @event.listens_for(self.engine, "connect")
            def foreign_keys(connection, _):
                connection.execute("PRAGMA foreign_keys=ON")
        Base.metadata.create_all(self.engine)
        self.Session = sessionmaker(bind=self.engine, expire_on_commit=False)
        self.db = self.Session()
        self.db.add_all([
            User(openid="memory-user"),
            DailyContent(id=1, date=DAY, theme_zh="测试", theme_en="test", category="daily", category_zh="日常", status="published"),
            DailyContent(id=2, date=DAY + timedelta(days=1), theme_zh="隐藏", theme_en="hidden", category="daily", category_zh="日常", status="draft"),
        ])
        self.db.flush()
        self.db.add_all([
            Word(id=1, content_id=1, word="same"), Word(id=2, content_id=1, word="same"),
            Word(id=3, content_id=2, word="hidden"),
            Phrase(id=1, content_id=1, phrase="same", explanation="test"),
        ])
        self.db.add(MemoryPolicy(id=1, mode="active"))
        self.db.commit()
        self.user = self.db.get(User, "memory-user")

    def tearDown(self):
        self.db.close()
        if self.postgres:
            Base.metadata.drop_all(self.engine)
        self.engine.dispose()

    def open(self, activity="a", items=None, now=NOW, source="review"):
        return open_memory_assessment(self.db, self.user, activity, source, items or ITEMS, now)

    def apply(self, activity="a", evidence=None, now=NOW, kind="word", item_id=1):
        return apply_memory_outcome(self.db, self.user, activity, kind, item_id,
                                    GOOD if evidence is None else evidence, now)

    def due_state(self, step=3):
        self.open("acquisition")
        self.apply("acquisition")
        state = self.db.query(MemoryState).one()
        state.step, state.due_on = step, DAY
        state.acquired_on = DAY - timedelta(days=20)
        self.db.commit()
        return state

    def test_unknown_evidence_is_not_silently_scored_as_failure(self):
        self.due_state()
        self.open("legacy", items={("word", 1): ["legacy_unknown"]})
        decision = self.apply("legacy", [CheckEvidence("legacy_unknown", None)])
        self.assertEqual(decision.accepted["decision"], "unknown_evidence")
        self.assertEqual(decision.current["step"], 3)
        self.assertFalse(decision.current["pending_error"])

    def test_authenticated_users_cannot_share_context_or_receipts(self):
        self.open()
        self.apply()
        self.db.add(User(openid="other-memory-user"))
        self.db.commit()
        other = self.db.get(User, "other-memory-user")
        with self.assertRaisesRegex(ValueError, "context"):
            apply_memory_outcome(self.db, other, "a", "word", 1, GOOD, NOW)
        open_memory_assessment(self.db, other, "a", "quiz", ITEMS, NOW)
        decision = apply_memory_outcome(self.db, other, "a", "word", 1, GOOD, NOW)
        self.assertFalse(decision.duplicate)
        self.assertEqual(self.db.query(MemoryState).count(), 2)

    def test_dry_run_on_legacy_only_database_creates_nothing(self):
        self.legacy(mastery=4)
        self.db.commit()
        for table in reversed(MEMORY_TABLES):
            table.drop(self.engine, checkfirst=True)
        report = memory_migration_report(self.db, DAY, NOW)
        self.assertEqual(report["eligible_distinct_mastered"], 1)
        self.assertEqual(report["would_seed"], 1)
        self.assertNotIn("memory_states", inspect(self.engine).get_table_names())

    def test_schema_idempotent_and_legacy_untouched(self):
        before = set(inspect(self.engine).get_table_names())
        ensure_memory_schema(self.engine)
        ensure_memory_schema(self.engine)
        self.assertEqual(before, set(inspect(self.engine).get_table_names()))
        self.assertEqual(self.db.query(User).count(), 1)

    def test_schema_from_legacy_only_no_backfill_or_auto_activation(self):
        self.db.close()
        for table in reversed(MEMORY_TABLES):
            table.drop(self.engine, checkfirst=True)
        ensure_memory_schema(self.engine)
        self.assertEqual(self.db.query(MemoryState).count(), 0)
        self.assertIsNone(self.db.get(MemoryPolicy, 1))
        with self.assertRaises(MemoryDisabled):
            self.open()

    def test_missing_context_and_disabled_policy(self):
        with self.assertRaisesRegex(ValueError, "context"):
            self.apply()
        self.db.get(MemoryPolicy, 1).mode = "disabled"
        self.db.flush()
        with self.assertRaises(MemoryDisabled):
            self.open()

    def test_context_fixed_items_checks_and_opening_date(self):
        original = self.open()
        reopened = self.open(now=NOW + timedelta(days=1))
        self.assertEqual(reopened[0].opened_on, DAY)
        self.assertEqual(original[0].id, reopened[0].id)
        for items in [{("word", 1): ["recall"]}, {("word", 2): ["recall", "meaning"]}]:
            with self.assertRaises(MemoryConflict):
                self.open(items=items)
        with self.assertRaises(MemoryConflict):
            self.open(source="quiz")

    def test_positive_requires_every_actual_check(self):
        self.open()
        for evidence in [[CheckEvidence("recall", True)], [CheckEvidence("unknown", True)],
                         [CheckEvidence("recall", True), CheckEvidence("recall", True)],
                         [CheckEvidence("recall", 1)], []]:
            with self.subTest(evidence=evidence), self.assertRaises(ValueError):
                self.apply(evidence=evidence)
        self.assertEqual(self.db.query(MemoryEvent).count(), 0)
        self.apply()

    def test_hint_reveal_skip_and_wrong_each_seal_failure_early(self):
        for i, evidence in enumerate([
            CheckEvidence("recall", False), CheckEvidence("recall", True, revealed=True),
            CheckEvidence("recall", True, skipped=True),
        ]):
            self.open(str(i))
            decision = self.apply(str(i), [evidence])
            self.assertEqual(decision.accepted["decision"], "failed")
        self.assertEqual(self.db.query(MemoryState).one().step, 0)

    def test_receipt_original_result_next_day_conflict_and_current_version(self):
        self.due_state()
        self.open("pass")
        self.open("fail")
        passed = self.apply("pass")
        self.apply("fail", BAD)
        self.db.commit()
        replay = self.apply("pass", now=NOW + timedelta(days=1), evidence=list(reversed(GOOD)))
        self.assertTrue(replay.duplicate)
        self.assertEqual(replay.accepted, passed.accepted)
        self.assertGreater(replay.current["version"], replay.accepted["state"]["version"])
        with self.assertRaises(MemoryConflict):
            self.apply("pass", BAD)
        failed = self.apply("fail", BAD, now=NOW + timedelta(days=2))
        self.assertEqual(failed.current["due_on"], (DAY + timedelta(days=1)).isoformat())
        reference = reference_memory_receipt(self.db, self.user, "fail", "word", 1, NOW)
        self.assertEqual(reference.receipt_id, failed.receipt_id)
        self.assertEqual(self.db.query(MemoryEvent).count(), 3)

    def test_typed_identity_no_text_merge_and_hidden_gate(self):
        self.open(items={**ITEMS, ("phrase", 1): ["recall", "meaning"], ("word", 2): ["recall", "meaning"]})
        self.apply()
        self.apply(kind="phrase")
        self.apply(item_id=2)
        self.assertEqual(self.db.query(MemoryState).count(), 3)
        with self.assertRaises(ValueError):
            self.open("hidden", {("word", 3): ["recall"]})
        with self.assertRaises(ValueError):
            self.open("missing", {("word", 999): ["recall"]})
        with self.assertRaises(ValueError):
            self.open("pre0900", now=NOW - timedelta(hours=2))

    def test_activity_final_receipt_and_rollback_are_atomic(self):
        self.open()
        decision = self.apply(evidence=BAD)
        payload = {"receipt_ids": [decision.receipt_id]}
        self.assertTrue(claim_memory_activity(self.db, self.user, "a", "review", "final", payload, NOW))
        self.assertFalse(claim_memory_activity(self.db, self.user, "a", "review", "final", payload, NOW))
        with self.assertRaises(MemoryConflict):
            claim_memory_activity(self.db, self.user, "a", "review", "final", {}, NOW)
        self.db.add_all([
            QuizRecord(openid=self.user.openid, quiz_type="word_meaning_choice", question_id=1, correct=False),
            UserAchievement(openid=self.user.openid, achievement_id="test-award"),
        ])
        self.db.flush()
        self.db.rollback()
        for model in (MemoryState, MemoryAssessment, MemoryEvent, MemoryActivityReceipt, QuizRecord, UserAchievement):
            self.assertEqual(self.db.query(model).count(), 0, model.__name__)

    def test_freeze_preserves_receipts_denies_new_writes(self):
        self.open()
        original = self.apply()
        payload = {"receipt_ids": [original.receipt_id]}
        claim_memory_activity(self.db, self.user, "a", "review", "final", payload, NOW)
        self.open("unsealed")
        self.db.commit()
        freeze_memory_policy(self.db)
        self.db.commit()  # Helper return/flush alone is NOT a committed freeze boundary.
        before = self.memory_row_counts(self.db)
        self.assertTrue(self.apply().duplicate)
        self.assertEqual(original.receipt_id, self.apply().receipt_id)
        self.assertEqual(reference_memory_receipt(
            self.db, self.user, "a", "word", 1, NOW,
        ).receipt_id, original.receipt_id)
        self.assertFalse(claim_memory_activity(
            self.db, self.user, "a", "review", "final", payload, NOW,
        ))
        with self.assertRaises(MemoryConflict):
            self.apply(evidence=BAD)
        with self.assertRaises(MemoryConflict):
            claim_memory_activity(self.db, self.user, "a", "review", "final", {}, NOW)
        for activity in ("new", "a"):
            with self.assertRaises(MemoryDisabled):
                self.open(activity)
        with self.assertRaises(MemoryDisabled):
            self.apply("unsealed")
        with self.assertRaises(MemoryDisabled):
            claim_memory_activity(self.db, self.user, "a", "review", "new-part", payload, NOW)
        self.db.commit()
        self.assertEqual(before, self.memory_row_counts(self.db))

    @staticmethod
    def memory_row_counts(db):
        return {model.__name__: db.query(model).count() for model in (
            MemoryState, MemoryAssessment, MemoryEvent, MemoryActivityReceipt,
            QuizRecord, UserAchievement,
        )}

    def legacy(self, item_id=1, mastery=0, due=None, last=None, phrase=False, **extra):
        row = UserProgress(openid=self.user.openid, mastery=mastery, next_review=due, last_review=last,
                           **({"phrase_id": item_id} if phrase else {"word_id": item_id}), **extra)
        self.db.add(row)
        self.db.flush()
        return row

    def quiz(self, item_id, correct, quiz_type="word_meaning_choice", day=0):
        self.db.add(QuizRecord(openid=self.user.openid, question_id=item_id, correct=correct,
                               quiz_type=quiz_type, answered_at=NOW + timedelta(days=day)))
        self.db.flush()

    def seed(self):
        checkpoint = migration_checkpoint(self.db, DAY)
        return migrate_memory_user(self.db, self.user, checkpoint.checkpoint_on, NOW, apply=True)

    def test_migration_duplicate_any_mastery_preserved_schedule_independent(self):
        self.legacy(mastery=4, due=datetime(2026, 10, 1, 16), last=datetime(2026, 10, 1))
        latest = self.legacy(mastery=0, due=datetime(2026, 10, 3, 16), last=datetime(2026, 10, 2))
        self.legacy(mastery=5, last=datetime(2026, 11, 10))  # null schedule cannot win
        self.quiz(1, False)
        self.db.add(UserAchievement(openid=self.user.openid, achievement_id="permanent"))
        self.db.commit()
        dry = memory_migration_report(self.db, DAY, NOW)
        self.assertEqual(dry["eligible_distinct_mastered"], 1)
        self.assertEqual(self.db.query(MemoryMigration).count(), 0)
        self.assertEqual(self.db.query(MemoryState).count(), 0)
        report = self.seed()
        state = self.db.query(MemoryState).one()
        self.assertEqual((state.step, state.due_on, state.pending_error), (4, date(2026, 10, 4), False))
        self.assertTrue(state.legacy_pending)
        self.assertEqual(state.legacy_audit["schedule_progress_id"], latest.id)
        self.assertEqual(state.legacy_audit["progress"][0]["next_review"], "2026-10-01T16:00:00+00:00")
        self.assertEqual(report["inclusive_midnight_boundary_items"], 1)
        self.assertEqual(report["duplicate_progress_rows"], 2)
        self.assertEqual(report["conflicting_progress_items"], 1)
        finish_memory_migration(self.db, NOW)
        self.assertEqual(self.db.query(UserProgress).count(), 3)
        self.assertEqual(self.db.query(UserAchievement).count(), 1)
        self.assertEqual(self.db.query(QuizRecord).count(), 1)

    def test_migration_active_wrong_latest_per_type_then_merge_and_quiz_correct_only(self):
        self.quiz(1, False, day=-3)
        self.quiz(1, True, day=-2)
        self.quiz(1, False, quiz_type="word_context_choice", day=-1)
        self.quiz(2, True)
        self.quiz(1, False, quiz_type="phrase_fill_input")
        report = self.seed()
        self.assertEqual(report["quiz_only_wrong_items"], 2)
        self.assertEqual(self.db.query(MemoryState).count(), 2)
        for state in self.db.query(MemoryState):
            self.assertTrue(state.legacy_pending)
            self.assertFalse(state.pending_error)
            self.assertEqual(state.step, 0)
            self.assertLessEqual(1, (state.due_on - DAY).days)
            self.assertLessEqual((state.due_on - DAY).days, 7)
        self.assertIsNone(self.db.query(MemoryState).filter_by(item_type="word", item_id=2).first())

    def test_migration_resolved_wrong_not_revived_and_same_timestamp_id_breaks_tie(self):
        self.quiz(1, False)
        self.quiz(1, True)
        report = self.seed()
        self.assertEqual(report["distinct_seed_candidates"], 0)
        self.assertEqual(self.db.query(MemoryState).count(), 0)

    def test_migration_stable_checkpoint_restart_never_overwrites_v2(self):
        self.legacy(due=None, mastery=3)
        self.seed()
        self.db.commit()  # simulated interruption before completion marker
        due = self.db.query(MemoryState).one().due_on
        checkpoint = migration_checkpoint(self.db, DAY + timedelta(days=20))
        self.assertEqual(checkpoint.checkpoint_on, DAY)
        self.assertEqual(due, fallback_due(self.user.openid, "word", 1, DAY))
        state = self.db.query(MemoryState).one()
        state.step, state.version, state.pending_error = 2, 8, True
        self.db.commit()
        report = migrate_memory_user(self.db, self.user, DAY, NOW + timedelta(days=20), apply=True)
        self.assertEqual(report["skipped_existing"], 1)
        self.assertEqual((state.step, state.version, state.due_on, state.pending_error), (2, 8, due, True))
        self.assertEqual(finish_memory_migration(self.db, NOW)["would_seed"], 0)

    def test_migration_missing_historical_target_is_reported_without_crash(self):
        if self.postgres:
            self.skipTest("PG enforces legacy FK; SQLite fixture represents pre-constraint corruption")
        self.db.close()
        with self.engine.begin() as connection:
            connection.exec_driver_sql("PRAGMA foreign_keys=OFF")
            connection.exec_driver_sql(
                "INSERT INTO user_progress (openid, word_id, mastery) VALUES ('memory-user', 999, 5)"
            )
        with self.engine.begin() as connection:
            connection.exec_driver_sql("PRAGMA foreign_keys=ON")
        report = self.seed()
        self.assertEqual(report["missing_progress_references"], 1)
        self.assertEqual(self.db.query(MemoryState).count(), 0)
        self.assertEqual(self.db.query(UserProgress).count(), 1)

    def test_migration_hidden_invalid_references_retained_and_reported(self):
        self.legacy(item_id=3, mastery=4)
        self.legacy(item_id=1, phrase_id=1)
        self.db.add(UserProgress(openid=self.user.openid, mastery=5))
        self.quiz(999, False)
        report = self.seed()
        self.assertEqual(report["hidden_items"], 1)
        self.assertEqual(report["invalid_progress_references"], 2)
        self.assertEqual(report["invalid_active_quiz_references"], 1)
        self.assertEqual(report["eligible_public_distinct_mastered"], 0)
        self.assertEqual(self.db.query(MemoryState).one().step, 4)
        self.assertEqual(self.db.query(UserProgress).count(), 3)
        with self.assertRaises(ValueError):
            self.open(items={("word", 3): ["recall"]})

    def test_migration_schedule_tie_uses_stable_id_not_mastery(self):
        self.legacy(mastery=5, due=datetime(2026, 11, 11), last=datetime(2026, 10, 1))
        last = self.legacy(mastery=0, due=datetime(2026, 12, 31), last=datetime(2026, 10, 1))
        self.seed()
        state = self.db.query(MemoryState).one()
        self.assertEqual((state.step, state.due_on), (4, date(2026, 12, 31)))
        self.assertEqual(state.legacy_audit["schedule_progress_id"], last.id)

    def test_migration_imported_mastered_next_due_pass_maintains_and_failure_resets(self):
        self.legacy(mastery=4, due=datetime(2026, 11, 10, 16))
        self.seed()
        self.open("pass")
        decision = self.apply("pass")
        self.assertEqual((decision.current["step"], decision.current["due_on"]), (4, "2026-12-11"))
        self.open("fail")
        decision = self.apply("fail", BAD)
        self.assertEqual((decision.current["step"], decision.current["due_on"]), (0, "2026-11-12"))

    def test_migration_reconciliation_blocks_loss(self):
        self.legacy(mastery=4)
        self.seed()
        state = self.db.query(MemoryState).one()
        state.step = 0
        self.db.flush()
        with self.assertRaisesRegex(ValueError, "activation blocked"):
            finish_memory_migration(self.db, NOW)
        self.assertFalse(self.db.get(MemoryMigration, MIGRATION_VERSION).completed)

    def test_migration_nonmidnight_aware_schedule_and_legacy_below4_is_step0(self):
        for item_id, mastery, instant in [
            (1, 1, datetime(2026, 11, 10, 15, 59, 59)),
            (2, 3, datetime(2026, 11, 11, 3, tzinfo=timezone(timedelta(hours=8)))),
        ]:
            self.legacy(item_id, mastery, instant)
        self.seed()
        states = self.db.query(MemoryState).order_by(MemoryState.item_id).all()
        self.assertEqual([state.step for state in states], [0, 0])
        # Legacy column is naive UTC; PostgreSQL converts aware input through session UTC.
        self.assertEqual([state.due_on for state in states], [DAY - timedelta(days=1), DAY])


class MemorySQLiteFenceTests(unittest.TestCase):
    def test_sqlite_admission_fence_precedes_any_assessment_write(self):
        # SQLite has no FOR SHARE. Pause just after admission, BEFORE helper writes.
        with tempfile.TemporaryDirectory(prefix="easyspeak_memory_freeze_") as directory:
            engine = create_engine(f"sqlite:///{directory}/fixture.db")
            Base.metadata.create_all(engine)
            Session = sessionmaker(bind=engine)
            with Session.begin() as db:
                db.add_all([
                    User(openid="sqlite-fence-user"), MemoryPolicy(id=1, mode="active"),
                    DailyContent(id=1, date=DAY, status="published", theme_zh="测试",
                                 theme_en="test", category="daily", category_zh="日常"),
                ])
                db.flush()
                db.add(Word(id=1, content_id=1, word="fixture"))
            admitted, release, started, finished = [threading.Event() for _ in range(4)]
            errors = queue.Queue()
            require_active = memory_service._require_active

            def pause_after_admission(db):
                require_active(db)
                admitted.set()
                if not release.wait(10):
                    raise AssertionError("SQLite admission release timed out")

            def writer():
                try:
                    with Session.begin() as db:
                        open_memory_assessment(db, db.get(User, "sqlite-fence-user"),
                                               "writer", "review", ITEMS, NOW)
                except BaseException as exc:
                    errors.put(exc)

            def freezer():
                try:
                    with Session.begin() as db:
                        started.set()
                        freeze_memory_policy(db)
                except BaseException as exc:
                    errors.put(exc)
                finally:
                    finished.set()

            first, second = threading.Thread(target=writer), threading.Thread(target=freezer)
            try:
                with patch.object(memory_service, "_require_active", pause_after_admission):
                    first.start()
                    try:
                        self.assertTrue(admitted.wait(10))
                        second.start()
                        self.assertTrue(started.wait(10))
                        self.assertFalse(finished.wait(0.2), "freeze bypassed SQLite admission")
                    finally:
                        release.set()
                        first.join(15)
                        if second.ident:
                            second.join(15)
                self.assertFalse(first.is_alive() or second.is_alive())
                if not errors.empty():
                    raise errors.get()
                with Session() as db:
                    self.assertEqual(db.get(MemoryPolicy, 1).mode, "frozen")
                    self.assertEqual(db.query(MemoryAssessment).count(), 1)
            finally:
                engine.dispose()


@unittest.skipUnless(os.environ.get("MEMORY_TEST_POSTGRES_URL"), "isolated PostgreSQL URL not supplied")
class MemoryPostgresTests(MemorySQLiteTests):
    postgres = True

    def test_concurrent_additive_schema_first_creation(self):
        self.db.close()
        for table in reversed(MEMORY_TABLES):
            table.drop(self.engine, checkfirst=True)
        barrier = threading.Barrier(2)
        errors = queue.Queue()
        def initialize():
            try:
                barrier.wait(timeout=10)
                ensure_memory_schema(self.engine)
            except BaseException as exc:
                errors.put(exc)
        threads = [threading.Thread(target=initialize) for _ in range(2)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(15)
            self.assertFalse(thread.is_alive())
        if not errors.empty():
            raise errors.get()
        self.assertEqual(self.db.query(MemoryState).count(), 0)

    def race(self, first_pass, second_pass, *, first_write=False, same_receipt=False):
        if not first_write:
            self.due_state()
        self.open("first")
        self.open("second")
        self.db.commit()
        locked, release, second_started, second_finished = [threading.Event() for _ in range(4)]
        errors = queue.Queue()

        def run(activity, passed, first):
            try:
                with self.Session.begin() as db:
                    user = db.get(User, self.user.openid)
                    if not first:
                        second_started.set()
                    apply_memory_outcome(db, user, activity, "word", 1, GOOD if passed else BAD, NOW)
                    if first:
                        locked.set()
                        if not release.wait(10):
                            raise AssertionError("concurrency release timed out")
            except BaseException as exc:
                errors.put(exc)
            finally:
                if not first:
                    second_finished.set()

        first = threading.Thread(target=run, args=("first", first_pass, True))
        second = threading.Thread(target=run, args=("first" if same_receipt else "second", second_pass, False))
        first.start()
        try:
            self.assertTrue(locked.wait(10), "first transaction did not acquire user lock")
            second.start()
            self.assertTrue(second_started.wait(10))
            self.assertFalse(second_finished.wait(0.2), "second transaction bypassed user row lock")
        finally:
            release.set()
            first.join(15)
            if second.ident:
                second.join(15)
        self.assertFalse(first.is_alive() or second.is_alive())
        if not errors.empty():
            raise errors.get()
        self.db.expire_all()
        return self.db.query(MemoryState).one()

    def test_concurrency_pass_then_failure(self):
        state = self.race(True, False)
        self.assertEqual((state.step, state.pending_error, state.due_on), (0, True, DAY + timedelta(days=1)))
        self.assertEqual(state.checked_on, DAY)
        self.assertNotEqual(state.passed_on, DAY)

    def test_concurrency_failure_then_stale_positive(self):
        state = self.race(False, True)
        self.assertEqual((state.step, state.pending_error, state.due_on), (0, True, DAY + timedelta(days=1)))
        self.assertEqual(state.checked_on, DAY)
        self.assertNotEqual(state.passed_on, DAY)

    def test_concurrency_same_receipt_replay_is_exactly_once(self):
        state = self.race(False, False, first_write=True, same_receipt=True)
        self.assertEqual((state.step, state.version), (0, 1))
        self.assertEqual(self.db.query(MemoryState).count(), 1)
        self.assertEqual(self.db.query(MemoryEvent).count(), 1)

    def test_concurrency_first_write_uniqueness(self):
        state = self.race(True, True, first_write=True)
        self.assertEqual((state.step, state.version), (0, 1))
        self.assertEqual(self.db.query(MemoryState).count(), 1)
        self.assertEqual(self.db.query(MemoryEvent).count(), 2)

    def freeze_write(self, db, user, path):
        if path == "assessment":
            return open_memory_assessment(db, user, "writer", "review", ITEMS, NOW)
        if path == "outcome":
            return apply_memory_outcome(db, user, "pending", "word", 1, BAD, NOW)
        if path == "activity":
            return claim_memory_activity(db, user, "pending", "review", "final", {}, NOW)
        raise AssertionError(path)

    def assert_policy_wait(self, pid, finished):
        """Observe a real PG lock wait, not merely a thread that has not run yet."""
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline:
            with self.engine.connect() as observer:
                waiting = observer.execute(text(
                    "SELECT wait_event_type = 'Lock' FROM pg_stat_activity WHERE pid = :pid"
                ), {"pid": pid}).scalar()
            if waiting:
                self.assertFalse(finished.is_set())
                return
            if finished.wait(0.01):
                self.fail("transaction finished instead of waiting for the policy fence")
        self.fail("PostgreSQL policy lock wait was not observed")

    def writer_first_freeze(self, path):
        self.open("pending")
        self.db.commit()
        for rollback in (False, True):
            with self.subTest(path=path, rollback=rollback):
                # Reset only this disposable fixture between the two interleavings.
                for model in (MemoryEvent, MemoryActivityReceipt, MemoryAssessment,
                              MemoryState, QuizRecord, UserAchievement):
                    self.db.query(model).delete()
                self.db.get(MemoryPolicy, 1).mode = "active"
                self.db.commit()
                self.open("pending")
                self.db.commit()
                before = self.memory_row_counts(self.db)
                self.db.commit()
                admitted, release, frozen = [threading.Event() for _ in range(3)]
                pids, errors = queue.Queue(), queue.Queue()

                def writer():
                    try:
                        with self.Session() as db:
                            self.freeze_write(db, db.get(User, "memory-user"), path)
                            db.add_all([
                                QuizRecord(openid="memory-user", quiz_type="word_meaning_choice",
                                           question_id=1, correct=False),
                                UserAchievement(openid="memory-user", achievement_id="freeze-award"),
                            ])
                            db.flush()
                            admitted.set()
                            if not release.wait(10):
                                raise AssertionError("writer release timed out")
                            db.rollback() if rollback else db.commit()
                    except BaseException as exc:
                        errors.put(exc)

                def freezer():
                    try:
                        with self.Session.begin() as db:
                            pids.put(db.execute(text("SELECT pg_backend_pid()")).scalar())
                            freeze_memory_policy(db)
                    except BaseException as exc:
                        errors.put(exc)
                    finally:
                        frozen.set()

                first, second = threading.Thread(target=writer), threading.Thread(target=freezer)
                first.start()
                try:
                    self.assertTrue(admitted.wait(10), "writer was not admitted")
                    second.start()
                    self.assert_policy_wait(pids.get(timeout=10), frozen)
                finally:
                    release.set()
                    first.join(15)
                    if second.ident:
                        second.join(15)
                self.assertFalse(first.is_alive() or second.is_alive())
                if not errors.empty():
                    raise errors.get()
                self.db.expire_all()
                self.assertEqual(self.db.get(MemoryPolicy, 1).mode, "frozen")
                after = self.memory_row_counts(self.db)
                if rollback:
                    self.assertEqual(after, before)
                else:
                    self.assertEqual(after["QuizRecord"], before["QuizRecord"] + 1)
                    self.assertEqual(after["UserAchievement"], before["UserAchievement"] + 1)
                    expected = {"assessment": ["MemoryAssessment"],
                                "outcome": ["MemoryState", "MemoryEvent"],
                                "activity": ["MemoryActivityReceipt"]}[path]
                    for model in expected:
                        self.assertEqual(after[model], before[model] + 1)
                stable = after
                self.db.commit()
                with self.Session.begin() as db:
                    with self.assertRaises(MemoryDisabled):
                        # Always a NEW identity, including after writer committed.
                        open_memory_assessment(db, db.get(User, "memory-user"), "after-freeze",
                                               "review", ITEMS, NOW)
                self.assertEqual(self.memory_row_counts(self.db), stable)
                self.db.commit()

    def test_freeze_drains_assessment_writer_commit_and_rollback(self):
        self.writer_first_freeze("assessment")

    def test_freeze_drains_outcome_writer_commit_and_rollback(self):
        self.writer_first_freeze("outcome")

    def test_freeze_drains_activity_writer_commit_and_rollback(self):
        self.writer_first_freeze("activity")

    def test_freeze_first_rejects_all_waiting_paths_without_partial_history(self):
        self.open("pending")
        self.db.commit()
        for path in ("assessment", "outcome", "activity"):
            with self.subTest(path=path):
                self.db.get(MemoryPolicy, 1).mode = "active"
                self.db.commit()
                before = self.memory_row_counts(self.db)
                self.db.commit()
                errors, pids = queue.Queue(), queue.Queue()
                done = threading.Event()

                def writer():
                    try:
                        with self.Session.begin() as db:
                            user = db.get(User, "memory-user")
                            # Even already-attached caller data must roll back on rejection.
                            db.add_all([
                                QuizRecord(openid=user.openid, quiz_type="word_meaning_choice",
                                           question_id=1, correct=False),
                                UserAchievement(openid=user.openid, achievement_id="rejected-award"),
                            ])
                            db.flush()
                            pids.put(db.execute(text("SELECT pg_backend_pid()")).scalar())
                            self.freeze_write(db, user, path)
                        errors.put(AssertionError("writer bypassed committed freeze"))
                    except MemoryDisabled:
                        pass  # Escaping Session.begin rolls back caller-owned data too.
                    except BaseException as exc:
                        errors.put(exc)
                    finally:
                        done.set()

                with self.Session() as freezer:
                    freeze_memory_policy(freezer)  # Exclusive fence held, not committed yet.
                    thread = threading.Thread(target=writer)
                    thread.start()
                    try:
                        self.assert_policy_wait(pids.get(timeout=10), done)
                    finally:
                        freezer.commit()
                        thread.join(15)
                self.assertFalse(thread.is_alive())
                if not errors.empty():
                    raise errors.get()
                self.assertEqual(self.memory_row_counts(self.db), before)
                self.db.commit()

    def test_preloaded_active_policy_cannot_bypass_committed_freeze_any_path(self):
        self.open("pending")
        self.db.commit()
        for path in ("assessment", "outcome", "activity"):
            with self.subTest(path=path):
                self.db.get(MemoryPolicy, 1).mode = "active"
                self.db.commit()
                with self.Session() as stale:
                    cached = stale.get(MemoryPolicy, 1)
                    self.assertEqual(cached.mode, "active")
                    with self.Session.begin() as freezer:
                        # Fresh population also prevents stale freezer identity-map values.
                        freeze_memory_policy(freezer)
                    self.assertEqual(cached.mode, "active")
                    with self.assertRaises(MemoryDisabled):
                        self.freeze_write(stale, stale.get(User, "memory-user"), path)
                    self.assertEqual(cached.mode, "frozen")
                    stale.rollback()
                self.db.expire_all()
                self.assertEqual(self.db.query(MemoryState).count(), 0)
                self.assertEqual(self.db.query(MemoryAssessment).count(), 1)
                self.assertEqual(self.db.query(MemoryEvent).count(), 0)
                self.assertEqual(self.db.query(MemoryActivityReceipt).count(), 0)
                self.db.commit()

    def test_absent_policy_denies_all_paths_and_concurrent_first_freezes(self):
        self.open("pending")
        self.db.commit()
        for rollback in (False, True):
            with self.subTest(first_freeze_rollback=rollback):
                self.db.query(MemoryPolicy).delete()
                self.db.commit()
                for path in ("assessment", "outcome", "activity"):
                    with self.Session() as db:
                        with self.assertRaises(MemoryDisabled):
                            self.freeze_write(db, db.get(User, "memory-user"), path)
                        db.rollback()
                done, pids, errors = threading.Event(), queue.Queue(), queue.Queue()

                def second_freeze():
                    try:
                        with self.Session.begin() as db:
                            pids.put(db.execute(text("SELECT pg_backend_pid()")).scalar())
                            freeze_memory_policy(db)
                    except BaseException as exc:
                        errors.put(exc)
                    finally:
                        done.set()

                with self.Session() as first:
                    freeze_memory_policy(first)
                    thread = threading.Thread(target=second_freeze)
                    thread.start()
                    try:
                        self.assert_policy_wait(pids.get(timeout=10), done)
                    finally:
                        first.rollback() if rollback else first.commit()
                        thread.join(15)
                self.assertFalse(thread.is_alive())
                if not errors.empty():
                    raise errors.get()
                self.db.expire_all()
                self.assertEqual(self.db.get(MemoryPolicy, 1).mode, "frozen")
                self.assertEqual(self.db.query(MemoryPolicy).count(), 1)
                self.assertEqual(self.db.query(MemoryAssessment).count(), 1)
                self.assertEqual(self.db.query(MemoryState).count(), 0)
                self.db.commit()

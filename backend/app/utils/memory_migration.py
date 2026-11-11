"""Explicit, restart-safe legacy mapping. No startup invocation and no commits here."""
import hashlib
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone

from sqlalchemy import inspect
from sqlalchemy.orm import Session

from app.models.memory import MemoryMigration, MemoryState
from app.models.phrase import Phrase
from app.models.quiz import QuizRecord
from app.models.user import User, UserProgress
from app.models.word import Word
from app.utils.achievements import lock_achievement_user
from app.utils.activity import SHANGHAI_TZ, _as_utc_datetime, _shanghai_date, utc_iso
from app.utils.memory import POLICY_VERSION, _state
from app.utils.publication import public_filters
from sqlalchemy import and_

MIGRATION_VERSION = "legacy-memory-v1"
# Frozen legacy type vocabulary, matching quiz._quiz_type_to_item_info at migration v1.
LEGACY_QUIZ_TYPES = {
    **dict.fromkeys(("phrase_meaning_choice", "phrase_fill_input", "phrase_listening_choice",
                     "meaning_to_phrase_choice", "phrase_reorder"), "phrase"),
    **dict.fromkeys(("word_meaning_choice", "word_phonetic_choice", "meaning_to_word_choice",
                     "word_context_choice"), "word"),
}


def fallback_due(openid: str, item_type: str, item_id: int, checkpoint_on: date) -> date:
    key = f"{MIGRATION_VERSION}:{openid}:{item_type}:{item_id}".encode()
    days = int.from_bytes(hashlib.sha256(key).digest()[:8], "big") % 7 + 1
    return checkpoint_on + timedelta(days=days)


def migration_checkpoint(db: Session, day: date) -> MemoryMigration:
    """Caller persists this in a separate transaction BEFORE any per-user seed commits."""
    row = db.get(MemoryMigration, MIGRATION_VERSION)
    if row is None:
        row = MemoryMigration(version=MIGRATION_VERSION, checkpoint_on=day, completed=False)
        db.add(row)
        db.flush()
    return row


def _valid_item(db: Session, kind: str, item_id: int):
    return db.get(Word if kind == "word" else Phrase, item_id)


def _plan_user(db: Session, user: User, checkpoint_on: date, now: datetime):
    grouped = defaultdict(list)
    counts = defaultdict(int)
    rows = db.query(UserProgress).filter_by(openid=user.openid).order_by(UserProgress.id).all()
    counts["legacy_progress_rows"] = len(rows)
    for row in rows:
        if (row.word_id is None) == (row.phrase_id is None):
            counts["invalid_progress_references"] += 1
            continue
        kind, item_id = ("word", row.word_id) if row.word_id is not None else ("phrase", row.phrase_id)
        if _valid_item(db, kind, item_id) is None:
            counts["missing_progress_references"] += 1
            continue
        grouped[(kind, item_id)].append(row)
    # Latest per question type first; only then merge typed items. Never revive resolved wrongs.
    latest = {}
    for row in db.query(QuizRecord).filter_by(openid=user.openid).order_by(
        QuizRecord.answered_at.desc(), QuizRecord.id.desc(),
    ).all():
        latest.setdefault((row.question_id, row.quiz_type), row)
    wrong = defaultdict(list)
    for (item_id, quiz_type), row in latest.items():
        if row.correct:
            continue
        kind = LEGACY_QUIZ_TYPES.get(quiz_type)
        if kind is None or _valid_item(db, kind, item_id) is None:
            counts["invalid_active_quiz_references"] += 1
            continue
        wrong[(kind, item_id)].append(row.id)
    counts["active_wrong_items"] = len(wrong)
    plans = []
    for kind, item_id in sorted(set(grouped) | set(wrong)):
        sources = grouped[(kind, item_id)]
        mastered = any((row.mastery or 0) >= 4 for row in sources)
        counts["eligible_distinct_mastered"] += int(mastered)
        counts["duplicate_progress_rows"] += max(0, len(sources) - 1)
        counts["conflicting_progress_items"] += int(len({row.mastery for row in sources}) > 1)
        counts["legacy_mastered_rows"] += sum((row.mastery or 0) >= 4 for row in sources)
        counts["null_schedule_rows"] += sum(row.next_review is None for row in sources)
        scheduled = [row for row in sources if row.next_review is not None]
        # A genuine last_review outranks missing; stable ID breaks all remaining ties.
        representative = max(scheduled, key=lambda row: (
            row.last_review is not None,
            _as_utc_datetime(row.last_review) if row.last_review else datetime.min.replace(tzinfo=timezone.utc),
            row.id,
        )) if scheduled else None
        due = (_shanghai_date(representative.next_review) if representative
               else fallback_due(user.openid, kind, item_id, checkpoint_on))
        counts["fallback_items"] += int(representative is None)
        counts["quiz_only_wrong_items"] += int(not sources)
        if representative:
            local = _as_utc_datetime(representative.next_review).astimezone(SHANGHAI_TZ)
            counts["inclusive_midnight_boundary_items"] += int(local.time().isoformat() == "00:00:00")
            counts["retained_nonnull_due_items"] += 1
            counts["retained_overdue_items"] += int(due < checkpoint_on)
        model = Word if kind == "word" else Phrase
        visible = db.query(model.id).filter(
            model.id == item_id, model.content.has(and_(*public_filters(now))),
        ).first() is not None
        counts["hidden_items"] += int(not visible)
        counts["eligible_public_distinct_mastered"] += int(visible and mastered)
        plans.append(dict(
            kind=kind, item_id=item_id, step=4 if mastered else 0, due=due,
            legacy_pending=(kind, item_id) in wrong,
            audit={
                "progress": [{"id": row.id, "mastery": row.mastery,
                              "next_review": utc_iso(row.next_review),
                              "last_review": utc_iso(row.last_review)} for row in sources],
                "schedule_progress_id": representative.id if representative else None,
                "active_wrong_record_ids": sorted(wrong[(kind, item_id)]),
            },
        ))
    counts["distinct_seed_candidates"] = len(plans)
    counts["mastered_duplicate_row_inflation"] = (
        counts["legacy_mastered_rows"] - counts["eligible_distinct_mastered"]
    )
    return plans, dict(counts)


def migrate_memory_user(db: Session, user: User, checkpoint_on: date,
                        now: datetime, *, apply: bool = False) -> dict:
    if apply:
        with db.no_autoflush:
            lock_achievement_user(user, db)
        checkpoint = db.get(MemoryMigration, MIGRATION_VERSION)
        if checkpoint is None or checkpoint.checkpoint_on != checkpoint_on:
            raise ValueError("persist migration checkpoint before applying")
    plans, report = _plan_user(db, user, checkpoint_on, now)
    has_states = apply or inspect(db.connection()).has_table(MemoryState.__tablename__)
    report.update(seeded=0, would_seed=0, skipped_existing=0, mastered_losses=0,
                  preserved_distinct_mastered=0, superseded_mastered=0)
    for plan in plans:
        state = _state(db, user.openid, plan["kind"], plan["item_id"]) if has_states else None
        if state:
            report["skipped_existing"] += 1
            report["preserved_distinct_mastered"] += int(plan["step"] == 4 and state.step == 4)
            if plan["step"] == 4 and state.step != 4:
                if state.version > 1 or state.origin == "activity":
                    report["superseded_mastered"] += 1
                else:
                    report["mastered_losses"] += 1
            continue
        report["would_seed"] += 1
        if apply:
            report["preserved_distinct_mastered"] += int(plan["step"] == 4)
            db.add(MemoryState(
                openid=user.openid, item_type=plan["kind"], item_id=plan["item_id"],
                word_id=plan["item_id"] if plan["kind"] == "word" else None,
                phrase_id=plan["item_id"] if plan["kind"] == "phrase" else None,
                step=plan["step"], due_on=plan["due"], pending_error=False,
                legacy_pending=plan["legacy_pending"],
                # Historical acquisition is NOT a new encounter on migration day.
                acquired_on=checkpoint_on - timedelta(days=1), acquired_at=_as_utc_datetime(now),
                version=1, last_failure_version=0, policy_version=POLICY_VERSION,
                origin="legacy_mastered" if plan["step"] == 4 else "legacy_progress",
                migration_version=MIGRATION_VERSION, legacy_audit=plan["audit"],
            ))
            report["seeded"] += 1
    if apply:
        db.flush()
    return report


def memory_migration_report(db: Session, checkpoint_on: date, now: datetime) -> dict:
    report = defaultdict(int)
    for user in db.query(User).order_by(User.openid):
        report["users"] += 1
        for key, value in migrate_memory_user(db, user, checkpoint_on, now).items():
            report[key] += value
    return {"version": MIGRATION_VERSION, "checkpoint_on": checkpoint_on.isoformat(), **report}


def finish_memory_migration(db: Session, now: datetime) -> dict:
    checkpoint = db.query(MemoryMigration).filter_by(version=MIGRATION_VERSION).with_for_update().one()
    report = memory_migration_report(db, checkpoint.checkpoint_on, now)
    if report.get("mastered_losses", 0) or report.get("would_seed", 0):
        raise ValueError("memory migration reconciliation failed; activation blocked")
    checkpoint.completed = True
    checkpoint.report = report
    db.flush()
    return report

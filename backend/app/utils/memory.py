"""Unified ladder and transactional receipts. Callers own commit and history writes."""
from __future__ import annotations
import hashlib
import json
from dataclasses import asdict, dataclass, replace
from datetime import date, datetime, timedelta
from typing import Literal, Mapping, Sequence

from sqlalchemy import and_, func, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.orm import Session

from app.models.memory import (
    MemoryActivityReceipt, MemoryAssessment, MemoryEvent, MemoryPolicy, MemoryState,
)
from app.models.phrase import Phrase
from app.models.user import User
from app.models.word import Word
from app.utils.achievements import lock_achievement_user
from app.utils.activity import _as_utc_datetime, _shanghai_date
from app.utils.publication import public_filters

ItemType = Literal["word", "phrase"]
Source = Literal["learn", "quiz", "review"]
POLICY_VERSION = "ladder-v1"
INTERVALS = (1, 3, 7, 15, 30)
LOAD_BALANCE_WINDOWS: tuple[tuple[int, int], ...] = (
    (1, 1),    # step 0: base 1d (overflow to +2 only on failure when tomorrow >= threshold)
    (2, 4),    # step 1: base 3d
    (5, 9),    # step 2: base 7d
    (12, 18),  # step 3: base 15d
    (25, 35),  # step 4: base 30d
)
FAILURE_TOMORROW_OVERFLOW_THRESHOLD = 20


def choose_balanced_due_on(
    today: date,
    step: int,
    due_counts: Mapping[date, int] | None = None,
    *,
    allow_step0_overflow: bool = False,
) -> date:
    """Pick the least-loaded due date in the step's window, preferring the base interval on ties."""
    if due_counts is None:
        return today + timedelta(days=INTERVALS[step])
    if step == 0:
        tomorrow = today + timedelta(days=1)
        if allow_step0_overflow and due_counts.get(tomorrow, 0) >= FAILURE_TOMORROW_OVERFLOW_THRESHOLD:
            day2 = today + timedelta(days=2)
            if due_counts.get(day2, 0) < due_counts.get(tomorrow, 0):
                return day2
        return tomorrow
    low, high = LOAD_BALANCE_WINDOWS[step]
    base = INTERVALS[step]
    candidates = [today + timedelta(days=offset) for offset in range(low, high + 1)]
    return min(
        candidates,
        key=lambda day: (
            due_counts.get(day, 0),
            abs((day - today).days - base),
            0 if (day - today).days >= base else 1,
        ),
    )


def _future_due_counts(
    db: Session,
    openid: str,
    today: date,
    *,
    exclude_state_id: int | None = None,
) -> dict[date, int]:
    """Count active scheduled items per future day within the load-balancing horizon."""
    start_day = today + timedelta(days=1)
    end_day = today + timedelta(days=LOAD_BALANCE_WINDOWS[-1][1])
    with db.no_autoflush:
        query = db.query(MemoryState.due_on, func.count(MemoryState.id)).filter(
            MemoryState.openid == openid,
            MemoryState.review_excluded == False,
            MemoryState.due_on >= start_day,
            MemoryState.due_on <= end_day,
        )
        if exclude_state_id is not None:
            query = query.filter(MemoryState.id != exclude_state_id)
        rows = query.group_by(MemoryState.due_on).all()
    return {due_day: int(count) for due_day, count in rows}


class MemoryConflict(ValueError):
    """Same stable identity was submitted with a different immutable payload."""


class MemoryDisabled(ValueError):
    """No partial activation; frozen mode also forbids new memory writes."""


@dataclass(frozen=True)
class CheckEvidence:
    check_id: str
    correct: bool | None
    revealed: bool = False
    skipped: bool = False


@dataclass(frozen=True)
class StateSnapshot:
    step: int
    due_on: date
    acquired_on: date
    pending_error: bool = False
    legacy_pending: bool = False
    last_failure_on: date | None = None
    last_failure_version: int = 0
    last_promotion_on: date | None = None
    checked_on: date | None = None
    passed_on: date | None = None
    version: int = 1


@dataclass(frozen=True)
class AssessmentSnapshot:
    opened_on: date
    base_version: int
    base_due_on: date | None


@dataclass(frozen=True)
class Reduction:
    state: StateSnapshot
    decision: str
    counted_check: bool
    passed_check: bool


@dataclass(frozen=True)
class MemoryDecision:
    receipt_id: int
    duplicate: bool
    accepted: dict
    current: dict


def reduce_memory(state: StateSnapshot | None, context: AssessmentSnapshot,
                  passed: bool | None, today: date,
                  *, due_counts: Mapping[date, int] | None = None) -> Reduction:
    """Pure acceptance-date reducer; no wall clock, IO, or legacy count multiplier."""
    if context.opened_on > today:
        raise ValueError("assessment is from the future")
    if state is None:
        state = StateSnapshot(0, today + timedelta(days=1), today)
        if passed is False:
            state = replace(state, pending_error=True, last_failure_on=today,
                            last_failure_version=1)
        return Reduction(state, "failed" if passed is False else "acquired", False, False)
    if passed is None:
        return Reduction(state, "unknown_evidence", False, False)
    # The fixed opening snapshot prevents holding early practice across midnight.
    due_check = (
        context.base_due_on is not None and context.base_due_on <= context.opened_on
        and context.opened_on > state.acquired_on
        and (state.last_failure_on is None or context.opened_on > state.last_failure_on)
        and context.base_version >= state.last_failure_version
    )
    # Failure after an earlier same-day pass is still a due check; preserve checked fact.
    if not passed:
        counted = due_check or state.checked_on == today
        updated = replace(
            state, step=0,
            due_on=choose_balanced_due_on(today, 0, due_counts, allow_step0_overflow=True),
            pending_error=True,
            last_failure_on=today, last_failure_version=state.version + 1,
            version=state.version + 1,
            checked_on=today if counted else state.checked_on,
            passed_on=None if state.passed_on == today else state.passed_on,
        )
        return Reduction(updated, "failed", counted, False)
    independent = (
        due_check and state.due_on <= today
        and today > state.acquired_on
        and (state.last_failure_on is None or today > state.last_failure_on)
        and context.base_version == state.version
    )
    if not independent or state.last_promotion_on == today:
        correction = (state.last_failure_on == today
                      or context.base_version < state.last_failure_version)
        return Reduction(state, "correction_only" if correction else "early_practice", False, False)
    step = min(state.step + 1, 4)
    updated = replace(
        state, step=step, due_on=choose_balanced_due_on(today, step, due_counts),
        pending_error=False, legacy_pending=False, last_promotion_on=today,
        checked_on=today, passed_on=today, version=state.version + 1,
    )
    return Reduction(updated, "promoted" if step != state.step else "maintained", True, True)


def _identity(item_type: ItemType, item_id: int) -> None:
    if item_type not in ("word", "phrase") or type(item_id) is not int or item_id <= 0:
        raise ValueError("invalid typed item")


def _activity(activity_id: str, source: Source) -> None:
    if not isinstance(activity_id, str) or not activity_id.strip() or len(activity_id) > 128:
        raise ValueError("activity_id must be stable and 1..128 characters")
    if source not in ("learn", "quiz", "review"):
        raise ValueError("invalid memory source")


def _public_item(db: Session, item_type: ItemType, item_id: int, now: datetime) -> None:
    _identity(item_type, item_id)
    model = Word if item_type == "word" else Phrase
    with db.no_autoflush:
        visible = db.query(model.id).filter(
            model.id == item_id, model.content.has(and_(*public_filters(now))),
        ).first()
    if visible is None:
        raise ValueError("missing or nonpublic memory item")


def _require_active(db: Session) -> None:
    """After the user lock, hold admission until caller commit/rollback (PG FOR SHARE)."""
    with db.no_autoflush:
        if db.get_bind().dialect.name == "sqlite":
            # SQLite ignores FOR SHARE; begin a write transaction before reading admission.
            db.execute(update(MemoryPolicy).where(MemoryPolicy.id == 1).values(
                mode=MemoryPolicy.mode,
            ).execution_options(synchronize_session=False))
        policy = db.query(MemoryPolicy).filter_by(id=1).populate_existing().with_for_update(
            read=True,
        ).one_or_none()
    if policy is None or policy.mode != "active":
        raise MemoryDisabled("unified memory policy is disabled or frozen")


def _state(db: Session, openid: str, item_type: ItemType, item_id: int) -> MemoryState | None:
    return db.query(MemoryState).filter_by(
        openid=openid, item_type=item_type, item_id=item_id,
    ).populate_existing().one_or_none()


def _snapshot(state: MemoryState) -> StateSnapshot:
    return StateSnapshot(**{key: getattr(state, key) for key in StateSnapshot.__dataclass_fields__})


def memory_projection(state: MemoryState) -> dict:
    """Private scalar projection; callers must gate public scopes before exposing it."""
    excluded = bool(getattr(state, "review_excluded", False))
    return {
        **{key: value.isoformat() if isinstance(value, date) else value
           for key, value in asdict(_snapshot(state)).items()},
        "item_type": state.item_type, "item_id": state.item_id,
        "phase": "mastered" if (state.step == 4 or excluded) else "consolidating",
        "interval_days": INTERVALS[state.step], "policy_version": state.policy_version,
        "review_excluded": excluded,
    }


def _fingerprint(payload: object) -> str:
    return hashlib.sha256(json.dumps(
        payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False,
        allow_nan=False,
    ).encode()).hexdigest()


def open_memory_assessment(db: Session, user: User, activity_id: str, source: Source,
                           items: Mapping[tuple[ItemType, int], Sequence[str]],
                           now: datetime) -> list[MemoryAssessment]:
    """Server adapters fix actual checks BEFORE answers. Never trust a client check list.

    Reopening the same activity must use exactly the original item/check set, including
    on subsequent dates. No dynamic fallback may remove a check after issuance.
    """
    _activity(activity_id, source)
    if not items:
        raise ValueError("assessment requires items")
    normalized = {}
    for (kind, item_id), checks in items.items():
        _public_item(db, kind, item_id, now)
        if (not checks or any(not isinstance(c, str) or not c or len(c) > 128 for c in checks)
                or len(set(checks)) != len(checks)):
            raise ValueError("required checks must be nonempty unique identifiers")
        normalized[(kind, item_id)] = sorted(checks)
    with db.no_autoflush:
        lock_achievement_user(user, db)
    _require_active(db)
    existing = db.query(MemoryAssessment).filter_by(
        openid=user.openid, activity_id=activity_id,
    ).all()
    if existing:
        if ({(x.item_type, x.item_id): x.required_checks for x in existing} != normalized
                or any(x.source != source for x in existing)):
            raise MemoryConflict("assessment identity/check set conflict")
        return existing
    result = []
    for (kind, item_id), checks in normalized.items():
        state = _state(db, user.openid, kind, item_id)
        context = MemoryAssessment(
            openid=user.openid, activity_id=activity_id, source=source,
            item_type=kind, item_id=item_id, required_checks=checks,
            opened_at=_as_utc_datetime(now), opened_on=_shanghai_date(now),
            base_version=state.version if state else 0,
            base_due_on=state.due_on if state else None,
        )
        db.add(context)
        result.append(context)
    db.flush()
    return result


def _normalize_evidence(evidence: Sequence[CheckEvidence], required: list[str]) -> tuple[list[dict], bool | None]:
    if not evidence:
        raise ValueError("evidence required")
    normalized = []
    for check in evidence:
        if (not isinstance(check, CheckEvidence) or check.check_id not in required
                or (check.correct is not None and type(check.correct) is not bool)
                or any(type(v) is not bool for v in (check.revealed, check.skipped))):
            raise ValueError("invalid first-response evidence")
        normalized.append(asdict(check))
    ids = [c["check_id"] for c in normalized]
    if len(set(ids)) != len(ids):
        raise ValueError("duplicate check evidence")
    failed = any(c["correct"] is False or c["revealed"] or c["skipped"] for c in normalized)
    if not failed and set(ids) != set(required):
        raise ValueError("incomplete positive evidence")
    passed = False if failed else (None if any(c["correct"] is None for c in normalized) else True)
    return sorted(normalized, key=lambda c: c["check_id"]), passed


def apply_memory_outcome(db: Session, user: User, activity_id: str,
                         item_type: ItemType, item_id: int,
                         evidence: Sequence[CheckEvidence], now: datetime) -> MemoryDecision:
    """Seal one outcome. No commit; attached histories/awards belong to this transaction.

    Evidence is graded/normalized by the trusted adapter (self recall is an assertion).
    Final adapters reference an early failure's receipt; they cannot replace its payload.
    """
    _public_item(db, item_type, item_id, now)
    with db.no_autoflush:
        lock_achievement_user(user, db)
    context = db.query(MemoryAssessment).filter_by(
        openid=user.openid, activity_id=activity_id, item_type=item_type, item_id=item_id,
    ).one_or_none()
    if context is None:
        raise ValueError("server assessment context required")
    normalized, passed = _normalize_evidence(evidence, context.required_checks)
    fingerprint = _fingerprint(normalized)
    state = _state(db, user.openid, item_type, item_id)
    receipt = db.query(MemoryEvent).filter_by(assessment_id=context.id).one_or_none()
    if receipt:
        if receipt.fingerprint != fingerprint:
            raise MemoryConflict("immutable memory receipt payload conflict")
        return MemoryDecision(receipt.id, True, receipt.result, memory_projection(state))
    _require_active(db)
    today = _shanghai_date(now)
    due_counts = _future_due_counts(db, user.openid, today, exclude_state_id=state.id if state else None)
    reduction = reduce_memory(
        _snapshot(state) if state else None,
        AssessmentSnapshot(context.opened_on, context.base_version, context.base_due_on),
        passed, today, due_counts=due_counts,
    )
    if context.source != "review" and reduction.passed_check:
        # Quiz/Learn can provide practice evidence, but only a due Review pass advances.
        reduction = Reduction(_snapshot(state), "early_practice", False, False)
    if state is None:
        state = MemoryState(
            openid=user.openid, item_type=item_type, item_id=item_id,
            word_id=item_id if item_type == "word" else None,
            phrase_id=item_id if item_type == "phrase" else None,
            acquired_at=_as_utc_datetime(now), policy_version=POLICY_VERSION, origin="activity",
        )
        db.add(state)
    for key, value in asdict(reduction.state).items():
        setattr(state, key, value)
    if reduction.counted_check:
        state.checked_at = _as_utc_datetime(now)
    accepted = {
        "decision": reduction.decision, "counted_check": reduction.counted_check,
        "passed_check": reduction.passed_check, "accepted_on": _shanghai_date(now).isoformat(),
        "state": memory_projection(state),
    }
    receipt = MemoryEvent(
        assessment_id=context.id, openid=user.openid, activity_id=activity_id,
        item_type=item_type, item_id=item_id, source=context.source,
        fingerprint=fingerprint, evidence=normalized, accepted_at=_as_utc_datetime(now),
        accepted_on=_shanghai_date(now), result=accepted,
    )
    db.add(receipt)
    db.flush()
    return MemoryDecision(receipt.id, False, accepted, memory_projection(state))


def reference_memory_receipt(db: Session, user: User, activity_id: str,
                             item_type: ItemType, item_id: int, now: datetime) -> MemoryDecision:
    """Reference sealed early failure during finalization without resubmitting evidence."""
    _public_item(db, item_type, item_id, now)
    receipt = db.query(MemoryEvent).filter_by(
        openid=user.openid, activity_id=activity_id, item_type=item_type, item_id=item_id,
    ).one()
    state = _state(db, user.openid, item_type, item_id)
    return MemoryDecision(receipt.id, True, receipt.result, memory_projection(state))


def apply_known_mastery(db: Session, user: User, activity_id: str,
                        item_type: ItemType, item_id: int, now: datetime) -> MemoryDecision:
    """Seal an explicit 'already mastered' skip during Learn, excluding from future reviews."""
    _public_item(db, item_type, item_id, now)
    with db.no_autoflush:
        lock_achievement_user(user, db)
    context = db.query(MemoryAssessment).filter_by(
        openid=user.openid, activity_id=activity_id, item_type=item_type, item_id=item_id,
    ).one_or_none()
    if context is None:
        raise ValueError("server assessment context required")
    if context.source != "learn":
        raise ValueError("known skip is only allowed in learn sessions")
    evidence = [{"check_id": "__known__", "known": True}]
    fingerprint = _fingerprint(evidence)
    state = _state(db, user.openid, item_type, item_id)
    receipt = db.query(MemoryEvent).filter_by(assessment_id=context.id).one_or_none()
    if receipt:
        if receipt.fingerprint != fingerprint:
            raise MemoryConflict("immutable memory receipt payload conflict")
        return MemoryDecision(receipt.id, True, receipt.result, memory_projection(state))
    _require_active(db)
    today = _shanghai_date(now)
    due_on = today + timedelta(days=INTERVALS[4])
    if state is None:
        state = MemoryState(
            openid=user.openid, item_type=item_type, item_id=item_id,
            word_id=item_id if item_type == "word" else None,
            phrase_id=item_id if item_type == "phrase" else None,
            step=4, due_on=due_on, review_excluded=True,
            pending_error=False, legacy_pending=False,
            acquired_on=today, acquired_at=_as_utc_datetime(now),
            version=1, policy_version=POLICY_VERSION, origin="known_skip",
        )
        db.add(state)
    else:
        state.step = 4
        state.due_on = due_on
        state.review_excluded = True
        state.pending_error = False
        state.legacy_pending = False
        state.version += 1
    db.flush()
    accepted = {
        "decision": "known_mastered", "counted_check": False,
        "passed_check": False, "accepted_on": today.isoformat(),
        "state": memory_projection(state),
    }
    receipt = MemoryEvent(
        assessment_id=context.id, openid=user.openid, activity_id=activity_id,
        item_type=item_type, item_id=item_id, source=context.source,
        fingerprint=fingerprint, evidence=evidence, accepted_at=_as_utc_datetime(now),
        accepted_on=today, result=accepted,
    )
    db.add(receipt)
    db.flush()
    return MemoryDecision(receipt.id, False, accepted, memory_projection(state))


def apply_review_skip_mastery(db: Session, user: User, activity_id: str,
                              item_type: ItemType, item_id: int, now: datetime) -> MemoryDecision:
    """Seal an explicit 'mastered · 30d' skip during Review, scheduling in the 25..35d window."""
    _public_item(db, item_type, item_id, now)
    with db.no_autoflush:
        lock_achievement_user(user, db)
    context = db.query(MemoryAssessment).filter_by(
        openid=user.openid, activity_id=activity_id, item_type=item_type, item_id=item_id,
    ).one_or_none()
    if context is None:
        raise ValueError("server assessment context required")
    if context.source != "review":
        raise ValueError("mastered_30d skip is only allowed in review sessions")
    evidence = [{"check_id": "__review_mastered_30d__", "mastered_30d": True}]
    fingerprint = _fingerprint(evidence)
    state = _state(db, user.openid, item_type, item_id)
    receipt = db.query(MemoryEvent).filter_by(assessment_id=context.id).one_or_none()
    if receipt:
        if receipt.fingerprint != fingerprint:
            raise MemoryConflict("immutable memory receipt payload conflict")
        return MemoryDecision(receipt.id, True, receipt.result, memory_projection(state))
    _require_active(db)
    today = _shanghai_date(now)
    now_utc = _as_utc_datetime(now)
    due_counts = _future_due_counts(db, user.openid, today, exclude_state_id=state.id if state else None)
    due_on = choose_balanced_due_on(today, 4, due_counts)
    if state is None:
        state = MemoryState(
            openid=user.openid, item_type=item_type, item_id=item_id,
            word_id=item_id if item_type == "word" else None,
            phrase_id=item_id if item_type == "phrase" else None,
            step=4, due_on=due_on, review_excluded=False,
            pending_error=False, legacy_pending=False,
            acquired_on=today, acquired_at=now_utc,
            last_promotion_on=today, checked_on=today, passed_on=today, checked_at=now_utc,
            version=1, policy_version=POLICY_VERSION, origin="activity",
        )
        db.add(state)
    else:
        state.step = 4
        state.due_on = due_on
        state.review_excluded = False
        state.pending_error = False
        state.legacy_pending = False
        state.last_promotion_on = today
        state.checked_on = today
        state.passed_on = today
        state.checked_at = now_utc
        state.version += 1
    db.flush()
    accepted = {
        "decision": "review_mastered_skip", "counted_check": True,
        "passed_check": True, "accepted_on": today.isoformat(),
        "state": memory_projection(state),
    }
    receipt = MemoryEvent(
        assessment_id=context.id, openid=user.openid, activity_id=activity_id,
        item_type=item_type, item_id=item_id, source=context.source,
        fingerprint=fingerprint, evidence=evidence, accepted_at=now_utc,
        accepted_on=today, result=accepted,
    )
    db.add(receipt)
    db.flush()
    return MemoryDecision(receipt.id, False, accepted, memory_projection(state))


def mark_review_mastered_30d(db: Session, user: User, item_type: ItemType, item_id: int, now: datetime) -> dict:
    """No-envelope compatibility helper: schedule an item at step 4 in the 25..35d window."""
    _public_item(db, item_type, item_id, now)
    with db.no_autoflush:
        lock_achievement_user(user, db)
    _require_active(db)
    state = _state(db, user.openid, item_type, item_id)
    today = _shanghai_date(now)
    now_utc = _as_utc_datetime(now)
    due_counts = _future_due_counts(db, user.openid, today, exclude_state_id=state.id if state else None)
    due_on = choose_balanced_due_on(today, 4, due_counts)
    if state is None:
        state = MemoryState(
            openid=user.openid, item_type=item_type, item_id=item_id,
            word_id=item_id if item_type == "word" else None,
            phrase_id=item_id if item_type == "phrase" else None,
            step=4, due_on=due_on, review_excluded=False,
            pending_error=False, legacy_pending=False,
            acquired_on=today, acquired_at=now_utc,
            last_promotion_on=today, checked_on=today, passed_on=today, checked_at=now_utc,
            version=1, policy_version=POLICY_VERSION, origin="activity",
        )
        db.add(state)
    else:
        state.step = 4
        state.due_on = due_on
        state.review_excluded = False
        state.pending_error = False
        state.legacy_pending = False
        state.last_promotion_on = today
        state.checked_on = today
        state.passed_on = today
        state.checked_at = now_utc
        state.version += 1
    db.flush()
    return memory_projection(state)


def mark_memory_review_excluded(db: Session, user: User, item_type: ItemType, item_id: int, now: datetime) -> dict:
    """Mark an existing or new MemoryState as mastered and excluded from review."""
    _public_item(db, item_type, item_id, now)
    with db.no_autoflush:
        lock_achievement_user(user, db)
    _require_active(db)
    state = _state(db, user.openid, item_type, item_id)
    today = _shanghai_date(now)
    due_on = today + timedelta(days=INTERVALS[4])
    if state is None:
        state = MemoryState(
            openid=user.openid, item_type=item_type, item_id=item_id,
            word_id=item_id if item_type == "word" else None,
            phrase_id=item_id if item_type == "phrase" else None,
            step=4, due_on=due_on, review_excluded=True,
            pending_error=False, legacy_pending=False,
            acquired_on=today, acquired_at=_as_utc_datetime(now),
            version=1, policy_version=POLICY_VERSION, origin="known_skip",
        )
        db.add(state)
    else:
        state.step = 4
        state.due_on = due_on
        state.review_excluded = True
        state.pending_error = False
        state.legacy_pending = False
        state.version += 1
    db.flush()
    return memory_projection(state)


def restore_memory_review(db: Session, user: User, item_type: ItemType, item_id: int, now: datetime) -> dict:
    """Restore an excluded MemoryState back into the review schedule (due tomorrow)."""
    _public_item(db, item_type, item_id, now)
    with db.no_autoflush:
        lock_achievement_user(user, db)
    _require_active(db)
    state = _state(db, user.openid, item_type, item_id)
    if state is None:
        raise ValueError("未找到该词条的记忆记录")
    today = _shanghai_date(now)
    state.review_excluded = False
    state.step = 0
    state.due_on = today + timedelta(days=1)
    state.pending_error = False
    state.legacy_pending = False
    state.version += 1
    db.flush()
    return memory_projection(state)


def claim_memory_activity(db: Session, user: User, activity_id: str, source: Source,
                          part: str, payload: dict, now: datetime) -> bool:
    """True permits one attached history write; False means original part already saved.

    Payload must contain the immutable per-item receipt IDs. Caller validates completeness
    and source-specific report data before claiming. Claim + history + awards commit once.
    """
    _activity(activity_id, source)
    if not part or len(part) > 32:
        raise ValueError("invalid activity receipt part")
    with db.no_autoflush:
        lock_achievement_user(user, db)
    fingerprint = _fingerprint(payload)
    old = db.query(MemoryActivityReceipt).filter_by(
        openid=user.openid, activity_id=activity_id, source=source, part=part,
    ).one_or_none()
    if old:
        if old.fingerprint != fingerprint:
            raise MemoryConflict("immutable activity receipt payload conflict")
        return False
    _require_active(db)
    db.add(MemoryActivityReceipt(
        openid=user.openid, activity_id=activity_id, source=source, part=part,
        fingerprint=fingerprint, accepted_at=_as_utc_datetime(now),
    ))
    db.flush()
    return True


def freeze_memory_policy(db: Session) -> None:
    """Flush a freeze; ONLY caller commit establishes the drained rollback boundary.

    Use a dedicated transaction: never acquire user locks after taking this fence.
    PostgreSQL waits for every admitted writer to commit/rollback before locking the
    policy exclusively. Keep all data/receipts; never resume the old scheduler.
    """
    insert = pg_insert if db.get_bind().dialect.name == "postgresql" else sqlite_insert
    with db.no_autoflush:
        # An absent policy admits nobody. Concurrent first freezes must still succeed.
        db.execute(insert(MemoryPolicy).values(id=1, mode="frozen").on_conflict_do_nothing(
            index_elements=["id"],
        ))
        policy = db.query(MemoryPolicy).filter_by(id=1).populate_existing().with_for_update().one()
    policy.mode = "frozen"
    db.flush()

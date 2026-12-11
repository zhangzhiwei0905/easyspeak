"""Public course-memory read model; never derives phase from deadlines or history.

Disabled installations keep their legacy readers. Admin learning metrics deliberately
use this same PUBLIC scope, not unpublished editorial inventory.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone

from sqlalchemy import and_, func
from sqlalchemy.orm import Session

from app.models.daily import DailyContent
from app.models.memory import MemoryPolicy, MemoryState
from app.models.phrase import Phrase
from app.models.user import UserProgress
from app.models.word import Word
from app.utils.activity import _shanghai_date
from app.utils.publication import public_filters


def memory_enabled(db: Session) -> bool:
    policy = db.query(MemoryPolicy).filter_by(id=1).first()
    return bool(policy and policy.mode != "disabled")


@dataclass
class PublicMemoryItem:
    state: MemoryState
    target: Word | Phrase
    data: dict


@dataclass
class PublicMemory:
    items: list[PublicMemoryItem]
    counts: dict[str, int]

    @property
    def average_step(self) -> float | None:
        return round(sum(item.state.step for item in self.items) / len(self.items), 1) if self.items else None

    def select(self, queue_filter: str = "due") -> list[PublicMemoryItem]:
        if queue_filter == "all":
            return self.items
        if queue_filter in ("mastered", "consolidating"):
            return [item for item in self.items if item.data["phase"] == queue_filter]
        return [item for item in self.items if item.data[queue_filter]]


QUEUE_FILTERS = {"due", "overdue", "pending_error", "legacy_pending", "correction_today",
                 "mastered", "consolidating", "review_excluded", "all"}


def public_memory(db: Session, openid: str, now: datetime | None = None) -> PublicMemory:
    """One row per visible typed course item; dictionary entries are never inventory.

    Dates use Shanghai; visibility uses the publication helper's separate 09:00 gate.
    Imports are local to avoid the reducer/achievement evaluator dependency cycle.
    """
    from app.utils.memory import memory_projection

    now = now or datetime.now(timezone.utc)
    today = _shanghai_date(now)
    items = []
    course_count = 0
    for item_type, model in (("word", Word), ("phrase", Phrase)):
        visible = model.content.has(and_(*public_filters(now)))
        course_count += db.query(model).filter(visible).count()
        progress_column = UserProgress.word_id if item_type == "word" else UserProgress.phrase_id
        formal_membership = db.query(UserProgress.id).filter(
            UserProgress.openid == openid,
            progress_column == MemoryState.item_id,
        ).exists()
        active_formal_progress = db.query(UserProgress.id).filter(
            UserProgress.openid == openid,
            progress_column == MemoryState.item_id,
            UserProgress.review_excluded == False,
        ).exists()
        rows = db.query(MemoryState, model, active_formal_progress).join(model, MemoryState.item_id == model.id).filter(
            MemoryState.openid == openid, MemoryState.item_type == item_type, visible,
            formal_membership,
        ).all()
        for state, target, has_active_progress in rows:
            data = memory_projection(state)
            excluded = bool(getattr(state, "review_excluded", False)) or not bool(has_active_progress)
            if excluded:
                data.update(
                    phase="mastered",
                    due=False,
                    overdue=False,
                    pending_error=False,
                    legacy_pending=False,
                    correction_today=False,
                    checked_today=state.checked_on == today,
                    passed_today=state.passed_on == today,
                    review_excluded=True,
                    text=target.word if item_type == "word" else target.phrase,
                    meaning=target.meaning,
                )
            else:
                data.update(
                    due=state.due_on <= today, overdue=state.due_on < today,
                    correction_today=state.pending_error and state.last_failure_on == today,
                    checked_today=state.checked_on == today, passed_today=state.passed_on == today,
                    review_excluded=False,
                    text=target.word if item_type == "word" else target.phrase,
                    meaning=target.meaning,
                )
            items.append(PublicMemoryItem(state, target, data))
    items.sort(key=lambda item: (item.state.due_on, item.state.item_type, item.state.item_id))
    counts = {key: sum(bool(item.data[key]) for item in items) for key in (
        "due", "overdue", "pending_error", "legacy_pending", "correction_today",
        "checked_today", "passed_today", "review_excluded",
    )}
    counts.update(total=len(items), unlearned=course_count - len(items))
    for phase in ("mastered", "consolidating"):
        counts[phase] = sum(item.data["phase"] == phase for item in items)
    for item_type in ("word", "phrase"):
        counts[f"mastered_{item_type}s"] = sum(
            item.data["phase"] == "mastered" and item.state.item_type == item_type for item in items
        )
    return PublicMemory(items, counts)


def public_memory_summaries(
    db: Session,
    openids: list[str] | None = None,
    now: datetime | None = None,
) -> dict[str, tuple[int, float | None]]:
    """Aggregate public (learned_items, avg_mastery) per openid in O(1) queries."""
    if openids is not None and len(openids) == 0:
        return {}

    now = now or datetime.now(timezone.utc)
    totals: dict[str, int] = {}
    step_sums: dict[str, int] = {}
    for item_type, model in (("word", Word), ("phrase", Phrase)):
        progress_column = UserProgress.word_id if item_type == "word" else UserProgress.phrase_id
        formal_membership = db.query(UserProgress.id).filter(
            UserProgress.openid == MemoryState.openid,
            progress_column == MemoryState.item_id,
        ).exists()
        query = (
            db.query(
                MemoryState.openid,
                func.count(MemoryState.id),
                func.coalesce(func.sum(MemoryState.step), 0),
            )
            .join(model, MemoryState.item_id == model.id)
            .join(DailyContent, model.content_id == DailyContent.id)
            .filter(
                MemoryState.item_type == item_type,
                *public_filters(now),
                formal_membership,
            )
        )
        if openids is not None:
            query = query.filter(MemoryState.openid.in_(openids))
        for oid, count_val, step_sum in query.group_by(MemoryState.openid).all():
            totals[oid] = totals.get(oid, 0) + int(count_val)
            step_sums[oid] = step_sums.get(oid, 0) + int(step_sum or 0)

    return {
        oid: (total, round(step_sums[oid] / total, 1))
        for oid, total in totals.items()
        if total > 0
    }

"""Public course-memory read model; never derives phase from deadlines or history.

Disabled installations keep their legacy readers. Admin learning metrics deliberately
use this same PUBLIC scope, not unpublished editorial inventory.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone

from sqlalchemy import and_
from sqlalchemy.orm import Session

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
                 "mastered", "consolidating", "all"}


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
        rows = db.query(MemoryState, model).join(model, MemoryState.item_id == model.id).filter(
            MemoryState.openid == openid, MemoryState.item_type == item_type, visible,
            formal_membership,
        ).all()
        for state, target in rows:
            data = memory_projection(state)
            data.update(
                due=state.due_on <= today, overdue=state.due_on < today,
                correction_today=state.pending_error and state.last_failure_on == today,
                checked_today=state.checked_on == today, passed_today=state.passed_on == today,
                text=target.word if item_type == "word" else target.phrase,
                meaning=target.meaning,
            )
            items.append(PublicMemoryItem(state, target, data))
    items.sort(key=lambda item: (item.state.due_on, item.state.item_type, item.state.item_id))
    counts = {key: sum(bool(item.data[key]) for item in items) for key in (
        "due", "overdue", "pending_error", "legacy_pending", "correction_today", "checked_today", "passed_today",
    )}
    counts.update(total=len(items), unlearned=course_count - len(items))
    for phase in ("mastered", "consolidating"):
        counts[phase] = sum(item.data["phase"] == phase for item in items)
    for item_type in ("word", "phrase"):
        counts[f"mastered_{item_type}s"] = sum(
            item.data["phase"] == "mastered" and item.state.item_type == item_type for item in items
        )
    return PublicMemory(items, counts)

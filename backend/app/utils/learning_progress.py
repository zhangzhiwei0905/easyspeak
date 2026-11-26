"""Formal course-learning membership and daily lesson completion."""
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.models.daily import DailyContent
from app.models.user import UserProgress


def has_formal_progress(db: Session, openid: str, item_type: str, item_id: int) -> bool:
    if item_type not in ("word", "phrase"):
        return False
    item_column = UserProgress.word_id if item_type == "word" else UserProgress.phrase_id
    return db.query(UserProgress.id).filter(
        UserProgress.openid == openid,
        item_column == item_id,
    ).first() is not None


def course_learning_progress(db: Session, openid: str, content: DailyContent) -> dict:
    """Use distinct formal rows so legacy duplicates cannot complete a lesson early."""
    phrase_ids = [item.id for item in content.phrases]
    word_ids = [item.id for item in content.words]
    phrases_learned = db.query(func.count(func.distinct(UserProgress.phrase_id))).filter(
        UserProgress.openid == openid,
        UserProgress.phrase_id.in_(phrase_ids),
    ).scalar() or 0 if phrase_ids else 0
    words_learned = db.query(func.count(func.distinct(UserProgress.word_id))).filter(
        UserProgress.openid == openid,
        UserProgress.word_id.in_(word_ids),
    ).scalar() or 0 if word_ids else 0
    phrase_completed = bool(phrase_ids) and phrases_learned >= len(phrase_ids)
    word_completed = bool(word_ids) and words_learned >= len(word_ids)
    required = [completed for ids, completed in (
        (phrase_ids, phrase_completed),
        (word_ids, word_completed),
    ) if ids]
    return {
        "phrases_learned": phrases_learned,
        "phrases_total": len(phrase_ids),
        "words_learned": words_learned,
        "words_total": len(word_ids),
        "phrase_completed": phrase_completed,
        "word_completed": word_completed,
        "daily_completed": bool(required) and all(required),
    }


def today_learning_completed(db: Session, openid: str, local_date=None) -> bool:
    """True only when every item in the released lesson for ``local_date`` is learned.

    Callers pass the business date they already captured for the report, so a
    report crossing the 09:00 Shanghai gate cannot inconsistently check two
    different lessons. Without a date, the current release day is used.
    """
    from app.utils.publication import PUBLIC_STATUSES, visible_before
    local_date = local_date or visible_before()
    content = (
        db.query(DailyContent)
        .filter(DailyContent.date == local_date, DailyContent.status.in_(PUBLIC_STATUSES))
        .first()
    )
    if content is None:
        return False
    progress = course_learning_progress(db, openid, content)
    required = [progress[key] for key, total in (
        ("phrase_completed", progress["phrases_total"]),
        ("word_completed", progress["words_total"]),
    ) if total]
    return bool(required) and all(required)

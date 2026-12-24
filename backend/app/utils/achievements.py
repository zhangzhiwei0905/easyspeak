"""Permanent awards evaluated inside the caller's activity transaction."""
import logging
from dataclasses import dataclass
from typing import Optional
from sqlalchemy.orm import Session
from sqlalchemy import func
from datetime import datetime, timezone
from app.models.user import User, UserProgress, UserAchievement
from app.models.quiz import QuizRecord
from app.schemas.achievement import Achievement, AchievementFeedback
from app.utils.activity import (
    ActivitySnapshot,
    activity_snapshot,
    _as_utc_datetime,
    _study_business_day_range,
    sync_user_activity_fields,
)

logger = logging.getLogger(__name__)

ULTIMATE_ACHIEVEMENT_ID = "ultimate_all"

STANDARD_ACHIEVEMENTS = [
    # Learning Growth
    {"id": "first_learn", "name": "翻开第一页", "icon": "🌟", "desc": "完成首次学习", "category": "learning", "category_zh": "学习成长"},
    {"id": "learn_10",   "name": "渐入佳境", "icon": "📘", "desc": "累计完成10次学习", "category": "learning", "category_zh": "学习成长"},
    {"id": "learn_30",   "name": "知识成林", "icon": "📚", "desc": "累计完成30次学习", "category": "learning", "category_zh": "学习成长"},
    # Streak
    {"id": "streak_3",   "name": "小小火光", "icon": "🔥", "desc": "连续学习3天", "category": "streak", "category_zh": "连续打卡"},
    {"id": "streak_7",   "name": "温暖一周", "icon": "📅", "desc": "连续学习7天", "category": "streak", "category_zh": "连续打卡"},
    {"id": "streak_14",  "name": "日日有光", "icon": "⚡", "desc": "连续学习14天", "category": "streak", "category_zh": "连续打卡"},
    {"id": "streak_30",  "name": "一月长明", "icon": "💪", "desc": "连续学习30天", "category": "streak", "category_zh": "连续打卡"},
    # Word Master
    {"id": "word_10",    "name": "拾起新词", "icon": "🔤", "desc": "掌握10个单词", "category": "word", "category_zh": "单词大师"},
    {"id": "word_50",    "name": "词语渐丰", "icon": "📖", "desc": "掌握50个单词", "category": "word", "category_zh": "单词大师"},
    {"id": "word_100",   "name": "百词成诗",   "icon": "🎯", "desc": "掌握100个单词", "category": "word", "category_zh": "单词大师"},
    # Phrase Expert
    {"id": "phrase_10",  "name": "一句心意", "icon": "💬", "desc": "掌握10个短语", "category": "phrase", "category_zh": "短语达人"},
    {"id": "phrase_30",  "name": "聊得自然", "icon": "🗣️", "desc": "掌握30个短语", "category": "phrase", "category_zh": "短语达人"},
    {"id": "phrase_50",  "name": "言语生花", "icon": "🏆", "desc": "掌握50个短语", "category": "phrase", "category_zh": "短语达人"},
    # Quiz Champion
    {"id": "quiz_20",    "name": "初有把握", "icon": "✏️", "desc": "累计答题20道", "category": "quiz", "category_zh": "答题高手"},
    {"id": "quiz_100",   "name": "心中有数", "icon": "🎖️", "desc": "累计答题100道", "category": "quiz", "category_zh": "答题高手"},
    {"id": "quiz_500",   "name": "稳稳向前", "icon": "👑", "desc": "累计答题500道", "category": "quiz", "category_zh": "答题高手"},
    {"id": "quiz_accuracy", "name": "认真又准确", "icon": "🎯", "desc": "累计答题≥20题且正确率≥80%", "category": "quiz", "category_zh": "答题高手"},
]

_ULTIMATE_PREREQUISITES = frozenset(ach["id"] for ach in STANDARD_ACHIEVEMENTS)
# Keep the ultimate last: standard awards must be staged before evaluating it.
ACHIEVEMENTS = [*STANDARD_ACHIEVEMENTS, {
    "id": ULTIMATE_ACHIEVEMENT_ID, "name": "满载星光", "icon": "🏆",
    "desc": "解锁其余全部成就", "category": "ultimate", "category_zh": "终极成就",
}]


def _achievement_metrics(user: User, db: Session, activity: ActivitySnapshot) -> dict[str, int]:
    """Use real completed activity, never the legacy streak counter."""
    from app.utils.memory_projection import memory_enabled, public_memory
    if memory_enabled(db):
        counts = public_memory(db, user.openid).counts
        mastered_words = counts["mastered_words"]
        mastered_phrases = counts["mastered_phrases"]
    else:
        mastered_words = db.query(func.count(func.distinct(UserProgress.word_id))).filter(
            UserProgress.openid == user.openid,
            UserProgress.word_id.isnot(None),
            UserProgress.mastery >= 4,
        ).scalar() or 0

        mastered_phrases = db.query(func.count(func.distinct(UserProgress.phrase_id))).filter(
            UserProgress.openid == user.openid,
            UserProgress.phrase_id.isnot(None),
            UserProgress.mastery >= 4,
        ).scalar() or 0

    total_quiz = len(activity.source_days["quiz"])
    _, end = _study_business_day_range(activity.today)
    correct_quiz = db.query(func.count(QuizRecord.id)).filter(
        QuizRecord.openid == user.openid,
        QuizRecord.correct == True,
        QuizRecord.answered_at < end,
    ).scalar() or 0

    accuracy = round(correct_quiz / total_quiz * 100) if total_quiz > 0 else 0

    return {
        "total_learns": len(activity.source_days["learn"]),
        "streak": activity.current_streak,
        "longest_streak": activity.longest_streak,
        "mastered_words": mastered_words,
        "mastered_phrases": mastered_phrases,
        "total_quiz": total_quiz,
        "accuracy": accuracy,
        "correct_quiz": correct_quiz,
    }


# 每个成就的 (指标名, 目标值, 单位后缀)。quiz_accuracy 额外要求 total_quiz >= 20。
_ACHIEVEMENT_TARGETS = {
    "first_learn": ("total_learns", 1, ""),
    "learn_10": ("total_learns", 10, ""),
    "learn_30": ("total_learns", 30, ""),
    "streak_3": ("streak", 3, "天"),
    "streak_7": ("streak", 7, "天"),
    "streak_14": ("streak", 14, "天"),
    "streak_30": ("streak", 30, "天"),
    "word_10": ("mastered_words", 10, "词"),
    "word_50": ("mastered_words", 50, "词"),
    "word_100": ("mastered_words", 100, "词"),
    "phrase_10": ("mastered_phrases", 10, "条"),
    "phrase_30": ("mastered_phrases", 30, "条"),
    "phrase_50": ("mastered_phrases", 50, "条"),
    "quiz_20": ("total_quiz", 20, "题"),
    "quiz_100": ("total_quiz", 100, "题"),
    "quiz_500": ("total_quiz", 500, "题"),
    "quiz_accuracy": ("accuracy", 80, "%"),
}


def _check_achievements(
    user: User, db: Session, activity: ActivitySnapshot,
) -> tuple[dict[str, bool], dict[str, dict]]:
    """Evaluate standard achievement conditions against current user stats.

    Returns ({achievement_id: is_unlocked}, {achievement_id: {progress, target, suffix}}).
    """
    metrics = _achievement_metrics(user, db, activity)
    unlocked: dict[str, bool] = {}
    progress: dict[str, dict] = {}
    for ach in STANDARD_ACHIEVEMENTS:
        aid = ach["id"]
        metric, target, suffix = _ACHIEVEMENT_TARGETS[aid]
        value = metrics[metric]
        progress[aid] = {"progress": min(value, target), "target": target, "suffix": suffix}
        if aid == "quiz_accuracy":
            unlocked[aid] = (
                metrics["total_quiz"] >= 20
                and metrics["correct_quiz"] * 100 >= metrics["total_quiz"] * 80
            )
        elif metric == "streak":
            unlocked[aid] = metrics["longest_streak"] >= target
        else:
            unlocked[aid] = value >= target
    return unlocked, progress


def collect_achievements(
    user: User, db: Session, now: datetime, activity: ActivitySnapshot,
) -> tuple[list[Achievement], list[Achievement]]:
    """Stage missing awards without committing. Caller must hold the user lock."""
    persisted = {
        row.achievement_id: row.unlocked_at
        for row in db.query(UserAchievement).filter(UserAchievement.openid == user.openid).all()
    }
    unlocked, progress = _check_achievements(user, db, activity)
    new_ids = set()
    for ach in ACHIEVEMENTS:
        aid = ach["id"]
        if aid == ULTIMATE_ACHIEVEMENT_ID:
            # Permanent records, including awards staged above, are authoritative.
            # Unknown/duplicate records and the ultimate itself cannot add progress.
            earned = len(_ULTIMATE_PREREQUISITES.intersection(persisted))
            target = len(_ULTIMATE_PREREQUISITES)
            progress[aid] = {"progress": earned, "target": target, "suffix": "枚"}
            unlocked[aid] = earned == target
        if unlocked.get(aid) and aid not in persisted:
            # Backfills record discovery time, not an invented historical earning date.
            db.add(UserAchievement(openid=user.openid, achievement_id=aid, unlocked_at=now))
            persisted[aid] = now
            new_ids.add(aid)

    # Build response
    result = []
    for ach in ACHIEVEMENTS:
        aid = ach["id"]
        is_unlocked = aid in persisted
        unlocked_at = persisted.get(aid)
        prog = progress.get(aid, {})
        result.append(Achievement(
            **ach,
            unlocked=is_unlocked,
            unlocked_at=_as_utc_datetime(unlocked_at).isoformat() if unlocked_at else None,
            progress=prog["target"] if is_unlocked else prog["progress"],
            target=prog["target"],
            suffix=prog["suffix"],
        ))
    return result, [ach for ach in result if ach.id in new_ids]


def lock_achievement_user(user: User, db: Session) -> User:
    """Serialize award creation on databases supporting row-level FOR UPDATE."""
    return db.query(User).filter(User.openid == user.openid).populate_existing().with_for_update().one()


@dataclass
class AchievementEvent:
    user: User
    now: datetime
    before: ActivitySnapshot

    @classmethod
    def begin(cls, user: User, db: Session, now: datetime) -> "AchievementEvent":
        user = lock_achievement_user(user, db)
        before = activity_snapshot(user.openid, db, now)
        # History is silently backfilled before this event can produce feedback.
        collect_achievements(user, db, now, before)
        db.flush()
        return cls(user=user, now=now, before=before)

    def finish(self, db: Session, *, applied: bool) -> AchievementFeedback:
        if not applied:
            return AchievementFeedback(
                newly_unlocked=[],
                daily_completed=False,
                active_streak_days=self.before.current_streak,
            )
        db.flush()
        after = activity_snapshot(self.user.openid, db, self.now)
        sync_user_activity_fields(self.user, after)
        _, newly = collect_achievements(self.user, db, self.now, after)
        return AchievementFeedback(
            newly_unlocked=newly,
            daily_completed=(
                after.today not in self.before.active_dates
                and after.today in after.active_dates
            ),
            active_streak_days=after.current_streak,
        )


def sync_user_activity_and_achievements(
    user: User, db: Session, now: datetime,
) -> tuple[ActivitySnapshot, bool, list[Achievement]]:
    """Lock user row, sync legacy activity fields, and stage newly unlocked awards."""
    locked = lock_achievement_user(user, db)
    snapshot = activity_snapshot(locked.openid, db, now)
    fields_changed = sync_user_activity_fields(locked, snapshot)
    _, newly = collect_achievements(locked, db, now, snapshot)
    return snapshot, fields_changed, newly


def safe_sync_user_activity_by_openid(
    db: Session, openid: str, now: Optional[datetime] = None,
) -> None:
    """Best-effort post-commit sync without holding locks across external calls."""
    try:
        user = db.query(User).filter(User.openid == openid).first()
        if user is None:
            return
        sync_user_activity_and_achievements(user, db, now or datetime.now(timezone.utc))
        db.commit()
    except Exception:
        logger.warning("Failed to sync activity and achievements for openid suffix=%s", openid[-6:], exc_info=True)
        try:
            db.rollback()
        except Exception:
            pass

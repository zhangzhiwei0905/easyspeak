"""Review system endpoints."""
from app.schemas.memory_activity import MemoryActivityContext

from collections import Counter
from datetime import date, datetime, time, timedelta, timezone
from types import SimpleNamespace
import random
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import and_, func, or_
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.daily import DailyContent
from app.utils.publication import public_filters, public_item, public_progress
from app.models.learn_session import LearnSession
from app.models.phrase import Phrase
from app.models.quiz import QuizRecord
from app.models.review_log import ReviewLog
from app.models.memory import MemoryState
from app.models.user import User, UserProgress
from app.models.word import Word
from app.routers.auth import get_current_user
from app.schemas.user import (
    MemoryCounts,
    MemoryQueueResponse,
    CalendarDay,
    CalendarDayDetail,
    ExcludedReviewItem,
    ExcludedReviewListResponse,
    MasteryUpdate,
    ProgressSummary,
    RestoreReviewRequest,
    ReviewCompleteResponse,
    ReviewDueResponse,
    ReviewItem,
    ReviewMemorySummary,
    ReviewOverviewResponse,
    ReviewScheduleCount,
)
from app.utils.memory import INTERVALS, mark_review_mastered_30d, restore_memory_review
from app.utils.memory_projection import QUEUE_FILTERS, memory_enabled, public_memory
from app.utils.learning_progress import has_formal_progress
from app.utils.spaced_repetition import (
    calculate_next_review_at,
    today_review_cutoff,
    today_review_range,
)
from app.utils.phrase_meaning import get_phrase_short_meaning
from app.routers.learn import _get_distractors, _make_quiz
from app.routers import quiz as quiz_router
from app.utils.achievements import AchievementEvent, lock_achievement_user
from app.utils.memory_activity import (
    activity_transaction, apply_submission, claim_final, existing_activity,
    issue_activity, legacy_outcomes, policy_mode, public_typed_item, grade_answer,
)
from app.utils.activity import (
    LATE_NIGHT_CUTOFF_HOUR,
    SHANGHAI_TZ,
    _as_utc_datetime,
    _calculate_active_streak_days,
    _latest_activity_sources,
    _shanghai_date,
    activity_snapshot,
    study_business_date,
    update_legacy_study_day,
)

router = APIRouter()

def _month_range(year: int, month: int) -> tuple[datetime, datetime]:
    start_date = date(year, month, 1)
    if month == 12:
        end_date = date(year + 1, 1, 1)
    else:
        end_date = date(year, month + 1, 1)

    start = datetime.combine(start_date, time.min, tzinfo=SHANGHAI_TZ).astimezone(timezone.utc)
    end = datetime.combine(end_date, time.min, tzinfo=SHANGHAI_TZ).astimezone(timezone.utc)
    return start, end


def _business_month_range(year: int, month: int) -> tuple[date, date, datetime, datetime]:
    start_date = date(year, month, 1)
    end_date = date(year + 1, 1, 1) if month == 12 else date(year, month + 1, 1)
    start = datetime.combine(start_date, time(LATE_NIGHT_CUTOFF_HOUR), tzinfo=SHANGHAI_TZ).astimezone(timezone.utc)
    end = datetime.combine(end_date, time(LATE_NIGHT_CUTOFF_HOUR), tzinfo=SHANGHAI_TZ).astimezone(timezone.utc)
    return start_date, end_date, start, end


def _quiz_to_dict(quiz):
    if not quiz:
        return None
    if hasattr(quiz, "model_dump"):
        return quiz.model_dump()
    return quiz.dict()


def _split_phrase_words(text: str) -> list[str]:
    return [part for part in (text or "").replace("/", " / ").split() if part]


def _keyboard_letters(answer: str) -> list[str]:
    letters = [ch.lower() for ch in (answer or "") if ch.isalpha()]
    extras = list("etaoinshrdlucmfwypvbgkqjxz")
    needed = max(0, 12 - len(letters))
    pool = letters + extras[:needed]
    # Stable-enough shuffle without importing another helper; order is not security-sensitive.
    import random
    random.shuffle(pool)
    return pool[:max(12, len(letters))]


PHRASE_REVIEW_QUESTION_TYPES = {
    "phrase_meaning_choice",
    "meaning_to_phrase_choice",
    "phrase_reorder",
    "phrase_fill_input",
}
WORD_REVIEW_QUESTION_TYPES = {
    "word_meaning_choice",
    "meaning_to_word_choice",
    "word_phonetic_choice",
    "word_context_choice",
}
DEFAULT_REVIEW_BATCH_SIZE = 20
DAILY_REVIEW_TARGET = 20
REVIEW_DUE_BATCH_LIMIT = 100
FRESH_OVERDUE_DAYS = 3
ALL_REVIEW_QUESTION_TYPES = PHRASE_REVIEW_QUESTION_TYPES | WORD_REVIEW_QUESTION_TYPES | {"phrase_listening_choice"}


def _prioritize_due_items(items, today: date):
    """Mix fresh/low-step due items (3) with newest-overdue backlog (1) to avoid failure cascades."""
    fresh_cutoff = today - timedelta(days=FRESH_OVERDUE_DAYS)
    fresh = [
        item for item in items
        if item.state.due_on >= fresh_cutoff or item.state.pending_error
    ]
    backlog = [
        item for item in items
        if item.state.due_on < fresh_cutoff and not item.state.pending_error
    ]
    fresh.sort(key=lambda it: (
        0 if it.state.due_on == today else 1,
        it.state.step,
        -it.state.due_on.toordinal(),
        it.state.item_type,
        it.state.item_id,
    ))
    backlog.sort(key=lambda it: (
        -it.state.due_on.toordinal(),
        -it.state.step,
        it.state.item_type,
        it.state.item_id,
    ))
    ordered = []
    fi = 0
    bi = 0
    while fi < len(fresh) or bi < len(backlog):
        for _ in range(3):
            if fi < len(fresh):
                ordered.append(fresh[fi])
                fi += 1
        if bi < len(backlog):
            ordered.append(backlog[bi])
            bi += 1
    return ordered


def _normalize_review_question_type(value: Optional[str]) -> Optional[str]:
    if isinstance(value, str) and value in ALL_REVIEW_QUESTION_TYPES:
        return value
    return None


def _recent_review_question_types(
    db: Session,
    openid: str,
    item_keys: list[tuple[str, int]],
) -> dict[tuple[str, int], list[str]]:
    """Load previously completed question types per item, ordered newest-first."""
    phrase_ids = sorted({item_id for item_type, item_id in item_keys if item_type == "phrase" and item_id})
    word_ids = sorted({item_id for item_type, item_id in item_keys if item_type == "word" and item_id})
    clauses = []
    if phrase_ids:
        clauses.append(and_(ReviewLog.item_type == "phrase", ReviewLog.item_id.in_(phrase_ids)))
    if word_ids:
        clauses.append(and_(ReviewLog.item_type == "word", ReviewLog.item_id.in_(word_ids)))
    if not clauses:
        return {}
    rows = (
        db.query(ReviewLog.item_type, ReviewLog.item_id, ReviewLog.question_type)
        .filter(
            ReviewLog.openid == openid,
            ReviewLog.question_type.isnot(None),
            or_(*clauses),
        )
        .order_by(ReviewLog.reviewed_at.desc(), ReviewLog.id.desc())
        .all()
    )
    history: dict[tuple[str, int], list[str]] = {}
    for item_type, item_id, question_type in rows:
        if question_type:
            history.setdefault((item_type, item_id), []).append(question_type)
    return history


def _pick_review_question_type_order(
    item_type: str,
    recent_types: Optional[list[str]] = None,
) -> list[str]:
    """Randomize review question type while avoiding immediate repeats from prior reviews."""
    pool = list(PHRASE_REVIEW_QUESTION_TYPES if item_type == "phrase" else WORD_REVIEW_QUESTION_TYPES)
    valid_recent = [qt for qt in (recent_types or []) if qt in pool]
    last_type = valid_recent[0] if valid_recent else None
    counts = Counter(valid_recent)
    candidates = [qt for qt in pool if qt != last_type]
    candidates.sort(key=lambda qt: (counts[qt], random.random()))
    if last_type is not None:
        candidates.append(last_type)
    return candidates


def _build_review_question(
    question_type: str,
    phrase: Optional[Phrase],
    word: Optional[Word],
    phrase_pool: list[Phrase],
    word_pool: list[Word],
):
    if phrase:
        if question_type == "phrase_meaning_choice":
            return quiz_router._build_phrase_meaning_question(phrase, phrase_pool)
        if question_type == "meaning_to_phrase_choice":
            return quiz_router._build_meaning_to_phrase_question(phrase, phrase_pool)
        if question_type == "phrase_reorder":
            return quiz_router._build_phrase_reorder_question(phrase)
        if question_type == "phrase_fill_input":
            return quiz_router._build_phrase_fill_input_question(phrase, phrase_pool)
    elif word:
        if question_type == "word_meaning_choice":
            return quiz_router._build_word_meaning_question(word, word_pool)
        if question_type == "meaning_to_word_choice":
            return quiz_router._build_meaning_to_word_question(word, word_pool)
        if question_type == "word_phonetic_choice" and word.phonetic:
            return quiz_router._build_word_phonetic_question(word, word_pool)
        if question_type == "word_context_choice":
            return quiz_router._build_word_context_question(word, word_pool)
    return None


def _learned_review_pools(
    db: Session,
    openid: str,
    phrase_pool: list[Phrase],
    word_pool: list[Word],
) -> tuple[list[Phrase], list[Word]]:
    rows = (
        db.query(UserProgress.phrase_id, UserProgress.word_id)
        .filter(UserProgress.openid == openid)
        .all()
    )
    learned_phrase_ids = {row.phrase_id for row in rows if row.phrase_id is not None}
    learned_word_ids = {row.word_id for row in rows if row.word_id is not None}
    return (
        [p for p in phrase_pool if p.id in learned_phrase_ids],
        [w for w in word_pool if w.id in learned_word_ids],
    )


def _build_review_question_prefer_learned(
    question_type: str,
    phrase: Optional[Phrase],
    word: Optional[Word],
    phrase_pool: list[Phrase],
    word_pool: list[Word],
    learned_phrase_pool: Optional[list[Phrase]] = None,
    learned_word_pool: Optional[list[Word]] = None,
):
    if phrase is not None and learned_phrase_pool and len(learned_phrase_pool) >= 4:
        question = _build_review_question(question_type, phrase, None, learned_phrase_pool, word_pool)
        if question and (question.interaction_type != "choice" or len(question.options) >= 4):
            return question
    if word is not None and learned_word_pool and len(learned_word_pool) >= 4:
        question = _build_review_question(question_type, None, word, phrase_pool, learned_word_pool)
        if question and (question.interaction_type != "choice" or len(question.options) >= 4):
            return question
    return _build_review_question(question_type, phrase, word, phrase_pool, word_pool)


def _build_targeted_review_quizzes(
    record: UserProgress,
    phrase: Optional[Phrase],
    word: Optional[Word],
    phrase_pool: list[Phrase],
    word_pool: list[Word],
    learned_phrase_pool: Optional[list[Phrase]] = None,
    learned_word_pool: Optional[list[Word]] = None,
    recent_question_types: Optional[list[str]] = None,
) -> list[dict]:
    item_type = "phrase" if phrase else "word"
    for question_type in _pick_review_question_type_order(item_type, recent_question_types):
        question = _build_review_question_prefer_learned(
            question_type, phrase, word, phrase_pool, word_pool, learned_phrase_pool, learned_word_pool,
        )
        payload = _quiz_to_dict(question)
        if payload:
            return [payload]
    return []


def _build_phrase_review_quizzes(phrase: Phrase, all_phrases: list[Phrase]):
    meaning = get_phrase_short_meaning(phrase) or phrase.meaning or ""
    phrase_pool = [p.phrase for p in all_phrases if p.phrase]
    meaning_pool = [get_phrase_short_meaning(p) or p.meaning for p in all_phrases if (get_phrase_short_meaning(p) or p.meaning)]
    cn_examples = [p.example_1_cn or p.example_2_cn or p.example_3_cn for p in all_phrases]
    cn_examples = [item for item in cn_examples if item]

    stage2 = _make_quiz(
        question=f'哪个英文短语表示「{meaning}」？',
        correct_text=phrase.phrase,
        distractors=_get_distractors(phrase.phrase, phrase_pool),
        hint="根据中文选择英文",
    )

    example_en = phrase.example_1 or phrase.example_2 or phrase.example_3 or phrase.phrase
    example_cn = phrase.example_1_cn or phrase.example_2_cn or phrase.example_3_cn or meaning
    stage3 = _make_quiz(
        question=f'请选择下面这句话的正确翻译：\n{example_en}',
        correct_text=example_cn,
        distractors=_get_distractors(example_cn, cn_examples or meaning_pool),
        hint="根据英文句子选择中文翻译",
    )

    correct_words = _split_phrase_words(phrase.phrase)
    distractor_words: list[str] = []
    for other in phrase_pool:
        if other == phrase.phrase:
            continue
        for word in _split_phrase_words(other):
            if word.lower() not in {w.lower() for w in correct_words}:
                distractor_words.append(word)
            if len(distractor_words) >= 4:
                break
        if len(distractor_words) >= 4:
            break
    tiles = correct_words + distractor_words[:4]
    import random
    random.shuffle(tiles)
    final_quiz = {
        "type": "word_select",
        "prompt": meaning or "请选择正确的单词组成短语",
        "word_tiles": tiles,
        "correct_phrase": phrase.phrase,
    }
    return _quiz_to_dict(stage2), _quiz_to_dict(stage3), final_quiz


def _build_word_review_quizzes(word: Word, all_words: list[Word]):
    word_pool = [w.word for w in all_words if w.word]
    meaning_pool = [w.meaning for w in all_words if w.meaning]
    cn_examples = [getattr(w, "example_cn", None) for w in all_words if getattr(w, "example_cn", None)]

    stage2 = _make_quiz(
        question=f'哪个英文单词表示「{word.meaning or ""}」？',
        correct_text=word.word,
        distractors=_get_distractors(word.word, word_pool),
        hint="根据中文选择英文",
    )

    example_en = word.example or f"I want to use the word {word.word}."
    example_cn = getattr(word, "example_cn", None) or f"我想使用 {word.word} 这个单词。"
    stage3 = _make_quiz(
        question=f'请选择下面这句话的正确翻译：\n{example_en}',
        correct_text=example_cn,
        distractors=_get_distractors(example_cn, cn_examples or meaning_pool),
        hint="根据英文句子选择中文翻译",
    )

    final_quiz = {
        "type": "spelling_keyboard",
        "prompt": word.meaning or "请拼写这个单词",
        "answer": word.word,
        "letters": _keyboard_letters(word.word),
    }
    return _quiz_to_dict(stage2), _quiz_to_dict(stage3), final_quiz


def _build_review_item(
    record: UserProgress,
    phrase: Optional[Phrase],
    word: Optional[Word],
    phrase_pool: Optional[list[Phrase]] = None,
    word_pool: Optional[list[Word]] = None,
    learned_phrase_pool: Optional[list[Phrase]] = None,
    learned_word_pool: Optional[list[Word]] = None,
    recent_question_types: Optional[list[str]] = None,
) -> Optional[ReviewItem]:
    phrase_pool = phrase_pool or []
    word_pool = word_pool or []
    if phrase:
        examples = [example for example in [phrase.example_1, phrase.example_2, phrase.example_3] if example]
        preferred_phrases = learned_phrase_pool if learned_phrase_pool and len(learned_phrase_pool) >= 4 else phrase_pool
        stage2, stage3, final_quiz = _build_phrase_review_quizzes(phrase, preferred_phrases)
        if preferred_phrases is not phrase_pool and (len(stage2["options"]) < 4 or len(stage3["options"]) < 4):
            stage2, stage3, final_quiz = _build_phrase_review_quizzes(phrase, phrase_pool)
        return ReviewItem(
            id=phrase.id,
            item_type="phrase",
            text=phrase.phrase,
            meaning=phrase.meaning,
            explanation=phrase.explanation,
            examples=examples,
            source=phrase.source,
            next_review_at=record.next_review,
            review_quizzes=_build_targeted_review_quizzes(
                record, phrase, None, phrase_pool, word_pool, learned_phrase_pool, learned_word_pool,
                recent_question_types=recent_question_types,
            ),
            stage2_quiz=stage2,
            stage3_quiz=stage3,
            final_quiz=final_quiz,
        )

    if word:
        preferred_words = learned_word_pool if learned_word_pool and len(learned_word_pool) >= 4 else word_pool
        stage2, stage3, final_quiz = _build_word_review_quizzes(word, preferred_words)
        if preferred_words is not word_pool and (len(stage2["options"]) < 4 or len(stage3["options"]) < 4):
            stage2, stage3, final_quiz = _build_word_review_quizzes(word, word_pool)
        return ReviewItem(
            id=word.id,
            item_type="word",
            text=word.word,
            phonetic=word.phonetic,
            meaning=word.meaning,
            examples=[word.example] if word.example else [],
            part_of_speech=word.part_of_speech,
            next_review_at=record.next_review,
            review_quizzes=_build_targeted_review_quizzes(
                record, None, word, phrase_pool, word_pool, learned_phrase_pool, learned_word_pool,
                recent_question_types=recent_question_types,
            ),
            stage2_quiz=stage2,
            stage3_quiz=stage3,
            final_quiz=final_quiz,
        )

    return None


def _get_memory_summary(user: User, db: Session, now: datetime, *, projection=None) -> ReviewMemorySummary:
    if memory_enabled(db):
        proj = projection if projection is not None else public_memory(db, user.openid, now)
        counts = proj.counts
        return ReviewMemorySummary(
            consolidating_count=counts["consolidating"], mastered_count=counts["mastered"],
            new_count=counts["unlearned"],
        )
    due_soon_cutoff = now + timedelta(days=1)
    consolidating_cutoff = now + timedelta(days=3)

    forgetting_count = (
        db.query(func.count(UserProgress.id))
        .filter(
            UserProgress.openid == user.openid,
            UserProgress.review_excluded == False,
            public_progress(),
            UserProgress.next_review.isnot(None),
            UserProgress.next_review <= due_soon_cutoff,
        )
        .scalar()
        or 0
    )
    consolidating_count = (
        db.query(func.count(UserProgress.id))
        .filter(
            UserProgress.openid == user.openid,
            UserProgress.review_excluded == False,
            public_progress(),
            UserProgress.next_review.isnot(None),
            UserProgress.next_review > due_soon_cutoff,
            UserProgress.next_review <= consolidating_cutoff,
        )
        .scalar()
        or 0
    )
    mastered_count = (
        db.query(func.count(UserProgress.id))
        .filter(
            UserProgress.openid == user.openid,
            public_progress(),
            or_(
                UserProgress.review_excluded == True,
                and_(
                    UserProgress.mastery >= 4,
                    UserProgress.next_review.isnot(None),
                    UserProgress.next_review > consolidating_cutoff,
                ),
            ),
        )
        .scalar()
        or 0
    )

    total_phrases = db.query(func.count(Phrase.id)).filter(public_item(Phrase)).scalar() or 0
    total_words = db.query(func.count(Word.id)).filter(public_item(Word)).scalar() or 0

    today = now.date()
    from app.utils.difficulty import (
        DEFAULT_DIFFICULTY,
        effective_difficulty_for_date,
        normalize_difficulty,
    )
    pref_diff = effective_difficulty_for_date(user, today)
    today_pool = db.query(DailyContent).filter(DailyContent.date == today, *public_filters(now)).all()
    preferred_today = [dc for dc in today_pool if normalize_difficulty(getattr(dc, "difficulty", None)) == pref_diff]
    if preferred_today:
        daily_contents = preferred_today
    else:
        daily_contents = [dc for dc in today_pool if normalize_difficulty(getattr(dc, "difficulty", None)) == DEFAULT_DIFFICULTY] or today_pool[:1]
    if not daily_contents:
        new_count = 0
    else:
        phrase_ids = [p.id for dc in daily_contents for p in dc.phrases]
        word_ids = [w.id for dc in daily_contents for w in dc.words]
        total_today = len(phrase_ids) + len(word_ids)
        learned_phrase = (
            db.query(func.count(UserProgress.id))
            .filter(UserProgress.openid == user.openid,
            public_progress(), UserProgress.phrase_id.in_(phrase_ids))
            .scalar() or 0
        ) if phrase_ids else 0
        learned_word = (
            db.query(func.count(UserProgress.id))
            .filter(UserProgress.openid == user.openid,
            public_progress(), UserProgress.word_id.in_(word_ids))
            .scalar() or 0
        ) if word_ids else 0
        new_count = max(total_today - learned_phrase - learned_word, 0)

    return ReviewMemorySummary(
        forgetting_count=forgetting_count,
        consolidating_count=consolidating_count,
        mastered_count=mastered_count,
        new_count=new_count,
    )


@router.get("/overview", response_model=ReviewOverviewResponse)
def get_review_overview(
    year: int,
    month: int,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Get review overview data for the requested month."""
    now = datetime.now(timezone.utc)
    start_date, end_date, start, end = _business_month_range(year, month)

    today_start, today_end = today_review_range(now)
    use_memory = memory_enabled(db)
    if use_memory:
        projection = public_memory(db, user.openid, now)
        due_count = len(projection.select("due"))
        today_review_count = projection.counts["checked_today"]
    else:
        projection = None
        review_cutoff = today_end
        due_progress_rows = (
            db.query(UserProgress.phrase_id, UserProgress.word_id)
            .filter(
                UserProgress.openid == user.openid,
                UserProgress.next_review.isnot(None),
                UserProgress.review_excluded == False,
                UserProgress.next_review <= review_cutoff,
                public_progress(),
            )
            .all()
        )
        due_item_keys = {
            ("phrase", row.phrase_id) if row.phrase_id else ("word", row.word_id)
            for row in due_progress_rows
            if row.phrase_id or row.word_id
        }
        due_count = len(due_item_keys)
        reviewed_today_rows = (
            db.query(ReviewLog.item_type, ReviewLog.item_id)
            .filter(
                ReviewLog.openid == user.openid,
                ReviewLog.reviewed_at >= today_start,
                ReviewLog.reviewed_at < today_end,
            )
            .all()
        )
        reviewed_today_keys = {(row.item_type, row.item_id) for row in reviewed_today_rows}
        today_review_count = len(due_item_keys | reviewed_today_keys)

    # --- Build rich calendar data ---
    # 1. DailyContent for the month
    daily_contents = (
        db.query(DailyContent).filter(*public_filters())
        .filter(DailyContent.date >= start_date, DailyContent.date < end_date)
        .all()
    )
    content_ids = [dc.id for dc in daily_contents]
    phrase_counts = dict(
        db.query(Phrase.content_id, func.count(Phrase.id))
        .filter(Phrase.content_id.in_(content_ids))
        .group_by(Phrase.content_id)
        .all()
    ) if content_ids else {}
    word_counts = dict(
        db.query(Word.content_id, func.count(Word.id))
        .filter(Word.content_id.in_(content_ids))
        .group_by(Word.content_id)
        .all()
    ) if content_ids else {}
    content_by_date = {}
    for dc in daily_contents:
        ds = dc.date.isoformat()
        content_by_date[ds] = dc

    # 2. Persistent ReviewLog records for the month.
    review_logs = (
        db.query(ReviewLog)
        .filter(
            ReviewLog.openid == user.openid,
            ReviewLog.reviewed_at >= start,
            ReviewLog.reviewed_at < end,
        )
        .all()
    )
    review_stats_by_date = {}
    review_unique_keys_by_date: dict[str, set[tuple[str, int]]] = {}
    logged_item_keys = set()

    def ensure_review_stats(ds: str):
        if ds not in review_stats_by_date:
            review_stats_by_date[ds] = {
                "mastery_values": [],
                "review_phrase_count": 0,
                "review_word_count": 0,
                "forgot_count": 0,
                "fuzzy_count": 0,
                "remembered_count": 0,
                "solid_count": 0,
            }
        return review_stats_by_date[ds]

    def add_review_stat(ds: str, item_type: str, item_id: int, mastery: int):
        stats = ensure_review_stats(ds)
        stats["mastery_values"].append(mastery)

        # Deduplicate: only count each (type, id) once per day
        if ds not in review_unique_keys_by_date:
            review_unique_keys_by_date[ds] = set()
        key = (item_type, item_id)
        if key not in review_unique_keys_by_date[ds]:
            review_unique_keys_by_date[ds].add(key)
            if item_type == "phrase":
                stats["review_phrase_count"] += 1
            elif item_type == "word":
                stats["review_word_count"] += 1

        if mastery <= 0:
            stats["forgot_count"] += 1
        elif mastery == 1:
            stats["fuzzy_count"] += 1
        elif mastery < 4:
            stats["remembered_count"] += 1
        else:
            stats["solid_count"] += 1

    for log in review_logs:
        ds = study_business_date(log.reviewed_at).isoformat()
        logged_item_keys.add((log.item_type, log.item_id))
        add_review_stat(ds, log.item_type, log.item_id, log.mastery or 0)

    # Backfill current progress rows that predate ReviewLog rollout, without
    # double-counting items that already have persistent logs.
    legacy_review_progress = (
        db.query(UserProgress)
        .filter(
            UserProgress.openid == user.openid,
            UserProgress.last_review.isnot(None),
            UserProgress.last_review >= start,
            UserProgress.last_review < end,
        )
        .all()
    )
    for rec in legacy_review_progress:
        item_type = "phrase" if rec.phrase_id else "word"
        item_id = rec.phrase_id or rec.word_id
        if not item_id or (item_type, item_id) in logged_item_keys:
            continue
        add_review_stat(study_business_date(rec.last_review).isoformat(), item_type, item_id, rec.mastery or 0)

    # 3. UserProgress.created_at in this month (for learned flag)
    learned_records = (
        db.query(UserProgress.created_at)
        .filter(
            UserProgress.openid == user.openid,
            UserProgress.created_at.isnot(None),
            UserProgress.created_at >= start,
            UserProgress.created_at < end,
        )
        .all()
    )
    learned_dates = {study_business_date(rec[0]).isoformat() for rec in learned_records}

    # 4. LearnSession records for first_pass_rate
    learn_sessions = (
        db.query(LearnSession.created_at, LearnSession.first_pass_correct, LearnSession.total_items)
        .filter(
            LearnSession.openid == user.openid,
            LearnSession.created_at >= start,
            LearnSession.created_at < end,
        )
        .all()
    )
    sessions_by_date = {}
    for ls in learn_sessions:
        ds = study_business_date(ls[0]).isoformat()
        sessions_by_date.setdefault(ds, []).append((ls[1], ls[2]))

    # Build day list
    calendar_dates = []
    current = start_date
    while current < end_date:
        ds = current.isoformat()
        dc = content_by_date.get(ds)
        has_content = dc is not None

        # learned: user created a progress record on this day for items in this content
        learned = ds in learned_dates and has_content

        # reviewed count & avg mastery (deduplicated by unique items)
        review_stats = ensure_review_stats(ds)
        reviewed = len(review_unique_keys_by_date.get(ds, set()))
        mastery_list = review_stats["mastery_values"]
        avg_mastery = round(sum(mastery_list) / len(mastery_list), 1) if mastery_list else 0.0

        # first_pass_rate from learn sessions
        sessions = sessions_by_date.get(ds, [])
        first_pass_rate = None
        if sessions:
            total_fp = sum(fp for fp, _ in sessions)
            total_items = sum(ti for _, ti in sessions)
            first_pass_rate = round((total_fp / total_items) * 100, 1) if total_items > 0 else None

        calendar_dates.append(CalendarDayDetail(
            date=ds,
            has_content=has_content,
            learned=learned,
            reviewed=reviewed,
            reviewed_count=reviewed,
            avg_mastery=avg_mastery,
            review_phrase_count=review_stats["review_phrase_count"],
            review_word_count=review_stats["review_word_count"],
            forgot_count=review_stats["forgot_count"],
            fuzzy_count=review_stats["fuzzy_count"],
            remembered_count=review_stats["remembered_count"],
            solid_count=review_stats["solid_count"],
            first_pass_rate=first_pass_rate,
            theme_zh=dc.theme_zh if dc else None,
            phrase_count=phrase_counts.get(dc.id, 0) if dc else 0,
            word_count=word_counts.get(dc.id, 0) if dc else 0,
        ))
        current += timedelta(days=1)

    from app.models.memory import MemoryPolicy
    policy = db.query(MemoryPolicy).filter_by(id=1).first()
    if use_memory and projection is not None:
        excluded_count = projection.counts.get("review_excluded", 0)
    else:
        excluded_rows = (
            db.query(UserProgress.phrase_id, UserProgress.word_id)
            .filter(
                UserProgress.openid == user.openid,
                UserProgress.review_excluded == True,
                public_progress(),
            )
            .all()
        )
        excluded_count = len({
            ("phrase", row.phrase_id) if row.phrase_id else ("word", row.word_id)
            for row in excluded_rows
            if row.phrase_id or row.word_id
        })
    return ReviewOverviewResponse(
        policy_mode=policy.mode if policy else "disabled",
        memory=MemoryCounts(**projection.counts) if projection is not None else None,
        review_schedule=_review_schedule(projection),
        due_count=due_count,
        recommended_batch_size=DEFAULT_REVIEW_BATCH_SIZE,
        daily_target=DAILY_REVIEW_TARGET,
        excluded_count=excluded_count,
        today_review_count=today_review_count,
        calendar_dates=calendar_dates,
        memory_summary=_get_memory_summary(user, db, now, projection=projection),
    )


def _review_schedule(projection) -> list[ReviewScheduleCount]:
    if projection is None:
        return []
    return [
        ReviewScheduleCount(
            interval_days=interval,
            count=sum(item.data["interval_days"] == interval for item in projection.items),
        )
        for interval in INTERVALS
    ]


@router.get("/queue", response_model=MemoryQueueResponse)
def get_memory_queue(
    queue_filter: str = "due", offset: int = Query(0, ge=0), limit: int = Query(50, ge=1, le=100),
    user: User = Depends(get_current_user), db: Session = Depends(get_db),
):
    """Read-only full inventory and independent task flags; pagination is not scheduling."""
    if queue_filter not in QUEUE_FILTERS:
        raise HTTPException(422, "invalid memory queue filter")
    from app.models.memory import MemoryPolicy
    policy = db.query(MemoryPolicy).filter_by(id=1).first()
    mode = policy.mode if policy else "disabled"
    if mode == "disabled":
        return MemoryQueueResponse(policy_mode=mode, counts=MemoryCounts())
    projection = public_memory(db, user.openid)
    selected = projection.select(queue_filter)
    page = selected[offset:offset + limit]
    page_by_key = {(item.state.item_type, item.state.item_id): item for item in page}
    history = {key: set() for key in page_by_key}
    if page_by_key:
        for record in db.query(QuizRecord).filter(QuizRecord.openid == user.openid,
                QuizRecord.question_id.in_({key[1] for key in page_by_key})).all():
            kind, _ = quiz_router._quiz_type_to_item_info(record.quiz_type)
            key = (kind, record.question_id)
            if key in history:
                history[key].add(record.quiz_type)
    for key, item in page_by_key.items():
        item.data["quiz_type_history"] = sorted(history[key])
    return MemoryQueueResponse(policy_mode=mode, counts=MemoryCounts(**projection.counts),
        items=[item.data for item in page], total=len(selected), offset=offset, limit=limit)


@router.get("/due", response_model=ReviewDueResponse)
@activity_transaction
def get_due_reviews(
    activity_id: Optional[str] = None,
    memory_version: Optional[int] = None,
    queue_filter: str = "due",
    item_keys: Optional[str] = None,
    limit: int = Query(DEFAULT_REVIEW_BATCH_SIZE, ge=1, le=REVIEW_DUE_BATCH_LIMIT),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Get review items that are currently due."""
    now = datetime.now(timezone.utc)
    user = lock_achievement_user(user, db)
    mode = policy_mode(db)
    if memory_version == 2 and activity_id and mode != "disabled":
        previous = existing_activity(db, user, activity_id, "review")
        if previous:
            for check in previous.manifest["checks"]:
                if not has_formal_progress(db, user.openid, check["item_type"], check["item_id"]):
                    raise ValueError("review requires formally learned content")
            db.commit()
            return ReviewDueResponse.model_validate(previous.response)
    if mode != "disabled":
        return _memory_due(db, user, activity_id, memory_version, now, queue_filter, item_keys, mode, limit=limit)
    review_cutoff = today_review_cutoff(now)
    due_records = (
        db.query(UserProgress)
        .filter(
            UserProgress.openid == user.openid,
            UserProgress.next_review.isnot(None),
            UserProgress.review_excluded == False,
            UserProgress.next_review <= review_cutoff,
            public_progress(),
        )
        .order_by(UserProgress.next_review.asc())
        .all()
    )
    unique_records: list[UserProgress] = []
    seen_keys: set[tuple[str, int]] = set()
    for record in due_records:
        key = ("phrase", record.phrase_id) if record.phrase_id else ("word", record.word_id)
        if not key[1] or key in seen_keys:
            continue
        seen_keys.add(key)
        unique_records.append(record)
    total_unique = len(unique_records)

    items: list[ReviewItem] = []
    phrase_pool = db.query(Phrase).filter(public_item(Phrase)).all()
    word_pool = db.query(Word).filter(public_item(Word)).all()
    phrase_by_id = {p.id: p for p in phrase_pool}
    word_by_id = {w.id: w for w in word_pool}
    learned_phrase_pool, learned_word_pool = _learned_review_pools(db, user.openid, phrase_pool, word_pool)
    batch_records = unique_records[:limit]
    batch_keys = [
        ("phrase", record.phrase_id) if record.phrase_id else ("word", record.word_id)
        for record in batch_records
    ]
    recent_types_by_key = _recent_review_question_types(db, user.openid, batch_keys)
    for record in batch_records:
        phrase = phrase_by_id.get(record.phrase_id) if record.phrase_id else None
        word = word_by_id.get(record.word_id) if record.word_id else None
        key = ("phrase", record.phrase_id) if record.phrase_id else ("word", record.word_id)

        item = _build_review_item(
            record, phrase, word, phrase_pool, word_pool, learned_phrase_pool, learned_word_pool,
            recent_question_types=recent_types_by_key.get(key),
        )
        if item:
            items.append(item)

    db.commit()
    return ReviewDueResponse(items=items, total=total_unique)


@router.post("/complete", response_model=ReviewCompleteResponse)
@activity_transaction
def complete_review(
    update: MasteryUpdate,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Mark one review item as completed and reschedule it."""
    now = datetime.now(timezone.utc)
    event = AchievementEvent.begin(user, db, now)
    user = event.user
    mode = policy_mode(db)
    if update.memory is not None:
        if len(update.memory.items) != 1 or (update.memory.items[0].item_type, update.memory.items[0].item_id) != (update.item_type, update.item_id):
            raise ValueError("review finalization requires exactly this item")
        if not has_formal_progress(db, user.openid, update.item_type, update.item_id):
            raise ValueError("review requires formally learned content")
        submitted = update.memory.items[0]
        is_mastered_30d = bool(update.mastered_30d or submitted.mastered_30d)
        if is_mastered_30d:
            submitted.mastered_30d = True
        activity, decisions = apply_submission(db, user, update.memory, "review", now)
        claim_payload = {
            "item_type": update.item_type,
            "item_id": update.item_id,
            **({"mastered_30d": True} if is_mastered_30d else {}),
        }
        claimed = claim_final(db, user, update.memory, "review", f"item:{update.item_type}:{update.item_id}",
                              claim_payload, decisions, now)
        checks = {check["check_id"]: check for check in activity.manifest["checks"]}
        if is_mastered_30d:
            raw = []
            passed = True
        else:
            raw = submitted.completion_answers if submitted.receipt_id is not None else submitted.answers
            evidence = [grade_answer(checks[answer.check_id], answer) for answer in raw]
            passed = all(check.correct is True and not check.revealed and not check.skipped for check in evidence)
        completed_question_type = next(
            (
                qt for qt in (
                    _normalize_review_question_type(checks[answer.check_id].get("question_type"))
                    for answer in raw
                )
                if qt is not None
            ),
            None,
        )
        if completed_question_type is None:
            for resp_item in activity.response.get("items", []):
                if resp_item.get("item_type") == update.item_type and resp_item.get("id") == update.item_id:
                    for q in resp_item.get("review_quizzes") or []:
                        completed_question_type = _normalize_review_question_type(q.get("question_type"))
                        if completed_question_type is not None:
                            break
                    if completed_question_type is not None:
                        break
        if completed_question_type is None:
            completed_question_type = _normalize_review_question_type(update.question_type)
        if claimed:
            db.add(ReviewLog(
                openid=user.openid,
                item_type=update.item_type,
                item_id=update.item_id,
                mastery=4 if passed else 0,
                question_type=completed_question_type,
                reviewed_at=now,
            ))
            update_legacy_study_day(user, now)
        feedback = event.finish(db, applied=claimed)
        db.commit()
        return ReviewCompleteResponse(updated=int(claimed), study_streak=user.study_streak or 0,
            memory_results=decisions, achievement_feedback=feedback)
    if mode != "disabled":
        public_typed_item(db, update.item_type, update.item_id)
        if not has_formal_progress(db, user.openid, update.item_type, update.item_id):
            raise ValueError("review requires formally learned content")
        if update.mastered_30d:
            current = mark_review_mastered_30d(db, user, update.item_type, update.item_id, now)
            decisions = [{"item_type": update.item_type, "item_id": update.item_id, "current": current}]
            log_mastery = 4
        else:
            decisions = legacy_outcomes(db, user, "review", [(update.item_type, update.item_id, update.mastery == 0)], now)
            log_mastery = update.mastery
        db.add(ReviewLog(
            openid=user.openid,
            item_type=update.item_type,
            item_id=update.item_id,
            mastery=log_mastery,
            question_type=_normalize_review_question_type(update.question_type),
            reviewed_at=now,
        ))
        update_legacy_study_day(user, now)
        feedback = event.finish(db, applied=True)
        db.commit()
        return ReviewCompleteResponse(updated=1, study_streak=user.study_streak or 0,
            memory_results=decisions, capability_refresh=True, achievement_feedback=feedback)

    if update.item_type == "phrase":
        record = (
            db.query(UserProgress)
            .filter(
                UserProgress.openid == user.openid,
                UserProgress.phrase_id == update.item_id,
            )
            .first()
        )
    elif update.item_type == "word":
        record = (
            db.query(UserProgress)
            .filter(
                UserProgress.openid == user.openid,
                UserProgress.word_id == update.item_id,
            )
            .first()
        )
    else:
        record = None

    next_review_at = None
    updated = 0
    model = Phrase if update.item_type == "phrase" else Word
    if record and not record.review_excluded and 0 <= update.mastery <= 5 and db.query(model.id).filter(model.id == update.item_id, public_item(model)).first() is not None:
        if update.mastered_30d:
            record.mastery = 5
            record.review_excluded = False
            next_review_at = now + timedelta(days=30)
            log_mastery = 4
        else:
            record.mastery = update.mastery
            next_review_at = calculate_next_review_at(update.mastery, (record.review_count or 0) + 1, now)
            log_mastery = update.mastery
        record.review_count = (record.review_count or 0) + 1
        record.last_review = now
        record.next_review = next_review_at
        db.add(
            ReviewLog(
                openid=user.openid,
                item_type=update.item_type,
                item_id=update.item_id,
                mastery=log_mastery,
                question_type=_normalize_review_question_type(update.question_type),
                reviewed_at=now,
            )
        )
        updated = 1

    if updated:
        update_legacy_study_day(user, now)

    feedback = event.finish(db, applied=bool(updated))
    db.commit()
    return ReviewCompleteResponse(
        updated=updated,
        next_review_at=next_review_at,
        study_streak=user.study_streak or 0,
        achievement_feedback=feedback,
    )


@router.get("/progress/summary", response_model=ProgressSummary)
def get_progress_summary(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Legacy progress summary used by the profile page."""
    total_phrases = db.query(func.count(Phrase.id)).filter(public_item(Phrase)).scalar() or 0
    total_words = db.query(func.count(Word.id)).filter(public_item(Word)).scalar() or 0

    counts = public_memory(db, user.openid).counts if memory_enabled(db) else None
    if counts is not None:
        mastered_words, mastered_phrases = counts["mastered_words"], counts["mastered_phrases"]
    else:
        mastered_phrases = (
            db.query(func.count(UserProgress.id))
            .filter(
                UserProgress.openid == user.openid,
                UserProgress.phrase_id.isnot(None),
                UserProgress.mastery >= 4,
                public_progress(),
            )
            .scalar()
            or 0
        )
        mastered_words = (
            db.query(func.count(UserProgress.id))
            .filter(
                UserProgress.openid == user.openid,
                UserProgress.word_id.isnot(None),
                UserProgress.mastery >= 4,
                public_progress(),
            )
            .scalar()
            or 0
        )

    total_quiz = (
        db.query(func.count(QuizRecord.id))
        .filter(QuizRecord.openid == user.openid)
        .scalar()
        or 0
    )
    correct_count = (
        db.query(func.count(QuizRecord.id))
        .filter(QuizRecord.openid == user.openid, QuizRecord.correct == True)
        .scalar()
        or 0
    )
    avg_accuracy = round((correct_count / total_quiz) * 100, 1) if total_quiz > 0 else 0.0
    snapshot = activity_snapshot(user.openid, db, datetime.now(timezone.utc))
    active_streak_days, last_active_date, today_activity, streak_sources = snapshot.summary()

    return ProgressSummary(
        memory=MemoryCounts(**counts) if counts is not None else None,
        study_streak=user.study_streak or 0,
        total_study_days=max(user.total_study_days or 0, len(snapshot.active_dates)),
        total_phrases=total_phrases,
        total_words=total_words,
        mastered_phrases=mastered_phrases,
        mastered_words=mastered_words,
        total_quiz=total_quiz,
        avg_accuracy=avg_accuracy,
        active_streak_days=active_streak_days,
        last_active_date=last_active_date,
        today_activity=today_activity,
        streak_sources=streak_sources,
    )


@router.get("/progress/calendar", response_model=list[CalendarDay])
def get_progress_calendar(
    year: int,
    month: int,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Legacy monthly calendar endpoint."""
    start, end = _month_range(year, month)
    start_date = start.date()
    end_date = end.date()

    records = (
        db.query(UserProgress.last_review)
        .filter(
            UserProgress.openid == user.openid,
            UserProgress.last_review.isnot(None),
            UserProgress.last_review >= start,
            UserProgress.last_review < end,
        )
        .distinct()
        .all()
    )

    studied_dates = {record[0].date() for record in records}

    days = []
    current = start_date
    while current < end_date:
        days.append(
            CalendarDay(
                date=current,
                studied=current in studied_dates,
            )
        )
        current += timedelta(days=1)

    return days


def _memory_due(db, user, activity_id, memory_version, now, queue_filter="due", item_keys=None, mode="active", limit=DEFAULT_REVIEW_BATCH_SIZE):
    if queue_filter not in QUEUE_FILTERS:
        raise HTTPException(422, "invalid memory queue filter")
    selected = public_memory(db, user.openid, now).select(queue_filter)
    if item_keys:
        keys = set(item_keys.split(","))
        selected = [item for item in selected if f"{item.state.item_type}:{item.state.item_id}" in keys]
        if len(selected) != len(keys):
            raise HTTPException(422, "selection contains missing, hidden or out-of-filter items")
    elif queue_filter == "due":
        selected = _prioritize_due_items(selected, _shanghai_date(now))
    phrase_pool = db.query(Phrase).filter(public_item(Phrase)).all()
    word_pool = db.query(Word).filter(public_item(Word)).all()
    learned_phrase_pool, learned_word_pool = _learned_review_pools(db, user.openid, phrase_pool, word_pool)
    batch_selected = selected[:limit]
    recent_types_by_key = _recent_review_question_types(
        db,
        user.openid,
        [(p.state.item_type, p.state.item_id) for p in batch_selected],
    )
    items = []
    checks = []
    for projected in batch_selected:
        state, target = projected.state, projected.target
        record = SimpleNamespace(mastery=state.step,
            next_review=datetime.combine(state.due_on, time.min, tzinfo=SHANGHAI_TZ))
        phrase = target if state.item_type == "phrase" else None
        word = target if state.item_type == "word" else None
        item = _build_review_item(
            record, phrase, word, phrase_pool, word_pool, learned_phrase_pool, learned_word_pool,
            recent_question_types=recent_types_by_key.get((state.item_type, state.item_id)),
        )
        item.memory = projected.data
        if not item.review_quizzes:
            fallback = item.stage2_quiz
            correct = next(o["text"] for o in fallback["options"] if o["key"] == fallback["answer"])
            item.review_quizzes = [{"question_id": item.id,
                "question_type": f"{item.item_type}_meaning_choice", "interaction_type": "choice",
                "prompt": fallback["question"], "accepted_answers": [correct],
                "options": [{**o, "is_answer": o["key"] == fallback["answer"]} for o in fallback["options"]]}]
        for index, question in enumerate(item.review_quizzes):
            question["check_id"] = f"{item.item_type}:{item.id}:{index}"
            checks.append({"check_id": question["check_id"], "item_type": item.item_type,
                "item_id": item.id, "kind": "text", "accepted_answers": question["accepted_answers"],
                "question_type": question["question_type"]})
        items.append(item)
        if len(items) >= limit:
            break
    response = ReviewDueResponse(items=items, total=len(selected), queue_filter=queue_filter, policy_mode=mode)
    if memory_version == 2 and items:
        if not activity_id:
            raise ValueError("stable activity_id required")
        response.memory_activity = MemoryActivityContext(activity_id=activity_id, source="review")
        for item in response.items:
            for question in item.review_quizzes:
                question["memory_activity"] = response.memory_activity.model_dump(mode="json")
        issue_activity(db, user, activity_id, "review", checks, {"queue_filter": queue_filter, "item_keys": item_keys, "limit": limit}, response.model_dump(mode="json"), now)
    db.commit()
    return response


@router.get("/excluded", response_model=ExcludedReviewListResponse)
def get_excluded_reviews(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """List items marked as known/mastered and excluded from future reviews."""
    items: list[ExcludedReviewItem] = []
    if memory_enabled(db):
        for projected in public_memory(db, user.openid).select("review_excluded"):
            items.append(ExcludedReviewItem(
                item_type=projected.state.item_type,
                item_id=projected.state.item_id,
                text=projected.data["text"],
                meaning=projected.data.get("meaning"),
            ))
    else:
        rows = (
            db.query(UserProgress)
            .filter(
                UserProgress.openid == user.openid,
                UserProgress.review_excluded == True,
                public_progress(),
            )
            .order_by(UserProgress.id.desc())
            .all()
        )
        seen: set[tuple[str, int]] = set()
        word_ids = [r.word_id for r in rows if r.word_id]
        phrase_ids = [r.phrase_id for r in rows if r.phrase_id]
        words = {w.id: w for w in db.query(Word).filter(Word.id.in_(word_ids)).all()} if word_ids else {}
        phrases = {p.id: p for p in db.query(Phrase).filter(Phrase.id.in_(phrase_ids)).all()} if phrase_ids else {}
        for row in rows:
            if row.word_id and row.word_id in words and ("word", row.word_id) not in seen:
                seen.add(("word", row.word_id))
                w = words[row.word_id]
                items.append(ExcludedReviewItem(item_type="word", item_id=w.id, text=w.word, meaning=w.meaning))
            elif row.phrase_id and row.phrase_id in phrases and ("phrase", row.phrase_id) not in seen:
                seen.add(("phrase", row.phrase_id))
                p = phrases[row.phrase_id]
                items.append(ExcludedReviewItem(item_type="phrase", item_id=p.id, text=p.phrase, meaning=p.meaning))
    return ExcludedReviewListResponse(items=items, total=len(items))


@router.post("/restore")
@activity_transaction
def restore_excluded_review(
    payload: RestoreReviewRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Restore an excluded item back into the review schedule (due tomorrow)."""
    now = datetime.now(timezone.utc)
    user = lock_achievement_user(user, db)
    public_typed_item(db, payload.item_type, payload.item_id)
    progress_col = UserProgress.phrase_id if payload.item_type == "phrase" else UserProgress.word_id
    records = (
        db.query(UserProgress)
        .filter(UserProgress.openid == user.openid, progress_col == payload.item_id)
        .all()
    )
    if memory_enabled(db):
        current = restore_memory_review(db, user, payload.item_type, payload.item_id, now)
        due_dt = datetime.combine(date.fromisoformat(current["due_on"]), time.min, tzinfo=SHANGHAI_TZ)
        for rec in records:
            rec.review_excluded = False
            rec.mastery = current["step"]
            rec.next_review = due_dt
    else:
        if not records:
            raise HTTPException(status_code=404, detail="未找到学习记录")
        due_dt = now + timedelta(days=1)
        for rec in records:
            rec.review_excluded = False
            rec.mastery = 3
            rec.next_review = due_dt
    db.commit()
    return {"restored": True, "item_type": payload.item_type, "item_id": payload.item_id}

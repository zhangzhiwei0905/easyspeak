"""Quiz system - generate questions, submit answers, and track stats."""
from app.schemas.memory_activity import MemoryActivityContext

import asyncio
import json
import logging
import random
import re
from urllib.parse import unquote
from collections import defaultdict
from datetime import datetime, time, timedelta, timezone
from typing import Callable, Iterable, Optional
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session, joinedload

from app.categories import CATEGORY_LABELS, CATEGORY_ORDER
from app.database import get_db
from app.models.daily import DailyContent
from app.models.memory import MemoryPolicy
from app.models.phrase import Phrase
from app.models.quiz import QuizRecord
from app.models.user import User
from app.utils.activity import LATE_NIGHT_CUTOFF_HOUR, _calculate_active_streak_days, study_business_date
from app.utils.publication import public_item, public_filters
from app.models.word import Word
from app.routers.auth import get_current_user
from app.schemas.quiz import (
    QuizGenerateRequest,
    QuizOption,
    QuizQuestion,
    QuizResult,
    QuizResultItem,
    QuizCategoryItem,
    QuizStats,
    QuizSubmitRequest,
    QuizThemeItem,
)
from app.utils.phrase_meaning import (
    get_phrase_learning_explanation,
    get_phrase_short_meaning,
)
from app.utils.word_enrichment import parse_context_meanings
from app.models.distractor_cache import DistractorCache
from app.utils.distractors import (
    cache_key as _distractor_cache_key,
    clean_distractors,
    fallback_distractors,
    get_challenging_distractors,
    text_similarity,
)
from app.utils.achievements import AchievementEvent, lock_achievement_user
from app.utils.memory_activity import (
    activity_transaction, apply_submission, claim_final, existing_activity, grade_answer,
    issue_activity, legacy_outcomes, policy_mode, public_typed_item, remember_first_answer,
)
from app.schemas.memory_activity import MemoryAnswer

logger = logging.getLogger(__name__)

router = APIRouter()
SHANGHAI_TZ = ZoneInfo("Asia/Shanghai")
WEEKLY_QUIZ_GOAL = 50

DEFAULT_QUESTION_TYPES = [
    "phrase_meaning_choice",
    "word_meaning_choice",
    "word_phonetic_choice",
    "meaning_to_word_choice",
    "word_context_choice",
    "phrase_fill_input",
    "phrase_listening_choice",
    "meaning_to_phrase_choice",
    "phrase_reorder",
]
MAX_WRONG_REVIEW_COUNT = 20
WORD_CONTEXT_LABELS = {
    "hotel": "酒店场景",
    "phone": "电话沟通",
    "email": "邮件表达",
}


def _normalize_category_filters(values: Optional[list[str]]) -> list[str]:
    if not values:
        return []

    label_to_key = {label: key for key, label in CATEGORY_LABELS.items()}
    normalized = []
    seen = set()
    for raw in values:
        decoded = str(raw or "")
        for _ in range(2):
            next_decoded = unquote(decoded)
            if next_decoded == decoded:
                break
            decoded = next_decoded
        for part in decoded.split(","):
            value = part.strip()
            if not value:
                continue
            key = label_to_key.get(value, value)
            if key not in seen:
                seen.add(key)
                normalized.append(key)
    return normalized


def _record_answered_at(record: QuizRecord) -> datetime:
    answered_at = record.answered_at
    if answered_at.tzinfo is None:
        return answered_at.replace(tzinfo=timezone.utc)
    return answered_at


def _quiz_record_shanghai_date(record: QuizRecord):
    return study_business_date(_record_answered_at(record))


def _weekly_quiz_range(now: datetime) -> tuple[datetime, datetime]:
    business_today = study_business_date(now)
    week_start_date = business_today - timedelta(days=business_today.weekday())
    week_start = datetime.combine(week_start_date, time(LATE_NIGHT_CUTOFF_HOUR), tzinfo=SHANGHAI_TZ)
    week_end = week_start + timedelta(days=7)
    return week_start.astimezone(timezone.utc), week_end.astimezone(timezone.utc)


def _calculate_quiz_streak_days(records: list[QuizRecord], now: datetime) -> int:
    answered_dates = {_quiz_record_shanghai_date(record) for record in records}
    if not answered_dates:
        return 0
    return _calculate_active_streak_days(answered_dates, now)


def _normalize_answer(text: Optional[str]) -> str:
    if not text:
        return ""
    return " ".join(text.strip().lower().split())


def _unique_texts(values: Iterable[str]) -> list[str]:
    seen = set()
    unique = []
    for value in values:
        normalized = _normalize_answer(value)
        if not normalized or normalized in seen:
            continue
        seen.add(normalized)
        unique.append(value)
    return unique


def _get_distractors(correct: str, all_items: Iterable[str], count: int = 3) -> list[str]:
    candidates = [
        item for item in _unique_texts(all_items)
        if _normalize_answer(item) != _normalize_answer(correct)
    ]
    random.shuffle(candidates)
    return candidates[:count]


def _make_choice_options(correct_text: str, distractors: list[str]) -> Optional[list[QuizOption]]:
    if len(distractors) < 3:
        return None

    options_raw = [correct_text] + distractors[:3]
    random.shuffle(options_raw)
    return [
        QuizOption(key=chr(65 + index), text=text, is_answer=_normalize_answer(text) == _normalize_answer(correct_text))
        for index, text in enumerate(options_raw)
    ]


def _get_phrase_examples(phrase: Phrase) -> list[str]:
    return [example for example in [phrase.example_1, phrase.example_2, phrase.example_3] if example]


def _get_word_context_label(context_key: Optional[str]) -> str:
    value = str(context_key or "").strip()
    if not value:
        return "常见语境"
    return WORD_CONTEXT_LABELS.get(value.lower(), value)


def _build_phrase_meaning_question(phrase: Phrase, phrase_pool: list[Phrase], ai_distractors: Optional[list[str]] = None) -> Optional[QuizQuestion]:
    meaning = get_phrase_short_meaning(phrase)
    if not meaning:
        return None

    # Use AI-generated distractors if available, otherwise fall back to pool
    if ai_distractors and len(ai_distractors) >= 3:
        distractors = ai_distractors[:3]
    else:
        distractor_pool = [item for item in [get_phrase_short_meaning(entry) for entry in phrase_pool] if item]
        distractors = _get_distractors(meaning, distractor_pool)

    options = _make_choice_options(meaning, distractors)
    if not options:
        return None

    return QuizQuestion(
        question_id=phrase.id,
        question_type="phrase_meaning_choice",
        interaction_type="choice",
        prompt=f'"{phrase.phrase}" 是什么意思？',
        options=options,
        accepted_answers=[meaning],
        hint=get_phrase_learning_explanation(phrase),
        item_type="phrase",
        tts_text=phrase.phrase,
        meaning=get_phrase_short_meaning(phrase),
    )


def _build_word_phonetic_question(word: Word, word_pool: list[Word], ai_distractors: Optional[list[str]] = None) -> Optional[QuizQuestion]:
    if ai_distractors and len(ai_distractors) >= 3:
        distractors = ai_distractors[:3]
    else:
        # 兜底不再随机取词：按音标串相近度排序，挑发音/长度易混的候选，
        # 随机词与目标音标毫无关系时一眼就能排除
        target = (word.phonetic or word.word or "").strip()
        scored = [
            (text_similarity(target, (item.phonetic or item.word or "").strip()), item.word)
            for item in word_pool
            if item.word and item.id != word.id
        ]
        scored.sort(key=lambda pair: pair[0], reverse=True)
        distractors = [
            candidate for candidate in _unique_texts(text for _, text in scored)
            if _normalize_answer(candidate) != _normalize_answer(word.word)
        ][:3]
    options = _make_choice_options(word.word, distractors)
    if not options:
        return None

    return QuizQuestion(
        question_id=word.id,
        question_type="word_phonetic_choice",
        interaction_type="choice",
        prompt=f'{word.phonetic} 对应哪个单词？',
        options=options,
        accepted_answers=[word.word],
        hint=word.meaning,
        item_type="word",
        tts_text=word.word,
        meaning=word.meaning,
    )


def _build_word_meaning_question(word: Word, word_pool: list[Word], ai_distractors: Optional[list[str]] = None) -> Optional[QuizQuestion]:
    meaning = word.meaning or ""
    if not meaning:
        return None

    distractors = ai_distractors[:3] if ai_distractors and len(ai_distractors) >= 3 else _get_distractors(meaning, [item.meaning for item in word_pool if item.meaning])
    options = _make_choice_options(meaning, distractors)
    if not options:
        return None

    return QuizQuestion(
        question_id=word.id,
        question_type="word_meaning_choice",
        interaction_type="choice",
        prompt=f'{word.word} 是什么意思？',
        options=options,
        accepted_answers=[meaning],
        hint=word.example,
        item_type="word",
        tts_text=word.word,
        meaning=word.meaning,
        explanation=word.usage_note,
    )


def _build_meaning_to_word_question(word: Word, word_pool: list[Word], ai_distractors: Optional[list[str]] = None) -> Optional[QuizQuestion]:
    meaning = word.meaning or ""
    if not meaning or not word.word:
        return None

    distractors = ai_distractors[:3] if ai_distractors and len(ai_distractors) >= 3 else _get_distractors(word.word, [item.word for item in word_pool if item.word])
    options = _make_choice_options(word.word, distractors)
    if not options:
        return None

    return QuizQuestion(
        question_id=word.id,
        question_type="meaning_to_word_choice",
        interaction_type="choice",
        prompt=f'哪个英文单词表示「{meaning}」？',
        options=options,
        accepted_answers=[word.word],
        hint=None,
        item_type="word",
        tts_text=word.word,
        meaning=word.meaning,
        explanation=word.usage_note,
    )


def _build_word_context_question(word: Word, word_pool: list[Word], ai_distractors: Optional[list[str]] = None) -> Optional[QuizQuestion]:
    contexts = parse_context_meanings(word.context_meanings)
    context = contexts[0] if contexts else None
    correct = (context or {}).get("meaning") or word.meaning or ""
    if not correct:
        return None

    # 干扰池混入其他词的语境释义：正确答案来自语境释义，干扰项若只有常规释义，
    # 句式/风格差异（如统一的开头词）会让答案不用读题就能认出
    fallback_pool = [item.meaning for item in word_pool if item.meaning]
    fallback_pool += [
        m for m in (
            (parse_context_meanings(item.context_meanings) or [{}])[0].get("meaning")
            for item in word_pool
        ) if m
    ]
    distractors = ai_distractors[:3] if ai_distractors and len(ai_distractors) >= 3 else _get_distractors(correct, fallback_pool)
    options = _make_choice_options(correct, distractors)
    if not options:
        return None

    if context:
        prompt = f'在「{_get_word_context_label(context.get("context"))}」这个语境中，{word.word} 更接近哪个意思？'
        hint = context.get("example") or word.example
    else:
        prompt = f'结合常见用法，{word.word} 更接近哪个意思？'
        hint = word.example

    return QuizQuestion(
        question_id=word.id,
        question_type="word_context_choice",
        interaction_type="choice",
        prompt=prompt,
        options=options,
        accepted_answers=[correct],
        hint=hint,
        item_type="word",
        tts_text=word.word,
        meaning=word.meaning,
        explanation=word.usage_note,
    )


def _build_phrase_fill_input_question(phrase: Phrase, phrase_pool: list[Phrase] = None) -> Optional[QuizQuestion]:
    example = next((item for item in _get_phrase_examples(phrase) if _normalize_answer(phrase.phrase) in _normalize_answer(item)), None)
    if not example:
        return None

    blanked = re.sub(re.escape(phrase.phrase), "______", example, flags=re.IGNORECASE)
    if blanked == example:
        return None
    # 挖空后剩余语境太短（例句≈短语本身），题目没有辨析价值，跳过
    if len(re.sub(r"[\s_]", "", blanked)) < 8:
        return None

    # Build candidate options (correct phrase + 3 distractors)
    if phrase_pool:
        all_texts = list(set(p.phrase for p in phrase_pool if p.phrase and _normalize_answer(p.phrase) != _normalize_answer(phrase.phrase)))
        random.shuffle(all_texts)
        distractors = all_texts[:3]
    else:
        distractors = []

    options_raw = [phrase.phrase] + distractors
    random.shuffle(options_raw)
    options = [
        QuizOption(key=chr(65 + i), text=text, is_answer=_normalize_answer(text) == _normalize_answer(phrase.phrase))
        for i, text in enumerate(options_raw)
    ]

    if len(options) < 2:
        return None

    return QuizQuestion(
        question_id=phrase.id,
        question_type="phrase_fill_input",
        interaction_type="choice",
        prompt=f"根据语境，选择合适的短语填入空白处。\n{blanked}",
        options=options,
        accepted_answers=[phrase.phrase],
        hint=get_phrase_learning_explanation(phrase),
        item_type="phrase",
        tts_text=phrase.phrase,
        meaning=get_phrase_short_meaning(phrase),
        explanation=get_phrase_learning_explanation(phrase),
    )


def _build_phrase_listening_question(phrase: Phrase, phrase_pool: list[Phrase], ai_distractors: Optional[list[str]] = None) -> Optional[QuizQuestion]:
    meaning = get_phrase_short_meaning(phrase)
    if not meaning:
        return None

    if ai_distractors and len(ai_distractors) >= 3:
        distractors = ai_distractors[:3]
    else:
        distractor_pool = [item for item in [get_phrase_short_meaning(entry) for entry in phrase_pool] if item]
        distractors = _get_distractors(meaning, distractor_pool)

    options = _make_choice_options(meaning, distractors)
    if not options:
        return None

    return QuizQuestion(
        question_id=phrase.id,
        question_type="phrase_listening_choice",
        interaction_type="listening_choice",
        prompt="听发音，选择这个短语的含义",
        options=options,
        accepted_answers=[meaning],
        hint=get_phrase_learning_explanation(phrase),
        item_type="phrase",
        tts_text=phrase.phrase,
        meaning=get_phrase_short_meaning(phrase),
        explanation=get_phrase_learning_explanation(phrase),
    )


def _build_meaning_to_phrase_question(phrase: Phrase, phrase_pool: list[Phrase], ai_distractors: Optional[list[str]] = None) -> Optional[QuizQuestion]:
    meaning = get_phrase_short_meaning(phrase)
    if not meaning:
        return None

    if ai_distractors and len(ai_distractors) >= 3:
        distractors = ai_distractors[:3]
    else:
        distractor_pool = [p.phrase for p in phrase_pool if p.phrase and _normalize_answer(p.phrase) != _normalize_answer(phrase.phrase)]
        distractors = _get_distractors(phrase.phrase, distractor_pool)
    options = _make_choice_options(phrase.phrase, distractors)
    if not options:
        return None

    return QuizQuestion(
        question_id=phrase.id,
        question_type="meaning_to_phrase_choice",
        interaction_type="choice",
        prompt=f'哪个短语表示「{meaning}」？',
        options=options,
        accepted_answers=[phrase.phrase],
        hint=get_phrase_learning_explanation(phrase),
        item_type="phrase",
        tts_text=phrase.phrase,
        meaning=get_phrase_short_meaning(phrase),
        explanation=get_phrase_learning_explanation(phrase),
    )


def _build_phrase_reorder_question(phrase: Phrase) -> Optional[QuizQuestion]:
    meaning = get_phrase_short_meaning(phrase)
    if not phrase.phrase or len(phrase.phrase.strip().split()) < 2 or not meaning:
        return None

    words = phrase.phrase.strip().split()
    shuffled = words.copy()
    # Ensure the shuffle actually changes the order
    for _ in range(10):
        random.shuffle(shuffled)
        if shuffled != words:
            break
    if shuffled == words:
        return None

    options = [
        QuizOption(key=chr(65 + i), text=w, is_answer=False)
        for i, w in enumerate(shuffled)
    ]

    return QuizQuestion(
        question_id=phrase.id,
        question_type="phrase_reorder",
        interaction_type="reorder",
        prompt=f"请根据中文意思「{meaning}」，选择下面乱序的英文单词并按正确顺序排列。",
        options=options,
        accepted_answers=[phrase.phrase],
        hint=None,
        item_type="phrase",
        tts_text=phrase.phrase,
        meaning=get_phrase_short_meaning(phrase),
        explanation=get_phrase_learning_explanation(phrase),
    )


def _question_from_item(
    question_type: str,
    question_id: int,
    db: Session,
    phrase_pool: list[Phrase],
    word_pool: list[Word],
    require_public: bool = True,
    phrase_by_id: Optional[dict[int, Phrase]] = None,
    word_by_id: Optional[dict[int, Word]] = None,
) -> Optional[QuizQuestion]:
    item_type, _ = _quiz_type_to_item_info(question_type)
    model = Phrase if item_type == "phrase" else Word
    if item_type == "phrase":
        if phrase_by_id is not None:
            phrase = phrase_by_id.get(question_id)
        else:
            if require_public and \
                    db.query(model.id).filter(model.id == question_id, public_item(model)).first() is None:
                return None
            phrase = db.query(Phrase).filter(Phrase.id == question_id).first()
        if not phrase:
            return None
        if question_type == "phrase_meaning_choice":
            return _build_phrase_meaning_question(phrase, phrase_pool)
        if question_type == "phrase_fill_input":
            return _build_phrase_fill_input_question(phrase, phrase_pool)
        if question_type == "phrase_listening_choice":
            return _build_phrase_listening_question(phrase, phrase_pool)
        if question_type == "meaning_to_phrase_choice":
            return _build_meaning_to_phrase_question(phrase, phrase_pool)
        if question_type == "phrase_reorder":
            return _build_phrase_reorder_question(phrase)
        return None
    if item_type == "word":
        if word_by_id is not None:
            word = word_by_id.get(question_id)
        else:
            if require_public and \
                    db.query(model.id).filter(model.id == question_id, public_item(model)).first() is None:
                return None
            word = db.query(Word).filter(Word.id == question_id).first()
        if not word:
            return None
        if question_type == "word_meaning_choice":
            return _build_word_meaning_question(word, word_pool)
        if question_type == "word_phonetic_choice":
            return _build_word_phonetic_question(word, word_pool) if word.phonetic else None
        if question_type == "meaning_to_word_choice":
            return _build_meaning_to_word_question(word, word_pool)
        if question_type == "word_context_choice":
            return _build_word_context_question(word, word_pool)
    return None


def _get_question_meta(question_id: int, question_type: str, db: Session) -> dict:
    item_type, _ = _quiz_type_to_item_info(question_type)
    phrase = db.query(Phrase).filter(
        Phrase.id == question_id, public_item(Phrase),
    ).first() if item_type == "phrase" else None
    if phrase:
        meaning = get_phrase_short_meaning(phrase) or phrase.phrase
        explanation = get_phrase_learning_explanation(phrase)
        if question_type == "phrase_fill_input":
            question = _build_phrase_fill_input_question(phrase)
            meta = {
                "prompt": question.prompt if question else "补全短语",
                "correct_answer": phrase.phrase,
                "hint": explanation,
            }
        elif question_type == "phrase_listening_choice":
            meta = {
                "prompt": "听发音，选择这个短语的含义",
                "correct_answer": meaning,
                "hint": explanation,
            }
        elif question_type == "meaning_to_phrase_choice":
            meta = {
                "prompt": f'哪个短语表示「{meaning}」？',
                "correct_answer": phrase.phrase,
                "hint": explanation,
            }
        elif question_type == "phrase_reorder":
            meta = {
                "prompt": f'请根据中文意思「{meaning}」，选择下面乱序的英文单词并按正确顺序排列。',
                "correct_answer": phrase.phrase,
                "hint": None,
            }
        else:
            meta = {
                "prompt": f'"{phrase.phrase}" 是什么意思？',
                "correct_answer": meaning,
                "hint": explanation,
            }
        return {
            **meta,
            "tts_text": phrase.phrase,
            "meaning": meaning,
            "explanation": explanation,
        }

    word = db.query(Word).filter(
        Word.id == question_id, public_item(Word),
    ).first() if item_type == "word" else None
    if word:
        if question_type == "word_meaning_choice":
            meta = {
                "prompt": f'{word.word} 是什么意思？',
                "correct_answer": word.meaning or "",
                "hint": word.example or word.usage_note,
            }
        elif question_type == "meaning_to_word_choice":
            meta = {
                "prompt": f'哪个英文单词表示「{word.meaning or ""}」？',
                "correct_answer": word.word,
                "hint": None,
            }
        elif question_type == "word_context_choice":
            contexts = parse_context_meanings(word.context_meanings)
            context = contexts[0] if contexts else None
            meta = {
                "prompt": f'在「{_get_word_context_label(context.get("context")) if context else "常见语境"}」这个语境中，{word.word} 更接近哪个意思？',
                "correct_answer": (context or {}).get("meaning") or word.meaning or "",
                "hint": (context or {}).get("example") or word.example or word.usage_note,
            }
        else:
            meta = {
                "prompt": f'{word.phonetic or ""} 对应哪个单词？',
                "correct_answer": word.word,
                "hint": word.meaning,
            }
        return {
            **meta,
            "tts_text": word.word,
            "meaning": word.meaning or "",
            "explanation": word.usage_note or word.example,
        }

    return {
        "prompt": "",
        "correct_answer": "",
        "hint": None,
        "tts_text": None,
        "meaning": None,
        "explanation": None,
    }


def _question_target_language(question_type: str) -> Optional[str]:
    if question_type in {"phrase_meaning_choice", "phrase_listening_choice", "word_meaning_choice", "word_context_choice"}:
        return "zh"
    if question_type in {"meaning_to_phrase_choice", "word_phonetic_choice", "meaning_to_word_choice"}:
        return "en"
    return None


def _fallback_pool_for_question(question_type: str, phrase_pool: list[Phrase], word_pool: list[Word]) -> list[str]:
    if question_type in {"phrase_meaning_choice", "phrase_listening_choice"}:
        return [value for value in [get_phrase_short_meaning(item) for item in phrase_pool] if value]
    if question_type in {"meaning_to_phrase_choice", "phrase_fill_input"}:
        return [item.phrase for item in phrase_pool if item.phrase]
    if question_type in {"word_meaning_choice", "word_context_choice"}:
        # 语境释义混入干扰池，让 word_context_choice 的选项风格一致
        pool = [item.meaning for item in word_pool if item.meaning]
        pool += [
            m for m in (
                (parse_context_meanings(item.context_meanings) or [{}])[0].get("meaning")
                for item in word_pool
            ) if m
        ]
        return pool
    if question_type in {"word_phonetic_choice", "meaning_to_word_choice"}:
        return [item.word for item in word_pool if item.word]
    return []


def _quiz_prompt_context(question: QuizQuestion, db: Session) -> dict:
    if question.item_type == "phrase":
        phrase = db.query(Phrase).filter(Phrase.id == question.question_id).first()
        if not phrase:
            return {}
        return {
            "item_text": phrase.phrase,
            "meaning": get_phrase_short_meaning(phrase) or "",
            "example": phrase.example_1 or phrase.example_2 or phrase.example_3 or "",
        }

    word = db.query(Word).filter(Word.id == question.question_id).first()
    if not word:
        return {}
    return {
        "item_text": word.word,
        "meaning": word.meaning or "",
        "part_of_speech": word.part_of_speech or "",
        "example": word.example or "",
    }


def _rebuild_with_distractors(
    question: QuizQuestion,
    distractors: list[str],
    db: Session,
    phrase_pool: list[Phrase],
    word_pool: list[Word],
    phrase_by_id: Optional[dict[int, Phrase]] = None,
    word_by_id: Optional[dict[int, Word]] = None,
) -> Optional[QuizQuestion]:
    if question.item_type == "phrase":
        phrase = phrase_by_id.get(question.question_id) if phrase_by_id is not None else None
        if phrase is None and phrase_by_id is None:
            phrase = db.query(Phrase).filter(Phrase.id == question.question_id).first()
        if not phrase:
            return None
        if question.question_type == "phrase_meaning_choice":
            return _build_phrase_meaning_question(phrase, phrase_pool, distractors)
        if question.question_type == "phrase_listening_choice":
            return _build_phrase_listening_question(phrase, phrase_pool, distractors)
        if question.question_type == "meaning_to_phrase_choice":
            return _build_meaning_to_phrase_question(phrase, phrase_pool, distractors)
        if question.question_type == "phrase_fill_input":
            return _build_phrase_fill_input_question(phrase, phrase_pool)
        return None

    word = word_by_id.get(question.question_id) if word_by_id is not None else None
    if word is None and word_by_id is None:
        word = db.query(Word).filter(Word.id == question.question_id).first()
    if not word:
        return None
    if question.question_type == "word_meaning_choice":
        return _build_word_meaning_question(word, word_pool, distractors)
    if question.question_type == "meaning_to_word_choice":
        return _build_meaning_to_word_question(word, word_pool, distractors)
    if question.question_type == "word_context_choice":
        return _build_word_context_question(word, word_pool, distractors)
    # 音标题此前没接重建，AI 生成的近音干扰项被白白丢弃、题目一直用随机兜底
    if question.question_type == "word_phonetic_choice":
        return _build_word_phonetic_question(word, word_pool, distractors)
    return None


def _scoped_pools_for_item(
    question: QuizQuestion,
    phrase_pool: list[Phrase],
    word_pool: list[Word],
    db: Session,
) -> tuple[list[Phrase], list[Word]]:
    """干扰项候选池按主题分池：同一天内容 → 同大主题 → 全库。

    全库随机抽取会让「咖啡词表」混进「医疗语境」，题目一眼假；
    分池后干扰项与题目主题强相关，辨析才有训练价值。
    """
    model = Phrase if question.item_type == "phrase" else Word
    item = db.query(model).filter(model.id == question.question_id).first()
    if not item:
        return phrase_pool, word_pool
    cid = item.content_id
    p_same = [p for p in phrase_pool if p.content_id == cid]
    w_same = [w for w in word_pool if w.content_id == cid]
    if len(p_same) >= 5 and len(w_same) >= 6:
        return p_same, w_same
    row = db.query(DailyContent.category).filter(DailyContent.id == cid).first()
    if row:
        cat_ids = {
            r[0]
            for r in db.query(DailyContent.id).filter(DailyContent.category == row[0]).all()
        }
        seen_p = {p.id for p in p_same}
        seen_w = {w.id for w in w_same}
        return (
            p_same + [p for p in phrase_pool if p.content_id in cat_ids and p.id not in seen_p],
            w_same + [w for w in word_pool if w.content_id in cat_ids and w.id not in seen_w],
        )
    return phrase_pool, word_pool


def _future_item_texts(db: Session, allow_content_id: Optional[int] = None) -> list[str]:
    """未发布课程条目的文本（词/短语 + 释义）：干扰项黑名单，防止未来内容泄漏。

    allow_content_id 用于发布前预热：该课条目开放后就是公开的，不算未来内容。
    """
    texts: list[str] = []
    for model, columns in ((Phrase, (Phrase.phrase, Phrase.meaning)), (Word, (Word.word, Word.meaning))):
        query = db.query(*columns).filter(~public_item(model))
        if allow_content_id is not None:
            query = query.filter(model.content_id != allow_content_id)
        for row in query.all():
            texts.extend(value for value in row if value)
    return texts


async def _enhance_with_ai(questions: list[QuizQuestion], phrase_pool: list[Phrase], word_pool: list[Word], db: Session) -> list[QuizQuestion]:
    """Enhance selected choice questions from batched DistractorCache + local fallback (no blocking AI calls)."""
    if not questions:
        return questions

    forbidden = _future_item_texts(db)
    phrase_by_id = {p.id: p for p in phrase_pool}
    word_by_id = {w.id: w for w in word_pool}
    phrases_by_content: dict[int, list[Phrase]] = defaultdict(list)
    for phrase in phrase_pool:
        if phrase.content_id is not None:
            phrases_by_content[phrase.content_id].append(phrase)
    words_by_content: dict[int, list[Word]] = defaultdict(list)
    for word in word_pool:
        if word.content_id is not None:
            words_by_content[word.content_id].append(word)

    content_ids = set(phrases_by_content) | set(words_by_content)
    content_categories: dict[int, str] = {}
    phrases_by_category: dict[str, list[Phrase]] = defaultdict(list)
    words_by_category: dict[str, list[Word]] = defaultdict(list)
    if content_ids:
        for cid, category in db.query(DailyContent.id, DailyContent.category).filter(DailyContent.id.in_(content_ids)).all():
            if category:
                content_categories[cid] = category
                phrases_by_category[category].extend(phrases_by_content.get(cid, ()))
                words_by_category[category].extend(words_by_content.get(cid, ()))

    targets: list[tuple[int, QuizQuestion, str, str, str]] = []
    for index, question in enumerate(questions):
        target_language = _question_target_language(question.question_type)
        correct = question.accepted_answers[0] if question.accepted_answers else ""
        if target_language and correct:
            cache_key = _distractor_cache_key("quiz", question.question_id, question.question_type)
            targets.append((index, question, target_language, correct, cache_key))

    if not targets:
        return questions

    cache_entries: dict[str, DistractorCache] = {}
    for entry in (
        db.query(DistractorCache)
        .filter(DistractorCache.cache_key.in_({key for _, _, _, _, key in targets}))
        .all()
    ):
        if not entry.is_expired():
            cache_entries[entry.cache_key] = entry

    def scoped_pools(item_cid: Optional[int]) -> tuple[list[Phrase], list[Word]]:
        if not item_cid:
            return phrase_pool, word_pool
        p_same = phrases_by_content.get(item_cid, [])
        w_same = words_by_content.get(item_cid, [])
        if len(p_same) >= 5 and len(w_same) >= 6:
            return p_same, w_same
        category = content_categories.get(item_cid)
        if category:
            seen_p = {p.id for p in p_same}
            seen_w = {w.id for w in w_same}
            return (
                p_same + [p for p in phrases_by_category.get(category, ()) if p.id not in seen_p],
                w_same + [w for w in words_by_category.get(category, ()) if w.id not in seen_w],
            )
        return phrase_pool, word_pool

    for index, question, target_language, correct, cache_key in targets:
        item_obj = phrase_by_id.get(question.question_id) if question.item_type == "phrase" else word_by_id.get(question.question_id)
        item_cid = getattr(item_obj, "content_id", None)
        scoped_p, scoped_w = scoped_pools(item_cid)

        distractors: Optional[list[str]] = None
        entry = cache_entries.get(cache_key)
        if entry:
            try:
                raw = json.loads(entry.distractors_json)
            except (json.JSONDecodeError, TypeError):
                raw = []
            cleaned = clean_distractors(
                correct,
                raw,
                target_language,
                count=3,
                question_type=question.question_type,
                forbidden_pool=forbidden,
            )
            if len(cleaned) >= 3:
                distractors = cleaned

        if distractors is None:
            raw_fallback = _fallback_pool_for_question(question.question_type, scoped_p, scoped_w)
            safe_fallback = clean_distractors(
                correct,
                raw_fallback,
                target_language,
                max(len(raw_fallback), 3),
                question_type=question.question_type,
                forbidden_pool=forbidden,
            )
            distractors = fallback_distractors(
                correct,
                safe_fallback,
                target_language,
                count=3,
                question_type=question.question_type,
            )

        rebuilt = _rebuild_with_distractors(
            question,
            distractors,
            db,
            scoped_p,
            scoped_w,
            phrase_by_id=phrase_by_id if question.item_type == "phrase" and item_obj is not None else None,
            word_by_id=word_by_id if question.item_type == "word" and item_obj is not None else None,
        )
        if rebuilt:
            questions[index] = rebuilt

    return questions


# ==================== 发布时预热干扰项 ====================

def _prewarm_targets(db: Session, content_id: int) -> list[QuizQuestion]:
    """枚举一门课全部可出的选择题（choice 题型 × 条目）；预热与覆盖率检查共用。

    只含会走 AI 增强的题（_question_target_language 非空且有正确答案）。
    """
    phrase_pool = db.query(Phrase).filter(Phrase.content_id == content_id).all()
    word_pool = db.query(Word).filter(Word.content_id == content_id).all()
    if not phrase_pool and not word_pool:
        return []
    choice_types = [t for t in DEFAULT_QUESTION_TYPES if t.endswith("_choice")]
    candidates = _build_candidates(choice_types, phrase_pool, word_pool)
    # 预热发生在发布时，课程可能尚未到开放时间：绕过 public_item 可见性门槛，
    # 直接按条目构造（缓存键与正式出题一致）
    questions = _build_questions_from_candidates(
        list(candidates), len(candidates) or 1, db, phrase_pool, word_pool,
        require_public=False,
    )
    return [
        question for question in questions
        if _question_target_language(question.question_type)
        and question.accepted_answers and question.accepted_answers[0]
    ]


def _cached_prewarm_keys(db: Session, questions: list[QuizQuestion]) -> set[str]:
    keys = [_distractor_cache_key("quiz", q.question_id, q.question_type) for q in questions]
    if not keys:
        return set()
    return {
        row for (row,) in db.query(DistractorCache.cache_key)
        .filter(DistractorCache.cache_key.in_(keys)).all()
    }


def distractor_coverage(db: Session, content_id: int) -> tuple[int, int]:
    """(已预热数, 总数)。总数为 0 表示该课没有可 AI 增强的选择题。"""
    questions = _prewarm_targets(db, content_id)
    if not questions:
        return 0, 0
    cached = _cached_prewarm_keys(db, questions)
    keys = [_distractor_cache_key("quiz", q.question_id, q.question_type) for q in questions]
    return sum(1 for key in keys if key in cached), len(keys)


async def prewarm_content_distractors(
    db: Session,
    content_id: int,
    *,
    batch_size: int = 1,
    on_progress: Optional[Callable[[int, str], None]] = None,
) -> dict:
    """为该课全部选择题预热 AI 干扰项缓存（发布钩子/手动补齐/重试）。

    已缓存的组合直接跳过（不重复付费调用）；AI 失败的组合不写缓存，
    统计以处理后实际存在的键为准，允许重跑补齐。
    供应商对并发敏感（实测 6 并发大面积拒连），默认串行 + 请求间隔。
    """
    questions = _prewarm_targets(db, content_id)
    cached = _cached_prewarm_keys(db, questions)
    before = len(cached)
    pending = [
        question for question in questions
        if _distractor_cache_key("quiz", question.question_id, question.question_type) not in cached
    ]
    if on_progress:
        if not pending:
            on_progress(95, f"全部 {len(questions)} 题已有干扰项缓存，无需重复生成")
        else:
            on_progress(5, f"共 {len(questions)} 题，待生成 {len(pending)} 题 AI 干扰项…")
    # 干扰项校验是「未发布条目黑名单」语义：预热时本课尚未开放，须把本课
    # 条目从黑名单排除（开放后即公开）；正式出题时黑名单 = 全部未发布条目。
    phrase_pool: dict[int, Phrase] = {
        item.id: item for item in db.query(Phrase).filter(public_item(Phrase)).all()
    }
    word_pool: dict[int, Word] = {
        item.id: item for item in db.query(Word).filter(public_item(Word)).all()
    }
    for item in db.query(Phrase).filter(Phrase.content_id == content_id).all():
        phrase_pool[item.id] = item
    for item in db.query(Word).filter(Word.content_id == content_id).all():
        word_pool[item.id] = item
    phrase_list, word_list = list(phrase_pool.values()), list(word_pool.values())
    future_texts = _future_item_texts(db, allow_content_id=content_id)

    async def prewarm_one(question: QuizQuestion) -> None:
        scoped_p, scoped_w = _scoped_pools_for_item(question, phrase_list, word_list, db)
        context = _quiz_prompt_context(question, db)
        await get_challenging_distractors(
            db,
            scope="quiz",
            item_id=question.question_id,
            question_type=question.question_type,
            correct=question.accepted_answers[0],
            target_language=_question_target_language(question.question_type),
            fallback_pool=_fallback_pool_for_question(question.question_type, scoped_p, scoped_w),
            forbidden_pool=future_texts,
            prompt=question.prompt,
            **context,
        )

    for start in range(0, len(pending), batch_size):
        batch = pending[start:start + batch_size]
        results = await asyncio.gather(*(prewarm_one(q) for q in batch), return_exceptions=True)
        for outcome in results:
            if isinstance(outcome, Exception):
                logger.warning("distractor prewarm item failed: %s", outcome)
        db.commit()
        if on_progress and pending:
            processed = min(len(pending), start + len(batch))
            pct = min(95, 5 + int(processed / len(pending) * 90))
            on_progress(pct, f"正在生成 AI 干扰项（{processed}/{len(pending)} 题）…")
        if start + batch_size < len(pending):
            await asyncio.sleep(0.4)  # 请求间隔，避免触发供应商并发/频控拒连

    ready, total = distractor_coverage(db, content_id)
    return {"questions": total, "ready": ready, "newly": ready - before, "failed": total - ready}


def _weighted_sample(questions: list[QuizQuestion], count: int, user: User, db: Session) -> list[QuizQuestion]:
    """Sample questions weighted by user's weakness per type. Lower accuracy → higher weight."""
    if len(questions) <= count:
        random.shuffle(questions)
        return questions

    # Get per-type accuracy from user's quiz history
    records = (
        db.query(QuizRecord)
        .filter(QuizRecord.openid == user.openid)
        .order_by(QuizRecord.answered_at.desc())
        .limit(200)
        .all()
    )

    type_stats: dict[str, dict] = defaultdict(lambda: {"total": 0, "correct": 0})
    for record in records:
        type_stats[record.quiz_type]["total"] += 1
        if record.correct:
            type_stats[record.quiz_type]["correct"] += 1

    # Calculate weight per type: lower accuracy → higher weight (min 1.0)
    type_weights: dict[str, float] = {}
    for qtype, stats in type_stats.items():
        accuracy = stats["correct"] / stats["total"] if stats["total"] > 0 else 0.5
        type_weights[qtype] = max(1.0, 5.0 - 4.0 * accuracy)  # 0%→5.0, 50%→3.0, 100%→1.0

    # Assign weight to each question
    weighted = []
    for q in questions:
        w = type_weights.get(q.question_type, 3.0)  # Default weight for unseen types
        weighted.append((q, w))

    # Weighted reservoir sampling
    selected: list[QuizQuestion] = []
    remaining = list(weighted)
    for _ in range(count):
        if not remaining:
            break
        total_w = sum(w for _, w in remaining)
        r = random.uniform(0, total_w)
        cumulative = 0
        for i, (q, w) in enumerate(remaining):
            cumulative += w
            if cumulative >= r:
                selected.append(q)
                remaining.pop(i)
                break

    random.shuffle(selected)
    return selected


def _quiz_type_to_item_info(quiz_type: str) -> tuple[Optional[str], Optional[str]]:
    """Map quiz_type to (item_type, foreign_key_column)."""
    phrase_types = {
        "phrase_meaning_choice", "phrase_fill_input", "phrase_listening_choice",
        "meaning_to_phrase_choice", "phrase_reorder",
    }
    if quiz_type in phrase_types:
        return ("phrase", "phrase_id")
    if quiz_type in {"word_meaning_choice", "word_phonetic_choice", "meaning_to_word_choice", "word_context_choice"}:
        return ("word", "word_id")
    return (None, None)


def _latest_wrong_pairs(
    user: User,
    db: Session,
    *,
    records: Optional[list[QuizRecord]] = None,
) -> list[tuple[int, str]]:
    if records is None:
        records = (
            db.query(QuizRecord)
            .filter(QuizRecord.openid == user.openid)
            .order_by(QuizRecord.answered_at.desc(), QuizRecord.id.desc())
            .all()
        )

    latest_by_item = {}
    for record in records:
        kind, _ = _quiz_type_to_item_info(record.quiz_type)
        if kind is None:
            continue
        key = (kind, record.question_id)
        if key not in latest_by_item:
            latest_by_item[key] = record

    candidates = [
        (kind, question_id, record.quiz_type)
        for (kind, question_id), record in latest_by_item.items()
        if not record.correct
    ]
    if not candidates:
        return []

    phrase_ids = {qid for kind, qid, _ in candidates if kind == "phrase"}
    word_ids = {qid for kind, qid, _ in candidates if kind == "word"}
    public_phrases = {
        row[0]
        for row in db.query(Phrase.id).filter(Phrase.id.in_(phrase_ids), public_item(Phrase)).all()
    } if phrase_ids else set()
    public_words = {
        row[0]
        for row in db.query(Word.id).filter(Word.id.in_(word_ids), public_item(Word)).all()
    } if word_ids else set()

    return [
        (question_id, quiz_type)
        for kind, question_id, quiz_type in candidates
        if (kind == "phrase" and question_id in public_phrases)
        or (kind == "word" and question_id in public_words)
    ]


def _accuracy_percent(correct: int, total: int) -> float:
    if total <= 0:
        return 0.0
    return round((correct / total) * 100, 1)


def _count_eligible_questions(phrases: list[Phrase], words: list[Word]) -> int:
    """Fast O(N) count of buildable quiz questions without allocating QuizQuestion or running O(W^2) similarity."""
    p_meanings = [get_phrase_short_meaning(p) for p in phrases]
    unique_p_meanings = {_normalize_answer(m) for m in p_meanings if _normalize_answer(m)}
    unique_p_texts = {_normalize_answer(p.phrase) for p in phrases if _normalize_answer(p.phrase)}

    total = 0
    for phrase, meaning in zip(phrases, p_meanings):
        norm_meaning = _normalize_answer(meaning)
        norm_text = _normalize_answer(phrase.phrase)
        if norm_meaning and len(unique_p_meanings - {norm_meaning}) >= 3:
            total += 2
        if norm_meaning and norm_text and len(unique_p_texts - {norm_text}) >= 3:
            total += 1
        if norm_text and len(unique_p_texts - {norm_text}) >= 1:
            ex = next(
                (item for item in _get_phrase_examples(phrase) if norm_text in _normalize_answer(item)),
                None,
            )
            if ex:
                blanked = re.sub(re.escape(phrase.phrase), "______", ex, flags=re.IGNORECASE)
                if blanked != ex and len(re.sub(r"[\s_]", "", blanked)) >= 8:
                    total += 1
        words_in_phrase = phrase.phrase.strip().split() if phrase.phrase else []
        if norm_meaning and len(words_in_phrase) >= 2 and len(set(words_in_phrase)) >= 2:
            total += 1

    unique_w_meanings = {_normalize_answer(w.meaning) for w in words if _normalize_answer(w.meaning)}
    unique_w_texts = {_normalize_answer(w.word) for w in words if _normalize_answer(w.word)}
    context_pool = set(unique_w_meanings)
    first_ctx_meanings: list[str] = []
    for w in words:
        contexts = parse_context_meanings(w.context_meanings)
        ctx_m = ((contexts[0] if contexts else None) or {}).get("meaning") or w.meaning or ""
        norm_ctx = _normalize_answer(ctx_m)
        first_ctx_meanings.append(norm_ctx)
        if norm_ctx:
            context_pool.add(norm_ctx)

    for word, norm_ctx in zip(words, first_ctx_meanings):
        norm_w = _normalize_answer(word.word)
        norm_m = _normalize_answer(word.meaning)
        if (
            (norm_m and len(unique_w_meanings - {norm_m}) >= 3)
            or (word.phonetic and norm_w and len(unique_w_texts - {norm_w}) >= 3)
            or (norm_m and norm_w and len(unique_w_texts - {norm_w}) >= 3)
            or (norm_ctx and len(context_pool - {norm_ctx}) >= 3)
        ):
            total += 1

    return total


@router.get("/themes", response_model=list[QuizThemeItem])
def get_quiz_themes(db: Session = Depends(get_db)):
    """Return available daily-content themes for theme quizzes."""
    contents = (
        db.query(DailyContent).filter(*public_filters())
        .options(joinedload(DailyContent.phrases), joinedload(DailyContent.words))
        .order_by(DailyContent.date.desc())
        .all()
    )

    return [
        QuizThemeItem(
            content_id=content.id,
            theme_zh=content.theme_zh,
            theme_en=content.theme_en,
            question_count=_count_eligible_questions(content.phrases or [], content.words or []),
        )
        for content in contents
    ]


@router.get("/categories", response_model=list[QuizCategoryItem])
def get_quiz_categories(db: Session = Depends(get_db)):
    """Return available content categories for category-scoped theme quizzes."""
    contents = (
        db.query(DailyContent).filter(*public_filters())
        .options(joinedload(DailyContent.phrases), joinedload(DailyContent.words))
        .order_by(DailyContent.date.desc())
        .all()
    )

    grouped: dict[str, dict] = {}
    for content in contents:
        key = content.category
        if not key:
            continue

        bucket = grouped.setdefault(key, {
            "key": key,
            "label": CATEGORY_LABELS.get(key, content.category_zh or key),
            "content_count": 0,
            "question_count": 0,
        })
        bucket["content_count"] += 1
        bucket["question_count"] += _count_eligible_questions(content.phrases or [], content.words or [])

    return [
        QuizCategoryItem(**item)
        for item in sorted(grouped.values(), key=lambda entry: (CATEGORY_ORDER.get(entry["key"], 999), entry["key"]))
        if item["question_count"] > 0
    ]


def _candidate_item_type(question_type: str) -> str:
    return "phrase" if question_type.startswith("phrase_") or question_type == "meaning_to_phrase_choice" else "word"


def _build_candidates(question_types: list[str], phrase_pool: list[Phrase], word_pool: list[Word]) -> list[tuple[str, object]]:
    candidates: list[tuple[str, object]] = []
    for question_type in question_types:
        if question_type == "phrase_meaning_choice":
            candidates.extend((question_type, item) for item in phrase_pool)
        elif question_type == "word_meaning_choice":
            candidates.extend((question_type, item) for item in word_pool)
        elif question_type == "word_phonetic_choice":
            candidates.extend((question_type, item) for item in word_pool if item.phonetic)
        elif question_type == "meaning_to_word_choice":
            candidates.extend((question_type, item) for item in word_pool)
        elif question_type == "word_context_choice":
            candidates.extend((question_type, item) for item in word_pool)
        elif question_type == "phrase_fill_input":
            candidates.extend((question_type, item) for item in phrase_pool)
        elif question_type == "phrase_listening_choice":
            candidates.extend((question_type, item) for item in phrase_pool)
        elif question_type == "meaning_to_phrase_choice":
            candidates.extend((question_type, item) for item in phrase_pool)
        elif question_type == "phrase_reorder":
            candidates.extend((question_type, item) for item in phrase_pool)
    random.shuffle(candidates)
    return candidates


def _build_questions_from_candidates(
    candidates: list[tuple[str, object]],
    limit: int,
    db: Session,
    phrase_pool: list[Phrase],
    word_pool: list[Word],
    require_public: bool = True,
    phrase_by_id: Optional[dict[int, Phrase]] = None,
    word_by_id: Optional[dict[int, Word]] = None,
) -> list[QuizQuestion]:
    questions: list[QuizQuestion] = []
    seen = set()
    for question_type, item in candidates:
        key = (question_type, item.id)
        if key in seen:
            continue
        seen.add(key)
        question = _question_from_item(
            question_type,
            item.id,
            db,
            phrase_pool,
            word_pool,
            require_public=require_public,
            phrase_by_id=phrase_by_id,
            word_by_id=word_by_id,
        )
        if question:
            questions.append(question)
        if len(questions) >= limit:
            break
    return questions


def _interleave_by_type(questions: list[QuizQuestion], count: int) -> list[QuizQuestion]:
    grouped: dict[str, list[QuizQuestion]] = defaultdict(list)
    for question in questions:
        grouped[question.question_type].append(question)
    for bucket in grouped.values():
        random.shuffle(bucket)

    selected: list[QuizQuestion] = []
    last_type = None
    while len(selected) < count and any(grouped.values()):
        available = [key for key, bucket in grouped.items() if bucket and key != last_type]
        if not available:
            available = [key for key, bucket in grouped.items() if bucket]
        key = max(available, key=lambda item: len(grouped[item]))
        selected.append(grouped[key].pop())
        last_type = key
    return selected


def _balanced_sample(questions: list[QuizQuestion], count: int) -> list[QuizQuestion]:
    phrase_questions = [question for question in questions if question.item_type == "phrase"]
    word_questions = [question for question in questions if question.item_type == "word"]
    random.shuffle(phrase_questions)
    random.shuffle(word_questions)

    phrase_target = min(len(phrase_questions), round(count * 0.6))
    word_target = min(len(word_questions), count - phrase_target)
    if phrase_target + word_target < count:
        phrase_target = min(len(phrase_questions), phrase_target + count - phrase_target - word_target)
    if phrase_target + word_target < count:
        word_target = min(len(word_questions), word_target + count - phrase_target - word_target)

    return _interleave_by_type(phrase_questions[:phrase_target] + word_questions[:word_target], count)


def _peek_policy_mode(db: Session) -> str:
    row = db.query(MemoryPolicy.mode).filter_by(id=1).one_or_none()
    return row[0] if row else "disabled"


@router.post("/generate", response_model=list[QuizQuestion])
@activity_transaction
async def generate_quiz(
    request: QuizGenerateRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Generate quiz questions for the requested mode without holding locks across awaits."""
    now = datetime.now(timezone.utc)
    if request.memory_version == 2 and request.activity_id and _peek_policy_mode(db) != "disabled":
        previous = existing_activity(db, user, request.activity_id, "quiz")
        if previous:
            if previous.manifest["context"] != request.model_dump(mode="json", exclude={"activity_id", "memory_version"}):
                raise ValueError("activity quiz settings changed")
            db.rollback()
            return [QuizQuestion.model_validate(q) for q in previous.response]
    question_types = request.question_types or DEFAULT_QUESTION_TYPES
    question_count = max(1, min(50, request.question_count))
    mode = request.mode or "random"

    phrase_query = db.query(Phrase).filter(public_item(Phrase))
    word_query = db.query(Word).filter(public_item(Word))

    # Filter by content_ids or category
    effective_content_ids = request.content_ids
    category_filters = _normalize_category_filters(request.category)
    if category_filters and not effective_content_ids:
        effective_content_ids = [
            row[0] for row in db.query(DailyContent.id)
            .filter(
                (DailyContent.category.in_(category_filters))
                | (DailyContent.category_zh.in_(category_filters))
            )
            .all()
        ]

    if effective_content_ids:
        phrase_query = phrase_query.filter(Phrase.content_id.in_(effective_content_ids))
        word_query = word_query.filter(Word.content_id.in_(effective_content_ids))

    phrase_pool = phrase_query.all()
    word_pool = word_query.all()
    phrase_by_id = {p.id: p for p in phrase_pool}
    word_by_id = {w.id: w for w in word_pool}

    questions: list[QuizQuestion] = []

    if mode == "wrong_review":
        requested_types = set(question_types)
        wrong_pairs = _latest_wrong_pairs(user, db)
        for question_id, original_type in wrong_pairs:
            item_type = _candidate_item_type(original_type)
            candidates = [candidate for candidate in question_types
                          if candidate in requested_types and _candidate_item_type(candidate) == item_type]
            candidates.sort(key=lambda candidate: candidate != original_type)
            question = next((built for candidate in candidates
                             if (built := _question_from_item(
                                 candidate,
                                 question_id,
                                 db,
                                 phrase_pool,
                                 word_pool,
                                 phrase_by_id=None if effective_content_ids else phrase_by_id,
                                 word_by_id=None if effective_content_ids else word_by_id,
                             )) is not None), None)
            if question:
                questions.append(question)
            if len(questions) >= min(question_count, MAX_WRONG_REVIEW_COUNT):
                break
        selected_wrong = questions[: min(question_count, MAX_WRONG_REVIEW_COUNT)]
        selected_wrong = await _enhance_with_ai(selected_wrong, phrase_pool, word_pool, db)
        return _issue_quiz(db, user, request, selected_wrong, now)

    if mode == "theme" and not request.content_ids and not category_filters:
        raise HTTPException(status_code=422, detail="请选择至少一个类别后再开始主题测验")

    if mode == "theme" and not effective_content_ids:
        raise HTTPException(status_code=422, detail="所选类别暂无可用题目，请更换类别后重试")

    if mode == "theme" and not phrase_pool and not word_pool:
        raise HTTPException(status_code=422, detail="所选类别暂无可用题目，请更换类别后重试")

    candidates = _build_candidates(question_types, phrase_pool, word_pool)

    if not candidates:
        raise HTTPException(status_code=404, detail="没有可用的题目")

    phrase_target = round(question_count * 0.6)
    word_target = question_count - phrase_target
    phrase_candidates = [item for item in candidates if _candidate_item_type(item[0]) == "phrase"]
    word_candidates = [item for item in candidates if _candidate_item_type(item[0]) == "word"]

    questions = _build_questions_from_candidates(
        phrase_candidates,
        max(phrase_target * 3, phrase_target),
        db,
        phrase_pool,
        word_pool,
        phrase_by_id=phrase_by_id,
        word_by_id=word_by_id,
    ) + _build_questions_from_candidates(
        word_candidates,
        max(word_target * 3, word_target),
        db,
        phrase_pool,
        word_pool,
        phrase_by_id=phrase_by_id,
        word_by_id=word_by_id,
    )

    if len(questions) < question_count:
        seen = {(question.question_type, question.question_id) for question in questions}
        for question in _build_questions_from_candidates(
            candidates,
            question_count * 4,
            db,
            phrase_pool,
            word_pool,
            phrase_by_id=phrase_by_id,
            word_by_id=word_by_id,
        ):
            key = (question.question_type, question.question_id)
            if key not in seen:
                seen.add(key)
                questions.append(question)
            if len(questions) >= question_count:
                break

    if not questions:
        raise HTTPException(status_code=404, detail="没有可用的题目")

    if mode == "random" and len(question_types) > 1:
        weighted = _weighted_sample(questions, min(len(questions), question_count * 3), user, db)
        selected = _balanced_sample(weighted, question_count)
    else:
        selected = _balanced_sample(questions, question_count)

    selected = await _enhance_with_ai(selected, phrase_pool, word_pool, db)

    return _issue_quiz(db, user, request, selected, now)


@router.post("/submit", response_model=QuizResult)
@activity_transaction
def submit_quiz(
    request: QuizSubmitRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Submit one or more quiz answers and persist the records."""
    now = datetime.now(timezone.utc)
    event = AchievementEvent.begin(user, db, now)
    user = event.user
    mode = policy_mode(db)
    if request.memory is not None:
        return _submit_memory_quiz(db, user, request, event, now)
    details = []
    correct_count = 0
    legacy_items = {}

    for answer in request.answers:
        item_type, _ = _quiz_type_to_item_info(answer.question_type)
        if item_type is None:
            raise HTTPException(status_code=422, detail="不支持的题目类型")
        model = Phrase if item_type == "phrase" else Word
        if db.query(model.id).filter(model.id == answer.question_id, public_item(model)).first() is None:
            raise HTTPException(status_code=404, detail="题目不存在")
        meta = _get_question_meta(answer.question_id, answer.question_type, db)
        normalized_user_answer = _normalize_answer(answer.answer)
        normalized_correct_answer = _normalize_answer(meta["correct_answer"])
        is_correct = normalized_user_answer == normalized_correct_answer

        if is_correct:
            correct_count += 1
        key = (item_type, answer.question_id)
        legacy_items[key] = legacy_items.get(key, False) or not is_correct

        db.add(
            QuizRecord(
                openid=user.openid,
                quiz_type=answer.question_type,
                question_id=answer.question_id,
                correct=is_correct,
                answered_at=now,
            )
        )

        details.append(
            QuizResultItem(
                question_id=answer.question_id,
                question_type=answer.question_type,
                prompt=meta["prompt"],
                user_answer=answer.answer,
                correct_answer=meta["correct_answer"],
                correct=is_correct,
                hint=meta["hint"],
                tts_text=meta["tts_text"],
                meaning=meta["meaning"],
                explanation=meta["explanation"],
            )
        )

    decisions = legacy_outcomes(db, user, "quiz", [(kind, item_id, failed)
        for (kind, item_id), failed in legacy_items.items()], now) if mode != "disabled" and legacy_items else []
    feedback = event.finish(db, applied=bool(request.answers))
    db.commit()

    return QuizResult(
        memory_results=decisions,
        capability_refresh=mode != "disabled",
        total=len(request.answers),
        correct=correct_count,
        accuracy=_accuracy_percent(correct_count, len(request.answers)),
        details=details,
        achievement_feedback=feedback,
    )


@router.get("/stats", response_model=QuizStats)
def get_quiz_stats(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Get quiz statistics for the current user."""
    records = (
        db.query(QuizRecord)
        .filter(QuizRecord.openid == user.openid)
        .order_by(QuizRecord.answered_at.desc(), QuizRecord.id.desc())
        .all()
    )

    total = len(records)
    correct = len([record for record in records if record.correct])

    grouped = defaultdict(lambda: {"total": 0, "correct": 0})
    for record in records:
        grouped[record.quiz_type]["total"] += 1
        if record.correct:
            grouped[record.quiz_type]["correct"] += 1

    by_type = []
    for question_type, stats in grouped.items():
        by_type.append(
            {
                "question_type": question_type,
                "total_answered": stats["total"],
                "total_correct": stats["correct"],
                "accuracy": _accuracy_percent(stats["correct"], stats["total"]),
            }
        )

    now = datetime.now(timezone.utc)
    wrong_count = len(_latest_wrong_pairs(user, db, records=records))
    week_start, week_end = _weekly_quiz_range(now)
    weekly_answered = len([
        record for record in records
        if week_start <= _record_answered_at(record) < week_end
    ])
    weekly_percent = min(100, round((weekly_answered / WEEKLY_QUIZ_GOAL) * 100))

    from app.utils.memory_projection import memory_enabled, public_memory
    memory_counts = public_memory(db, user.openid, now).counts if memory_enabled(db) else None
    return QuizStats(
        memory=memory_counts,
        total_answered=total,
        total_correct=correct,
        accuracy=_accuracy_percent(correct, total),
        streak_days=_calculate_quiz_streak_days(records, now),
        weekly_answered=weekly_answered,
        weekly_goal=WEEKLY_QUIZ_GOAL,
        weekly_percent=weekly_percent,
        wrong_count=wrong_count,
        by_type=sorted(by_type, key=lambda item: item["question_type"]),
    )


def _issue_quiz(db, user, request, questions, now):
    user = lock_achievement_user(user, db)
    mode = policy_mode(db)
    if request.memory_version == 2 and mode != "disabled":
        if not request.activity_id:
            raise ValueError("stable activity_id required")
        previous = existing_activity(db, user, request.activity_id, "quiz")
        if previous:
            if previous.manifest["context"] != request.model_dump(mode="json", exclude={"activity_id", "memory_version"}):
                raise ValueError("activity quiz settings changed")
            db.commit()
            return [QuizQuestion.model_validate(q) for q in previous.response]
        if questions:
            checks = []
            context = MemoryActivityContext(activity_id=request.activity_id, source="quiz")
            for index, question in enumerate(questions):
                question.check_id = f"quiz:{index}"
                question.memory_activity = context
                checks.append({"check_id": question.check_id, "item_type": question.item_type,
                    "item_id": question.question_id, "kind": "text",
                    "accepted_answers": question.accepted_answers,
                    "question": question.model_dump(mode="json")})
            issue_activity(db, user, request.activity_id, "quiz", checks,
                request.model_dump(mode="json", exclude={"activity_id", "memory_version"}),
                [q.model_dump(mode="json") for q in questions], now)
    db.commit()
    return questions


def _submit_memory_quiz(db, user, request, event, now):
    activity, decisions = apply_submission(db, user, request.memory, "quiz", now, complete=True)
    checks = {check["check_id"]: check for check in activity.manifest["checks"]}
    supplied = {a.check_id: a for item in request.memory.items
                for a in (item.completion_answers if item.receipt_id is not None else item.answers)}
    details = []
    seen = set()
    for answer in request.answers:
        candidates = [check for check in checks.values() if check["item_id"] == answer.question_id
                      and check["question"]["question_type"] == answer.question_type]
        if len(candidates) != 1:
            raise ValueError("answer was not uniquely issued")
        check = candidates[0]
        check_id = check["check_id"]
        if check_id in seen:
            raise ValueError("duplicate quiz answer")
        seen.add(check_id)
        raw = supplied.get(check_id) or MemoryAnswer(check_id=check_id, answer=answer.answer)
        if raw.answer != answer.answer or raw.skipped:
            raise ValueError("history must match first-answer evidence")
        remember_first_answer(db, activity, raw)
        evidence = grade_answer(check, raw)
        question = check["question"]
        details.append(QuizResultItem(question_id=answer.question_id, question_type=answer.question_type,
            prompt=question["prompt"], user_answer=answer.answer,
            correct_answer=check["accepted_answers"][0], correct=bool(evidence.correct), hint=question.get("hint"),
            tts_text=question.get("tts_text"), meaning=question.get("meaning"),
            explanation=question.get("explanation")))
    # Unanswered timeout questions may fail the assessment, but never fabricate answered history.
    for check_id, raw in supplied.items():
        if check_id not in seen and not raw.skipped:
            raise ValueError("unconfirmed quiz answer cannot enter evidence")
    claimed = claim_final(db, user, request.memory, "quiz", "final",
        request.model_dump(mode="json", exclude={"memory"}), decisions, now)
    if claimed:
        for detail in details:
            db.add(QuizRecord(openid=user.openid, quiz_type=detail.question_type,
                question_id=detail.question_id, correct=detail.correct, answered_at=now))
    feedback = event.finish(db, applied=claimed and bool(details))
    db.commit()
    correct = sum(detail.correct for detail in details)
    return QuizResult(total=len(details), correct=correct, accuracy=_accuracy_percent(correct, len(details)),
        details=details, memory_results=decisions, achievement_feedback=feedback)

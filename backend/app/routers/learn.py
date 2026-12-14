"""Immersive learning session — 4-stage learning flow with pre-generated quizzes.

Stage 1: Exposure — show card
Stage 2: Comprehension — 2 rounds of varied quiz types
Stage 3: Practice — fill-blank, reverse match, context
Stage 4: Mastery — delayed recall
"""
from app.schemas.memory_activity import MemoryActivityContext
import json
import random
import re
import uuid
from typing import Literal, Optional
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, Response
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from sqlalchemy import func
from datetime import date, datetime, time, timedelta, timezone
from app.database import get_db
from app.models.user import User, UserProgress
from app.models.phrase import Phrase
from app.models.word import Word
from app.models.daily import DailyContent
from app.models.memory import MemoryActivityReceipt, MemoryState
from app.utils.publication import public_filters, public_item, study_business_date, visible_before
from app.models.learn_session import LearnSession, LearnSessionDraft
from app.schemas.learn import (
    LearnDraftResponse,
    LearnDraftUpsertRequest,
    LearnSessionRequest,
    LearnSessionResponse,
    LearnPhraseItem,
    LearnWordItem,
    LearnQuiz,
    LearnQuizOption,
    LearnProgressRequest,
    LearnReportRequest,
    LearnReportResponse,
    Stage4Quiz,
)
from app.routers.auth import get_current_user
from app.utils.phrase_meaning import (
    get_phrase_learning_explanation,
    get_phrase_short_meaning,
)
from app.utils.spaced_repetition import calculate_next_review_at
from app.utils.word_enrichment import ensure_word_enrichments, parse_context_meanings
from app.utils.distractors import get_challenging_distractors
from app.utils.achievements import AchievementEvent, lock_achievement_user
from app.utils.memory_activity import (
    activity_transaction, apply_submission, claim_final, existing_activity,
    enforce_learn_activity_window, issue_activity, legacy_outcomes, policy_mode, public_typed_item,
)
from app.utils.activity import SHANGHAI_TZ, _as_utc_datetime, _shanghai_date, update_legacy_study_day
from app.utils.learning_progress import (
    course_learning_progress, has_formal_progress, today_learning_completed,
)
from app.utils.checkin import checkin_feedback, grant_learning_checkin
from app.utils.bark import schedule_bark_checkin_notification
from app.utils.memory import mark_memory_review_excluded, memory_projection
from app.schemas.learning_funnel import FunnelEventAccepted, FunnelEventBatchIn
from app.utils.learning_funnel import ingest_funnel_events
from app.utils.ratelimit import rate_limited

router = APIRouter()

CHINESE_DISTRACTOR_FALLBACKS = ["不太符合", "暂不确定", "无法判断"]
DRAFT_TTL_MS = 24 * 60 * 60 * 1000
MAX_DRAFT_BYTES = 512_000
# 兜底也要与正确答案同形：单词题配单词，避免「三个词 + 一句话」一眼假的选项
ENGLISH_SENTENCE_FALLBACKS = [
    "Sounds like a plan.",
    "Maybe some other time.",
    "That works for me.",
    "Not a big deal.",
]
ENGLISH_WORD_FALLBACKS = ["gather", "arrange", "observe", "manage"]


def _normalize_text(text: str) -> str:
    """Normalize text for comparison: lowercase, collapse whitespace, strip punctuation."""
    return re.sub(r'[^\w\s]', '', (text or "").strip().lower())


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def _get_distractors(correct: str, pool: list[str], count: int = 3) -> list[str]:
    """Pick random distractors that differ from the correct answer."""
    # Dedupe pool first to avoid picking duplicates
    seen = {correct.strip().lower()}
    unique_pool = []
    for item in pool:
        if not item:
            continue
        key = item.strip().lower()
        if key not in seen:
            seen.add(key)
            unique_pool.append(item.strip())
    random.shuffle(unique_pool)
    return unique_pool[:count]


def _contains_cjk(text: str) -> bool:
    """Return whether text contains Chinese/Japanese/Korean characters."""
    return bool(re.search(r"[\u3400-\u9fff]", text or ""))


def _dedupe_distractors(correct: str, distractors: list[str]) -> list[str]:
    seen = {correct.strip().lower()}
    unique = []
    for item in distractors:
        normalized = (item or "").strip()
        key = normalized.lower()
        if not normalized or key in seen:
            continue
        seen.add(key)
        unique.append(normalized)
    return unique


def _make_quiz(question: str, correct_text: str, distractors: list[str], hint: Optional[str] = None) -> LearnQuiz:
    """Build a multiple-choice quiz with shuffled options."""
    distractors = _dedupe_distractors(correct_text, distractors)

    if _contains_cjk(correct_text):
        distractors = [item for item in distractors if _contains_cjk(item)]
        fallback_pool = CHINESE_DISTRACTOR_FALLBACKS
    elif re.fullmatch(r"[A-Za-z][A-Za-z'’-]*", correct_text.strip()):
        # 正确答案是单个英文单词（单词题）：兜底也用单词，保持选项同形
        fallback_pool = ENGLISH_WORD_FALLBACKS
    else:
        fallback_pool = ENGLISH_SENTENCE_FALLBACKS

    distractors = distractors[:3]
    while len(distractors) < 3:
        fallback = fallback_pool[len(distractors) % len(fallback_pool)]
        if fallback.strip().lower() != correct_text.strip().lower() and fallback not in distractors:
            distractors.append(fallback)
        else:
            break

    options_raw = [correct_text] + distractors
    random.shuffle(options_raw)
    answer_key = chr(65 + options_raw.index(correct_text))  # A/B/C/D
    options = [LearnQuizOption(key=chr(65 + i), text=t) for i, t in enumerate(options_raw)]
    return LearnQuiz(question=question, options=options, answer=answer_key, hint=hint)


def _truncate(text: str, max_len: int = 60) -> str:
    if not text:
        return ""
    return text[:max_len] + "..." if len(text) > max_len else text


def _current_lesson_items(db, content_id: int, learn_type: str, now: datetime):
    content = db.query(DailyContent).filter(
        DailyContent.id == content_id, *public_filters(now),
    ).first()
    if not content:
        raise HTTPException(status_code=404, detail="推送内容不存在")
    if content.date != study_business_date(now):
        raise ValueError("课程已超过学习时间，不能开始或继续学习")
    model = Phrase if learn_type == "phrase" else Word
    item_ids = {row[0] for row in db.query(model.id).filter(model.content_id == content.id).all()}
    if not item_ids:
        raise HTTPException(status_code=404, detail="没有可学习的内容")
    return content, item_ids


def _validate_legacy_progress(db, user, request, now: datetime):
    _, expected = _current_lesson_items(db, request.content_id, request.learn_type, now)
    submitted = [(item.item_type, item.item_id) for item in request.items]
    expected_keys = {(request.learn_type, item_id) for item_id in expected}
    for item in request.items:
        if item.item_type != request.learn_type or not 0 <= item.mastery <= 5:
            raise ValueError("invalid learning progress item")
    progress_col = UserProgress.phrase_id if request.learn_type == "phrase" else UserProgress.word_id
    formal_ids = {
        row[0] for row in db.query(progress_col).filter(
            UserProgress.openid == user.openid,
            progress_col.in_(expected),
        ).all()
    }
    formal_keys = {(request.learn_type, item_id) for item_id in formal_ids}
    if not submitted or not set(submitted).issubset(expected_keys) or set(submitted) | formal_keys != expected_keys:
        raise ValueError("progress must complete the full lesson type before later item updates")


def _require_report_progress(db, user, content, request):
    learning = course_learning_progress(db, user.openid, content)
    total = learning[f"{request.learn_type}s_total"]
    if request.total_items != total or not learning[f"{request.learn_type}_completed"]:
        raise ValueError("complete lesson progress must be saved before the report")
    return learning


# ---------------------------------------------------------------------------
# POST /learn/session — create a learning session
# ---------------------------------------------------------------------------

@router.post("/session", response_model=LearnSessionResponse)
@activity_transaction
async def create_learn_session(
    request: LearnSessionRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Create an immersive learning session with pre-generated quizzes."""

    now = datetime.now(timezone.utc)
    user = lock_achievement_user(user, db)
    mode = policy_mode(db)
    if request.memory_version == 2 and request.activity_id and mode != "disabled":
        previous = existing_activity(db, user, request.activity_id, "learn")
        if previous:
            if previous.manifest["context"] != {"content_id": request.content_id, "learn_type": request.learn_type}:
                raise ValueError("activity lesson changed")
            enforce_learn_activity_window(db, previous, now)
            res = LearnSessionResponse.model_validate(previous.response)
            content = db.query(DailyContent).filter_by(id=request.content_id).first()
            if content is not None:
                learning = course_learning_progress(db, user.openid, content)
                res.already_completed = learning[f"{request.learn_type}_completed"]
                res.other_type_completed = (
                    (learning["words_total"] == 0 or learning["word_completed"])
                    if request.learn_type == "phrase"
                    else (learning["phrases_total"] == 0 or learning["phrase_completed"])
                )
            db.commit()
            return res

    # 1. Load the daily content
    content, _ = _current_lesson_items(db, request.content_id, request.learn_type, now)

    session_id = str(uuid.uuid4())[:8]

    if request.learn_type == "phrase":
        items = await _build_phrase_items(content, db)
    else:
        items = await _build_word_items(content, db)

    if not items:
        raise HTTPException(status_code=404, detail="没有可学习的内容")

    learning = course_learning_progress(db, user.openid, content)
    other_type_completed = (
        (learning["words_total"] == 0 or learning["word_completed"])
        if request.learn_type == "phrase"
        else (learning["phrases_total"] == 0 or learning["phrase_completed"])
    )

    response = LearnSessionResponse(
        session_id=session_id,
        learn_type=request.learn_type,
        theme_zh=content.theme_zh,
        theme_en=content.theme_en,
        items=items,
        total_items=len(items),
        batch_size=5,
        content_date=str(content.date),
        already_completed=learning[f"{request.learn_type}_completed"],
        other_type_completed=other_type_completed,
    )
    if request.memory_version == 2 and mode != "disabled":
        if not request.activity_id:
            raise ValueError("stable activity_id required")
        checks = []
        for item in items:
            for stage in (2, 3):
                quiz = getattr(item, f"stage{stage}_quiz")
                checks.append({"check_id": f"{item.type}:{item.id}:stage{stage}",
                    "item_type": item.type, "item_id": item.id, "kind": "text",
                    "accepted_answers": [quiz.answer]})
            checks.append({"check_id": f"{item.type}:{item.id}:stage4",
                "item_type": item.type, "item_id": item.id,
                "kind": "text" if item.stage4_quiz else "recall",
                "accepted_answers": [item.stage4_quiz.correct_phrase] if item.stage4_quiz else []})
        response.memory_activity = MemoryActivityContext(activity_id=request.activity_id, source="learn")
        issue_activity(db, user, request.activity_id, "learn", checks,
            {"content_id": request.content_id, "learn_type": request.learn_type}, response.model_dump(mode="json"), now)
    db.commit()
    return response



# ---------------------------------------------------------------------------
# Phrase quiz builders — multiple quiz types
# ---------------------------------------------------------------------------

def _get_phrase_meaning(p: Phrase) -> str:
    """Get the short phrase meaning used in choices; return empty string when unavailable."""
    return get_phrase_short_meaning(p) or ""


# --- Stage 4（延迟回忆）拼写题 ---

PHRASE_TILE_FALLBACKS = ["really", "maybe", "just", "quite", "always", "actually"]


def _stage4_phrase_quiz(p: Phrase, meaning: str, content_phrases: list[Phrase]) -> Optional[Stage4Quiz]:
    """短语词块拼写：目标词 + 从同主题其他短语借 2 个干扰词块。"""
    words = p.phrase.split()
    # 词块允许尾标点（"go?"），核心词干需为纯字母
    if len(words) < 2 or not all(w.strip(".,!?;:'\"").isalpha() for w in words):
        return None
    own = {w.lower() for w in words}
    candidates: list[str] = []
    for other in content_phrases:
        if other.id == p.id:
            continue
        for w in other.phrase.split():
            stem = w.strip(".,!?;:'\"")
            if stem.isalpha() and len(stem) >= 2 and w.lower() not in own:
                candidates.append(w)
    random.shuffle(candidates)
    extras: list[str] = []
    seen = set(own)
    for w in candidates + PHRASE_TILE_FALLBACKS:
        if len(extras) >= 2:
            break
        if w.lower() not in seen:
            extras.append(w)
            seen.add(w.lower())
    if len(extras) < 1:
        return None
    tiles = words + extras
    random.shuffle(tiles)
    return Stage4Quiz(
        type="word_select",
        prompt=meaning or p.phrase,
        word_tiles=tiles,
        correct_phrase=p.phrase,
    )


LETTER_TILE_POOL = "etaoinsrhldcumfpgwybvk"


def _stage4_word_quiz(w: Word, meaning: str) -> Optional[Stage4Quiz]:
    """单词字母拼写：目标字母 + 2~3 个混淆字母。"""
    letters = list(w.word.lower())
    if not (3 <= len(letters) <= 12) or not all(c.isalpha() for c in letters):
        return None
    outside = [c for c in LETTER_TILE_POOL if c not in letters]
    random.shuffle(outside)
    extras = outside[: min(3, max(2, len(letters) // 3))]
    tiles = letters + extras
    random.shuffle(tiles)
    return Stage4Quiz(
        type="letter_select",
        prompt=meaning or w.word,
        word_tiles=tiles,
        correct_phrase=w.word.lower(),
    )

async def _build_phrase_items(content: DailyContent, db: Session) -> list[LearnPhraseItem]:
    """Build phrase learning items with recognition and usage-focused quizzes."""
    phrases = content.phrases
    if not phrases:
        return []

    content_meanings = [_get_phrase_meaning(p) for p in phrases if _get_phrase_meaning(p)]
    content_phrase_texts = [p.phrase for p in phrases if p.phrase]
    all_phrases_db = db.query(Phrase).filter(public_item(Phrase)).all()
    all_explanations = [_get_phrase_meaning(p) for p in all_phrases_db if _get_phrase_meaning(p)]
    all_phrase_texts = [p.phrase for p in all_phrases_db if p.phrase]
    meaning_pool = content_meanings + all_explanations
    phrase_pool = content_phrase_texts + all_phrase_texts

    items = []
    for idx, p in enumerate(phrases):
        meaning = _get_phrase_meaning(p)
        stage2 = await _phrase_stage2_quiz(p, idx, meaning, meaning_pool, phrase_pool, db)
        stage3 = await _phrase_stage3_quiz(p, idx, meaning, phrase_pool, meaning_pool, db)
        example_en = p.example_1 or p.example_2 or p.example_3 or ""
        example_cn = p.example_1_cn or p.example_2_cn or p.example_3_cn or ""

        items.append(
            LearnPhraseItem(
                id=p.id,
                phrase=p.phrase,
                meaning=meaning,
                explanation=get_phrase_learning_explanation(p),
                example_en=example_en,
                example_cn=example_cn,
                source=p.source,
                stage2_quiz=stage2,
                stage3_quiz=stage3,
                stage4_quiz=_stage4_phrase_quiz(p, meaning, phrases),
            )
        )

    db.flush()
    return items


# 学习题型 → 同形 quiz 题型。inject_distractors.py 写入 quiz_hard:v2:{题型}:{词条主键}，
# 学习题的 item_id 同为词条主键、选项语言与正确答案形态一致，可直接复用该高质量缓存；
# 未映射的题型维持 learn 作用域（不存在的键，照旧走池内候选）。
LEARN_TO_QUIZ_QUESTION_TYPE = {
    "learn_phrase_meaning": "phrase_meaning_choice",
    "learn_phrase_context_meaning": "phrase_meaning_choice",
    "learn_phrase_context_phrase": "meaning_to_phrase_choice",
    "learn_phrase_recall": "meaning_to_phrase_choice",
    "learn_meaning_to_phrase": "meaning_to_phrase_choice",
    "learn_phrase_fill": "phrase_fill_input",
    "learn_word_meaning": "word_meaning_choice",
    "learn_word_usage_meaning": "word_meaning_choice",
    "learn_word_phonetic": "word_phonetic_choice",
    "learn_meaning_to_word": "meaning_to_word_choice",
    "learn_word_fill": "meaning_to_word_choice",
    "learn_word_pos": "meaning_to_word_choice",
    "learn_word_context": "word_context_choice",
}


async def _learn_distractors(
    db: Session,
    *,
    item_id: int,
    question_type: str,
    correct: str,
    target_language: str,
    fallback_pool: list[str],
    prompt: str,
    item_text: str = "",
    meaning: str = "",
    part_of_speech: str = "",
    example: str = "",
) -> list[str]:
    quiz_type = LEARN_TO_QUIZ_QUESTION_TYPE.get(question_type)
    return await get_challenging_distractors(
        db,
        scope="quiz" if quiz_type else "learn",
        item_id=item_id,
        question_type=quiz_type or question_type,
        correct=correct,
        target_language=target_language,
        fallback_pool=fallback_pool,
        prompt=prompt,
        item_text=item_text,
        meaning=meaning,
        part_of_speech=part_of_speech,
        example=example,
        allow_ai=False,
    )


async def _phrase_stage2_quiz(p: Phrase, idx: int, meaning: str, all_explanations, all_phrase_texts, db: Session) -> LearnQuiz:
    """Recognition stage: phrase meaning, reverse meaning, and contextual meaning."""
    quiz_type = idx % 3
    example_en = p.example_1 or p.example_2 or ""

    if not meaning:
        # 无短释义时用例句中文翻译做语境，不能用英文原句（会原样暴露答案）
        example_cn = p.example_1_cn or p.example_2_cn or p.example_3_cn or ""
        prompt = f'根据中文语境，选择最合适的英文短语：\n{example_cn}' if example_cn else '请选择本次学习的正确短语'
        distractors = await _learn_distractors(
            db, item_id=p.id, question_type="learn_phrase_context_phrase", correct=p.phrase,
            target_language="en", fallback_pool=all_phrase_texts, prompt=prompt,
            item_text=p.phrase, example=example_en,
        )
        return _make_quiz(prompt, p.phrase, distractors)

    if quiz_type == 0:
        prompt = f'{p.phrase} 是什么意思？'
        distractors = await _learn_distractors(
            db, item_id=p.id, question_type="learn_phrase_meaning", correct=meaning,
            target_language="zh", fallback_pool=all_explanations, prompt=prompt,
            item_text=p.phrase, meaning=meaning, example=example_en,
        )
        return _make_quiz(prompt, meaning, distractors)

    if quiz_type == 1:
        prompt = f'哪个英文短语表示「{meaning}」？'
        distractors = await _learn_distractors(
            db, item_id=p.id, question_type="learn_meaning_to_phrase", correct=p.phrase,
            target_language="en", fallback_pool=all_phrase_texts, prompt=prompt,
            item_text=p.phrase, meaning=meaning, example=example_en,
        )
        return _make_quiz(prompt, p.phrase, distractors)

    prompt = f'在句子 {example_en} 中，{p.phrase} 最可能的意思是？' if example_en else f'{p.phrase} 是什么意思？'
    distractors = await _learn_distractors(
        db, item_id=p.id, question_type="learn_phrase_context_meaning", correct=meaning,
        target_language="zh", fallback_pool=all_explanations, prompt=prompt,
        item_text=p.phrase, meaning=meaning, example=example_en,
    )
    return _make_quiz(prompt, meaning, distractors)


def _phrase_example_pair(p: Phrase) -> tuple[str, str]:
    """取英文例句及其对应的中文翻译（保持序号配对）。"""
    for i in (1, 2, 3):
        en = getattr(p, f"example_{i}", None)
        if en:
            return en, getattr(p, f"example_{i}_cn", None) or ""
    return "", ""


async def _phrase_stage3_quiz(p: Phrase, idx: int, meaning: str, all_phrase_texts, all_explanations, db: Session) -> LearnQuiz:
    """Usage stage: fill phrase (with CN hint), Chinese-context pick, and meaning recall."""
    quiz_type = idx % 3
    example_en, example_cn = _phrase_example_pair(p)

    if quiz_type == 0 and example_en and p.phrase.lower() in example_en.lower():
        blanked = re.sub(re.escape(p.phrase), "______", example_en, flags=re.IGNORECASE)
        # 挖空后剩余语境太短（例句≈短语本身，如影视台词）题干会消失，跳过
        if len(re.sub(r"[\s_]", "", blanked)) >= 8:
            cn_line = f"\n（{example_cn}）" if example_cn else ""
            prompt = f'选择正确的短语填入空白处：\n{blanked}{cn_line}'
            distractors = await _learn_distractors(
                db, item_id=p.id, question_type="learn_phrase_fill", correct=p.phrase,
                target_language="en", fallback_pool=all_phrase_texts, prompt=prompt,
                item_text=p.phrase, meaning=meaning, example=example_en,
            )
            return _make_quiz(prompt, p.phrase, distractors, hint=meaning)

    if quiz_type == 1 and example_cn:
        # 例句原文包含答案短语，语境题改用中文翻译描述场景，选项选英文短语
        prompt = f'根据中文语境，选择最合适的英文短语：\n{example_cn}'
        distractors = await _learn_distractors(
            db, item_id=p.id, question_type="learn_phrase_context_phrase", correct=p.phrase,
            target_language="en", fallback_pool=all_phrase_texts, prompt=prompt,
            item_text=p.phrase, meaning=meaning, example=example_en,
        )
        return _make_quiz(prompt, p.phrase, distractors, hint=meaning)

    prompt = f'「{meaning}」对应哪个英文短语？' if meaning else '请选择本次学习的正确短语'
    distractors = await _learn_distractors(
        db, item_id=p.id, question_type="learn_phrase_recall", correct=p.phrase,
        target_language="en", fallback_pool=all_phrase_texts, prompt=prompt,
        item_text=p.phrase, meaning=meaning, example=example_en,
    )
    return _make_quiz(prompt, p.phrase, distractors)


# ---------------------------------------------------------------------------
# Word quiz builders — multiple quiz types
# ---------------------------------------------------------------------------

def _first_context_meaning(w: Word) -> str:
    """单词第一条语境释义（已剥「指」前缀），混入中文释义干扰池让选项风格一致。"""
    contexts = parse_context_meanings(w.context_meanings)
    return contexts[0]["meaning"] if contexts else ""


async def _build_word_items(content: DailyContent, db: Session) -> list[LearnWordItem]:
    """Build word learning items with foundation and usage-focused quizzes."""
    words = content.words
    if not words:
        return []

    all_words_db = db.query(Word).filter(public_item(Word)).all()
    content_meanings = [w.meaning for w in words if w.meaning]
    content_word_texts = [w.word for w in words if w.word]
    # 语境释义与常规释义混在一个池：语境题的正确答案来自语境释义，
    # 干扰项若只有常规释义，风格差异（如统一的开头句式）会让答案一眼可辨。
    all_context_meanings = [m for m in map(_first_context_meaning, all_words_db) if m]
    all_meanings = content_meanings + all_context_meanings + [w.meaning for w in all_words_db if w.meaning]
    all_word_texts = content_word_texts + [w.word for w in all_words_db if w.word]

    items = []
    for idx, w in enumerate(words):
        contexts = parse_context_meanings(w.context_meanings)
        stage2 = await _word_stage2_quiz(w, idx, all_meanings, all_word_texts, db)
        stage3 = await _word_stage3_quiz(w, idx, all_meanings, all_word_texts, contexts, db)

        items.append(
            LearnWordItem(
                id=w.id,
                word=w.word,
                phonetic=w.phonetic,
                part_of_speech=w.part_of_speech,
                meaning=w.meaning or "",
                example=w.example,
                example_cn=w.example_cn,
                usage_note=w.usage_note,
                context_meanings=contexts,
                stage2_quiz=stage2,
                stage3_quiz=stage3,
                stage4_quiz=_stage4_word_quiz(w, w.meaning or ""),
            )
        )

    db.flush()
    return items


async def _word_stage2_quiz(w: Word, idx: int, all_meanings, all_word_texts, db: Session) -> LearnQuiz:
    """Foundation stage: meaning, phonetic form, and Chinese-to-English recall."""
    quiz_type = idx % 3
    meaning = w.meaning or ""

    if quiz_type == 0:
        prompt = f'{w.word} 是什么意思？'
        distractors = await _learn_distractors(
            db, item_id=w.id, question_type="learn_word_meaning", correct=meaning,
            target_language="zh", fallback_pool=all_meanings, prompt=prompt,
            item_text=w.word, meaning=meaning, part_of_speech=w.part_of_speech or "", example=w.example or "",
        )
        return _make_quiz(prompt, meaning, distractors)

    if quiz_type == 1 and w.phonetic:
        prompt = f'音标 {w.phonetic} 对应哪个单词？'
        distractors = await _learn_distractors(
            db, item_id=w.id, question_type="learn_word_phonetic", correct=w.word,
            target_language="en", fallback_pool=all_word_texts, prompt=prompt,
            item_text=w.word, meaning=meaning, part_of_speech=w.part_of_speech or "", example=w.example or "",
        )
        return _make_quiz(prompt, w.word, distractors)

    prompt = f'哪个英文单词表示「{meaning}」？'
    distractors = await _learn_distractors(
        db, item_id=w.id, question_type="learn_meaning_to_word", correct=w.word,
        target_language="en", fallback_pool=all_word_texts, prompt=prompt,
        item_text=w.word, meaning=meaning, part_of_speech=w.part_of_speech or "", example=w.example or "",
    )
    return _make_quiz(prompt, w.word, distractors)


async def _word_stage3_quiz(w: Word, idx: int, all_meanings, all_word_texts, contexts: list[dict[str, str]], db: Session) -> LearnQuiz:
    """Usage stage: sentence fill, part-of-speech/collocation, and contextual meaning."""
    quiz_type = idx % 3
    meaning = w.meaning or ""

    if quiz_type == 0 and w.example and w.word.lower() in w.example.lower():
        blanked = re.sub(re.escape(w.word), "______", w.example, count=1, flags=re.IGNORECASE)
        cn_line = f"\n（{w.example_cn}）" if w.example_cn else ""
        prompt = f'选择正确的单词填入空白处：\n{blanked}{cn_line}'
        distractors = await _learn_distractors(
            db, item_id=w.id, question_type="learn_word_fill", correct=w.word,
            target_language="en", fallback_pool=all_word_texts, prompt=prompt,
            item_text=w.word, meaning=meaning, part_of_speech=w.part_of_speech or "", example=w.example or "",
        )
        return _make_quiz(prompt, w.word, distractors, hint=meaning)

    if quiz_type == 1:
        pos_hint = f"（{w.part_of_speech}）" if w.part_of_speech else ""
        prompt = f'哪个单词的意思是「{meaning}」{pos_hint}？'
        distractors = await _learn_distractors(
            db, item_id=w.id, question_type="learn_word_pos", correct=w.word,
            target_language="en", fallback_pool=all_word_texts, prompt=prompt,
            item_text=w.word, meaning=meaning, part_of_speech=w.part_of_speech or "", example=w.example or "",
        )
        return _make_quiz(prompt, w.word, distractors)

    context = contexts[0] if contexts else None
    if context:
        # 用具体例句做语境，而不是「在聚会中」这种两字标签
        context_example = context.get("example") or w.example or ""
        if context_example:
            prompt = f'结合例句判断词义：\n{context_example}\n在这句话里，{w.word} 的意思是？'
        else:
            prompt = f'{w.word} 的中文意思是？'
        correct = context.get("meaning") or meaning
        distractors = await _learn_distractors(
            db, item_id=w.id, question_type="learn_word_context", correct=correct,
            target_language="zh", fallback_pool=all_meanings, prompt=prompt,
            item_text=w.word, meaning=meaning, part_of_speech=w.part_of_speech or "", example=context_example or w.example or "",
        )
        return _make_quiz(prompt, correct, distractors, hint=w.usage_note)

    prompt = f'单词 {w.word} 的中文意思是？'
    distractors = await _learn_distractors(
        db, item_id=w.id, question_type="learn_word_usage_meaning", correct=meaning,
        target_language="zh", fallback_pool=all_meanings, prompt=prompt,
        item_text=w.word, meaning=meaning, part_of_speech=w.part_of_speech or "", example=w.example or "",
    )
    return _make_quiz(prompt, meaning, distractors)


# ---------------------------------------------------------------------------
# POST /learn/progress — batch update mastery
# ---------------------------------------------------------------------------

def _rebase_new_formal_states(db, user, decisions, now):
    """A first formal lesson starts at step 0, ignoring earlier Quiz-only state."""
    for decision in decisions:
        if decision["current"].get("review_excluded"):
            continue
        if has_formal_progress(db, user.openid, decision["item_type"], decision["item_id"]):
            continue
        accepted = decision["accepted"]
        if accepted["decision"] == "acquired" or (
            accepted["decision"] == "failed" and accepted["state"]["version"] == 1
        ):
            continue  # The reducer already created the correct initial state.
        state = db.query(MemoryState).filter_by(
            openid=user.openid,
            item_type=decision["item_type"],
            item_id=decision["item_id"],
        ).one()
        accepted_on = date.fromisoformat(accepted["accepted_on"])
        unknown = accepted["decision"] == "unknown_evidence"
        failed = accepted["decision"] == "failed"
        pending = True if failed else state.pending_error if unknown else False
        legacy_pending = state.legacy_pending if unknown else False
        last_failure_on = accepted_on if failed else state.last_failure_on if pending else None
        last_failure_version = state.version + 1 if failed else state.last_failure_version if pending else 0
        state.step = 0
        state.due_on = accepted_on + timedelta(days=1)
        state.acquired_on = accepted_on
        state.acquired_at = _as_utc_datetime(now)
        state.pending_error = pending
        state.legacy_pending = legacy_pending
        state.last_failure_on = last_failure_on
        state.last_failure_version = last_failure_version
        state.last_promotion_on = None
        state.checked_on = None
        state.passed_on = None
        state.checked_at = None
        state.version += 1
        decision["current"] = memory_projection(state)
    db.flush()


def _project_learn_progress(db, user, outcomes, now, *, repair_only=False):
    """Keep formal lesson completion without maintaining a second scheduler."""
    created = 0
    updated = 0
    for item_type, item_id, current in outcomes:
        progress_col = UserProgress.phrase_id if item_type == "phrase" else UserProgress.word_id
        record = db.query(UserProgress).filter(
            UserProgress.openid == user.openid,
            progress_col == item_id,
        ).first()
        if record is not None and repair_only:
            continue
        if record is None:
            record = UserProgress(
                openid=user.openid,
                phrase_id=item_id if item_type == "phrase" else None,
                word_id=item_id if item_type == "word" else None,
                review_count=0,
                created_at=now,
            )
            db.add(record)
            created += 1
        if current.get("review_excluded"):
            record.mastery = 5
            record.review_excluded = True
            record.next_review = None
        else:
            record.mastery = current["step"]
            record.review_excluded = False
            record.next_review = datetime.combine(
                date.fromisoformat(current["due_on"]), time.min, tzinfo=SHANGHAI_TZ,
            )
        record.review_count = (record.review_count or 0) + 1
        record.last_review = now
        if not repair_only:
            updated += 1
    db.flush()
    return created, updated


@router.post("/progress")
@activity_transaction
async def update_learn_progress(
    request: LearnProgressRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Batch update mastery levels after a learning session."""
    now = datetime.now(timezone.utc)
    event = AchievementEvent.begin(user, db, now)
    user = event.user
    mode = policy_mode(db)
    if request.memory is None:
        _validate_legacy_progress(db, user, request, now)
    if request.memory is not None:
        activity, decisions = apply_submission(db, user, request.memory, "learn", now, complete=True)
        _validate_learn_activity(activity, request.content_id, request.learn_type)
        keys = {(item.item_type, item.item_id) for item in request.items}
        expected = {(d["item_type"], d["item_id"]) for d in decisions}
        if keys != expected or len(keys) != len(request.items):
            raise ValueError("progress must match the issued lesson")
        known_keys = (
            {(item.item_type, item.item_id) for item in request.items if item.known}
            | {(item.item_type, item.item_id) for item in request.memory.items if item.known}
        )
        claimed = claim_final(db, user, request.memory, "learn", "progress",
                              request.model_dump(mode="json", exclude={"memory"}), decisions, now)
        if claimed:
            for decision in decisions:
                if (decision["item_type"], decision["item_id"]) in known_keys and not decision["current"].get("review_excluded"):
                    decision["current"] = mark_memory_review_excluded(
                        db, user, decision["item_type"], decision["item_id"], now,
                    )
            _rebase_new_formal_states(db, user, decisions, now)
        projection_at = now
        if not claimed:
            receipt = db.query(MemoryActivityReceipt).filter_by(
                openid=user.openid, activity_id=request.memory.activity_id,
                source="learn", part="progress",
            ).one()
            projection_at = receipt.accepted_at
        created, updated = _project_learn_progress(db, user, [
            (decision["item_type"], decision["item_id"], decision["current"])
            for decision in decisions
        ], projection_at, repair_only=not claimed)
        feedback = event.finish(db, applied=claimed)
        db.commit()
        return {"created": created, "updated": updated,
                "memory_results": decisions, "achievement_feedback": feedback}
    if mode != "disabled":
        valid = list({(item.item_type, item.item_id): item for item in request.items}.values())
        for item in valid:
            public_typed_item(db, item.item_type, item.item_id)
        decisions = legacy_outcomes(db, user, "learn",
            [(item.item_type, item.item_id, item.mastery == 0 and not item.known) for item in valid], now)
        for item, decision in zip(valid, decisions):
            if item.known:
                decision["current"] = mark_memory_review_excluded(
                    db, user, item.item_type, item.item_id, now,
                )
        _rebase_new_formal_states(db, user, decisions, now)
        created, updated = _project_learn_progress(db, user, [
            (item.item_type, item.item_id, decision["current"])
            for item, decision in zip(valid, decisions)
        ], now)
        feedback = event.finish(db, applied=bool(valid))
        db.commit()
        return {"created": created, "updated": updated, "memory_results": decisions,
                "capability_refresh": True, "achievement_feedback": feedback}
    created = 0
    updated = 0

    # Apply each item once; the last valid update wins even with autoflush disabled.
    items_by_key = {
        (item.item_type, item.item_id): item
        for item in request.items
        if item.item_type in ("phrase", "word") and 0 <= item.mastery <= 5
    }
    for item in items_by_key.values():
        model = Phrase if item.item_type == "phrase" else Word
        if db.query(model.id).filter(model.id == item.item_id, public_item(model)).first() is None:
            continue

        # Find or create progress record
        if item.item_type == "phrase":
            record = (
                db.query(UserProgress)
                .filter(UserProgress.openid == user.openid, UserProgress.phrase_id == item.item_id)
                .first()
            )
            if not record:
                record = UserProgress(
                    openid=user.openid,
                    phrase_id=item.item_id,
                    mastery=0,
                    review_count=0,
                )
                db.add(record)
                created += 1
        else:
            record = (
                db.query(UserProgress)
                .filter(UserProgress.openid == user.openid, UserProgress.word_id == item.item_id)
                .first()
            )
            if not record:
                record = UserProgress(
                    openid=user.openid,
                    word_id=item.item_id,
                    mastery=0,
                    review_count=0,
                )
                db.add(record)
                created += 1

        if item.known:
            record.mastery = 5
            record.review_excluded = True
            record.next_review = None
        else:
            record.mastery = item.mastery
            record.review_excluded = False
            record.next_review = calculate_next_review_at(item.mastery, record.review_count, now)
        record.review_count = (record.review_count or 0) + 1
        record.last_review = now
        updated += 1

    feedback = event.finish(db, applied=bool(updated))
    db.commit()
    return {"created": created, "updated": updated, "achievement_feedback": feedback}


# ---------------------------------------------------------------------------
# POST /learn/report — submit learning report and update streak
# ---------------------------------------------------------------------------

@router.post("/report", response_model=LearnReportResponse)
@activity_transaction
async def submit_learn_report(
    request: LearnReportRequest,
    background_tasks: BackgroundTasks,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Submit learning session report and update user streak."""
    content = db.query(DailyContent).filter(DailyContent.id == request.content_id, *public_filters()).first()
    if content is None:
        raise HTTPException(status_code=404, detail="推送内容不存在")
    model = Phrase if request.learn_type == "phrase" else Word
    if db.query(model.id).filter(model.content_id == content.id).first() is None:
        raise HTTPException(status_code=422, detail="没有对应类型的可学习内容")

    now = datetime.now(timezone.utc)
    local_date = study_business_date(now)
    if request.memory is None and content.date != local_date:
        raise ValueError("课程已超过学习时间，不能新建学习成果")
    event = AchievementEvent.begin(user, db, now)
    user = event.user
    mode = policy_mode(db)
    decisions = []
    claimed = True
    if mode == "frozen" and request.memory is None:
        from app.utils.memory import MemoryDisabled
        raise MemoryDisabled("unified memory policy is disabled or frozen")
    if request.memory is not None:
        activity, decisions = apply_submission(db, user, request.memory, "learn", now, complete=True)
        _validate_learn_activity(activity, request.content_id, request.learn_type)
        if request.total_items != len(decisions):
            raise ValueError("report count differs from the issued lesson")
        # Report is independently acknowledged, but cannot invent a formal completion
        # before the progress transaction was acknowledged on the server.
        if db.query(MemoryActivityReceipt.id).filter_by(openid=user.openid,
                activity_id=request.memory.activity_id, source="learn", part="progress").first() is None:
            raise ValueError("progress must be saved before the report")
        claimed = claim_final(db, user, request.memory, "learn", "report",
                              request.model_dump(mode="json", exclude={"memory"}), decisions, now)
    learning = (course_learning_progress(db, user.openid, content) if request.memory is not None
                else _require_report_progress(db, user, content, request))
    if not claimed:
        feedback = event.finish(db, applied=False)
        checkin = checkin_feedback(db, user, local_date)
        db.query(LearnSessionDraft).filter_by(
            openid=user.openid, content_id=request.content_id, learn_type=request.learn_type,
        ).delete(synchronize_session=False)
        db.commit()
        return LearnReportResponse(study_streak=user.study_streak or 0,
            total_study_days=user.total_study_days or 0, memory_results=decisions,
            daily_completed=learning["daily_completed"], achievement_feedback=feedback,
            check_in=checkin)
    update_legacy_study_day(user, now)

    import json as _json
    session_record = LearnSession(
        content_id=request.content_id,
        openid=user.openid,
        learn_type=request.learn_type,
        total_items=request.total_items,
        first_pass_correct=request.first_pass_correct,
        retry_correct=request.retry_correct,
        duration_seconds=request.duration_seconds,
        mastery_distribution=_json.dumps(request.mastery_distribution),
        created_at=now,
    )
    db.add(session_record)

    feedback = event.finish(db, applied=True)
    checkin = None
    new_checkin = None
    theme_zh = content.theme_zh
    if today_learning_completed(db, user.openid, local_date):
        new_checkin, _ = grant_learning_checkin(db, user, local_date)
        checkin = checkin_feedback(db, user, local_date)
    db.query(LearnSessionDraft).filter_by(
        openid=user.openid, content_id=request.content_id, learn_type=request.learn_type,
    ).delete(synchronize_session=False)
    db.commit()
    if new_checkin is not None:
        schedule_bark_checkin_notification(
            db,
            background_tasks,
            user,
            new_checkin,
            theme_zh=theme_zh,
            learn_type=request.learn_type,
        )

    return LearnReportResponse(
        study_streak=user.study_streak or 0,
        total_study_days=user.total_study_days or 0,
        message="学习记录已保存",
        memory_results=decisions,
        daily_completed=learning["daily_completed"],
        check_in=checkin,
        capability_refresh=request.memory is None and mode != "disabled",
        achievement_feedback=feedback,
    )


def _validate_learn_activity(activity, content_id, learn_type):
    if activity.manifest["context"] != {"content_id": content_id, "learn_type": learn_type}:
        raise ValueError("report does not match the issued lesson")


@router.get("/draft", response_model=LearnDraftResponse)
def get_learn_draft(
    response: Response,
    content_id: int = Query(..., ge=1),
    learn_type: Literal["phrase", "word"] = Query(...),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Fetch cross-device learning draft if lesson type is still incomplete and TTL valid."""
    response.headers["Cache-Control"] = "no-store"
    content = db.query(DailyContent).filter_by(id=content_id).first()
    already_completed = (
        course_learning_progress(db, user.openid, content)[f"{learn_type}_completed"]
        if content is not None
        else False
    )
    row = (
        db.query(LearnSessionDraft)
        .filter_by(openid=user.openid, content_id=content_id, learn_type=learn_type)
        .first()
    )
    if already_completed:
        if row is not None:
            db.delete(row)
            db.commit()
        return LearnDraftResponse(draft=None, saved_at_ms=None, already_completed=True)

    now_ms = int(datetime.now(timezone.utc).timestamp() * 1000)
    if row is not None and now_ms - row.client_saved_at_ms <= DRAFT_TTL_MS:
        try:
            parsed = json.loads(row.draft_json)
        except (TypeError, ValueError):
            parsed = None
        if isinstance(parsed, dict):
            return LearnDraftResponse(
                draft=parsed,
                saved_at_ms=row.client_saved_at_ms,
                already_completed=False,
            )
    return LearnDraftResponse(draft=None, saved_at_ms=None, already_completed=False)


@router.put("/draft")
def upsert_learn_draft(
    payload: LearnDraftUpsertRequest,
    response: Response,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Persist or update cross-device learning progress draft using monotonic client timestamps."""
    response.headers["Cache-Control"] = "no-store"
    raw = json.dumps(payload.draft, ensure_ascii=False)
    if len(raw.encode("utf-8")) > MAX_DRAFT_BYTES:
        raise HTTPException(status_code=413, detail="学习草稿过大")

    now_naive = datetime.utcnow()
    row = (
        db.query(LearnSessionDraft)
        .filter_by(openid=user.openid, content_id=payload.content_id, learn_type=payload.learn_type)
        .first()
    )
    if row is not None:
        if row.client_saved_at_ms > payload.saved_at_ms:
            return {"status": "ok", "saved_at_ms": row.client_saved_at_ms}
        row.phase = payload.phase
        row.draft_json = raw
        row.client_saved_at_ms = payload.saved_at_ms
        row.updated_at = now_naive
        db.commit()
        return {"status": "ok", "saved_at_ms": row.client_saved_at_ms}

    try:
        new_row = LearnSessionDraft(
            openid=user.openid,
            content_id=payload.content_id,
            learn_type=payload.learn_type,
            phase=payload.phase,
            draft_json=raw,
            client_saved_at_ms=payload.saved_at_ms,
            updated_at=now_naive,
        )
        db.add(new_row)
        db.commit()
        return {"status": "ok", "saved_at_ms": payload.saved_at_ms}
    except IntegrityError:
        db.rollback()
        existing = (
            db.query(LearnSessionDraft)
            .filter_by(openid=user.openid, content_id=payload.content_id, learn_type=payload.learn_type)
            .first()
        )
        if existing is not None:
            if existing.client_saved_at_ms > payload.saved_at_ms:
                return {"status": "ok", "saved_at_ms": existing.client_saved_at_ms}
            existing.phase = payload.phase
            existing.draft_json = raw
            existing.client_saved_at_ms = payload.saved_at_ms
            existing.updated_at = now_naive
            db.commit()
            return {"status": "ok", "saved_at_ms": existing.client_saved_at_ms}
        raise


@router.delete("/draft")
def delete_learn_draft(
    response: Response,
    content_id: int = Query(..., ge=1),
    learn_type: Literal["phrase", "word"] = Query(...),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Remove a cross-device learning draft for the current user."""
    response.headers["Cache-Control"] = "no-store"
    (
        db.query(LearnSessionDraft)
        .filter_by(openid=user.openid, content_id=content_id, learn_type=learn_type)
        .delete(synchronize_session=False)
    )
    db.commit()
    return {"status": "ok"}


@router.post("/funnel-events", response_model=FunnelEventAccepted, status_code=202)
def post_learn_funnel_events(
    payload: FunnelEventBatchIn,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Ingest batched learning funnel events with idempotency and metadata filtering."""
    if rate_limited(f"funnel:{user.openid}", 60, 60_000, cost=max(1, len(payload.events))):
        raise HTTPException(status_code=429, detail="学习埋点上报过于频繁")
    accepted = ingest_funnel_events(db, user.openid, payload.events)
    return FunnelEventAccepted(accepted=accepted)

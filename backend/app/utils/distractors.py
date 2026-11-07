"""Shared distractor generation and caching helpers."""

import json
import random
import re
from difflib import SequenceMatcher
from typing import Optional

from sqlalchemy.orm import Session

from app.models.distractor_cache import DistractorCache
from app.utils.ai_client import generate_hard_distractors

# v2：加形态过滤后旧缓存全部失效——v1 里单词题混入短语、音标题干扰项过易的
# 脏条目不能再被读出；deploy/content/inject_distractors.py 的 key 需同步改。
CACHE_VERSION = "v2"

# 英文选项的形态约束：正确答案是单个单词的题型只收单个单词，
# 是短语的题型只收多词短语——单词对短语一眼假，是当前最大的质量漏洞。
WORD_QUESTION_TYPES = {"meaning_to_word_choice", "word_phonetic_choice"}
PHRASE_QUESTION_TYPES = {"meaning_to_phrase_choice", "phrase_fill_input"}

# 兜底池按与正确答案的相似度排序（拼写/长度/字形相近）而不是按库序取前 N，
# 避免出现「音标题配三个完全不搭的词」这种一眼排除的选项。
RANKED_QUESTION_TYPES = WORD_QUESTION_TYPES | PHRASE_QUESTION_TYPES | {
    "word_meaning_choice", "word_context_choice",
    "phrase_meaning_choice", "phrase_listening_choice",
}

_SINGLE_WORD_RE = re.compile(r"^[A-Za-z][A-Za-z'’-]*$")


def contains_cjk(text: str) -> bool:
    return bool(re.search(r"[\u3400-\u9fff]", text or ""))


def normalize_text(text: str) -> str:
    return re.sub(r"[^\w\s\u3400-\u9fff]", "", (text or "").strip().lower())


def _matches_answer_shape(value: str, question_type: Optional[str]) -> bool:
    """英文干扰项必须与正确答案同形；其余题型（中文释义等）不做形态约束。"""
    if question_type in WORD_QUESTION_TYPES:
        return bool(_SINGLE_WORD_RE.match(value))
    if question_type in PHRASE_QUESTION_TYPES:
        return 2 <= len(value.split()) <= 8
    return True


def cache_key(scope: str, item_id: int, question_type: str) -> str:
    return DistractorCache.make_key(f"{scope}_hard:{CACHE_VERSION}:{question_type}", item_id)


def text_similarity(correct: str, candidate: str) -> float:
    """拼写/字形相近度：公共字符序列为主，长度差作惩罚。"""
    a, b = (correct or "").lower(), (candidate or "").lower()
    if not a or not b:
        return 0.0
    ratio = SequenceMatcher(None, a, b).ratio()
    len_penalty = abs(len(a) - len(b)) / max(len(a), len(b))
    return ratio - len_penalty


def rank_similar(correct: str, pool: list[str], count: int = 3) -> list[str]:
    """挑与正确答案最易混的候选：相似度前 count*3 里洗牌取用，兼顾难度与变化。"""
    scored = [(text_similarity(correct, item), item) for item in pool if item and item.strip()]
    scored.sort(key=lambda pair: pair[0], reverse=True)
    top = [item for _, item in scored[: max(count * 3, count)]]
    random.shuffle(top)
    return top


def clean_distractors(
    correct: str,
    distractors: list[str],
    target_language: Optional[str] = None,
    count: int = 3,
    question_type: Optional[str] = None,
    forbidden_pool: Optional[list[str]] = None,
) -> list[str]:
    """清洗干扰项。forbidden_pool 是未发布条目的文本黑名单：
    干扰项不得与它们重合（防未来内容泄漏），但不要求来自公开课纲——
    AI 生成的创造性干扰项正是这个功能的价值所在。"""
    correct_raw = (correct or "").strip()
    correct_key = normalize_text(correct_raw)
    forbidden_keys = (
        {normalize_text(item) for item in forbidden_pool if normalize_text(item)}
        if forbidden_pool is not None else None
    )
    results = []
    seen = {correct_key}

    for item in distractors or []:
        value = str(item or "").strip()
        key = normalize_text(value)
        if not value or not key or key in seen:
            continue
        if forbidden_keys is not None and key in forbidden_keys:
            continue
        if correct_key and (key in correct_key or correct_key in key):
            continue
        if target_language == "zh" and not contains_cjk(value):
            continue
        if target_language == "en" and contains_cjk(value):
            continue
        if not _matches_answer_shape(value, question_type):
            continue
        seen.add(key)
        results.append(value)
        if len(results) >= count:
            break
    return results


def read_cached_distractors(
    db: Session,
    key: str,
    correct: str,
    target_language: Optional[str] = None,
    count: int = 3,
    question_type: Optional[str] = None,
    forbidden_pool: Optional[list[str]] = None,
) -> Optional[list[str]]:
    entry = db.query(DistractorCache).filter(DistractorCache.cache_key == key).first()
    if not entry or entry.is_expired():
        return None
    try:
        raw = json.loads(entry.distractors_json)
    except (json.JSONDecodeError, TypeError):
        return None
    cleaned = clean_distractors(
        correct, raw, target_language, count, question_type=question_type,
        forbidden_pool=forbidden_pool,
    )
    return cleaned if len(cleaned) >= count else None


def write_cached_distractors(db: Session, key: str, distractors: list[str]) -> None:
    payload = json.dumps(distractors, ensure_ascii=False)
    entry = db.query(DistractorCache).filter(DistractorCache.cache_key == key).first()
    if entry:
        entry.distractors_json = payload
    else:
        db.add(DistractorCache(cache_key=key, distractors_json=payload))


def fallback_distractors(
    correct: str,
    pool: list[str],
    target_language: Optional[str] = None,
    count: int = 3,
    question_type: Optional[str] = None,
) -> list[str]:
    if question_type == "word_phonetic_choice":
        # Keep the strongest matches through validation; option positions are
        # shuffled later. Shuffling the whole pool erases similarity ranking.
        ordered = sorted(pool or [], key=lambda item: text_similarity(correct, item), reverse=True)
        return clean_distractors(correct, ordered, target_language, count, question_type=question_type)
    ordered = (
        rank_similar(correct, pool, count)
        if question_type in RANKED_QUESTION_TYPES
        else list(pool or [])
    )
    return clean_distractors(correct, ordered, target_language, count, question_type=question_type)


async def get_challenging_distractors(
    db: Session,
    *,
    scope: str,
    item_id: int,
    question_type: str,
    correct: str,
    target_language: Optional[str],
    fallback_pool: list[str],
    prompt: str = "",
    item_text: str = "",
    meaning: str = "",
    part_of_speech: str = "",
    example: str = "",
    count: int = 3,
    allow_ai: bool = True,
    forbidden_pool: Optional[list[str]] = None,
) -> list[str]:
    key = cache_key(scope, item_id, question_type)
    if forbidden_pool is not None:
        fallback_pool = clean_distractors(
            correct, fallback_pool, target_language, max(len(fallback_pool), count),
            question_type=question_type, forbidden_pool=forbidden_pool,
        )
    if db is not None and hasattr(db, "query"):
        cached = read_cached_distractors(
            db, key, correct, target_language, count, question_type=question_type,
            forbidden_pool=forbidden_pool,
        )
        if cached:
            return cached

    if not allow_ai:
        return fallback_distractors(
            correct, fallback_pool, target_language, count, question_type=question_type,
        )

    generated = await generate_hard_distractors(
        question_type=question_type,
        correct=correct,
        target_language=target_language or "auto",
        prompt=prompt,
        item_text=item_text,
        meaning=meaning,
        part_of_speech=part_of_speech,
        example=example,
        candidates=fallback_pool[:20],
        count=count,
    )
    cleaned = clean_distractors(
        correct, generated or [], target_language, count, question_type=question_type,
        forbidden_pool=forbidden_pool,
    )
    if len(cleaned) >= count:
        write_cached_distractors(db, key, cleaned)
        return cleaned

    return fallback_distractors(
        correct, fallback_pool, target_language, count, question_type=question_type,
    )

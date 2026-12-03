"""Difficulty tier metadata and CEFR interval mapping."""
from datetime import date
import json
from typing import Iterable, Optional

DIFFICULTIES = ("beginner", "intermediate", "advanced")
DEFAULT_DIFFICULTY = "intermediate"
CURRENT_SURVEY_VERSION = "v1"
LEARNING_SCENARIOS = ("daily", "work", "drama", "study", "habit")

DIFFICULTY_META = {
    "beginner": {
        "label_zh": "初级",
        "cefr_level": "A1-A2",
        "cefr_display": "A1–A2",
    },
    "intermediate": {
        "label_zh": "中级",
        "cefr_level": "B1-B2",
        "cefr_display": "B1–B2",
    },
    "advanced": {
        "label_zh": "高级",
        "cefr_level": "C1-C2",
        "cefr_display": "C1–C2",
    },
}


def normalize_difficulty(
    value: Optional[str],
    *,
    default: Optional[str] = DEFAULT_DIFFICULTY,
    allow_none: bool = False,
) -> Optional[str]:
    raw = (value or "").strip().lower()
    if not raw:
        return None if allow_none else default
    if raw not in DIFFICULTY_META:
        raise ValueError(f"不支持的难度档位：{value}（可选 beginner / intermediate / advanced）")
    return raw


def cefr_for_difficulty(difficulty: Optional[str]) -> str:
    tier = normalize_difficulty(difficulty) or DEFAULT_DIFFICULTY
    return DIFFICULTY_META[tier]["cefr_level"]


def label_for_difficulty(difficulty: Optional[str]) -> str:
    tier = normalize_difficulty(difficulty) or DEFAULT_DIFFICULTY
    return DIFFICULTY_META[tier]["label_zh"]


def effective_difficulty_for_date(user, target_date: date) -> str:
    """Resolve user's effective difficulty on ``target_date``.

    Changes after onboarding take effect from the next business day (09:00 Asia/Shanghai);
    before ``difficulty_effective_date``, the prior tier continues to apply.
    """
    pref = normalize_difficulty(getattr(user, "difficulty_preference", None)) or DEFAULT_DIFFICULTY
    eff_date = getattr(user, "difficulty_effective_date", None)
    prev = getattr(user, "previous_difficulty_preference", None)
    if eff_date is not None and target_date < eff_date and prev:
        return normalize_difficulty(prev) or DEFAULT_DIFFICULTY
    return pref


def normalize_learning_scenarios(raw) -> list[str]:
    """Keep valid unique learning scenario keys in submission order."""
    if not raw:
        return []
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except ValueError:
            raw = [raw]
    if not isinstance(raw, Iterable) or isinstance(raw, (bytes, dict)):
        return []
    allowed = set(LEARNING_SCENARIOS)
    seen: set[str] = set()
    result: list[str] = []
    for item in raw:
        key = str(item or "").strip().lower()
        if key in allowed and key not in seen:
            seen.add(key)
            result.append(key)
    return result


def parse_learning_scenarios(stored: Optional[str]) -> list[str]:
    """Decode stored JSON scenarios column into validated scenario keys."""
    if not stored:
        return []
    try:
        parsed = json.loads(stored)
    except ValueError:
        return []
    return normalize_learning_scenarios(parsed)


def serialize_learning_scenarios(scenarios: Iterable[str]) -> str:
    """Encode validated scenario keys into compact JSON for persistence."""
    return json.dumps(normalize_learning_scenarios(scenarios), ensure_ascii=False)


def needs_level_survey(user) -> bool:
    """Return True until the user completes or skips CURRENT_SURVEY_VERSION."""
    return getattr(user, "survey_version", None) != CURRENT_SURVEY_VERSION

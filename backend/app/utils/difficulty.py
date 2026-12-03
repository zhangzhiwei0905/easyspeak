"""Difficulty tier metadata and CEFR interval mapping."""
from typing import Optional

DIFFICULTIES = ("beginner", "intermediate", "advanced")
DEFAULT_DIFFICULTY = "intermediate"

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

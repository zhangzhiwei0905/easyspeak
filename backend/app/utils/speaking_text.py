"""Shared speaking question constraints and text normalization."""
import re
import unicodedata


REQUIRED_QUESTIONS = 20
ROUND_SIZE = 10
LOW_SCORE_THRESHOLD = 75
DIFFICULTIES = frozenset({"basic", "intermediate", "advanced"})
REGISTERS = frozenset({"casual", "neutral", "polite", "formal"})
QUESTION_STATUSES = frozenset({"legacy", "pending", "published", "rejected", "disabled"})

_IGNORED_RE = re.compile(r"[\s\W_]+", re.UNICODE)


def normalize_chinese(value: str) -> str:
    normalized = unicodedata.normalize("NFKC", value or "").strip().casefold()
    return _IGNORED_RE.sub("", normalized)

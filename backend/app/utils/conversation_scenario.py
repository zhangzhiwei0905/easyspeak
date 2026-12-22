"""Difficulty-aware prompt and scenario snapshot builder for voice conversations."""
import json
from typing import Optional

from app.models.daily import DailyContent
from app.utils.conversation_prompts import (
    DEFAULT_ROLEPLAY_RULES,
    DEFAULT_TOPIC_OPENING_TEMPLATE,
    DIFFICULTY_CONVERSATION_GUIDANCE,
    OPENING_BY_TIER,
    get_all_conversation_prompt_values,
    get_conversation_prompt,
)
from app.utils.difficulty import (
    DEFAULT_DIFFICULTY,
    cefr_for_difficulty,
    label_for_difficulty,
    normalize_difficulty,
)


def resolve_learner_difficulty(difficulty: Optional[str]) -> tuple[str, str, str]:
    """Return normalized (tier, cefr_level, label_zh) for conversation adaptation."""
    tier = normalize_difficulty(difficulty) or DEFAULT_DIFFICULTY
    return tier, cefr_for_difficulty(tier), label_for_difficulty(tier)


def build_difficulty_guidance(difficulty: Optional[str], *, db=None) -> str:
    """Return English prompt guidance tailored to the user's current level."""
    tier, _, _ = resolve_learner_difficulty(difficulty)
    if db is not None:
        return get_conversation_prompt(db, f"difficulty_{tier}")[0]
    return DIFFICULTY_CONVERSATION_GUIDANCE[tier]


def build_free_session_context(base_prompt: str, *, learner_difficulty: Optional[str], db=None) -> dict:
    """Adapt free-talk system prompt and opening cue to the user's current English level."""
    tier, cefr, label_zh = resolve_learner_difficulty(learner_difficulty)
    values = get_all_conversation_prompt_values(db)
    guidance = values[f"difficulty_{tier}"][0]
    cleaned_base = (base_prompt or "").strip()
    system_prompt = (
        f"{cleaned_base}\n\n"
        f"[Learner English Level Adaptation]\n{guidance}"
    ).strip()
    return {
        "version": 1,
        "mode": "free",
        "learner_difficulty": tier,
        "learner_cefr": cefr,
        "learner_difficulty_label": label_zh,
        "system_prompt": system_prompt,
        "opening_prompt": values[f"opening_free_{tier}"][0],
    }


def _target_phrases_from_content(content: DailyContent) -> list[dict]:
    phrases = sorted(
        list(getattr(content, "phrases", None) or []),
        key=lambda item: (getattr(item, "sort_order", 0) or 0, getattr(item, "id", 0) or 0),
    )
    return [
        {
            "id": item.id,
            "phrase": item.phrase.strip(),
            "meaning": (item.meaning or "").strip(),
        }
        for item in phrases[:8]
        if (item.phrase or "").strip()
    ]


def _target_words_from_content(content: DailyContent) -> list[dict]:
    words = sorted(
        list(getattr(content, "words", None) or []),
        key=lambda item: (getattr(item, "sort_order", 0) or 0, getattr(item, "id", 0) or 0),
    )
    return [
        {
            "id": item.id,
            "word": item.word.strip(),
            "meaning": (item.meaning or "").strip(),
        }
        for item in words[:8]
        if (item.word or "").strip()
    ]


def scenario_preview_from_content(content: DailyContent, *, learner_difficulty: Optional[str]) -> dict:
    """Build client-safe scenario preview metadata from a DailyContent lesson."""
    tier, cefr, label_zh = resolve_learner_difficulty(learner_difficulty)
    lesson_tier = normalize_difficulty(getattr(content, "difficulty", None)) or DEFAULT_DIFFICULTY
    lesson_cefr = (getattr(content, "cefr_level", None) or "").strip() or cefr_for_difficulty(lesson_tier)
    return {
        "content_id": content.id,
        "date": str(content.date),
        "theme_zh": content.theme_zh,
        "theme_en": content.theme_en or content.theme_zh,
        "category": content.category,
        "category_zh": content.category_zh,
        "difficulty": lesson_tier,
        "cefr_level": lesson_cefr,
        "learner_difficulty": tier,
        "learner_cefr": cefr,
        "learner_difficulty_label": label_zh,
        "introduction": (content.introduction or "").strip(),
        "target_phrases": _target_phrases_from_content(content),
        "target_words": _target_words_from_content(content),
    }


def build_topic_scenario(content: DailyContent, *, learner_difficulty: Optional[str], db=None) -> dict:
    """Build full role-play prompt + client-safe preview snapshot for a daily lesson."""
    preview = scenario_preview_from_content(content, learner_difficulty=learner_difficulty)
    tier = preview["learner_difficulty"]
    cefr = preview["learner_cefr"]
    values = get_all_conversation_prompt_values(db)
    guidance = values[f"difficulty_{tier}"][0]
    roleplay_rules = values["roleplay_rules"][0]
    opening_template = values["opening_topic"][0]

    phrase_lines = "\n".join(
        f"- {item['phrase']}" + (f" ({item['meaning']})" if item["meaning"] else "")
        for item in preview["target_phrases"]
    ) or "- Natural expressions fitting the scenario"
    word_lines = ", ".join(item["word"] for item in preview["target_words"]) or "everyday words"
    intro_text = preview["introduction"] or f"Practice a realistic conversation about {preview['theme_en']}."

    scenario_section = (
        "You are EasySpeak, playing a realistic, warm conversational partner in a focused role-play "
        "scenario based on the learner's daily lesson.\n\n"
        f"[Scenario]\n"
        f"Topic: {preview['theme_en']} ({preview['theme_zh']})\n"
        f"Context: {intro_text}\n"
        f"Goal: Help the Chinese-speaking English learner handle this exact real-life situation "
        "confidently and practice using today's target phrases and words naturally in context.\n\n"
        f"[Today's Target Phrases to Encourage]\n{phrase_lines}\n"
        f"Key words: {word_lines}\n\n"
        f"{roleplay_rules}"
    )
    system_prompt = f"{scenario_section}\n\n[Learner English Level Adaptation]\n{guidance}"

    opening_prompt = (
        opening_template
        .replace("{theme_en}", str(preview["theme_en"]))
        .replace("{cefr}", str(cefr))
    )

    return {
        "version": 1,
        "mode": "topic",
        **preview,
        "scenario_section": scenario_section,
        "system_prompt": system_prompt,
        "opening_prompt": opening_prompt,
    }


def parse_session_scenario(raw: Optional[str]) -> Optional[dict]:
    """Decode stored scenario_snapshot_json safely."""
    if not raw:
        return None
    try:
        data = json.loads(raw)
    except (TypeError, ValueError):
        return None
    return data if isinstance(data, dict) else None


def public_scenario_view(snapshot: Optional[dict]) -> Optional[dict]:
    """Strip internal prompt strings before returning scenario data to clients."""
    if not isinstance(snapshot, dict) or snapshot.get("mode") != "topic":
        return None
    return {
        "content_id": snapshot.get("content_id"),
        "date": snapshot.get("date"),
        "theme_zh": snapshot.get("theme_zh"),
        "theme_en": snapshot.get("theme_en"),
        "category": snapshot.get("category"),
        "category_zh": snapshot.get("category_zh"),
        "difficulty": snapshot.get("difficulty"),
        "cefr_level": snapshot.get("cefr_level"),
        "learner_difficulty": snapshot.get("learner_difficulty"),
        "learner_cefr": snapshot.get("learner_cefr"),
        "learner_difficulty_label": snapshot.get("learner_difficulty_label"),
        "introduction": snapshot.get("introduction") or "",
        "target_phrases": snapshot.get("target_phrases") or [],
        "target_words": snapshot.get("target_words") or [],
    }


def history_scenario_summary(session) -> Optional[dict]:
    """Build compact scenario metadata for conversation history responses."""
    snapshot = parse_session_scenario(getattr(session, "scenario_snapshot_json", None))
    if snapshot is None and getattr(session, "mode", "free") != "topic":
        return None
    if snapshot is None:
        return {"content_id": getattr(session, "content_id", None)}
    return {
        "content_id": snapshot.get("content_id") or getattr(session, "content_id", None),
        "date": snapshot.get("date"),
        "theme_zh": snapshot.get("theme_zh"),
        "theme_en": snapshot.get("theme_en"),
        "learner_difficulty": snapshot.get("learner_difficulty"),
        "learner_cefr": snapshot.get("learner_cefr"),
    }

"""Versioned conversation policy composition shared by every voice provider."""
import hashlib
import json
from typing import Optional

from sqlalchemy.exc import IntegrityError

from app.utils.conversation_prompts import (
    COACH_RULES,
    HINT_RULES,
    IMMERSIVE_RULES,
    OPENING_BY_TIER,
    OUTPUT_RULES,
    WRAP_RULES,
    get_all_conversation_prompt_values,
)
from app.utils.conversation_scenario import build_difficulty_guidance, resolve_learner_difficulty

POLICY_VERSION = "conv-policy-2026-12-v1"
WRAP_POLICY_VERSION = "conv-wrap-2026-12-v1"
MAX_POLICY_CHARS = 12_000
CORRECTION_MODES = ("immersive", "coach")


def normalize_correction_mode(value: Optional[str]) -> str:
    return value if value in CORRECTION_MODES else "immersive"


def get_or_create_preference(db, openid: str):
    from app.models.conversation_experience import UserConversationPreference

    row = db.query(UserConversationPreference).filter_by(openid=openid).first()
    if row is not None:
        return row
    row = UserConversationPreference(openid=openid)
    db.add(row)
    try:
        db.commit()
        db.refresh(row)
        return row
    except IntegrityError:
        db.rollback()
        return db.query(UserConversationPreference).filter_by(openid=openid).one()


def preference_view(row=None) -> dict:
    return {
        "correction_mode": normalize_correction_mode(getattr(row, "correction_mode", None)),
        "show_translation_toggle": bool(getattr(row, "show_translation_toggle", True)),
        "translation_enabled": bool(getattr(row, "translation_enabled", False)),
    }


def build_policy_snapshot(
    *,
    base_prompt: str,
    learner_difficulty: Optional[str],
    mode: str,
    correction_mode: str = "immersive",
    scenario: Optional[dict] = None,
    opening_prompt: Optional[str] = None,
    db=None,
) -> dict:
    """Compose policy in a fixed order; later sections take precedence."""
    tier, cefr, _ = resolve_learner_difficulty(learner_difficulty)
    resolved_mode = normalize_correction_mode(correction_mode)
    values = get_all_conversation_prompt_values(db)
    base = (base_prompt or "").strip()
    level = values[f"difficulty_{tier}"][0].strip()
    sections = [base, f"[Learner English Level Adaptation]\n{level}"]

    if mode == "topic" and isinstance(scenario, dict):
        scenario_prompt = scenario.get("scenario_section") or scenario.get("system_prompt")
        if isinstance(scenario_prompt, str) and scenario_prompt.strip():
            sections.append(scenario_prompt.strip())

    sections.extend([
        values["immersive_rules"][0] if resolved_mode == "immersive" else values["coach_rules"][0],
        values["hint_rules"][0],
        values["wrap_rules"][0],
        values["output_rules"][0],
    ])
    system_prompt = "\n\n".join(section for section in sections if section)
    if len(system_prompt) > MAX_POLICY_CHARS:
        raise ValueError("Conversation policy exceeds maximum length")

    if opening_prompt and opening_prompt.strip():
        opening = opening_prompt.strip()
    elif mode == "topic" and isinstance(scenario, dict) and isinstance(scenario.get("opening_prompt"), str):
        opening = scenario["opening_prompt"].strip()
    else:
        opening = values[f"opening_free_{tier}"][0]

    prompt_hash = hashlib.sha256(system_prompt.encode("utf-8")).hexdigest()
    return {
        "version": POLICY_VERSION,
        "mode": mode,
        "correction_mode": resolved_mode,
        "learner_difficulty": tier,
        "learner_cefr": cefr,
        "system_prompt": system_prompt,
        "opening_prompt": opening,
        "wrap_policy_version": WRAP_POLICY_VERSION,
        "prompt_hash": prompt_hash,
    }


def parse_policy_snapshot(raw: Optional[str]) -> Optional[dict]:
    if not raw:
        return None
    try:
        data = json.loads(raw)
    except (TypeError, ValueError):
        return None
    if not isinstance(data, dict):
        return None
    if not isinstance(data.get("system_prompt"), str) or not data["system_prompt"].strip():
        return None
    return data

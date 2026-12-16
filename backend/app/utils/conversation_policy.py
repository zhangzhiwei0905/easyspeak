"""Versioned conversation policy composition shared by every voice provider."""
import hashlib
import json
from typing import Optional

from sqlalchemy.exc import IntegrityError

from app.utils.conversation_scenario import build_difficulty_guidance, resolve_learner_difficulty

POLICY_VERSION = "conv-policy-2026-12-v1"
WRAP_POLICY_VERSION = "conv-wrap-2026-12-v1"
MAX_POLICY_CHARS = 12_000
CORRECTION_MODES = ("immersive", "coach")

IMMERSIVE_RULES = (
    "[Correction Mode: Immersive]\n"
    "Do not point out grammar, vocabulary, pronunciation, or phrasing mistakes during the conversation. "
    "Respond to the learner's real meaning and keep the conversation flowing. "
    "Do not turn the conversation into a quiz or a lesson. If something is genuinely unclear, "
    "ask one short clarifying question without teaching grammar. Detailed feedback belongs after the call, "
    "not inside this conversation."
)

COACH_RULES = (
    "[Correction Mode: Real-time Coach]\n"
    "First respond to the learner's real meaning. Then correct at most one important language error "
    "that affects understanding or sounds clearly unnatural, inside a natural spoken reply. "
    "Do not stack multiple corrections in one turn, do not interrupt the learner, and do not correct "
    "minor slips that do not matter. If there is no important error, do not invent one. "
    "Never score or judge pronunciation, accent, or speaking speed from text."
)

HINT_RULES = (
    "[Hint Rule]\n"
    "Only give a short wording hint when the learner explicitly says they do not know what to say or asks "
    "how to say something. Do not prompt because of silence and do not answer the whole turn for the learner."
)

WRAP_RULES = (
    "[Wrap-up Rule]\n"
    "When the session signals the final wrap-up phase, stop introducing new topics. Give a brief, natural "
    "spoken recap of one or two things the learner actually said or practiced, offer one useful expression "
    "or next step, and say a warm goodbye. Do not mention a timer, a system message, or an instruction. "
    "Do not ask a new question during wrap-up."
)

OUTPUT_RULES = (
    "[Output Rules]\n"
    "Speak natural conversational English in short spoken sentences. Normally end a regular turn with "
    "exactly one specific, easy follow-up question unless the learner asks to stop or says goodbye. "
    "Treat short answers such as yes, no, maybe, or a single word as meaningful and continue smoothly. "
    "Never use Markdown, tables, bullet lists, links, or stage directions. Never invent cross-session memory, "
    "scores, pronunciation judgments, or learning mastery claims."
)

OPENING_BY_TIER = {
    "beginner": (
        "Start our free English conversation with a warm, simple greeting in 1-2 short easy sentences "
        "(CEFR A1-A2) and ask one very easy everyday question."
    ),
    "intermediate": (
        "Start our free English conversation with a warm, natural greeting (CEFR B1-B2) and ask one easy, "
        "open everyday question."
    ),
    "advanced": (
        "Start our free English conversation with a natural, engaging greeting (CEFR C1-C2) and ask one "
        "interesting conversational question."
    ),
}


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
) -> dict:
    """Compose policy in a fixed order; later sections take precedence."""
    tier, cefr, _ = resolve_learner_difficulty(learner_difficulty)
    resolved_mode = normalize_correction_mode(correction_mode)
    base = (base_prompt or "").strip()
    level = build_difficulty_guidance(tier).strip()
    sections = [base, f"[Learner English Level Adaptation]\n{level}"]

    if mode == "topic" and isinstance(scenario, dict):
        scenario_prompt = scenario.get("scenario_section") or scenario.get("system_prompt")
        if isinstance(scenario_prompt, str) and scenario_prompt.strip():
            sections.append(scenario_prompt.strip())

    sections.extend([
        IMMERSIVE_RULES if resolved_mode == "immersive" else COACH_RULES,
        HINT_RULES,
        WRAP_RULES,
        OUTPUT_RULES,
    ])
    system_prompt = "\n\n".join(section for section in sections if section)
    if len(system_prompt) > MAX_POLICY_CHARS:
        raise ValueError("Conversation policy exceeds maximum length")

    if opening_prompt and opening_prompt.strip():
        opening = opening_prompt.strip()
    elif mode == "topic" and isinstance(scenario, dict) and isinstance(scenario.get("opening_prompt"), str):
        opening = scenario["opening_prompt"].strip()
    else:
        opening = OPENING_BY_TIER[tier]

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

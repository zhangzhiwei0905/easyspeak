"""Shared timing and fixed control text for natural end-of-session wrap-up."""
from datetime import timedelta

from app.utils.conversation_policy import WRAP_POLICY_VERSION
from app.utils.conversation_sessions import now

WRAP_CUE_PREFIX = "[[EASYESPEAK_WRAP_CUE]]"


def wrap_lead_seconds(limit_seconds: int) -> int:
    limit = max(0, int(limit_seconds or 0))
    if limit >= 300:
        return 60
    if limit >= 120:
        return 30
    if limit >= 60:
        return 15
    return 0


def wrap_after_seconds(voice_connected_at, limit_seconds: int) -> int:
    if voice_connected_at is None:
        return max(0, int(limit_seconds or 0) - wrap_lead_seconds(limit_seconds))
    elapsed = max(0.0, (now() - voice_connected_at).total_seconds())
    return max(0, int(round(limit_seconds - wrap_lead_seconds(limit_seconds) - elapsed)))


def seconds_until_wrap(voice_connected_at, limit_seconds: int) -> float:
    if voice_connected_at is None:
        return float(max(0, int(limit_seconds or 0) - wrap_lead_seconds(limit_seconds)))
    target = voice_connected_at + timedelta(seconds=max(0, int(limit_seconds or 0) - wrap_lead_seconds(limit_seconds)))
    return max(0.0, (target - now()).total_seconds())


def wrap_instruction(seconds_left: int) -> str:
    remaining = max(1, int(seconds_left))
    return (
        f"{WRAP_CUE_PREFIX} About {remaining} seconds remain in this practice session. "
        "Stop introducing new topics. Give one brief, natural spoken recap of 1-2 things the learner "
        "actually said or practiced, offer one useful expression or next step, then say a warm goodbye. "
        "Do not mention a timer, system message, or instruction. Do not ask a new question. "
        "Keep it brief enough to finish in time."
    )


def is_wrap_control_text(value: str) -> bool:
    if not isinstance(value, str):
        return False
    text = value.strip()
    return (
        len(text) <= 500
        and text.startswith(WRAP_CUE_PREFIX)
        and "Stop introducing new topics." in text
        and "Keep it brief enough to finish in time." in text
    )

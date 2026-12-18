"""Unified registry and template rendering for all 8 speaking camps."""
from __future__ import annotations

import copy
from typing import Any

from .business_content import BUSINESS_CAMP
from .interview_content import INTERVIEW_CAMP
from .living_content import LIVING_CAMP
from .medical_content import MEDICAL_CAMP
from .meeting_content import MEETING_CAMP
from .social_content import SOCIAL_CAMP
from .study_content import STUDY_CAMP
from .travel_content import TRAVEL_CAMP

DEFAULT_CAMP_SLUG = "travel"

CAMP_LIST: tuple[dict[str, Any], ...] = (
    TRAVEL_CAMP,
    LIVING_CAMP,
    SOCIAL_CAMP,
    INTERVIEW_CAMP,
    MEETING_CAMP,
    MEDICAL_CAMP,
    STUDY_CAMP,
    BUSINESS_CAMP,
)

CAMP_MAP: dict[str, dict[str, Any]] = {camp["slug"]: camp for camp in CAMP_LIST}


def list_camps() -> list[dict[str, Any]]:
    """Return all registered camp definitions in canonical episode order."""
    return list(CAMP_LIST)


def has_camp(slug: str) -> bool:
    """Return whether slug belongs to a registered camp."""
    return slug in CAMP_MAP


def get_camp(slug: str) -> dict[str, Any]:
    """Return the raw camp definition dict for slug or raise KeyError."""
    return CAMP_MAP[slug]


def resolve_context(camp: dict[str, Any], raw_context: str | None) -> tuple[str, str]:
    """Resolve enrollment destination/context key into (context_key, context_zh)."""
    context_map: dict[str, str] = camp.get("context_zh_map") or {}
    default_key = camp.get("default_context_key") or next(iter(context_map.keys()), "default")
    key = raw_context if raw_context in context_map else default_key
    return key, context_map.get(key, key)


def display_context_zh(
    camp: dict[str, Any],
    raw_context: str | None,
    *,
    for_phrasebook: bool = False,
) -> str:
    """Format stored context key in Chinese for dashboards or phrasebooks."""
    context_map: dict[str, str] = camp.get("context_zh_map") or {}
    default_key = camp.get("default_context_key") or next(iter(context_map.keys()), "")
    if raw_context in context_map:
        return context_map[raw_context]
    if raw_context == "undecided":
        return str(camp.get("short_title") or "") if for_phrasebook else "还没确定"
    if for_phrasebook:
        return context_map.get(default_key, default_key)
    return raw_context or context_map.get(default_key, "")


def _render_templates(value: Any, ctx: str, ctx_zh: str) -> Any:
    """Recursively substitute {ctx}/{ctx_zh}/{city}/{city_zh} placeholders."""
    if isinstance(value, str):
        return (
            value.replace("{ctx_zh}", ctx_zh)
            .replace("{ctx}", ctx)
            .replace("{city_zh}", ctx_zh)
            .replace("{city}", ctx)
        )
    if isinstance(value, list):
        return [_render_templates(item, ctx, ctx_zh) for item in value]
    if isinstance(value, dict):
        return {k: _render_templates(v, ctx, ctx_zh) for k, v in value.items()}
    return value


def get_camp_day(slug: str, day: int, context_key: str | None = None) -> dict[str, Any]:
    """Return a deep-copied, template-rendered day payload for the given camp and day."""
    camp = get_camp(slug)
    ctx, ctx_zh = resolve_context(camp, context_key)
    if day == 0:
        raw = camp["day0"]
    elif day == 7:
        raw = camp["day7"]
    elif day in camp["days"]:
        raw = camp["days"][day]
    else:
        raise KeyError(day)
    return _render_templates(copy.deepcopy(raw), ctx, ctx_zh)


def get_camp_rendered(slug: str, context_key: str | None = None) -> dict[str, Any]:
    """Return deep-copied camp metadata (emergency cards, etc.) rendered for context."""
    camp = get_camp(slug)
    ctx, ctx_zh = resolve_context(camp, context_key)
    return _render_templates(copy.deepcopy(camp), ctx, ctx_zh)


def all_camp_expressions(slug: str, context_key: str | None = None) -> list[dict[str, Any]]:
    """Return flattened expressions across Days 1..6 for phrasebook & review."""
    items: list[dict[str, Any]] = []
    for d in range(1, 7):
        day_obj = get_camp_day(slug, d, context_key)
        for expr in day_obj.get("expressions", []):
            item = dict(expr)
            item["day"] = d
            item["day_title"] = day_obj.get("title", "")
            items.append(item)
    return items


def camp_highlights(camp: dict[str, Any]) -> list[str]:
    """Build concise Day 1..7 topic highlights for catalog & preview UI."""
    highlights: list[str] = []
    for d in range(1, 7):
        day_obj = camp["days"][d]
        highlights.append(f"Day {d} {day_obj['title']}")
    day7 = camp["day7"]
    highlights.append(f"Day 7 {day7['title']}")
    return highlights

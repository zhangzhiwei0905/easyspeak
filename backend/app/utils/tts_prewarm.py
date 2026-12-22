"""Prewarm helpers for fixed daily-course and training-camp ElevenLabs TTS audio."""
from __future__ import annotations

import asyncio
import logging
import re
import threading
from typing import Iterable

from sqlalchemy.orm import Session

from app.camp import registry as camp_registry
from app.config import get_settings
from app.models.phrase import Phrase
from app.models.word import Word
from app.routers import tts as tts_router

logger = logging.getLogger("easyspeak.tts_prewarm")

_SLOT_MARKER_RE = re.compile(r"\[\[([^\]]*)\]\]")
_running_lock = threading.Lock()
_running_content_ids: set[int] = set()


def _clean_dedup(values: Iterable[str | None]) -> list[str]:
    seen: set[str] = set()
    out: list[str] = []
    for raw in values:
        if not isinstance(raw, str):
            continue
        t = raw.strip()
        if not t or len(t.split()) < 2:
            continue
        if "___" in t or "{" in t or "}" in t:
            continue
        if t not in seen:
            seen.add(t)
            out.append(t)
    return out


def _strip_slot_markers(text: str) -> str:
    return _SLOT_MARKER_RE.sub(r"\1", text).strip()


def collect_content_tts_texts(db: Session, content_id: int) -> list[str]:
    """Collect deduplicated multi-word phrases and example sentences for one daily lesson."""
    candidates: list[str | None] = []
    phrases = (
        db.query(Phrase)
        .filter(Phrase.content_id == content_id)
        .order_by(Phrase.sort_order.asc(), Phrase.id.asc())
        .all()
    )
    for phrase in phrases:
        candidates.append(phrase.phrase)
        candidates.append(phrase.example_1)
        candidates.append(phrase.example_2)
        candidates.append(phrase.example_3)

    words = (
        db.query(Word)
        .filter(Word.content_id == content_id)
        .order_by(Word.sort_order.asc(), Word.id.asc())
        .all()
    )
    for word in words:
        candidates.append(word.example)

    return _clean_dedup(candidates)


def collect_camp_tts_texts() -> list[str]:
    """Collect deduplicated fixed English audio texts across all registered camps."""
    candidates: list[str | None] = []
    for camp_meta in camp_registry.list_camps():
        slug = camp_meta["slug"]
        rendered = camp_registry.get_camp_rendered(slug)
        for item in rendered.get("emergency") or []:
            if isinstance(item, dict):
                candidates.append(item.get("en"))

        day0 = rendered.get("day0") or {}
        for item in day0.get("lifesavers") or []:
            if isinstance(item, dict):
                candidates.append(item.get("en"))
        for item in day0.get("baseline_listening") or []:
            if isinstance(item, dict):
                candidates.append(item.get("audio_en"))

        days = rendered.get("days") or {}
        for day_num in sorted(days.keys()):
            day_obj = days[day_num] or {}
            for expr in day_obj.get("expressions") or []:
                if not isinstance(expr, dict):
                    continue
                en = expr.get("en")
                if isinstance(en, str):
                    plain = _strip_slot_markers(en)
                    candidates.append(plain)
                    slot = expr.get("slot")
                    if isinstance(slot, dict):
                        token = slot.get("token")
                        options = slot.get("options")
                        if isinstance(token, str) and token and isinstance(options, list):
                            for opt in options:
                                if isinstance(opt, str) and opt.strip():
                                    candidates.append(plain.replace(token, opt.strip()))
                candidates.append(expr.get("example"))
                for rep in expr.get("replies") or []:
                    if isinstance(rep, dict):
                        candidates.append(rep.get("en"))

            for listen in day_obj.get("listening") or []:
                if isinstance(listen, dict):
                    candidates.append(listen.get("audio_en"))

            for rev in day_obj.get("review") or []:
                if isinstance(rev, dict):
                    candidates.append(rev.get("en"))

    return _clean_dedup(candidates)


async def prewarm_texts(
    texts: list[str],
    *,
    type_: int = 2,
    tier: str = "fixed",
    concurrency: int = 3,
) -> dict[str, int]:
    """Ensure every sentence in texts is cached in L2 storage with bounded concurrency."""
    unique = _clean_dedup(texts)
    stats = {"total": len(unique), "hit": 0, "generated": 0, "skipped": 0, "failed": 0}
    if not unique:
        return stats

    sem = asyncio.Semaphore(max(1, concurrency))

    async def _one(sentence: str) -> str:
        async with sem:
            return await tts_router.ensure_cached_neural(sentence, type_=type_, tier=tier)

    results = await asyncio.gather(*(_one(t) for t in unique), return_exceptions=True)
    for outcome in results:
        if isinstance(outcome, Exception):
            logger.warning("tts prewarm item failed: %s", type(outcome).__name__)
            stats["failed"] += 1
        elif outcome in stats:
            stats[outcome] += 1
        else:
            stats["failed"] += 1
    return stats


def start_tts_prewarm_job(content_id: int) -> bool:
    """Kick off opt-in daemon prewarm for a published/released daily lesson."""
    cfg = get_settings()
    if (
        not getattr(cfg, "TTS_PREWARM_ON_PUBLISH", False)
        or not getattr(cfg, "ELEVENLABS_TTS_ENABLED", False)
        or not (getattr(cfg, "ELEVENLABS_API_KEY", "") or "")
    ):
        return False

    with _running_lock:
        if content_id in _running_content_ids:
            return False
        _running_content_ids.add(content_id)

    def _run() -> None:
        from app.database import SessionLocal

        try:
            with SessionLocal() as db:
                texts = collect_content_tts_texts(db, content_id)
            stats = asyncio.run(prewarm_texts(texts, type_=2, tier="fixed", concurrency=3))
            logger.info("tts prewarm finished content_id=%d stats=%s", content_id, stats)
        except Exception:
            logger.exception("tts prewarm failed content_id=%d", content_id)
        finally:
            with _running_lock:
                _running_content_ids.discard(content_id)

    thread = threading.Thread(target=_run, name=f"tts-prewarm-{content_id}", daemon=True)
    thread.start()
    return True

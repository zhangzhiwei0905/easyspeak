"""Sentence-level prefetch & streaming plain-text live translation pipeline for voice relays."""
import asyncio
from dataclasses import dataclass, field
import logging
import re
import time
from typing import Callable, Optional

from sqlalchemy.exc import IntegrityError

from app.models.conversation_experience import ConversationTranslation
from app.utils.conversation_translations import (
    MAX_ITEM_CHARS,
    clean_translation,
    extract_prefetch_segment,
    has_pending_unspaced_period,
    join_zh_segments,
    normalize_source,
    source_hash,
    stream_translate_segment,
)
from app.utils.conversation_wrap import is_wrap_control_text
from app.utils.ratelimit import rate_limited

logger = logging.getLogger("easyspeak.conversation.live_translation")
_PROVIDER_CACHE_TTL_SECONDS = 15.0
_ITEM_IDLE_TIMEOUT_SECONDS = 60.0
_DEFAULT_UNSPACED_PERIOD_DEBOUNCE = 0.12
_HAS_TRANSLATABLE_WORD_RE = re.compile(r"[A-Za-z0-9\u4e00-\u9fff]")
_RATE_LIMIT_ERROR = "请求过快，请稍后重试"


@dataclass
class _ItemState:
    item_id: str
    latest_stable: str = ""
    last_delta_mono: float = 0.0
    final_text: Optional[str] = None
    dispatched_en: str = ""
    completed_zh: str = ""
    wake: asyncio.Event = field(default_factory=asyncio.Event)
    task: Optional[asyncio.Task] = None
    done: bool = False


class LiveTranslationPipeline:
    """Prefetch and stream Chinese translations for committed AI transcript sentences."""

    def __init__(
        self,
        *,
        session_factory,
        session_id: str,
        openid: str,
        emit: Callable[[dict], None],
        enabled: bool = False,
        max_concurrent: int = 2,
        emit_interval_seconds: float = 0.025,
        unspaced_period_debounce_seconds: float = _DEFAULT_UNSPACED_PERIOD_DEBOUNCE,
        max_segments_per_session: int = 120,
    ) -> None:
        self._session_factory = session_factory
        self._session_id = session_id
        self._openid = openid
        self._emit = emit
        self.enabled = bool(enabled)
        self._semaphore = asyncio.Semaphore(max(1, max_concurrent))
        self._emit_interval_seconds = max(0.0, emit_interval_seconds)
        self._unspaced_period_debounce_seconds = max(0.0, unspaced_period_debounce_seconds)
        self._max_segments_per_session = max(1, max_segments_per_session)
        self._segments_used = 0
        self._items: dict[str, _ItemState] = {}
        self._closed = False
        self._cached_cfg = None
        self._cached_cfg_at = 0.0
        self._prewarm_task: Optional[asyncio.Task] = None
        self._prewarmed = False

    def start_prewarm(self) -> None:
        if self._closed or not self.enabled or self._prewarmed:
            return
        self._prewarmed = True
        self._prewarm_task = asyncio.create_task(self._run_prewarm())

    async def _run_prewarm(self) -> None:
        try:
            from app.utils.provider import prewarm_provider_connection

            cfg = self._resolve_provider_cfg()
            await prewarm_provider_connection(cfg)
        except asyncio.CancelledError:
            raise
        except Exception:  # noqa: BLE001 — prewarm failure must never disrupt voice relay
            pass

    def set_enabled(self, enabled: bool) -> None:
        self.enabled = bool(enabled)
        if self.enabled:
            self.start_prewarm()

    def _safe_emit(self, event: dict) -> None:
        if self._closed:
            return
        try:
            self._emit(event)
        except Exception:  # noqa: BLE001 — translation must never break voice relay
            pass

    def _get_or_create(self, item_id: str) -> _ItemState:
        state = self._items.get(item_id)
        if state is None:
            state = _ItemState(item_id=item_id)
            self._items[item_id] = state
        return state

    def _ensure_task(self, state: _ItemState) -> None:
        if state.task is None or state.task.done():
            state.task = asyncio.create_task(self._run_item(state))

    def on_agent_delta(self, item_id: str, stable_text: str) -> None:
        if self._closed or not self.enabled or not item_id or not stable_text:
            return
        if is_wrap_control_text(stable_text):
            return
        state = self._get_or_create(item_id)
        if state.done or state.final_text is not None:
            return
        if stable_text != state.latest_stable:
            state.latest_stable = stable_text
            state.last_delta_mono = time.monotonic()
        segment, _ = extract_prefetch_segment(stable_text, state.dispatched_en)
        if (
            segment is not None
            or has_pending_unspaced_period(stable_text, state.dispatched_en)
            or len(normalize_source(stable_text)) > MAX_ITEM_CHARS
        ):
            self._ensure_task(state)
            state.wake.set()
        elif state.task is not None and not state.task.done():
            state.wake.set()

    def on_agent_final(self, item_id: str, full_text: str) -> None:
        if self._closed or not self.enabled or not item_id or not full_text:
            return
        stripped = full_text.strip()
        if not stripped or is_wrap_control_text(stripped):
            return
        state = self._get_or_create(item_id)
        if state.done:
            return
        state.final_text = stripped
        self._ensure_task(state)
        state.wake.set()

    async def close(self) -> None:
        self._closed = True
        tasks = [
            state.task
            for state in self._items.values()
            if state.task is not None and not state.task.done()
        ]
        if self._prewarm_task is not None and not self._prewarm_task.done():
            tasks.append(self._prewarm_task)
        for task in tasks:
            task.cancel()
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)

    def _resolve_provider_cfg(self):
        now_mono = time.monotonic()
        if self._cached_cfg is not None and (now_mono - self._cached_cfg_at) < _PROVIDER_CACHE_TTL_SECONDS:
            return self._cached_cfg
        from app.utils.provider import resolve_provider

        with self._session_factory() as db:
            cfg = resolve_provider(db, scene_key="conversation_translation")
        if not getattr(cfg, "api_key", None) or not getattr(cfg, "model", None):
            raise RuntimeError("provider_unavailable")
        self._cached_cfg = cfg
        self._cached_cfg_at = now_mono
        return cfg

    def _lookup_cache(self, digest: str) -> Optional[str]:
        with self._session_factory() as db:
            row = (
                db.query(ConversationTranslation.translated_text)
                .filter(
                    ConversationTranslation.session_id == self._session_id,
                    ConversationTranslation.target_lang == "zh-CN",
                    ConversationTranslation.source_hash == digest,
                )
                .first()
            )
            return row[0] if row and row[0] else None

    def _save_cache(self, item_id: str, digest: str, text: str, model: Optional[str]) -> None:
        with self._session_factory() as db:
            db.add(ConversationTranslation(
                openid=self._openid,
                session_id=self._session_id,
                message_id=item_id,
                source_hash=digest,
                target_lang="zh-CN",
                translated_text=text,
                model=model,
            ))
            try:
                db.commit()
            except IntegrityError:
                db.rollback()
            except Exception:  # noqa: BLE001 — caching failure must not break voice relay
                db.rollback()

    def _consume_rate_limit(self, item_id: str) -> bool:
        if self._segments_used >= self._max_segments_per_session or rate_limited(
            f"translations:user:{self._openid}:requests", 40, 60_000,
        ):
            self._safe_emit({
                "type": "translation",
                "item_id": item_id,
                "status": "failed",
                "error": _RATE_LIMIT_ERROR,
            })
            return False
        self._segments_used += 1
        return True

    async def _stream_one(
        self,
        cfg,
        state: _ItemState,
        segment: str,
        *,
        prior_en: str,
        prefix_zh: str,
        prev_en_ended_with_comma: bool = False,
    ) -> str:
        buf: list[str] = []
        last_emit = 0.0
        chars_since_emit = 0
        emitted_any = False

        def on_delta(piece: str) -> None:
            nonlocal last_emit, chars_since_emit, emitted_any
            if not piece or self._closed:
                return
            buf.append(piece)
            chars_since_emit += len(piece)
            now_mono = time.monotonic()
            if (
                not emitted_any
                or (now_mono - last_emit) >= self._emit_interval_seconds
                or chars_since_emit >= 3
            ):
                partial = clean_translation("".join(buf))
                if partial:
                    combined = join_zh_segments(
                        prefix_zh,
                        partial,
                        prev_en_ended_with_comma=prev_en_ended_with_comma,
                    )
                    self._safe_emit({
                        "type": "translation",
                        "item_id": state.item_id,
                        "status": "streaming",
                        "text": combined,
                    })
                    last_emit = now_mono
                    chars_since_emit = 0
                    emitted_any = True

        async with self._semaphore:
            return await stream_translate_segment(
                cfg,
                segment,
                prior_en=prior_en,
                on_delta=on_delta,
                timeout=8.0,
            )

    async def _run_item(self, state: _ItemState) -> None:
        try:
            while not self._closed:
                if state.final_text is not None:
                    full_norm = normalize_source(state.final_text)
                    if len(full_norm) > MAX_ITEM_CHARS:
                        self._safe_emit({
                            "type": "translation",
                            "item_id": state.item_id,
                            "status": "too_long",
                        })
                        state.done = True
                        return

                    digest = source_hash(full_norm)
                    if not state.dispatched_en:
                        cached = self._lookup_cache(digest)
                        if cached:
                            self._safe_emit({
                                "type": "translation",
                                "item_id": state.item_id,
                                "status": "ready",
                                "text": cached,
                            })
                            state.done = True
                            return

                    disp_norm = normalize_source(state.dispatched_en)
                    model_name: Optional[str] = None
                    if disp_norm and full_norm.startswith(disp_norm):
                        tail = full_norm[len(disp_norm):].strip()
                        if tail and _HAS_TRANSLATABLE_WORD_RE.search(tail):
                            if not self._consume_rate_limit(state.item_id):
                                state.done = True
                                return
                            cfg = self._resolve_provider_cfg()
                            model_name = getattr(cfg, "model", None)
                            prev_comma = disp_norm.endswith(",")
                            seg_zh = await self._stream_one(
                                cfg,
                                state,
                                tail,
                                prior_en=disp_norm,
                                prefix_zh=state.completed_zh,
                                prev_en_ended_with_comma=prev_comma,
                            )
                            state.completed_zh = join_zh_segments(
                                state.completed_zh,
                                seg_zh,
                                prev_en_ended_with_comma=prev_comma,
                            )
                    else:
                        if not self._consume_rate_limit(state.item_id):
                            state.done = True
                            return
                        cfg = self._resolve_provider_cfg()
                        model_name = getattr(cfg, "model", None)
                        state.completed_zh = ""
                        seg_zh = await self._stream_one(
                            cfg,
                            state,
                            full_norm,
                            prior_en="",
                            prefix_zh="",
                        )
                        state.completed_zh = seg_zh

                    final_clean = clean_translation(state.completed_zh)
                    if not final_clean:
                        self._safe_emit({
                            "type": "translation",
                            "item_id": state.item_id,
                            "status": "failed",
                        })
                        state.done = True
                        return

                    self._safe_emit({
                        "type": "translation",
                        "item_id": state.item_id,
                        "status": "ready",
                        "text": final_clean,
                    })
                    if model_name is None and self._cached_cfg is not None:
                        model_name = getattr(self._cached_cfg, "model", None)
                    self._save_cache(state.item_id, digest, final_clean, model_name)
                    state.done = True
                    return

                # Mid-turn prefetch check
                if len(normalize_source(state.latest_stable)) > MAX_ITEM_CHARS:
                    self._safe_emit({
                        "type": "translation",
                        "item_id": state.item_id,
                        "status": "too_long",
                    })
                    state.done = True
                    return

                segment, next_dispatched = extract_prefetch_segment(
                    state.latest_stable, state.dispatched_en, allow_unspaced_period=False,
                )
                if segment is None and has_pending_unspaced_period(
                    state.latest_stable, state.dispatched_en,
                ):
                    elapsed = time.monotonic() - state.last_delta_mono
                    if elapsed >= self._unspaced_period_debounce_seconds:
                        segment, next_dispatched = extract_prefetch_segment(
                            state.latest_stable, state.dispatched_en, allow_unspaced_period=True,
                        )
                if segment is not None:
                    if not self._consume_rate_limit(state.item_id):
                        state.done = True
                        return
                    cfg = self._resolve_provider_cfg()
                    prior_en = normalize_source(state.dispatched_en)
                    prev_comma = state.dispatched_en.rstrip().endswith(",")
                    seg_zh = await self._stream_one(
                        cfg,
                        state,
                        segment,
                        prior_en=prior_en,
                        prefix_zh=state.completed_zh,
                        prev_en_ended_with_comma=prev_comma,
                    )
                    if not seg_zh:
                        raise ValueError("empty_translation")
                    state.dispatched_en = next_dispatched
                    state.completed_zh = join_zh_segments(
                        state.completed_zh,
                        seg_zh,
                        prev_en_ended_with_comma=prev_comma,
                    )
                    self._safe_emit({
                        "type": "translation",
                        "item_id": state.item_id,
                        "status": "streaming",
                        "text": state.completed_zh,
                    })
                    continue

                state.wake.clear()
                if state.final_text is not None:
                    continue
                seg_after_clear, _ = extract_prefetch_segment(
                    state.latest_stable, state.dispatched_en,
                )
                if seg_after_clear is not None:
                    continue
                if has_pending_unspaced_period(state.latest_stable, state.dispatched_en):
                    remaining = self._unspaced_period_debounce_seconds - (time.monotonic() - state.last_delta_mono)
                    if remaining <= 0:
                        continue
                    try:
                        await asyncio.wait_for(state.wake.wait(), timeout=max(0.005, remaining))
                    except asyncio.TimeoutError:
                        continue
                else:
                    try:
                        await asyncio.wait_for(state.wake.wait(), timeout=_ITEM_IDLE_TIMEOUT_SECONDS)
                    except asyncio.TimeoutError:
                        return
        except asyncio.CancelledError:
            raise
        except Exception as exc:  # noqa: BLE001 — translation failure must never disrupt voice relay
            logger.info("live translation failed item=%s type=%s", state.item_id, type(exc).__name__)
            state.done = True
            self._safe_emit({
                "type": "translation",
                "item_id": state.item_id,
                "status": "failed",
            })

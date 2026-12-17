"""Thread/async-safe LLM & image call audit logger with secret redaction."""
from __future__ import annotations

from contextlib import contextmanager
from contextvars import ContextVar
from datetime import datetime, timedelta
import inspect
import logging
import re
from typing import Iterable, Optional

from sqlalchemy.orm import Session

logger = logging.getLogger("easyspeak.ai_call_log")

MAX_PROMPT_CHARS = 24000
MAX_ERROR_CHARS = 8000

_scene_var: ContextVar[Optional[str]] = ContextVar("ai_call_scene", default=None)
_last_log_id_var: ContextVar[Optional[int]] = ContextVar("last_ai_call_log_id", default=None)


@contextmanager
def ai_call_scene(scene: str):
    """Tag all nested AI provider calls within the current async/thread context."""
    cleaned = (scene or "").strip()[:64] or None
    scene_token = _scene_var.set(cleaned)
    id_token = _last_log_id_var.set(None)
    try:
        yield
    finally:
        _last_log_id_var.reset(id_token)
        _scene_var.reset(scene_token)


def current_ai_call_scene() -> Optional[str]:
    return _scene_var.get()


def get_last_ai_call_log_id() -> Optional[int]:
    return _last_log_id_var.get()


def clear_last_ai_call_log_id() -> None:
    _last_log_id_var.set(None)


def redact_secrets(text: str, secrets: Iterable[str] = ()) -> str:
    cleaned = str(text or "")
    for secret in secrets:
        token = (secret or "").strip()
        if token and len(token) >= 4:
            cleaned = cleaned.replace(token, "[redacted]")
    # Strip embedded proxy/URL credentials such as http://user:pass@host:port
    return re.sub(r"(://)([^/@\s]+@)", r"\1[redacted]@", cleaned)


def format_prompt_messages(
    messages: list[dict],
    *,
    secrets: Iterable[str] = (),
    max_chars: int = MAX_PROMPT_CHARS,
) -> str:
    blocks: list[str] = []
    for msg in messages or []:
        if not isinstance(msg, dict):
            continue
        role = str(msg.get("role") or "user").strip()
        content = str(msg.get("content") or "").strip()
        blocks.append(f"[{role}]\n{content}")
    joined = redact_secrets("\n\n---\n\n".join(blocks), secrets)
    if len(joined) > max_chars:
        return joined[:max_chars] + "\n...[truncated]"
    return joined


def infer_call_scene() -> str:
    """Fallback caller identification when no explicit ai_call_scene was entered."""
    skip_files = ("ai_call_log.py", "provider.py")
    frame = inspect.currentframe()
    try:
        cur = frame.f_back if frame else None
        while cur is not None:
            filename = cur.f_code.co_filename.replace("\\", "/")
            if not any(filename.endswith(name) for name in skip_files):
                mod = filename.rsplit("/", 1)[-1].removesuffix(".py")
                return f"{mod}:{cur.f_code.co_name}"[:64]
            cur = cur.f_back
    finally:
        del frame
    return "llm_call"


def record_ai_call(
    *,
    scene: Optional[str],
    provider_id: Optional[str],
    provider_name: str,
    protocol: str,
    model: str,
    stream: bool,
    status: str,
    duration_ms: int,
    prompt_text: str,
    error_log: Optional[str] = None,
    secrets: Iterable[str] = (),
) -> Optional[int]:
    """Persist one AI call record on a short-lived independent DB session. Never raises."""
    from app import database as app_db
    from app.models.ai_call_log import AICallLog

    resolved_scene = ((scene or "").strip() or current_ai_call_scene() or infer_call_scene())[:64]
    norm_status = "success" if status == "success" else "error"
    clean_error: Optional[str] = None
    if norm_status != "success":
        raw_err = redact_secrets(error_log or "unknown error", secrets)
        clean_error = raw_err[:MAX_ERROR_CHARS]

    clean_prompt = redact_secrets(prompt_text or "", secrets)
    if len(clean_prompt) > MAX_PROMPT_CHARS:
        clean_prompt = clean_prompt[:MAX_PROMPT_CHARS] + "\n...[truncated]"

    session = None
    try:
        session = app_db.SessionLocal()
        row = AICallLog(
            scene=resolved_scene,
            provider_id=(provider_id or None) if provider_id != "default" else None,
            provider_name=(provider_name or "")[:80],
            protocol=(protocol or "openai_compatible")[:32],
            model=(model or "")[:120],
            stream=bool(stream),
            status=norm_status,
            duration_ms=max(0, int(duration_ms)),
            prompt_text=clean_prompt,
            error_log=clean_error,
        )
        session.add(row)
        session.commit()
        session.refresh(row)
        _last_log_id_var.set(row.id)
        return row.id
    except Exception as exc:  # noqa: BLE001 — observability must never break AI requests
        if session is not None:
            try:
                session.rollback()
            except Exception:  # noqa: BLE001
                pass
        logger.debug("Skipping AI call log write (%s)", type(exc).__name__)
        _last_log_id_var.set(None)
        return None
    finally:
        if session is not None:
            try:
                session.close()
            except Exception:  # noqa: BLE001
                pass


def mark_ai_call_error(
    log_id: Optional[int],
    error_log: str,
    *,
    secrets: Iterable[str] = (),
) -> None:
    """Promote an already-logged HTTP-200 AI call to error when downstream validation fails."""
    if not log_id:
        return
    from app import database as app_db
    from app.models.ai_call_log import AICallLog

    session = None
    try:
        session = app_db.SessionLocal()
        row = session.get(AICallLog, log_id)
        if row is not None:
            row.status = "error"
            row.error_log = redact_secrets(error_log or "invalid output", secrets)[:MAX_ERROR_CHARS]
            session.commit()
    except Exception as exc:  # noqa: BLE001
        if session is not None:
            try:
                session.rollback()
            except Exception:  # noqa: BLE001
                pass
        logger.debug("Skipping AI call log error update (%s)", type(exc).__name__)
    finally:
        if session is not None:
            try:
                session.close()
            except Exception:  # noqa: BLE001
                pass


def cleanup_old_ai_call_logs(db: Session, retain_days: int = 30) -> int:
    """Prune historical AI call logs older than `retain_days`."""
    from app.models.ai_call_log import AICallLog

    if retain_days <= 0:
        deleted = db.query(AICallLog).delete(synchronize_session=False)
    else:
        cutoff = datetime.utcnow() - timedelta(days=retain_days)
        deleted = (
            db.query(AICallLog)
            .filter(AICallLog.created_at < cutoff)
            .delete(synchronize_session=False)
        )
    db.commit()
    return int(deleted or 0)

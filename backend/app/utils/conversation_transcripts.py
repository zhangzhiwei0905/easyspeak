"""Owner-scoped, bounded speech snapshots; never part of quota accounting."""
import asyncio
import json
import logging
import math
import re
from dataclasses import dataclass
from datetime import timedelta
from typing import Literal, Optional, TypedDict

from sqlalchemy import and_, or_, update

from app.config import get_settings
from app.database import SessionLocal
from app.models.quota import ConversationSession
from app.utils.conversation_sessions import now

logger = logging.getLogger("easyspeak.conversation.transcripts")
MAX_MESSAGES = 256
MAX_TURN_CHARS = 4_000
MAX_TEXT_CHARS = 64_000
RETRY_DELAYS = (20, 45, 90, 180, 360, 600)
MODEL_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}")
_snapshot_tasks: set[asyncio.Task] = set()


class SpeechMessage(TypedDict):
    role: Literal["user", "agent"]
    text: str
    interrupted: bool
    id: str
    sequence: int
    final: bool


@dataclass
class TranscriptSnapshot:
    messages: list[SpeechMessage]
    partial: bool = False
    models: tuple[str, ...] = ()
    models_complete: bool = False
    duration_seconds: Optional[int] = None


def lock_transcript(db, session_id, openid, provider):
    owner_session = (ConversationSession.session_id == session_id, ConversationSession.openid == openid,
                     ConversationSession.provider == provider)
    # A no-op UPDATE also acquires the write lock on SQLite. On PostgreSQL it
    # serializes only this session. Re-read before inspecting a tombstone.
    db.execute(update(ConversationSession).where(*owner_session).values(
        transcript_status=ConversationSession.transcript_status).execution_options(synchronize_session=False))
    db.expire_all()
    return db.query(ConversationSession).filter(*owner_session).first()


def _is_deleted(session):
    return session.transcript_status == "deleted" or session.transcript_deleted_at is not None


def _write_snapshot(session, snapshot, db=None):
    messages = normalize_transcript_messages(snapshot.messages)
    serialized = json.dumps({"version": 2, "messages": messages}, ensure_ascii=False)
    changed = serialized != session.transcript_json
    if changed:
        session.transcript_revision = int(getattr(session, "transcript_revision", 0) or 0) + 1
    session.transcript_json = serialized
    session.transcript_message_count = len(snapshot.messages)
    session.transcript_synced_at = now()
    session.transcript_status = "partial" if snapshot.partial else "ready"
    if session.provider == "elevenlabs":
        session.transcript_models_json = json.dumps({"ids": snapshot.models, "complete": snapshot.models_complete})
    if changed and db is not None:
        try:
            from app.utils.conversation_recap import notify_transcript_updated
            notify_transcript_updated(db, session)
        except Exception:
            pass


def bounded_speech(role, text, interrupted, remaining):
    if not isinstance(text, str) or not text:
        return None, False
    from app.utils.conversation_wrap import is_wrap_control_text
    if role == "user" and is_wrap_control_text(text):
        return None, False
    limit = min(MAX_TURN_CHARS, remaining)
    # JSON can decode lone surrogates; remove them before storing UTF-8 text.
    bounded = text[:limit].encode("utf-8", errors="ignore").decode("utf-8")
    message = {"role": role, "text": bounded, "interrupted": interrupted} if bounded.strip() else None
    return message, len(text) != len(bounded)


class QwenTranscript:
    def __init__(self):
        self.order: dict[str, int] = {}
        self.messages: dict[tuple[str, str], SpeechMessage] = {}
        self.responses: dict[tuple[str, str], str] = {}
        self.characters = 0
        self.truncated = False

    def observe_item(self, item):
        if isinstance(item, str) and 0 < len(item) <= 256 and item not in self.order and len(self.order) < 1024:
            self.order[item] = len(self.order)

    def add_final(self, role, item, text, response_id):
        key = (role, item)
        if key in self.messages:
            return False
        self.observe_item(item)
        if len(self.messages) >= MAX_MESSAGES:
            self.truncated = True
            return False
        message, truncated = bounded_speech(role, text, False, MAX_TEXT_CHARS - self.characters)
        self.truncated |= truncated
        if not message:
            return False
        message = {**message, "id": item, "sequence": len(self.messages), "final": True}
        self.messages[key] = message
        if response_id:
            self.responses[key] = response_id
        self.characters += len(message["text"])
        return True

    def snapshot(self, suppressed, partial):
        messages = [dict(message, interrupted=self.responses.get(key) in suppressed)
                    for key, message in sorted(self.messages.items(), key=lambda entry: self.order.get(entry[0][1], 1024))]
        return TranscriptSnapshot(messages, partial or self.truncated or bool(suppressed)
                                  or {m["role"] for m in messages} != {"user", "agent"})


def normalize_transcript_messages(messages) -> list[dict]:
    """Upgrade v1 rows in place at read time without rewriting old history."""
    if not isinstance(messages, list):
        return []
    normalized = []
    for index, item in enumerate(messages):
        if not isinstance(item, dict):
            continue
        role = item.get("role")
        text = item.get("text")
        if role not in ("user", "agent") or not isinstance(text, str):
            continue
        normalized.append({
            "id": item.get("id") if isinstance(item.get("id"), str) and item["id"] else f"msg-{index}",
            "sequence": index,
            "role": role,
            "text": text,
            "interrupted": item.get("interrupted") is True,
            "final": item.get("final") is not False,
        })
    return normalized


def parse_transcript(raw: Optional[str]) -> list[dict]:
    if not raw:
        return []
    try:
        data = json.loads(raw)
    except (TypeError, ValueError):
        return []
    messages = data.get("messages") if isinstance(data, dict) else None
    return normalize_transcript_messages(messages)


RelayTranscript = QwenTranscript


def _save_relay_snapshot(session_factory, session_id, openid, provider, snapshot, final):
    with session_factory() as db:
        session = lock_transcript(db, session_id, openid, provider)
        if not session or _is_deleted(session) or not session.started_at or session.transcript_status is None:
            return
        if snapshot.messages:
            _write_snapshot(session, snapshot, db=db)
        elif final and not session.transcript_json:
            session.transcript_status = "unavailable"
        db.commit()


def _save_qwen_snapshot(session_factory, session_id, openid, snapshot, final):
    _save_relay_snapshot(session_factory, session_id, openid, "qwen", snapshot, final)


def _spawn_snapshot(coro):
    task = asyncio.create_task(coro)
    _snapshot_tasks.add(task)
    task.add_done_callback(_snapshot_tasks.discard)
    return task


async def drain_transcript_writes():
    loop = asyncio.get_running_loop()
    tasks = {task for task in _snapshot_tasks if task.get_loop() is loop}
    if tasks:
        await asyncio.wait(tasks, timeout=2)


def queue_relay_snapshot(session_factory, session_id, openid, provider, snapshot, *, final=False, predecessor=None):
    save_fn = _save_qwen_snapshot if provider == "qwen" else None
    async def save():
        try:
            if predecessor is not None:
                await predecessor
            if save_fn is not None:
                await asyncio.to_thread(save_fn, session_factory, session_id, openid, snapshot, final)
            else:
                await asyncio.to_thread(_save_relay_snapshot, session_factory, session_id, openid, provider, snapshot, final)
            return True
        except Exception as exc:
            logger.warning("%s transcript write failed: type=%s", provider.capitalize(), type(exc).__name__)
            return False
    return _spawn_snapshot(save())


def queue_qwen_snapshot(session_factory, session_id, openid, snapshot, *, final=False, predecessor=None):
    return queue_relay_snapshot(session_factory, session_id, openid, "qwen", snapshot, final=final, predecessor=predecessor)


def normalize_elevenlabs_detail(detail, provider_id, agent_id):
    """Return a verified terminal snapshot, or a non-text outcome for retry policy."""
    if not isinstance(detail, dict):
        return "failed", None
    if not provider_id or not agent_id or detail.get("conversation_id") != provider_id or detail.get("agent_id") != agent_id:
        return "unavailable", None
    status = detail.get("status")
    if status not in ("done", "failed"):
        return "failed", None

    metadata = detail.get("metadata")
    duration = metadata.get("call_duration_secs") if isinstance(metadata, dict) else None
    if duration is None:
        duration = detail.get("call_duration_secs")
    duration = (round(duration) if isinstance(duration, (int, float)) and not isinstance(duration, bool)
                and 0 <= duration <= 2_147_483_647 and math.isfinite(duration) else None)
    messages, models = [], []
    models_complete = True
    partial = status == "failed"
    remaining = MAX_TEXT_CHARS
    turns = detail.get("transcript")
    if isinstance(turns, list):
        if len(turns) > 1024:
            partial = True
            models_complete = False
        for turn in turns[:1024]:
            if not isinstance(turn, dict) or turn.get("role") not in ("user", "agent"):
                continue
            role = turn["role"]
            text = turn.get("message")
            if not isinstance(text, str) or not text.strip():
                parts = turn.get("multivoice_message")
                if isinstance(parts, dict):
                    parts = parts.get("parts")
                if isinstance(parts, list):
                    spoken = [part["text"][:MAX_TURN_CHARS + 1] for part in parts[:MAX_MESSAGES]
                              if isinstance(part, dict) and isinstance(part.get("text"), str)]
                    text = "\n".join(spoken)
                    partial |= len(parts) > MAX_MESSAGES
            interrupted = turn.get("interrupted") is True
            message, truncated = bounded_speech(role, text, interrupted, remaining)
            partial |= truncated or interrupted
            if not message:
                # Tool-only events and missing text do not contribute model evidence.
                if role == "agent" and truncated:
                    models_complete = False
                continue
            if len(messages) >= MAX_MESSAGES:
                partial = True
                models_complete = False
                break
            messages.append(message)
            remaining -= len(message["text"])
            if role == "agent":
                model = turn.get("producing_llm")
                if not isinstance(model, str) or not MODEL_ID.fullmatch(model):
                    models_complete = False
                elif model not in models:
                    models.append(model)
    partial |= {m["role"] for m in messages} != {"user", "agent"}
    return ("failed" if status == "failed" else "unavailable",
            TranscriptSnapshot(messages, partial, tuple(models), bool(models) and models_complete, duration))


def apply_elevenlabs_snapshot(session_factory, session_id, openid, provider_id, agent_id, detail, *,
                             attempt=None, failure=None, access_denied=False):
    outcome, snapshot = normalize_elevenlabs_detail(detail, provider_id, agent_id)
    with session_factory() as db:
        session = lock_transcript(db, session_id, openid, "elevenlabs")
        if (not session or _is_deleted(session) or session.provider_session_id != provider_id
                or session.conversation_id != provider_id or session.provider_model != agent_id):
            return
        pending = session.transcript_status == "pending"
        if attempt is not None and (not pending or session.transcript_attempts != attempt):
            return
        # A settlement request can finish after a retry exhausted or was denied.
        # Accept its verified evidence, but never replace already stored speech.
        if not pending and (session.transcript_status not in ("failed", "unavailable") or snapshot is None):
            return
        if snapshot and snapshot.duration_seconds is not None and (
            session.history_duration_seconds is None or snapshot.duration_seconds > 0
        ):
            session.history_duration_seconds = snapshot.duration_seconds
        if snapshot and snapshot.messages:
            _write_snapshot(session, snapshot, db=db)
            session.transcript_next_attempt_at = None
        elif access_denied or (attempt is not None and attempt >= len(RETRY_DELAYS)):
            if not session.transcript_json:
                session.transcript_status = failure or outcome
            session.transcript_next_attempt_at = None
        db.commit()


def queue_elevenlabs_snapshot(session_factory, session_id, openid, provider_id, agent_id, detail):
    if detail is None:
        return

    async def save():
        try:
            await asyncio.to_thread(apply_elevenlabs_snapshot, session_factory, session_id, openid, provider_id, agent_id,
                                    detail)
        except Exception as exc:
            logger.warning("ElevenLabs transcript write failed: type=%s", type(exc).__name__)
    _spawn_snapshot(save())


def _elevenlabs_due(stamp):
    return or_(ConversationSession.transcript_next_attempt_at <= stamp,
               and_(ConversationSession.transcript_attempts == 0,
                    or_(ConversationSession.settled_at.isnot(None), ConversationSession.stop_requested_at.isnot(None))))


def _claim_elevenlabs(session_factory, session_id, openid):
    with session_factory() as db:
        session = lock_transcript(db, session_id, openid, "elevenlabs")
        stamp = now()
        if (not session or _is_deleted(session) or session.transcript_status != "pending"
                or session.transcript_next_attempt_at is None
                or (session.transcript_next_attempt_at > stamp and (session.transcript_attempts > 0 or not (
                    session.settled_at or session.stop_requested_at)))):
            return None
        if not session.provider_session_id or not session.provider_model or session.provider_session_id != session.conversation_id:
            session.transcript_status = "unavailable"
            session.transcript_next_attempt_at = None
            db.commit()
            return None
        attempt = session.transcript_attempts + 1
        if attempt > len(RETRY_DELAYS):
            session.transcript_status = "failed"
            session.transcript_next_attempt_at = None
            db.commit()
            return None
        session.transcript_attempts = attempt
        session.transcript_next_attempt_at = stamp + timedelta(seconds=RETRY_DELAYS[attempt - 1])
        job = (session.provider_session_id, session.provider_model, attempt)
        db.commit()
        return job


async def sync_due_elevenlabs_transcripts(session_factory, settings):
    from app.utils.quota import TranscriptAccessUnavailable, fetch_conversation_detail

    def due():
        with session_factory() as db:
            return db.query(ConversationSession.session_id, ConversationSession.openid).filter(
                ConversationSession.provider == "elevenlabs", ConversationSession.transcript_status == "pending",
                ConversationSession.transcript_deleted_at.is_(None),
                ConversationSession.transcript_next_attempt_at.isnot(None), _elevenlabs_due(now()),
            ).order_by(ConversationSession.transcript_next_attempt_at, ConversationSession.id).limit(8).all()

    for session_id, openid in await asyncio.to_thread(due):
        job = await asyncio.to_thread(_claim_elevenlabs, session_factory, session_id, openid)
        if job is None:
            continue
        provider_id, agent_id, attempt = job
        detail, unavailable, denied = None, False, False
        if not settings.ELEVENLABS_API_KEY:
            unavailable = denied = True
        else:
            try:
                detail = await fetch_conversation_detail(settings.ELEVENLABS_API_BASE, settings.ELEVENLABS_API_KEY,
                                                         provider_id, transcript=True)
            except TranscriptAccessUnavailable as exc:
                unavailable = True
                denied = exc.status in (401, 403)
        await asyncio.to_thread(apply_elevenlabs_snapshot, session_factory, session_id, openid, provider_id, agent_id,
                                detail, attempt=attempt, failure="unavailable" if unavailable else None,
                                access_denied=denied)


async def elevenlabs_transcript_loop():
    while True:
        await asyncio.sleep(10)
        try:
            await sync_due_elevenlabs_transcripts(SessionLocal, get_settings())
        except Exception as exc:
            logger.warning("ElevenLabs transcript scan failed: type=%s", type(exc).__name__)

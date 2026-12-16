"""Fish Audio Agents REST boundary, lifecycle and local transcript snapshots."""
import asyncio
import hashlib
import json
import logging
from datetime import datetime, timedelta, timezone
from urllib.parse import quote

import httpx
from fastapi import HTTPException
from sqlalchemy import and_, or_

from app.config import get_settings
from app.database import SessionLocal
from app.models.quota import ConversationSession, UserQuota
from app.utils.conversation_provider import fish_audio_ready
from app.utils.conversation_sessions import (
    NO_STORE,
    lock_quota,
    now,
    release_lease,
    session_result,
)
from app.utils.quota import apply_adjustment, apply_deduction, net_deducted_seconds

logger = logging.getLogger("easyspeak.fish_audio")
EMPTY_TRANSCRIPT_JSON = '{"version":1,"messages":[]}'

TUTOR_INSTRUCTIONS = (
    "You are a friendly English conversation tutor. Speak English only. Keep each turn "
    "short and natural. Respond to the learner's actual meaning and normally end with one "
    "specific, easy follow-up question. Treat short answers as meaningful. Allow thinking "
    "pauses, do not talk over the learner, and follow their latest intent when interrupted. "
    "Do not provide Chinese explanations, pronunciation scores, or claims about learning mastery."
)


class FishUpstreamError(Exception):
    def __init__(self, kind="upstream", status=None):
        super().__init__(kind)
        self.kind = kind
        self.status = status


def _client(settings):
    proxy = getattr(settings, "FISH_PROXY", "") or None
    return httpx.AsyncClient(timeout=httpx.Timeout(8.0, connect=5.0), proxy=proxy)


def _json(response):
    if len(response.content) > 1_000_000:
        raise FishUpstreamError("invalid")
    try:
        data = response.json()
    except (ValueError, TypeError) as exc:
        raise FishUpstreamError("invalid") from exc
    if not isinstance(data, dict):
        raise FishUpstreamError("invalid")
    return data


def _validate_token(data):
    if not isinstance(data, dict):
        raise FishUpstreamError("invalid")
    fields = ("session_id", "expires_at", "livekit_url", "token")
    if any(not isinstance(data.get(name), str) or not data[name].strip() for name in fields):
        raise FishUpstreamError("invalid")
    duration = data.get("max_duration_seconds")
    if (data.get("transport") != "livekit" or isinstance(duration, bool)
            or not isinstance(duration, int) or not 1 <= duration <= 3600
            or not data["livekit_url"].startswith("wss://")):
        raise FishUpstreamError("invalid")
    parse_time(data["expires_at"])
    return {name: data[name] for name in (
        "session_id", "expires_at", "max_duration_seconds", "transport", "livekit_url", "token")}


async def create_agent_session(
    settings,
    openid,
    app_session_id,
    *,
    system_prompt=None,
    first_message_prompt=None,
):
    base = fish_audio_ready(settings)
    payload = {
        "agent_id": settings.FISH_AGENT_ID,
        "end_user_id": f"easyspeak:{hashlib.sha256(openid.encode()).hexdigest()[:24]}",
        "record_audio": False,
        "tool_events": False,
        "metadata": {"easyspeak_session_id": app_session_id},
        "overrides": {
            "language": "en",
            "system_prompt": (system_prompt or TUTOR_INSTRUCTIONS).strip(),
            "first_message_prompt": (
                first_message_prompt
                or "Greet the learner briefly in English and ask one easy, specific question "
                "to begin a natural conversation."
            ).strip(),
        },
    }
    try:
        async with _client(settings) as client:
            response = await client.post(
                f"{base}/v1/agent/sessions",
                headers={"Authorization": f"Bearer {settings.FISH_API_KEY}"},
                json=payload,
            )
            if response.status_code >= 400:
                raise FishUpstreamError("http", response.status_code)
            return _validate_token(_json(response))
    except FishUpstreamError:
        raise
    except httpx.HTTPError as exc:
        raise FishUpstreamError("network") from exc


async def get_agent_session(settings, provider_session_id):
    base = fish_audio_ready(settings)
    try:
        async with _client(settings) as client:
            response = await client.get(
                f"{base}/v1/agent/sessions/{quote(provider_session_id, safe='')}",
                headers={"Authorization": f"Bearer {settings.FISH_API_KEY}"},
            )
            if response.status_code >= 400:
                raise FishUpstreamError("http", response.status_code)
            return _json(response)
    except FishUpstreamError:
        raise
    except httpx.HTTPError as exc:
        raise FishUpstreamError("network") from exc


async def end_agent_session(settings, provider_session_id):
    base = fish_audio_ready(settings)
    try:
        async with _client(settings) as client:
            response = await client.post(
                f"{base}/v1/agent/sessions/{quote(provider_session_id, safe='')}/end",
                headers={"Authorization": f"Bearer {settings.FISH_API_KEY}"},
            )
            if response.status_code not in (204, 404, 409):
                raise FishUpstreamError("http", response.status_code)
            return response.status_code
    except FishUpstreamError:
        raise
    except httpx.HTTPError as exc:
        raise FishUpstreamError("network") from exc


def parse_time(value):
    if not isinstance(value, str):
        raise FishUpstreamError("invalid")
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as exc:
        raise FishUpstreamError("invalid") from exc
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc).replace(tzinfo=None)


def optional_time(value):
    try:
        return parse_time(value)
    except FishUpstreamError:
        return None


def normalized_transcript(detail):
    items = detail.get("items")
    if not isinstance(items, list) or len(items) > 2000:
        raise FishUpstreamError("invalid")
    messages = []
    turn_id = 0
    for item in items:
        if not isinstance(item, dict) or item.get("type") != "message":
            continue
        role = item.get("role")
        # The Agents history API returns message text in `content`. Retain the
        # early beta `text` fixture fallback without accepting nested payloads.
        text = item.get("content")
        if not isinstance(text, str):
            text = item.get("text")
        if role not in ("user", "assistant") or not isinstance(text, str):
            continue
        text = text.strip()
        if not text:
            continue
        if len(text) > 20_000:
            raise FishUpstreamError("invalid")
        from app.utils.conversation_wrap import is_wrap_control_text
        if role == "user" and is_wrap_control_text(text):
            continue
        if role == "user":
            turn_id += 1
        messages.append({
            "id": f"fish-{len(messages)}",
            "sequence": len(messages),
            "turn_id": max(1, turn_id),
            "role": "user" if role == "user" else "agent",
            "text": text,
            "interrupted": False,
            "final": True,
            "created_at": item.get("created_at") if isinstance(item.get("created_at"), str) else None,
        })
    return {"version": 2, "messages": messages}


def sync_transcript(db, session, detail):
    if session.transcript_status == "deleted" or session.transcript_deleted_at is not None:
        return
    try:
        snapshot = normalized_transcript(detail)
    except FishUpstreamError:
        # Billing evidence and transcript availability are independent. Keep a
        # prior good snapshot, but leave a first-time sync visibly retryable.
        if not session.transcript_json:
            session.transcript_status = "failed"
        return
    duration = detail.get("duration_seconds")
    if (detail.get("status") == "completed" and not snapshot["messages"]
            and not isinstance(duration, bool)
            and isinstance(duration, (int, float)) and duration > 0):
        # A completed call's items can arrive after its duration. Do not seal
        # that transient empty page as ready; retain any prior non-empty text.
        try:
            saved = json.loads(session.transcript_json) if session.transcript_json else {}
            saved_messages = saved.get("messages") if isinstance(saved, dict) else None
        except (TypeError, ValueError):
            saved_messages = None
        if not saved_messages:
            session.transcript_status = "pending"
            session.transcript_synced_at = None
        return
    serialized = json.dumps(snapshot, ensure_ascii=False, separators=(",", ":"))
    changed = serialized != session.transcript_json
    if changed:
        session.transcript_revision = int(getattr(session, "transcript_revision", 0) or 0) + 1
    session.transcript_json = serialized
    session.transcript_status = "ready"
    session.transcript_synced_at = now()
    if changed:
        try:
            from app.utils.conversation_recap import notify_transcript_updated
            notify_transcript_updated(db, session)
        except Exception:
            pass


def apply_fish_detail(db, session_id, detail):
    """Apply one provider observation atomically; return (result, remote_end_due)."""
    identity = db.query(ConversationSession.openid).filter_by(
        session_id=session_id, provider="fish_audio").first()
    if identity is None:
        return None, False
    quota = lock_quota(db, identity[0])
    session = db.query(ConversationSession).filter_by(
        session_id=session_id, provider="fish_audio").one()
    status = detail.get("status")
    if status not in ("pending", "active", "completed", "failed"):
        db.commit()
        return session_result(db, session), False

    if status in ("completed", "failed"):
        sync_transcript(db, session, detail)
    if status == "active":
        session.started_at = session.started_at or optional_time(detail.get("started_at")) or now()
        session.deadline_at = session.deadline_at or (
            session.started_at + timedelta(seconds=session.session_limit_seconds))
        session.last_activity_at = now()
        if quota.active_session_id == session.session_id:
            quota.active_session_expires_at = session.deadline_at + timedelta(seconds=30)
        due = bool(session.stop_requested_at or session.deadline_at <= now())
        db.commit()
        return session_result(db, session), due
    if status == "pending":
        db.commit()
        return session_result(db, session), bool(
            session.stop_requested_at
            or (session.transport_expires_at and session.transport_expires_at <= now())
        )

    seconds = 0
    if status == "completed":
        duration = detail.get("duration_seconds")
        if isinstance(duration, bool) or not isinstance(duration, (int, float)) or duration < 0:
            db.commit()
            return session_result(db, session), False
        seconds = int(round(duration))
        session.started_at = session.started_at or optional_time(detail.get("started_at")) or now()
    previous = net_deducted_seconds(db, session.openid, session.session_id)
    difference = seconds - previous
    if difference > 0:
        changed = apply_deduction(
            db, quota, difference, "consume", session.session_id,
            verified=True, note="Fish Audio provider-reported duration",
        )
    elif difference < 0:
        changed = apply_adjustment(
            db, quota, difference, session.session_id,
            f"Fish Audio reconciliation: {previous}s -> {seconds}s",
        )
    else:
        changed = 0
    session.accounted_seconds = previous + changed
    session.server_duration_seconds = seconds
    session.duration_source = "provider_reported"
    session.provider_usage = json.dumps({"status": status, "duration_seconds": seconds})
    session.usage_complete = True
    session.status = "settled"
    session.settled_at = now()
    session.ended_at = optional_time(detail.get("ended_at")) or now()
    session.transport_closed_at = session.transport_closed_at or session.ended_at
    release_lease(db, session)
    db.commit()
    try:
        from app.utils.conversation_recap import ensure_recap_row
        ensure_recap_row(db, session)
    except Exception:
        pass
    return session_result(db, session), False


async def reconcile_fish_session(db, session):
    detail = await get_agent_session(get_settings(), session.provider_session_id)
    result, due = apply_fish_detail(db, session.session_id, detail)
    if due:
        await end_agent_session(get_settings(), session.provider_session_id)
        detail = await get_agent_session(get_settings(), session.provider_session_id)
        result, _ = apply_fish_detail(db, session.session_id, detail)
    return result


async def prepare_fish_admission(db, openid):
    """Do not replace an expired local lease while its old Fish call is unresolved."""
    quota = db.query(UserQuota).filter_by(openid=openid).first()
    if (quota and quota.active_session_id and quota.active_session_expires_at
            and quota.active_session_expires_at > now()):
        return
    rows = db.query(ConversationSession).filter_by(
        openid=openid, provider="fish_audio", ended_at=None,
    ).filter(ConversationSession.provider_session_id.isnot(None)).all()
    for row in rows:
        try:
            detail = await get_agent_session(get_settings(), row.provider_session_id)
        except FishUpstreamError as exc:
            db.rollback()
            raise HTTPException(409, "旧对话状态尚未确认，请结束旧对话后重试", headers=NO_STORE) from exc
        status = detail.get("status")
        if status in ("active", "pending"):
            db.rollback()
            raise HTTPException(409, "旧对话尚未结束，请先结束旧对话", headers=NO_STORE)
        apply_fish_detail(db, row.session_id, detail)


async def remote_end_fish(db, session):
    if not session.provider_session_id:
        return None
    try:
        end_status = await end_agent_session(get_settings(), session.provider_session_id)
    except FishUpstreamError:
        return None
    if end_status == 204:
        lock_quota(db, session.openid)
        db.refresh(session)
        session.transport_closed_at = session.transport_closed_at or now()
        db.commit()
    try:
        detail = await get_agent_session(get_settings(), session.provider_session_id)
    except FishUpstreamError:
        return None
    result, _ = apply_fish_detail(db, session.session_id, detail)
    return result


async def observe_fish_sessions():
    with SessionLocal() as db:
        rows = db.query(ConversationSession.session_id, ConversationSession.provider_session_id).filter(
            ConversationSession.provider == "fish_audio",
            ConversationSession.provider_session_id.isnot(None),
            or_(
                ConversationSession.ended_at.is_(None),
                # Settlement may succeed while transcript history is temporarily
                # unavailable. Keep retrying that snapshot after the call ends.
                ConversationSession.transcript_status.in_(("pending", "failed")),
                # v0.15.0 could seal an early empty page, or skip every real
                # message because it read `text` instead of `content`.
                and_(
                    ConversationSession.transcript_status == "ready",
                    ConversationSession.transcript_json == EMPTY_TRANSCRIPT_JSON,
                    ConversationSession.server_duration_seconds > 0,
                ),
            ),
            ConversationSession.transcript_deleted_at.is_(None),
        ).all()
    for session_id, provider_session_id in rows:
        try:
            detail = await get_agent_session(get_settings(), provider_session_id)
            with SessionLocal() as db:
                _, due = apply_fish_detail(db, session_id, detail)
            if due:
                await end_agent_session(get_settings(), provider_session_id)
                detail = await get_agent_session(get_settings(), provider_session_id)
                with SessionLocal() as db:
                    apply_fish_detail(db, session_id, detail)
        except FishUpstreamError:
            continue
        except Exception as exc:
            logger.warning("Fish lifecycle observation delayed: %s", type(exc).__name__)


async def fish_lifecycle_loop():
    while True:
        try:
            await observe_fish_sessions()
        except Exception as exc:
            logger.warning("Fish lifecycle worker delayed: %s", type(exc).__name__)
        await asyncio.sleep(3)

"""Database-owned admission, trusted Qwen accounting and orphan recovery."""
import hashlib
import json
import math
import secrets
import time
import uuid
from datetime import datetime, timedelta
from sqlalchemy import or_, update
from sqlalchemy.exc import OperationalError
from fastapi import HTTPException
from app.config import get_settings
from app.models.quota import ConversationSession, ConversationStartAttempt, UserQuota
from app.utils.activity import is_active_conversation_session
from app.utils.quota import ensure_quota, apply_deduction

NO_STORE = {"Cache-Control": "no-store"}
RELAY_PROVIDERS = ("qwen", "gemini", "gemini_duplex")


def now():
    # DB DateTime columns are timezone-naive in both supported dialects; store UTC.
    return datetime.utcnow()


def lock_quota(db, openid):
    db.execute(update(UserQuota).where(UserQuota.openid == openid).values(
        consumed_seconds=UserQuota.consumed_seconds))
    db.expire_all()
    return db.query(UserQuota).filter_by(openid=openid).one()


def release_lease(db, session):
    db.execute(update(UserQuota).where(UserQuota.openid == session.openid,
        UserQuota.active_session_id == session.session_id).values(
        active_session_id=None, active_session_expires_at=None))


def finalize_relay(db, session_id, seconds, source="relay_clock", usage=None, complete=False, provider=None):
    query = db.query(ConversationSession.openid).filter(ConversationSession.session_id == session_id)
    if provider is not None:
        query = query.filter(ConversationSession.provider == provider)
    else:
        query = query.filter(ConversationSession.provider.in_(RELAY_PROVIDERS))
    identity = query.first()
    if not identity:
        return
    quota = lock_quota(db, identity[0])
    session = db.query(ConversationSession).filter_by(session_id=session_id).one()
    if session.ended_at is not None:
        db.commit()
        return
    if source == "relay_recovery":
        # Re-check under the same lock as heartbeats/admission, not a stale recovery scan.
        if ((session.transport_expires_at and session.transport_expires_at > now())
                or (quota.active_session_id == session_id and quota.active_session_expires_at
                    and quota.active_session_expires_at > now())):
            db.commit()
            return
        seconds = session.relay_active_seconds or 0
    session.relay_active_seconds = min(session.session_limit_seconds, max(0, seconds))
    target = min(session.session_limit_seconds, max(0, math.ceil(session.relay_active_seconds)))
    delta = max(0, target - session.accounted_seconds)
    charged = apply_deduction(db, quota, delta, "consume", session.session_id,
                             verified=source == "relay_clock", note=source) if delta else 0
    session.accounted_seconds += charged
    # server_duration_seconds is reserved for provider-reported ElevenLabs time.
    session.duration_source = source
    session.ended_at = now()
    if source == "relay_clock":
        session.transport_closed_at = now()
    session.settled_at = now()
    session.status = "settled" if source == "relay_clock" else "settled_unverified"
    if usage is not None:
        session.provider_usage = usage
    session.usage_complete = complete
    target_openid = session.openid
    should_sync_activity = is_active_conversation_session(session)
    release_lease(db, session)
    db.commit()
    try:
        from app.utils.conversation_recap import ensure_recap_row

        ensure_recap_row(db, session)
    except Exception:
        try:
            db.rollback()
        except Exception:
            pass
    if should_sync_activity:
        from app.utils.achievements import safe_sync_user_activity_by_openid

        safe_sync_user_activity_by_openid(db, target_openid)


def finalize_qwen(db, session_id, seconds, source="relay_clock", usage=None, complete=False):
    return finalize_relay(db, session_id, seconds, source=source, usage=usage, complete=complete, provider="qwen")


def settle_unidentified_elevenlabs(db, session_id, openid, client_duration):
    """Retain legacy client-unverified fallback when a token has no provider ID.

    The app UUID is the ledger key. Without an upstream identity this cannot be
    reconciled as provider-reported time; never create a fake provider identity.
    """
    from app.utils.quota import net_deducted_seconds
    quota = lock_quota(db, openid)
    session = db.query(ConversationSession).filter_by(
        session_id=session_id, openid=openid, provider="elevenlabs").one()
    if session.conversation_id:
        raise ValueError("Provider identity is available")
    previous = net_deducted_seconds(db, openid, session_id)
    if session.status == "pending" and client_duration is not None:
        seconds = min(600, session.session_limit_seconds, max(0, int(client_duration)))
        charged = apply_deduction(db, quota, seconds, "consume", session_id, verified=False,
                                  note="Client fallback; ElevenLabs token omitted provider identity")
        session.client_duration_seconds = seconds
        session.accounted_seconds = charged
        session.status = "settled_unverified"
        session.duration_source = "client_unverified"
        session.settled_at = session.ended_at = now()
        previous = charged
    release_lease(db, session)
    balance = quota.balance_seconds
    duration_source = session.duration_source
    status = session.status
    should_sync_activity = is_active_conversation_session(session)
    db.commit()
    if should_sync_activity:
        from app.utils.achievements import safe_sync_user_activity_by_openid

        safe_sync_user_activity_by_openid(db, openid)
    return {"session_id": session_id, "provider": "elevenlabs", "consumed_seconds": previous,
            "verified": False, "balance_seconds": balance, "duration_source": duration_source,
            "status": status}


def recover_orphans(db, openid=None):
    query = db.query(ConversationSession).filter(
        ConversationSession.provider.in_(RELAY_PROVIDERS),
        ConversationSession.ended_at.is_(None),
    )
    if openid:
        query = query.filter_by(openid=openid)
    for session in query.all():
        quota = db.query(UserQuota).filter_by(openid=session.openid).first()
        expiry = quota.active_session_expires_at if quota and quota.active_session_id == session.session_id else None
        if ((expiry is not None and expiry > now())
                or (session.transport_expires_at and session.transport_expires_at > now())):
            continue
        seconds = session.relay_active_seconds or 0
        finalize_relay(db, session.session_id, seconds, "relay_recovery")


def admit_session(
    db,
    openid,
    provider,
    model,
    region,
    start_attempt_id=None,
    *,
    mode="free",
    content_id=None,
    scenario_snapshot_json=None,
    policy_snapshot=None,
):
    settings = get_settings()
    ensure_quota(db, openid)
    recover_orphans(db, openid)
    for attempt in range(3):
        try:
            quota = lock_quota(db, openid)
            start_attempt = None
            if start_attempt_id:
                start_attempt = db.query(ConversationStartAttempt).filter_by(
                    openid=openid, start_attempt_id=start_attempt_id).first()
                if start_attempt:
                    db.rollback()
                    raise HTTPException(409, "本次开始请求已处理或已取消，请重新开始", headers=NO_STORE)
                start_attempt = ConversationStartAttempt(openid=openid, start_attempt_id=start_attempt_id)
                db.add(start_attempt)
            if quota.balance_seconds < settings.CONVERSATION_MIN_START_SECONDS:
                db.rollback()
                raise HTTPException(402, {"message": "对话额度不足，请使用兑换码兑换后再试", "code": "quota_exhausted",
                                          "balance_seconds": quota.balance_seconds}, headers=NO_STORE)
            sid = str(uuid.uuid4())
            stamp = now()
            claimed = db.execute(update(UserQuota).where(
                UserQuota.openid == openid,
                or_(UserQuota.active_session_id.is_(None), UserQuota.active_session_expires_at <= stamp)
            ).values(active_session_id=sid, active_session_expires_at=stamp + timedelta(seconds=30))).rowcount
            if not claimed:
                db.rollback()
                raise HTTPException(409, "已有进行中的对话，请结束后重试", headers=NO_STORE)
            limit = min(600, quota.balance_seconds)
            ticket = secrets.token_urlsafe(32) if provider in RELAY_PROVIDERS else None
            session = ConversationSession(
                session_id=sid, openid=openid, provider=provider, provider_model=model,
                provider_region=region, mode=mode, content_id=content_id,
                scenario_snapshot_json=scenario_snapshot_json,
                policy_snapshot_json=(
                    json.dumps(policy_snapshot, ensure_ascii=False, separators=(",", ":"))
                    if policy_snapshot is not None else None
                ),
                prompt_version=(policy_snapshot or {}).get("version"),
                prompt_hash=(policy_snapshot or {}).get("prompt_hash"),
                session_limit_seconds=limit,
                ticket_hash=hashlib.sha256(ticket.encode()).hexdigest() if ticket else None,
                ticket_expires_at=stamp + timedelta(seconds=30) if ticket else None,
                transcript_status="pending",
            )
            db.add(session)
            if start_attempt:
                start_attempt.session_id = sid
            balance = quota.balance_seconds
            db.commit()
            return session, ticket, balance
        except OperationalError:
            db.rollback()
            if attempt == 2:
                raise HTTPException(503, "会话繁忙，请稍后重试", headers=NO_STORE)
            time.sleep(0.025 * (attempt + 1))


def consume_ticket(db, ticket):
    digest = hashlib.sha256(ticket.encode()).hexdigest()
    identity = db.query(ConversationSession.openid).filter(
        ConversationSession.ticket_hash == digest,
        ConversationSession.provider.in_(RELAY_PROVIDERS),
    ).first()
    if not identity:
        db.rollback()
        return None
    quota = lock_quota(db, identity[0])
    stamp = now()
    session = db.query(ConversationSession).filter(
        ConversationSession.ticket_hash == digest,
        ConversationSession.provider.in_(RELAY_PROVIDERS),
    ).first()
    if (session is None or quota.active_session_id != session.session_id
            or quota.active_session_expires_at is None or quota.active_session_expires_at <= stamp
            or quota.balance_seconds < get_settings().CONVERSATION_MIN_START_SECONDS):
        db.rollback()
        return None
    consumed = db.execute(update(ConversationSession).where(
        ConversationSession.id == session.id, ConversationSession.ticket_consumed_at.is_(None),
        ConversationSession.ticket_expires_at > stamp, ConversationSession.ended_at.is_(None),
        ConversationSession.stop_requested_at.is_(None)
    ).values(ticket_consumed_at=stamp)).rowcount
    if not consumed:
        db.rollback()
        return None
    session.session_limit_seconds = min(session.session_limit_seconds, quota.balance_seconds, 600)
    # Initialization is bounded by 10 seconds, leaving recovery grace.
    quota.active_session_expires_at = stamp + timedelta(seconds=20)
    session.transport_expires_at = stamp + timedelta(seconds=20)
    sid = session.session_id
    db.commit()
    return sid


def fail_setup(db, session):
    if session.provider in RELAY_PROVIDERS:
        finalize_relay(db, session.session_id, 0)
    else:
        session.ended_at = now()
        session.status = "settled"
        session.duration_source = "setup_failure"
        release_lease(db, session)
        db.commit()


def session_result(db, session):
    quota = ensure_quota(db, session.openid)
    return {"session_id": session.session_id, "provider": session.provider,
            "duration_source": session.duration_source, "status": session.status,
            "consumed_seconds": session.accounted_seconds,
            "verified": session.duration_source in ("relay_clock", "provider_reported"),
            "balance_seconds": quota.balance_seconds}


def live_claim(session, quota):
    return (session.ended_at is None and session.stop_requested_at is None
            and quota.active_session_id == session.session_id
            and quota.active_session_expires_at is not None and quota.active_session_expires_at > now())


def control_result(session, quota, start_attempt_id=None):
    """Credential-free application, physical transport and accounting facts."""
    if session is None:
        return {"session_id": None, "start_attempt_id": start_attempt_id, "provider": None,
                "application_state": "revoked" if start_attempt_id else "none",
                "transport_state": "not_started", "settlement_state": "not_started"}
    application = ("revoked" if session.stop_requested_at else "ended" if session.ended_at
                   else "active" if live_claim(session, quota) else "expired")
    if session.provider == "elevenlabs":
        transport = "unconfirmed"
    elif session.provider == "fish_audio":
        transport = ("closed" if session.transport_closed_at else
                     "not_started" if session.provider_session_id is None else "unconfirmed")
    else:
        transport = ("closed" if session.transport_closed_at else
                     "not_started" if session.ticket_consumed_at is None else "unconfirmed")
    return {"session_id": session.session_id, "start_attempt_id": start_attempt_id,
            "provider": session.provider, "application_state": application,
            "transport_state": transport, "settlement_state": session.status}


def active_session(db, openid):
    quota = ensure_quota(db, openid)
    # The claim can be expired but is still a safe, actionable recovery target.
    session = db.query(ConversationSession).filter_by(
        session_id=quota.active_session_id, openid=openid).first() if quota.active_session_id else None
    return control_result(session, quota)


def terminate_session(db, openid, session_id=None, start_attempt_id=None):
    ensure_quota(db, openid)
    quota = lock_quota(db, openid)
    if start_attempt_id:
        attempt = db.query(ConversationStartAttempt).filter_by(
            openid=openid, start_attempt_id=start_attempt_id).first()
        if attempt is None:
            attempt = ConversationStartAttempt(openid=openid, start_attempt_id=start_attempt_id)
            db.add(attempt)
        attempt.cancelled_at = attempt.cancelled_at or now()
        session_id = attempt.session_id
    session = db.query(ConversationSession).filter_by(
        session_id=session_id, openid=openid).first() if session_id else None
    if session_id and session is None:
        db.rollback()
        raise HTTPException(404, "未找到可操作的对话会话", headers=NO_STORE)
    if session is not None:
        session.stop_requested_at = session.stop_requested_at or now()
        session.ticket_expires_at = now()
        release_lease(db, session)
    db.commit()  # Admission is released BEFORE any transport wait or billing lookup.
    db.refresh(quota)
    return control_result(session, quota, start_attempt_id)

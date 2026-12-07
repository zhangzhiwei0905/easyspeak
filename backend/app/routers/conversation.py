"""Authenticated provider-pinned voice sessions and legacy ElevenLabs token proxy."""
import hashlib
import json
import logging
from datetime import timedelta
from typing import Any, Callable, Coroutine, Literal, Optional
from uuid import UUID

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.exception_handlers import request_validation_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.routing import APIRoute
from pydantic import BaseModel, Field
from sqlalchemy import and_, or_
from sqlalchemy.orm import Session
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.config import get_settings
from app.database import get_db
from app.models.quota import ConversationSession
from app.models.user import User
from app.routers.auth import get_current_user
from app.utils.conversation_provider import ConversationProvider, offered_providers, provider_config
from app.utils.quota import SessionNotFound, settle_session
from app.utils.ratelimit import rate_limited

class ConversationRoute(APIRoute):
    def get_route_handler(self) -> Callable[[Request], Coroutine[Any, Any, Response]]:
        handler = super().get_route_handler()

        async def conversation_no_store(request: Request) -> Response:
            from app.utils.conversation_sessions import NO_STORE
            try:
                response = await handler(request)
            except RequestValidationError as exc:
                response = await request_validation_exception_handler(request, exc)
            except StarletteHTTPException as exc:
                exc.headers = {**(exc.headers or {}), **NO_STORE}
                raise
            response.headers.update(NO_STORE)
            return response

        return conversation_no_store


router = APIRouter(route_class=ConversationRoute)
logger = logging.getLogger("easyspeak.conversation")


class ConversationTokenResponse(BaseModel):
    token: str
    conversation_id: Optional[str] = None
    balance_seconds: int = 0
    session_limit_seconds: int = 600


class SessionEndRequest(BaseModel):
    conversation_id: str
    client_duration_seconds: Optional[int] = Field(default=None, ge=0)


class SessionEndResponse(BaseModel):
    consumed_seconds: int
    verified: bool
    balance_seconds: int


async def _request_conversation_token(
    api_base: str,
    api_key: str,
    agent_id: str,
    participant_name: str,
    *,
    proxy: Optional[str] = None,
) -> dict:
    """Request one short-lived WebRTC token without exposing the API key."""
    url = f"{api_base.rstrip('/')}/v1/convai/conversation/token"
    resolved_proxy = proxy if proxy is not None else ((getattr(get_settings(), "ELEVENLABS_PROXY", "") or "").strip() or None)
    async with httpx.AsyncClient(timeout=8.0, proxy=resolved_proxy) as client:
        response = await client.get(
            url,
            params={"agent_id": agent_id, "participant_name": participant_name},
            headers={"xi-api-key": api_key},
        )
        response.raise_for_status()
        data = response.json()

    if not isinstance(data, dict) or not isinstance(data.get("token"), str) or not data["token"].strip():
        raise ValueError("ElevenLabs token response did not contain a token")
    if data.get("conversation_id") is not None and not isinstance(data["conversation_id"], str):
        raise ValueError("ElevenLabs token response contained an invalid conversation ID")
    return data


@router.get("/token", response_model=ConversationTokenResponse)
async def get_conversation_token(
    response: Response,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Return a short-lived ElevenLabs WebRTC token for the authenticated user.

    签发前做额度预检（懒初始化账户；余额低于开话门槛返回 402 quota_exhausted），
    通过后创建 pending 会话行供挂断结算/对账兜底。
    """
    config = provider_config(db)
    if config["explicit_policy"] and "elevenlabs" not in config["enabled_providers"]:
        raise HTTPException(503, "实时对话尚未配置", headers={"Cache-Control": "no-store"})
    token, _ = await _issue_elevenlabs_token(response, user, db)
    return token


async def _issue_elevenlabs_token(response, user, db, start_attempt_id=None):
    settings = get_settings()
    headers = {"Cache-Control": "no-store"}
    response.headers.update(headers)
    if not settings.ELEVENLABS_API_KEY or not settings.ELEVENLABS_AGENT_ID:
        raise HTTPException(status_code=503, detail="实时对话尚未配置", headers=headers)

    # 限频防刷 pending 会话（10 次/分钟/用户）
    if rate_limited(f"conversation-token:{user.openid}", 10, 60_000):
        raise HTTPException(status_code=429, detail="请求过于频繁，请稍后再试", headers=headers)

    from app.utils.conversation_sessions import admit_session, fail_setup
    session, _, balance = admit_session(db, user.openid, "elevenlabs", settings.ELEVENLABS_AGENT_ID, None,
                                        start_attempt_id)

    try:
        data = await _request_conversation_token(
            settings.ELEVENLABS_API_BASE,
            settings.ELEVENLABS_API_KEY,
            settings.ELEVENLABS_AGENT_ID,
            f"easyspeak:{hashlib.sha256(user.openid.encode()).hexdigest()[:24]}",
        )
    except httpx.HTTPStatusError as exc:
        fail_setup(db, session)
        logger.warning(
            "ElevenLabs token request failed: status=%s",
            exc.response.status_code,
        )
        raise HTTPException(status_code=502, detail="实时对话服务暂时不可用", headers=headers) from exc
    except (httpx.HTTPError, ValueError) as exc:
        fail_setup(db, session)
        logger.warning("ElevenLabs token request failed: %s", type(exc).__name__)
        raise HTTPException(status_code=502, detail="实时对话服务暂时不可用", headers=headers) from exc

    from app.utils.conversation_sessions import now, lock_quota, live_claim
    quota = lock_quota(db, user.openid)
    db.refresh(session)
    if not live_claim(session, quota):
        db.rollback()
        raise HTTPException(409, "本次对话已失效，请重新开始", headers=headers)
    session.conversation_id = data.get("conversation_id")
    session.provider_session_id = data.get("conversation_id")
    session.started_at = now()
    if session.provider_session_id:
        session.transcript_next_attempt_at = session.started_at + timedelta(seconds=session.session_limit_seconds + 60)
    else:
        session.transcript_status = "unavailable"
    quota.active_session_expires_at = now() + timedelta(seconds=session.session_limit_seconds + 60)
    db.commit()

    return ConversationTokenResponse(
        token=data["token"],
        # Legacy clients need an end handle even when the vendor omits identity.
        # Keep the app UUID out of upstream identity columns and vendor requests.
        conversation_id=session.conversation_id or session.session_id,
        balance_seconds=balance,
        # 本次通话上限 = min(600s, 余额)，且不低于开话门槛（前端到时自动挂断）
        session_limit_seconds=min(600, max(settings.CONVERSATION_MIN_START_SECONDS, balance)),
    ), session


@router.post("/session-end", response_model=SessionEndResponse)
async def end_conversation_session(
    payload: SessionEndRequest,
    response: Response,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """挂断后结算：服务端权威时长扣减，未就绪按客户端上报暂扣，重复上报幂等。"""
    settings = get_settings()
    response.headers.update({"Cache-Control": "no-store"})
    try:
        app_session = db.query(ConversationSession).filter_by(session_id=payload.conversation_id).first()
        if app_session is not None:
            if app_session.openid != user.openid or app_session.provider != "elevenlabs":
                raise SessionNotFound(payload.conversation_id)
            if not app_session.conversation_id:
                from app.utils.conversation_sessions import settle_unidentified_elevenlabs
                result = settle_unidentified_elevenlabs(
                    db, app_session.session_id, user.openid, payload.client_duration_seconds)
                return SessionEndResponse(**result)
            # App handles are only issued for missing identities; preserve the
            # genuine provider-ID path rather than sending an app UUID upstream.
            raise SessionNotFound(payload.conversation_id)
        result = await settle_session(
            db,
            user.openid,
            payload.conversation_id,
            payload.client_duration_seconds,
            api_base=settings.ELEVENLABS_API_BASE,
            api_key=settings.ELEVENLABS_API_KEY,
        )
    except SessionNotFound as exc:
        # 不存在与不属于当前用户统一 403，避免 conversation_id 探测
        logger.warning("session-end rejected: no owned session")
        raise HTTPException(status_code=403, detail="无权操作该对话会话") from exc
    return SessionEndResponse(**result)


class ProviderSessionEndRequest(BaseModel):
    client_duration_seconds: Optional[int] = Field(default=None, ge=0)


class SessionStartRequest(BaseModel):
    start_attempt_id: Optional[UUID] = None
    provider: Optional[ConversationProvider] = None
    mode: Literal["free", "topic"] = "free"
    content_id: Optional[int] = Field(default=None, ge=1)


TOPIC_MODE_PROVIDERS = ("gemini", "qwen", "fish_audio")


def _learner_difficulty(user: User) -> tuple[str, bool]:
    """Return (effective_difficulty, has_explicit_preference) for conversation prompting."""
    from app.utils.difficulty import DEFAULT_DIFFICULTY, effective_difficulty_for_date
    from app.utils.publication import visible_before

    raw_pref = getattr(user, "difficulty_preference", None)
    has_pref = bool(isinstance(raw_pref, str) and raw_pref.strip())
    if not has_pref:
        return DEFAULT_DIFFICULTY, False
    try:
        return effective_difficulty_for_date(user, visible_before()), True
    except ValueError:
        return DEFAULT_DIFFICULTY, False


@router.get("/scenarios")
def list_conversation_scenarios(
    response: Response,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    from sqlalchemy.orm import joinedload
    from app.models.daily import DailyContent
    from app.routers.daily import _fetch_date_content, _preferred_with_fallback_filter, _visible_content_filter
    from app.utils.conversation_scenario import resolve_learner_difficulty, scenario_preview_from_content
    from app.utils.conversation_sessions import NO_STORE
    from app.utils.publication import visible_before

    response.headers.update(NO_STORE)
    config = provider_config(db)
    active = config["provider"]
    supports_topic_mode = active in TOPIC_MODE_PROVIDERS and bool(config["providers"].get(active, {}).get("ready"))

    effective_diff, _ = _learner_difficulty(user)
    tier, cefr, label_zh = resolve_learner_difficulty(effective_diff)
    cutoff = visible_before()
    today_content, _ = _fetch_date_content(db, cutoff, tier, eager=True)
    if today_content is None:
        today_content = (
            _visible_content_filter(
                db.query(DailyContent).options(joinedload(DailyContent.phrases), joinedload(DailyContent.words))
            )
            .filter(_preferred_with_fallback_filter(tier))
            .order_by(DailyContent.date.desc(), DailyContent.id.desc())
            .first()
        )
    recent_rows = (
        _visible_content_filter(
            db.query(DailyContent).options(joinedload(DailyContent.phrases), joinedload(DailyContent.words))
        )
        .filter(_preferred_with_fallback_filter(tier))
        .order_by(DailyContent.date.desc(), DailyContent.id.desc())
        .limit(14)
        .all()
    )
    return {
        "supports_topic_mode": supports_topic_mode,
        "learner_difficulty": tier,
        "learner_cefr": cefr,
        "learner_difficulty_label": label_zh,
        "today": scenario_preview_from_content(today_content, learner_difficulty=tier) if today_content else None,
        "recent": [scenario_preview_from_content(row, learner_difficulty=tier) for row in recent_rows],
    }


@router.get("/providers")
def list_conversation_providers(response: Response, _: User = Depends(get_current_user), db: Session = Depends(get_db)):
    from app.utils.conversation_sessions import NO_STORE
    response.headers.update(NO_STORE)
    config = provider_config(db)
    active = config["provider"]
    ready = bool(config["providers"].get(active, {}).get("ready"))
    return {
        "available": ready,
        "default_provider": active,
        "providers": [active] if ready else [],
        "history_view": "unified",
    }


class SessionTerminateRequest(BaseModel):
    session_id: Optional[UUID] = None
    start_attempt_id: Optional[UUID] = None


@router.get("/sessions/active")
def get_active_session(response: Response, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    from app.utils.conversation_sessions import active_session, NO_STORE
    response.headers.update(NO_STORE)
    return active_session(db, user.openid)


@router.post("/sessions/terminate")
async def terminate_account_session(payload: SessionTerminateRequest, response: Response,
                                    user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    from app.utils.conversation_sessions import terminate_session, control_result, NO_STORE
    from app.utils.qwen_relay import request_stop
    from app.models.quota import UserQuota
    response.headers.update(NO_STORE)
    if (payload.session_id is None) == (payload.start_attempt_id is None):
        raise HTTPException(422, "必须指定一个会话或开始请求", headers=NO_STORE)
    # Stop retries are allowed independently of bootstrap rate limits.
    if rate_limited(f"conversation-stop:{user.openid}", 120, 60_000):
        raise HTTPException(429, "请求过于频繁，请稍后重试", headers=NO_STORE)
    result = terminate_session(db, user.openid,
        str(payload.session_id) if payload.session_id else None,
        str(payload.start_attempt_id) if payload.start_attempt_id else None)
    if result["provider"] in ("qwen", "gemini"):
        await request_stop(result["session_id"])
        db.expire_all()
        session = db.query(ConversationSession).filter_by(session_id=result["session_id"]).one()
        quota = db.query(UserQuota).filter_by(openid=user.openid).one()
        result = control_result(session, quota, result["start_attempt_id"])
    elif result["provider"] == "fish_audio":
        from app.utils.fish_audio import remote_end_fish
        session = db.query(ConversationSession).filter_by(session_id=result["session_id"]).one()
        await remote_end_fish(db, session)
        db.expire_all()
        session = db.query(ConversationSession).filter_by(session_id=result["session_id"]).one()
        quota = db.query(UserQuota).filter_by(openid=user.openid).one()
        result = control_result(session, quota, result["start_attempt_id"])
    return result


@router.post("/sessions")
async def create_conversation_session(response: Response, payload: Optional[SessionStartRequest] = None,
                                      user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    from sqlalchemy.orm import joinedload
    from app.models.daily import DailyContent
    from app.routers.daily import _fetch_date_content, _preferred_with_fallback_filter, _visible_content_filter
    from app.utils.conversation_provider import get_gemini_system_prompt
    from app.utils.conversation_scenario import (
        build_free_session_context,
        build_topic_scenario,
        public_scenario_view,
    )
    from app.utils.conversation_sessions import admit_session, NO_STORE
    from app.utils.publication import public_filters, visible_before

    response.headers.update(NO_STORE)
    start_attempt_id = str(payload.start_attempt_id) if payload and payload.start_attempt_id else None
    mode = payload.mode if payload else "free"
    requested_content_id = payload.content_id if payload else None
    config = provider_config(db)
    provider = config["provider"]
    if not config["providers"].get(provider, {}).get("ready"):
        raise HTTPException(503, "实时对话尚未配置", headers=NO_STORE)

    learner_diff, has_explicit_diff = _learner_difficulty(user)
    snapshot: Optional[dict] = None
    bound_content_id: Optional[int] = None
    if mode == "topic":
        if provider not in TOPIC_MODE_PROVIDERS:
            raise HTTPException(409, "当前语音服务暂不支持场景实战，请先使用自由对话", headers=NO_STORE)
        if requested_content_id is not None:
            content = (
                db.query(DailyContent)
                .options(joinedload(DailyContent.phrases), joinedload(DailyContent.words))
                .filter(*public_filters(), DailyContent.id == requested_content_id)
                .first()
            )
            if content is None:
                raise HTTPException(404, "未找到可用的学习主题", headers=NO_STORE)
        else:
            content, _ = _fetch_date_content(db, visible_before(), learner_diff, eager=True)
            if content is None:
                content = (
                    _visible_content_filter(
                        db.query(DailyContent).options(joinedload(DailyContent.phrases), joinedload(DailyContent.words))
                    )
                    .filter(_preferred_with_fallback_filter(learner_diff))
                    .order_by(DailyContent.date.desc(), DailyContent.id.desc())
                    .first()
                )
            if content is None:
                raise HTTPException(404, "暂无可用的学习主题", headers=NO_STORE)
        bound_content_id = content.id
        snapshot = build_topic_scenario(content, learner_difficulty=learner_diff)
    elif has_explicit_diff and provider in TOPIC_MODE_PROVIDERS:
        if provider == "gemini":
            base_prompt, _ = get_gemini_system_prompt(db)
        elif provider == "qwen":
            from app.utils.qwen_relay import TUTOR_INSTRUCTIONS
            base_prompt = TUTOR_INSTRUCTIONS
        else:
            from app.utils.fish_audio import TUTOR_INSTRUCTIONS
            base_prompt = TUTOR_INSTRUCTIONS
        snapshot = build_free_session_context(base_prompt, learner_difficulty=learner_diff)

    snapshot_json = json.dumps(snapshot, ensure_ascii=False) if snapshot is not None else None
    public_scenario = public_scenario_view(snapshot)

    if provider == "elevenlabs":
        token, session = await _issue_elevenlabs_token(response, user, db, start_attempt_id)
        return {"version": 1, "session_id": session.session_id, "provider": provider,
                "mode": mode, "scenario": None,
                "balance_seconds": token.balance_seconds, "session_limit_seconds": token.session_limit_seconds,
                "connection": {"type": "elevenlabs_webrtc", "token": token.token,
                               "conversation_id": session.conversation_id}}
    if provider == "fish_audio":
        from app.utils.conversation_sessions import fail_setup, live_claim, lock_quota
        from app.utils.fish_audio import (
            FishUpstreamError,
            create_agent_session,
            parse_time,
            prepare_fish_admission,
            remote_end_fish,
        )
        if rate_limited(f"conversation-token:{user.openid}", 10, 60_000):
            raise HTTPException(429, "请求过于频繁，请稍后再试", headers=NO_STORE)
        snapshot_cfg = config["providers"][provider]
        await prepare_fish_admission(db, user.openid)
        session, _, balance = admit_session(
            db, user.openid, provider, snapshot_cfg["model"], None, start_attempt_id,
            mode=mode, content_id=bound_content_id, scenario_snapshot_json=snapshot_json)
        try:
            if snapshot is not None:
                token = await create_agent_session(
                    get_settings(),
                    user.openid,
                    session.session_id,
                    system_prompt=snapshot.get("system_prompt"),
                    first_message_prompt=snapshot.get("opening_prompt"),
                )
            else:
                token = await create_agent_session(get_settings(), user.openid, session.session_id)
        except FishUpstreamError as exc:
            fail_setup(db, session)
            logger.warning("Fish session creation failed: kind=%s status=%s", exc.kind, exc.status)
            raise HTTPException(502, "实时对话服务暂时不可用", headers=NO_STORE) from exc
        from app.utils.conversation_sessions import now
        quota = lock_quota(db, user.openid)
        db.refresh(session)
        session.provider_session_id = token["session_id"]
        session.transport_expires_at = parse_time(token["expires_at"])
        if not live_claim(session, quota):
            db.commit()
            await remote_end_fish(db, session)
            raise HTTPException(409, "本次对话已失效，请重新开始", headers=NO_STORE)
        quota.active_session_expires_at = now() + timedelta(seconds=session.session_limit_seconds + 60)
        db.commit()
        return {"version": 1, "session_id": session.session_id, "provider": provider,
                "mode": mode, "scenario": public_scenario,
                "balance_seconds": balance, "session_limit_seconds": session.session_limit_seconds,
                "connection": {"type": "fish_audio_webrtc", "session_token": token}}
    if provider not in ("qwen", "gemini"):
        raise HTTPException(503, "实时对话尚未配置", headers=NO_STORE)
    if rate_limited(f"conversation-token:{user.openid}", 10, 60_000):
        raise HTTPException(429, "请求过于频繁，请稍后再试", headers=NO_STORE)
    snapshot_cfg = config["providers"][provider]
    session, ticket, balance = admit_session(
        db, user.openid, provider, snapshot_cfg["model"], snapshot_cfg["region"], start_attempt_id,
        mode=mode, content_id=bound_content_id, scenario_snapshot_json=snapshot_json,
    )
    connection_type = "gemini_relay" if provider == "gemini" else "qwen_relay"
    return {"version": 1, "session_id": session.session_id, "provider": provider,
            "mode": mode, "scenario": public_scenario,
            "balance_seconds": balance, "session_limit_seconds": session.session_limit_seconds,
            "connection": {"type": connection_type, "path": "/api/v1/conversation/relay",
                           "ticket": ticket, "expires_at": session.ticket_expires_at.isoformat() + "Z"}}


@router.post("/sessions/{session_id}/end")
async def end_provider_session(session_id: str, payload: ProviderSessionEndRequest, response: Response,
                               user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    from app.utils.conversation_sessions import (now, recover_orphans, session_result,
        settle_unidentified_elevenlabs, lock_quota, finalize_relay, NO_STORE)
    response.headers.update(NO_STORE)
    session = db.query(ConversationSession).filter_by(session_id=session_id, openid=user.openid).first()
    if session is None:
        raise HTTPException(403, "无权操作该对话会话", headers=NO_STORE)
    if session.provider == "fish_audio":
        from app.utils.fish_audio import FishUpstreamError, get_agent_session, apply_fish_detail
        if not session.provider_session_id:
            return session_result(db, session)
        try:
            detail = await get_agent_session(get_settings(), session.provider_session_id)
        except FishUpstreamError as exc:
            logger.warning("Fish session detail failed: kind=%s status=%s", exc.kind, exc.status)
            return session_result(db, session)
        result, _ = apply_fish_detail(db, session.session_id, detail)
        return result
    if session.provider in ("qwen", "gemini"):
        if session.ended_at is None:
            lock_quota(db, user.openid)
            db.refresh(session)
            session.stop_requested_at = now()
            unused_ticket = session.ticket_consumed_at is None
            db.commit()
            # No owner/audio for unused tickets: cancel immediately. The quota
            # lock serializes this check with the single-use ticket claim.
            if unused_ticket:
                finalize_relay(db, session_id, 0, provider=session.provider)
            recover_orphans(db, user.openid)
            db.refresh(session)
        return session_result(db, session)
    if not session.conversation_id:
        return settle_unidentified_elevenlabs(db, session_id, user.openid, payload.client_duration_seconds)
    settings = get_settings()
    result = await settle_session(db, user.openid, session.conversation_id, payload.client_duration_seconds,
                                  api_base=settings.ELEVENLABS_API_BASE, api_key=settings.ELEVENLABS_API_KEY)
    return {**result, "session_id": session.session_id, "provider": session.provider,
            "duration_source": session.duration_source, "status": session.status}


def _iso(value):
    return value.isoformat() + "Z" if value else None


def _transcript(session):
    if not session.transcript_json:
        return {"version": 1, "messages": []}
    try:
        data = json.loads(session.transcript_json)
    except (TypeError, ValueError):
        return {"version": 1, "messages": []}
    messages = data.get("messages") if isinstance(data, dict) else None
    return {"version": 1, "messages": messages if isinstance(messages, list) else []}


def _history_summary(session):
    from app.utils.conversation_scenario import history_scenario_summary

    transcript = _transcript(session)
    messages = transcript["messages"]
    first = next((item.get("text") for item in messages
                  if isinstance(item, dict) and isinstance(item.get("text"), str)), "")
    return {
        "session_id": session.session_id,
        "provider": "fish_audio",
        "mode": getattr(session, "mode", None) or "free",
        "scenario": history_scenario_summary(session),
        "started_at": _iso(session.started_at),
        "ended_at": _iso(session.ended_at),
        "duration_seconds": session.server_duration_seconds,
        "transcript_status": session.transcript_status or "pending",
        "message_count": len(messages),
        "preview": first[:160],
    }


def _history_query(db, openid, view):
    row = ConversationSession
    fish = and_(row.provider == "fish_audio", row.started_at.isnot(None), row.ended_at.isnot(None),
                row.transcript_status != "deleted")
    eligible = fish
    if view == "unified":
        relay_rows = and_(row.provider.in_(("qwen", "gemini")), row.started_at.isnot(None), row.ended_at.isnot(None),
                          row.duration_source.in_(("relay_clock", "relay_recovery")))
        elevenlabs = and_(row.provider == "elevenlabs", or_(
            and_(row.transcript_status.is_(None), row.status == "settled",
                 row.duration_source == "provider_reported", row.server_duration_seconds > 0),
            row.history_duration_seconds > 0,
            row.transcript_message_count > 0,
        ))
        eligible = or_(fish, relay_rows, elevenlabs)
    return db.query(row).filter(row.openid == openid, eligible, row.transcript_deleted_at.is_(None),
                                or_(row.transcript_status.is_(None), row.transcript_status != "deleted"))


def _unified_history_summary(session):
    from app.utils.conversation_scenario import history_scenario_summary
    from app.utils.conversation_sessions import now
    status = session.transcript_status or "unavailable"
    models = [session.provider_model] if session.provider_model and session.provider != "elevenlabs" else []
    models_complete = bool(models)
    duration = session.server_duration_seconds
    if session.provider == "elevenlabs":
        if session.transcript_models_json:
            evidence = json.loads(session.transcript_models_json)
            models = evidence["ids"]
            models_complete = evidence["complete"]
        if session.history_duration_seconds is not None:
            duration = session.history_duration_seconds
        elif session.duration_source != "provider_reported":
            duration = None
    elif session.provider in ("qwen", "gemini"):
        duration = round(session.relay_active_seconds) if session.relay_active_seconds is not None else None
        if status == "pending" and session.ended_at < now() - timedelta(seconds=30):
            # No worker can recover speech lost with a relay process.
            status = "unavailable"
    message_count = session.transcript_message_count
    if message_count is None and session.provider == "fish_audio":
        message_count = len(_transcript(session)["messages"])
    return {"session_id": session.session_id, "provider": session.provider,
            "mode": getattr(session, "mode", None) or "free",
            "scenario": history_scenario_summary(session),
            "started_at": _iso(session.started_at), "ended_at": _iso(session.ended_at),
            "duration_seconds": duration, "transcript_status": status, "message_count": message_count or 0,
            "model_ids": models, "model_attribution_complete": models_complete}


@router.get("/history")
def conversation_history(response: Response, page: int = 1, size: int = 20,
                         view: Optional[Literal["unified"]] = None,
                         user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    from app.utils.conversation_sessions import NO_STORE
    response.headers.update(NO_STORE)
    page = max(1, page)
    size = max(1, min(50, size))
    query = _history_query(db, user.openid, view)
    total = query.count()
    rows = query.order_by(ConversationSession.started_at.desc().nulls_last(), ConversationSession.id.desc()
                          ).offset((page - 1) * size).limit(size).all()
    summarize = _unified_history_summary if view == "unified" else _history_summary
    return {"items": [summarize(row) for row in rows], "total": total,
            "page": page, "size": size, "pages": (total + size - 1) // size}


@router.get("/history/{session_id}")
def conversation_history_detail(session_id: str, response: Response, view: Optional[Literal["unified"]] = None,
                                user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    from app.utils.conversation_sessions import NO_STORE
    response.headers.update(NO_STORE)
    session = _history_query(db, user.openid, view).filter_by(session_id=session_id).first()
    if session is None:
        raise HTTPException(404, "对话记录不存在", headers=NO_STORE)
    summarize = _unified_history_summary if view == "unified" else _history_summary
    return {**summarize(session), "messages": _transcript(session)["messages"]}


@router.delete("/history/{session_id}")
def delete_conversation_history(session_id: str, response: Response, view: Optional[Literal["unified"]] = None,
                                user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    from app.utils.conversation_sessions import NO_STORE, lock_quota, now
    from app.utils.conversation_transcripts import lock_transcript
    response.headers.update(NO_STORE)
    if view == "unified":
        session = _history_query(db, user.openid, view).filter_by(session_id=session_id).first()
    else:
        session = db.query(ConversationSession).filter_by(
            session_id=session_id, openid=user.openid, provider="fish_audio").first()
    if session is None or session.transcript_status == "deleted" or session.transcript_deleted_at is not None:
        raise HTTPException(404, "对话记录不存在", headers=NO_STORE)
    if session.provider == "fish_audio":
        if session.ended_at is None:
            raise HTTPException(409, "进行中的对话不能删除记录", headers=NO_STORE)
        # Fish settlement and snapshot writers share the existing quota lock.
        lock_quota(db, user.openid)
        db.refresh(session)
    else:
        session = lock_transcript(db, session_id, user.openid, session.provider)
    if session is None or session.transcript_status == "deleted" or session.transcript_deleted_at is not None:
        raise HTTPException(404, "对话记录不存在", headers=NO_STORE)
    session.transcript_json = None
    session.transcript_message_count = None
    session.transcript_models_json = None
    session.transcript_next_attempt_at = None
    session.transcript_status = "deleted"
    session.transcript_deleted_at = now()
    db.commit()
    return {"deleted": True}


from fastapi import WebSocket


@router.websocket("/relay")
async def qwen_relay(websocket: WebSocket):
    from app.utils.qwen_relay import relay_socket
    await relay_socket(websocket)

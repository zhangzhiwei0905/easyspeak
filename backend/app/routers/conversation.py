"""Authenticated provider-pinned voice sessions and legacy ElevenLabs token proxy."""
import hashlib
import logging
from typing import Any, Callable, Coroutine, Optional
from uuid import UUID

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.exception_handlers import request_validation_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.routing import APIRoute
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.config import get_settings
from app.database import get_db
from app.models.quota import ConversationSession
from app.models.user import User
from app.routers.auth import get_current_user
from app.utils.quota import SessionNotFound, settle_session
from app.utils.ratelimit import rate_limited

class ConversationRoute(APIRoute):
    def get_route_handler(self) -> Callable[[Request], Coroutine[Any, Any, Response]]:
        handler = super().get_route_handler()

        async def validation_no_store(request: Request) -> Response:
            try:
                return await handler(request)
            except RequestValidationError as exc:
                # Validation precedes endpoint headers; retain FastAPI's standard body.
                from app.utils.conversation_sessions import NO_STORE
                response = await request_validation_exception_handler(request, exc)
                response.headers.update(NO_STORE)
                return response

        return validation_no_store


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
) -> dict:
    """Request one short-lived WebRTC token without exposing the API key."""
    url = f"{api_base.rstrip('/')}/v1/convai/conversation/token"
    async with httpx.AsyncClient(timeout=8.0) as client:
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

    from datetime import timedelta
    from app.utils.conversation_sessions import now, lock_quota, live_claim
    quota = lock_quota(db, user.openid)
    db.refresh(session)
    if not live_claim(session, quota):
        db.rollback()
        raise HTTPException(409, "本次对话已失效，请重新开始", headers=headers)
    session.conversation_id = data.get("conversation_id")
    session.provider_session_id = data.get("conversation_id")
    session.started_at = now()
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
        logger.warning("session-end rejected: conversation_id=%s", exc)
        raise HTTPException(status_code=403, detail="无权操作该对话会话") from exc
    return SessionEndResponse(**result)


class ProviderSessionEndRequest(BaseModel):
    client_duration_seconds: Optional[int] = Field(default=None, ge=0)


class SessionStartRequest(BaseModel):
    start_attempt_id: Optional[UUID] = None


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
    if result["provider"] == "qwen":
        await request_stop(result["session_id"])
        db.expire_all()
        session = db.query(ConversationSession).filter_by(session_id=result["session_id"]).one()
        quota = db.query(UserQuota).filter_by(openid=user.openid).one()
        result = control_result(session, quota, result["start_attempt_id"])
    return result


@router.post("/sessions")
async def create_conversation_session(response: Response, payload: Optional[SessionStartRequest] = None,
                                      user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    from app.utils.conversation_provider import provider_config
    from app.utils.conversation_sessions import admit_session, NO_STORE
    response.headers.update(NO_STORE)
    start_attempt_id = str(payload.start_attempt_id) if payload and payload.start_attempt_id else None
    config = provider_config(db)
    provider = config["provider"]
    if provider not in config["providers"] or not config["providers"][provider]["ready"]:
        raise HTTPException(503, "实时对话尚未配置", headers=NO_STORE)
    if provider == "elevenlabs":
        token, session = await _issue_elevenlabs_token(response, user, db, start_attempt_id)
        return {"version": 1, "session_id": session.session_id, "provider": provider,
                "balance_seconds": token.balance_seconds, "session_limit_seconds": token.session_limit_seconds,
                "connection": {"type": "elevenlabs_webrtc", "token": token.token,
                               "conversation_id": session.conversation_id}}
    if rate_limited(f"conversation-token:{user.openid}", 10, 60_000):
        raise HTTPException(429, "请求过于频繁，请稍后再试", headers=NO_STORE)
    snapshot = config["providers"][provider]
    session, ticket, balance = admit_session(db, user.openid, provider, snapshot["model"], snapshot["region"],
                                            start_attempt_id)
    return {"version": 1, "session_id": session.session_id, "provider": provider,
            "balance_seconds": balance, "session_limit_seconds": session.session_limit_seconds,
            "connection": {"type": "qwen_relay", "path": "/api/v1/conversation/relay",
                           "ticket": ticket, "expires_at": session.ticket_expires_at.isoformat() + "Z"}}


@router.post("/sessions/{session_id}/end")
async def end_provider_session(session_id: str, payload: ProviderSessionEndRequest, response: Response,
                               user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    from app.utils.conversation_sessions import (now, recover_orphans, session_result,
        settle_unidentified_elevenlabs, lock_quota, finalize_qwen, NO_STORE)
    response.headers.update(NO_STORE)
    session = db.query(ConversationSession).filter_by(session_id=session_id, openid=user.openid).first()
    if session is None:
        raise HTTPException(403, "无权操作该对话会话", headers=NO_STORE)
    if session.provider == "qwen":
        if session.ended_at is None:
            lock_quota(db, user.openid)
            db.refresh(session)
            session.stop_requested_at = now()
            unused_ticket = session.ticket_consumed_at is None
            db.commit()
            # No owner/audio for unused tickets: cancel immediately. The quota
            # lock serializes this check with the single-use ticket claim.
            if unused_ticket:
                finalize_qwen(db, session_id, 0)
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


from fastapi import WebSocket


@router.websocket("/relay")
async def qwen_relay(websocket: WebSocket):
    from app.utils.qwen_relay import relay_socket
    await relay_socket(websocket)

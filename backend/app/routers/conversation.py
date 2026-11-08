"""Authenticated proxy for ElevenLabs Conversational AI WebRTC tokens."""
import hashlib
import logging
from datetime import datetime, timezone
from typing import Optional

import httpx
from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.config import get_settings
from app.database import get_db
from app.models.quota import ConversationSession
from app.models.user import User
from app.routers.auth import get_current_user
from app.utils.quota import SessionNotFound, ensure_quota, settle_session
from app.utils.ratelimit import rate_limited

router = APIRouter()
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
    settings = get_settings()
    headers = {"Cache-Control": "no-store"}
    response.headers.update(headers)
    if not settings.ELEVENLABS_API_KEY or not settings.ELEVENLABS_AGENT_ID:
        raise HTTPException(status_code=503, detail="实时对话尚未配置", headers=headers)

    # 限频防刷 pending 会话（10 次/分钟/用户）
    if rate_limited(f"conversation-token:{user.openid}", 10, 60_000):
        raise HTTPException(status_code=429, detail="请求过于频繁，请稍后再试", headers=headers)

    quota = ensure_quota(db, user.openid)
    if quota.balance_seconds < settings.CONVERSATION_MIN_START_SECONDS:
        raise HTTPException(
            status_code=402,
            detail={
                "message": "对话额度不足，请充值后再试",
                "code": "quota_exhausted",
                "balance_seconds": quota.balance_seconds,
            },
            headers=headers,
        )

    try:
        data = await _request_conversation_token(
            settings.ELEVENLABS_API_BASE,
            settings.ELEVENLABS_API_KEY,
            settings.ELEVENLABS_AGENT_ID,
            f"easyspeak:{hashlib.sha256(user.openid.encode()).hexdigest()[:24]}",
        )
    except httpx.HTTPStatusError as exc:
        logger.warning(
            "ElevenLabs token request failed: status=%s",
            exc.response.status_code,
        )
        raise HTTPException(status_code=502, detail="实时对话服务暂时不可用", headers=headers) from exc
    except (httpx.HTTPError, ValueError) as exc:
        logger.warning("ElevenLabs token request failed: %s", type(exc).__name__)
        raise HTTPException(status_code=502, detail="实时对话服务暂时不可用", headers=headers) from exc

    db.add(ConversationSession(
        openid=user.openid,
        conversation_id=data.get("conversation_id"),
        token_issued_at=datetime.now(timezone.utc),
        status="pending",
    ))
    db.commit()

    balance = quota.balance_seconds
    return ConversationTokenResponse(
        token=data["token"],
        conversation_id=data.get("conversation_id"),
        balance_seconds=balance,
        # 本次通话上限 = min(600s, 余额)，且不低于开话门槛（前端到时自动挂断）
        session_limit_seconds=min(600, max(settings.CONVERSATION_MIN_START_SECONDS, balance)),
    )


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

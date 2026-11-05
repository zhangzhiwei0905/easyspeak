"""Authenticated proxy for ElevenLabs Conversational AI WebRTC tokens."""
import hashlib
import logging
from typing import Optional

import httpx
from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel

from app.config import get_settings
from app.models.user import User
from app.routers.auth import get_current_user

router = APIRouter()
logger = logging.getLogger("easyspeak.conversation")


class ConversationTokenResponse(BaseModel):
    token: str
    conversation_id: Optional[str] = None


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
):
    """Return a short-lived ElevenLabs WebRTC token for the authenticated user."""
    settings = get_settings()
    headers = {"Cache-Control": "no-store"}
    response.headers.update(headers)
    if not settings.ELEVENLABS_API_KEY or not settings.ELEVENLABS_AGENT_ID:
        raise HTTPException(status_code=503, detail="实时对话尚未配置", headers=headers)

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

    return ConversationTokenResponse(
        token=data["token"],
        conversation_id=data.get("conversation_id"),
    )

"""Authenticated fixed-code browser exception ingestion."""
from datetime import datetime
from typing import Any
from urllib.parse import urlsplit

from fastapi import APIRouter, Depends, HTTPException

from app.config import get_settings
from app.models.user import User
from app.routers.auth import get_current_user
from app.schemas.user_exceptions import ClientExceptionAccepted, ClientExceptionBatch
from app.utils.ratelimit import rate_limited
from app.utils.user_exception_events import (
    UserExceptionEvent,
    browser_definition,
    sanitize_metadata,
    sanitize_route,
)
from app.utils.user_exceptions import enqueue_user_exception
from app.utils.user_identity import identity_from_openid

router = APIRouter()
settings = get_settings()


def _safe_frame_file(value: str) -> str:
    parsed = urlsplit(value)
    path = parsed.path if parsed.scheme or parsed.netloc else value
    return sanitize_route(path or "/")


@router.post("/client", response_model=ClientExceptionAccepted, status_code=202)
async def report_client_exceptions(
    payload: ClientExceptionBatch,
    user: User = Depends(get_current_user),
):
    if rate_limited(
        f"user-exception-report:{user.openid}",
        30,
        60_000,
        cost=max(1, len(payload.events)),
    ):
        raise HTTPException(status_code=429, detail="异常上报过于频繁")

    identity = identity_from_openid(user.openid)
    accepted = 0
    occurred_at = datetime.utcnow()
    for item in payload.events:
        definition = browser_definition(item.code)
        if definition is None:
            raise HTTPException(status_code=422, detail="不支持的异常事件码")
        clean_details = sanitize_metadata(item.details)
        if len(clean_details) != len(item.details):
            raise HTTPException(status_code=422, detail="异常详情字段不受支持")
        metadata: dict[str, Any] = dict(clean_details)
        if item.error_name:
            metadata["error_name"] = item.error_name
        if item.frames:
            metadata["frames"] = [
                {
                    "file": _safe_frame_file(frame.file),
                    **({"line": frame.line} if frame.line is not None else {}),
                    **({"column": frame.column} if frame.column is not None else {}),
                }
                for frame in item.frames
            ]
        event = UserExceptionEvent(
            event_id=str(item.event_id),
            occurred_at=occurred_at,
            identity=identity,
            source="browser",
            definition=definition,
            route=sanitize_route(item.page),
            app_version=settings.APP_VERSION,
            metadata=metadata,
        )
        if enqueue_user_exception(event):
            accepted += 1
    return ClientExceptionAccepted(accepted=accepted)

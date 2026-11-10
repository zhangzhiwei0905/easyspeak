"""Request middleware that records ordinary-user failures without blocking."""
import logging
from datetime import datetime
from typing import Optional
from uuid import uuid4

from fastapi import Request
from jose import jwt

from app.config import get_settings
from app.utils.user_exception_events import (
    ExceptionDefinition,
    UserExceptionEvent,
    classify_http_failure,
    module_from_route,
    new_event_id,
    sanitize_route,
    unhandled_definition,
)
from app.utils.user_exceptions import enqueue_user_exception
from app.utils.user_identity import UserIdentitySnapshot, identity_from_openid

logger = logging.getLogger("easyspeak.user_exceptions")
settings = get_settings()

_EXCLUDED_PREFIXES = (
    "/api/v1/admin",
    "/api/v1/health",
)
_EXCLUDED_PATHS = {"/api/v1/user-exceptions/client"}


def _request_identity(request: Request) -> UserIdentitySnapshot:
    identity = getattr(request.state, "identity", None)
    if isinstance(identity, UserIdentitySnapshot):
        return identity
    preauth = getattr(request.state, "preauth_identity", None)
    if isinstance(preauth, UserIdentitySnapshot):
        return preauth
    authorization = request.headers.get("authorization", "")
    token = authorization[7:] if authorization.lower().startswith("bearer ") else authorization
    if token:
        try:
            payload = jwt.decode(
                token,
                settings.JWT_SECRET_KEY,
                algorithms=[settings.JWT_ALGORITHM],
            )
            return identity_from_openid(payload.get("sub"))
        except Exception:
            pass
    return identity_from_openid(None)


def _route_template(request: Request) -> str:
    route = request.scope.get("route")
    path = getattr(route, "path", None) or request.url.path
    return sanitize_route(path)


def _record(
    request: Request,
    request_id: str,
    definition: ExceptionDefinition,
    *,
    status_code: Optional[int],
    metadata: Optional[dict] = None,
) -> None:
    try:
        route = _route_template(request)
        enqueue_user_exception(UserExceptionEvent(
            event_id=new_event_id(),
            occurred_at=datetime.utcnow(),
            identity=_request_identity(request),
            source="server",
            definition=definition,
            request_id=request_id,
            method=request.method,
            route=route,
            status_code=status_code,
            app_version=settings.APP_VERSION,
            metadata=metadata,
        ))
    except Exception as exc:
        logger.warning("User exception middleware capture failed: %s", type(exc).__name__)


async def user_exception_middleware(request: Request, call_next):
    request_id = str(uuid4())
    request.state.request_id = request_id
    path = request.url.path
    excluded = (
        path in _EXCLUDED_PATHS
        or any(path == prefix or path.startswith(prefix + "/") for prefix in _EXCLUDED_PREFIXES)
    )
    try:
        response = await call_next(request)
    except Exception:
        if not excluded:
            route = _route_template(request)
            _record(
                request,
                request_id,
                unhandled_definition(module_from_route(route)),
                status_code=500,
            )
        raise

    response.headers["X-Request-ID"] = request_id
    if not excluded and response.status_code >= 400:
        route = _route_template(request)
        definition = classify_http_failure(request.method, route, response.status_code)
        _record(
            request,
            request_id,
            definition,
            status_code=response.status_code,
            metadata={"api_status": response.status_code},
        )
    return response

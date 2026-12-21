"""In-memory admin-only voice test ticket & Fish session registry.

Never touches ConversationSession, UserQuota, or live provider selection.
"""
import hashlib
import secrets
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Literal, Optional
from uuid import uuid4

ADMIN_TEST_LIMIT_SECONDS = 180
ADMIN_TICKET_TTL_SECONDS = 30
MAX_ADMIN_TICKETS = 64
MAX_ADMIN_FISH_SESSIONS = 32


@dataclass(frozen=True)
class AdminRelayTicket:
    session_id: str
    provider: Literal["qwen", "gemini", "gemini_duplex"]
    model: str
    region: Optional[str]
    limit_seconds: int
    expires_at: datetime
    system_prompt: Optional[str] = None


_tickets: dict[str, AdminRelayTicket] = {}
_fish_sessions: dict[str, str] = {}


def _now() -> datetime:
    return datetime.utcnow()


def _prune_expired(stamp: datetime) -> None:
    expired = [key for key, item in _tickets.items() if item.expires_at <= stamp]
    for key in expired:
        _tickets.pop(key, None)


def issue_admin_ticket(
    provider: Literal["qwen", "gemini", "gemini_duplex"],
    model: str,
    *,
    region: Optional[str] = None,
    system_prompt: Optional[str] = None,
    limit_seconds: int = ADMIN_TEST_LIMIT_SECONDS,
) -> tuple[str, str, datetime]:
    stamp = _now()
    _prune_expired(stamp)
    while len(_tickets) >= MAX_ADMIN_TICKETS:
        oldest = next(iter(_tickets))
        _tickets.pop(oldest, None)
    session_id = f"admin-test-{uuid4()}"
    ticket = secrets.token_urlsafe(32)
    expires_at = stamp + timedelta(seconds=ADMIN_TICKET_TTL_SECONDS)
    digest = hashlib.sha256(ticket.encode()).hexdigest()
    _tickets[digest] = AdminRelayTicket(
        session_id=session_id,
        provider=provider,
        model=model,
        region=region,
        limit_seconds=limit_seconds,
        expires_at=expires_at,
        system_prompt=system_prompt,
    )
    return session_id, ticket, expires_at


def consume_admin_ticket(ticket: str) -> Optional[AdminRelayTicket]:
    if not isinstance(ticket, str) or not ticket:
        return None
    stamp = _now()
    _prune_expired(stamp)
    digest = hashlib.sha256(ticket.encode()).hexdigest()
    entry = _tickets.pop(digest, None)
    if entry is None or entry.expires_at <= stamp:
        return None
    return entry


def register_admin_fish(session_id: str, provider_session_id: str) -> None:
    while len(_fish_sessions) >= MAX_ADMIN_FISH_SESSIONS:
        oldest = next(iter(_fish_sessions))
        _fish_sessions.pop(oldest, None)
    _fish_sessions[session_id] = provider_session_id


def pop_admin_fish(session_id: str) -> Optional[str]:
    return _fish_sessions.pop(session_id, None)


def clear_admin_test_state() -> None:
    _tickets.clear()
    _fish_sessions.clear()

"""Authenticated provider-pinned voice sessions and legacy ElevenLabs token proxy."""
import hashlib
import inspect
import json
import logging
import re
from datetime import timedelta
from typing import Annotated, Any, Callable, Coroutine, Literal, Optional
from uuid import UUID

import httpx
from fastapi import APIRouter, Body, Depends, HTTPException, Request, Response
from fastapi.exception_handlers import request_validation_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.routing import APIRoute
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import and_, or_
from sqlalchemy.orm import Session
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.config import get_settings
from app.database import get_db
from app.models.conversation_experience import ConversationRecap, ConversationTranslation
from app.models.quota import ConversationSession
from app.models.user import User
from app.routers.auth import get_current_user
from app.utils.conversation_provider import (
    ConversationProvider,
    offered_providers,
    provider_config,
    resolve_user_provider,
)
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


class ConversationPreferenceUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    correction_mode: Optional[Literal["immersive", "coach"]] = None
    show_translation_toggle: Optional[bool] = None
    translation_enabled: Optional[bool] = None


class HintMessage(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    id: str = Field(min_length=1, max_length=128)
    role: Literal["user", "agent"]
    text: str = Field(max_length=1800)
    final: Literal[True] = True


class HintRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    anchor_message_id: str = Field(min_length=1, max_length=128)
    recent_messages: list[HintMessage] = Field(min_length=1, max_length=6)
    exclude_main: list[Annotated[str, Field(max_length=180)]] = Field(default_factory=list, max_length=2)
    want: Literal[1, 2] = 2


class TranslationItemRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    message_id: str = Field(min_length=1, max_length=128)
    sequence: Optional[int] = Field(default=None, ge=0, le=1_000_000)
    text: str = Field(min_length=1, max_length=4000)


class TranslationRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    target_lang: Literal["zh-CN"] = "zh-CN"
    items: list[TranslationItemRequest] = Field(min_length=1, max_length=8)


ROUTE_VALUES = {"speaker", "receiver", "wired_headset", "bluetooth_hfp", "bluetooth_a2dp", "unknown"}
PLATFORM_VALUES = {"ios_native", "android_native", "mobile_pwa", "desktop_web"}
DIAGNOSTIC_BOOL_KEYS = {
    "server_vad_speech_started_during_ai",
    "response_cancelled_during_ai",
    "transcript_overlap_suspected",
}
DIAGNOSTIC_INT_KEYS = {
    "voice_session_config_count",
    "ai_playback_segments",
    "gate_close_count",
    "gate_blocked_audio_ms",
    "user_tap_interrupt_count",
    "call_duration_bucket",
    "playback_gap_count",
}
DIAGNOSTIC_ENUM_KEYS = {
    "platform": PLATFORM_VALUES,
    "provider": {"qwen", "gemini", "gemini_duplex", "fish_audio", "elevenlabs"},
    "gate_mode": {"echo_safe", "full_duplex"},
    "route_before": ROUTE_VALUES,
    "route_after": ROUTE_VALUES,
}
DIAGNOSTIC_REASON_RE = re.compile(r"^[a-z0-9_.-]{1,32}$")


def _sanitize_audio_diagnostics(payload: Any) -> dict:
    if not isinstance(payload, dict):
        raise HTTPException(422, "音频诊断格式无效")
    allowed_keys = (
        {"audio_trace_id", "audio_session_refresh_reasons", "interrupt_fallback_reason"}
        | DIAGNOSTIC_BOOL_KEYS | DIAGNOSTIC_INT_KEYS | set(DIAGNOSTIC_ENUM_KEYS)
    )
    if set(payload) - allowed_keys:
        raise HTTPException(422, "音频诊断包含不允许的字段")
    cleaned: dict[str, Any] = {}
    for key, value in payload.items():
        if key == "audio_trace_id":
            if not isinstance(value, str) or not re.fullmatch(r"[A-Za-z0-9_.:-]{1,64}", value):
                raise HTTPException(422, "音频诊断标识无效")
            cleaned[key] = value
        elif key == "audio_session_refresh_reasons":
            if (not isinstance(value, list) or len(value) > 16
                    or any(not isinstance(item, str) or not DIAGNOSTIC_REASON_RE.fullmatch(item) for item in value)):
                raise HTTPException(422, "音频诊断刷新原因无效")
            cleaned[key] = list(dict.fromkeys(value))
        elif key == "interrupt_fallback_reason":
            if value is None:
                continue
            if not isinstance(value, str) or not DIAGNOSTIC_REASON_RE.fullmatch(value):
                raise HTTPException(422, "打断降级原因无效")
            cleaned[key] = value
        elif key in DIAGNOSTIC_BOOL_KEYS:
            if not isinstance(value, bool):
                raise HTTPException(422, "音频诊断布尔值无效")
            cleaned[key] = value
        elif key in DIAGNOSTIC_INT_KEYS:
            if not isinstance(value, int) or isinstance(value, bool) or not 0 <= value <= 1_000_000_000:
                raise HTTPException(422, "音频诊断计数值无效")
            cleaned[key] = value
        elif key in DIAGNOSTIC_ENUM_KEYS:
            if not isinstance(value, str) or value not in DIAGNOSTIC_ENUM_KEYS[key]:
                raise HTTPException(422, "音频诊断枚举值无效")
            cleaned[key] = value
    encoded = json.dumps(cleaned, ensure_ascii=False, separators=(",", ":"))
    if len(encoded.encode("utf-8")) > 4096:
        raise HTTPException(413, "音频诊断超过大小上限")
    return cleaned


def _policy_base_prompt(db: Session, provider: str) -> str:
    from app.utils.conversation_provider import (
        DEFAULT_GEMINI_SYSTEM_PROMPT,
        get_gemini_duplex_system_prompt,
        get_gemini_system_prompt,
    )
    from app.utils.fish_audio import TUTOR_INSTRUCTIONS as FISH_TUTOR_INSTRUCTIONS
    from app.utils.qwen_relay import TUTOR_INSTRUCTIONS as QWEN_TUTOR_INSTRUCTIONS

    if provider == "gemini_duplex":
        return get_gemini_duplex_system_prompt(db)[0]
    if provider == "gemini":
        return get_gemini_system_prompt(db)[0]
    if provider == "qwen":
        return QWEN_TUTOR_INSTRUCTIONS
    if provider == "fish_audio":
        return FISH_TUTOR_INSTRUCTIONS
    return DEFAULT_GEMINI_SYSTEM_PROMPT


def _build_pair_policy(
    db: Session,
    user: User,
    provider: str,
    *,
    mode: str,
    learner_diff: str,
    scenario: Optional[dict],
    correction_mode: Optional[str] = None,
) -> dict:
    from app.utils.conversation_policy import build_policy_snapshot, get_or_create_preference

    preference = get_or_create_preference(db, user.openid)
    resolved_mode = correction_mode or preference.correction_mode
    return build_policy_snapshot(
        base_prompt=_policy_base_prompt(db, provider),
        learner_difficulty=learner_diff,
        mode=mode,
        correction_mode=resolved_mode,
        scenario=scenario if mode == "topic" else None,
        db=db,
    )


def _owned_session(db: Session, session_id: str, openid: str) -> Optional[ConversationSession]:
    return db.query(ConversationSession).filter_by(session_id=session_id, openid=openid).first()


def _ensure_ended_recap(db: Session, session: Optional[ConversationSession]) -> None:
    if session is None or session.ended_at is None:
        return
    if session.transcript_status == "deleted" or session.transcript_deleted_at is not None:
        return
    try:
        from app.utils.conversation_recap import ensure_recap_row

        ensure_recap_row(db, session)
    except Exception:
        try:
            db.rollback()
        except Exception:
            pass


def _recap_lookup(db: Session, session_ids: list[str]) -> dict[str, dict]:
    if not session_ids:
        return {}
    rows = (
        db.query(ConversationRecap.session_id, ConversationRecap.status, ConversationRecap.variant)
        .filter(ConversationRecap.session_id.in_(session_ids))
        .all()
    )
    return {sid: {"recap_status": status, "recap_variant": variant, "correction_mode": None}
            for sid, status, variant in rows}


def _session_features(session: ConversationSession, policy: Optional[dict], preferences: dict) -> dict:
    provider = session.provider
    return {
        "correction_mode": (policy or {}).get("correction_mode") or preferences.get("correction_mode", "immersive"),
        "translation_enabled": bool(preferences.get("translation_enabled", False)),
        "show_translation_toggle": bool(preferences.get("show_translation_toggle", True)),
        "supports_hints": True,
        "supports_interrupt": provider in ("qwen", "gemini", "gemini_duplex", "fish_audio"),
        "supports_wrap": True,
        "server_managed_wrap": provider in ("qwen", "gemini", "gemini_duplex"),
        "full_duplex": provider == "gemini_duplex",
    }


def _hint_fallback(session: ConversationSession) -> list[dict]:
    from app.utils.conversation_hints import fallback_hints
    return fallback_hints(session, 2)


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
    learner_diff, _ = _learner_difficulty(user)
    policy = _build_pair_policy(
        db, user, "elevenlabs", mode="free", learner_diff=learner_diff, scenario=None,
    )
    token, _ = await _issue_elevenlabs_token(response, user, db, policy_snapshot=policy)
    return token


async def _issue_elevenlabs_token(response, user, db, start_attempt_id=None, policy_snapshot=None):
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
                                        start_attempt_id, policy_snapshot=policy_snapshot)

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


TOPIC_MODE_PROVIDERS = ("gemini", "gemini_duplex", "qwen", "fish_audio")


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


@router.get("/preferences")
def get_conversation_preferences(
    response: Response,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    from app.utils.conversation_policy import get_or_create_preference, preference_view
    from app.utils.conversation_sessions import NO_STORE

    response.headers.update(NO_STORE)
    return preference_view(get_or_create_preference(db, user.openid))


@router.put("/preferences")
def update_conversation_preferences(
    payload: ConversationPreferenceUpdate,
    response: Response,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    from app.utils.conversation_policy import get_or_create_preference, preference_view
    from app.utils.conversation_sessions import NO_STORE

    response.headers.update(NO_STORE)
    values = payload.model_dump(exclude_unset=True)
    if not values:
        raise HTTPException(422, "至少需要修改一项偏好设置", headers=NO_STORE)
    if any(value is None for value in values.values()):
        raise HTTPException(422, "偏好设置不能为空", headers=NO_STORE)
    if rate_limited(f"conversation-preferences:{user.openid}", 60, 60_000):
        raise HTTPException(429, "请求过于频繁，请稍后再试", headers=NO_STORE)
    row = get_or_create_preference(db, user.openid)
    for key, value in values.items():
        setattr(row, key, value)
    db.commit()
    db.refresh(row)
    return preference_view(row)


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
    active, _ = resolve_user_provider(db, user, config)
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
def list_conversation_providers(response: Response, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    from app.utils.conversation_sessions import NO_STORE
    response.headers.update(NO_STORE)
    config = provider_config(db)
    active, is_override = resolve_user_provider(db, user, config)
    ready = bool(config["providers"].get(active, {}).get("ready"))
    return {
        "available": ready,
        "default_provider": active,
        "providers": [active] if ready else [],
        "history_view": "unified",
        "is_override": is_override,
        "full_duplex": active == "gemini_duplex",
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
    if result["provider"] in ("qwen", "gemini", "gemini_duplex"):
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
    from app.utils.conversation_policy import get_or_create_preference, preference_view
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
    provider, _ = resolve_user_provider(db, user, config)
    if not config["providers"].get(provider, {}).get("ready"):
        raise HTTPException(503, "实时对话尚未配置", headers=NO_STORE)

    learner_diff, has_explicit_diff = _learner_difficulty(user)
    preference_row = get_or_create_preference(db, user.openid)
    preferences = preference_view(preference_row)
    base_prompt = _policy_base_prompt(db, provider)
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
        snapshot = build_topic_scenario(content, learner_difficulty=learner_diff, db=db)
    elif has_explicit_diff and provider in TOPIC_MODE_PROVIDERS:
        snapshot = build_free_session_context(base_prompt, learner_difficulty=learner_diff, db=db)

    snapshot_json = json.dumps(snapshot, ensure_ascii=False) if snapshot is not None else None
    public_scenario = public_scenario_view(snapshot)
    policy = _build_pair_policy(
        db,
        user,
        provider,
        mode=mode,
        learner_diff=learner_diff,
        scenario=snapshot,
        correction_mode=preferences["correction_mode"],
    )

    if provider == "elevenlabs":
        token, session = await _issue_elevenlabs_token(
            response, user, db, start_attempt_id, policy_snapshot=policy,
        )
        return {"version": 1, "session_id": session.session_id, "provider": provider,
                "mode": mode, "scenario": None,
                "correction_mode": policy["correction_mode"],
                "policy_version": policy["version"],
                "session_features": _session_features(session, policy, preferences),
                "hint_fallback": _hint_fallback(session),
                "balance_seconds": token.balance_seconds, "session_limit_seconds": token.session_limit_seconds,
                "connection": {"type": "elevenlabs_webrtc", "token": token.token,
                               "conversation_id": session.conversation_id,
                               "overrides": {"agent": {
                                   "prompt": {"prompt": policy["system_prompt"]},
                                   "firstMessage": policy["opening_prompt"],
                               }}}}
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
            mode=mode, content_id=bound_content_id, scenario_snapshot_json=snapshot_json,
            policy_snapshot=policy)
        try:
            sig = inspect.signature(create_agent_session)
            create_kwargs = {}
            if "system_prompt" in sig.parameters or any(
                param.kind == inspect.Parameter.VAR_KEYWORD for param in sig.parameters.values()
            ):
                create_kwargs["system_prompt"] = policy["system_prompt"]
                create_kwargs["first_message_prompt"] = policy["opening_prompt"]
            token = await create_agent_session(
                get_settings(),
                user.openid,
                session.session_id,
                **create_kwargs,
            )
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
                "correction_mode": policy["correction_mode"],
                "policy_version": policy["version"],
                "session_features": _session_features(session, policy, preferences),
                "hint_fallback": _hint_fallback(session),
                "balance_seconds": balance, "session_limit_seconds": session.session_limit_seconds,
                "connection": {"type": "fish_audio_webrtc", "session_token": token}}
    if provider not in ("qwen", "gemini", "gemini_duplex"):
        raise HTTPException(503, "实时对话尚未配置", headers=NO_STORE)
    if rate_limited(f"conversation-token:{user.openid}", 10, 60_000):
        raise HTTPException(429, "请求过于频繁，请稍后再试", headers=NO_STORE)
    snapshot_cfg = config["providers"][provider]
    session, ticket, balance = admit_session(
        db, user.openid, provider, snapshot_cfg["model"], snapshot_cfg["region"], start_attempt_id,
        mode=mode, content_id=bound_content_id, scenario_snapshot_json=snapshot_json,
        policy_snapshot=policy,
    )
    connection_type = (
        "gemini_duplex_relay"
        if provider == "gemini_duplex"
        else "gemini_relay"
        if provider == "gemini"
        else "qwen_relay"
    )
    return {"version": 1, "session_id": session.session_id, "provider": provider,
            "mode": mode, "scenario": public_scenario,
            "correction_mode": policy["correction_mode"],
            "policy_version": policy["version"],
            "session_features": _session_features(session, policy, preferences),
            "hint_fallback": _hint_fallback(session),
            "balance_seconds": balance, "session_limit_seconds": session.session_limit_seconds,
            "connection": {"type": connection_type, "path": "/api/v1/conversation/relay",
                           "ticket": ticket, "expires_at": session.ticket_expires_at.isoformat() + "Z"}}


@router.post("/sessions/{session_id}/connected")
def mark_provider_session_connected(
    session_id: str,
    response: Response,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    from app.utils.conversation_sessions import NO_STORE, now
    from app.utils.conversation_wrap import wrap_after_seconds, wrap_lead_seconds

    response.headers.update(NO_STORE)
    session = _owned_session(db, session_id, user.openid)
    if session is None:
        raise HTTPException(404, "对话会话不存在", headers=NO_STORE)
    if session.transcript_status == "deleted" or session.transcript_deleted_at is not None:
        raise HTTPException(410, "对话记录已删除", headers=NO_STORE)
    if session.ended_at is not None or session.stop_requested_at is not None:
        raise HTTPException(409, "本次对话已结束", headers=NO_STORE)
    if session.voice_connected_at is None:
        session.voice_connected_at = now()
        db.commit()
        db.refresh(session)
    limit = min(600, max(0, int(session.session_limit_seconds or 0)))
    lead = wrap_lead_seconds(limit)
    wrap_at = session.voice_connected_at + timedelta(seconds=max(0, limit - lead))
    return {
        "session_id": session.session_id,
        "connected_at": _iso(session.voice_connected_at),
        "session_limit_seconds": limit,
        "wrap_after_seconds": wrap_after_seconds(session.voice_connected_at, limit),
        "wrap_at": _iso(wrap_at),
        "server_managed": session.provider in ("qwen", "gemini", "gemini_duplex"),
    }


@router.post("/sessions/{session_id}/wrap-cue")
def get_session_wrap_cue(
    session_id: str,
    response: Response,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    from app.utils.conversation_sessions import NO_STORE, now
    from app.utils.conversation_wrap import WRAP_POLICY_VERSION, wrap_instruction, wrap_lead_seconds

    response.headers.update(NO_STORE)
    session = _owned_session(db, session_id, user.openid)
    if session is None:
        raise HTTPException(404, "对话会话不存在", headers=NO_STORE)
    if session.transcript_status == "deleted" or session.transcript_deleted_at is not None:
        raise HTTPException(410, "对话记录已删除", headers=NO_STORE)
    if session.ended_at is not None or session.stop_requested_at is not None:
        raise HTTPException(409, "本次对话已结束", headers=NO_STORE)
    if session.voice_connected_at is None:
        raise HTTPException(409, "对话尚未连接", headers=NO_STORE)
    cue_id = f"{session.session_id}:wrap:v1"
    if session.provider in ("qwen", "gemini", "gemini_duplex"):
        return {
            "session_id": session.session_id,
            "cue_id": cue_id,
            "source": "server",
            "instruction": None,
            "already_sent": session.wrap_cue_sent_at is not None,
            "wrap_policy_version": WRAP_POLICY_VERSION,
        }
    limit = min(600, max(0, int(session.session_limit_seconds or 0)))
    lead = wrap_lead_seconds(limit)
    wrap_at = session.voice_connected_at + timedelta(seconds=max(0, limit - lead))
    if now() < wrap_at - timedelta(seconds=10):
        raise HTTPException(409, "还未到收尾阶段", headers=NO_STORE)
    already_sent = session.wrap_cue_sent_at is not None
    if not already_sent:
        session.wrap_cue_sent_at = now()
        db.commit()
    return {
        "session_id": session.session_id,
        "cue_id": cue_id,
        "source": "client",
        "instruction": wrap_instruction(max(1, lead)),
        "already_sent": already_sent,
        "wrap_policy_version": WRAP_POLICY_VERSION,
    }


@router.post("/sessions/{session_id}/hints")
async def create_session_hints(
    session_id: str,
    payload: HintRequest,
    response: Response,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    from app.utils.conversation_hints import generate_hints
    from app.utils.conversation_sessions import NO_STORE, now

    response.headers.update(NO_STORE)
    session = _owned_session(db, session_id, user.openid)
    if session is None:
        raise HTTPException(404, "对话会话不存在", headers=NO_STORE)
    if session.transcript_status == "deleted" or session.transcript_deleted_at is not None:
        raise HTTPException(410, "对话记录已删除", headers=NO_STORE)
    if session.ended_at is not None and session.ended_at < now() - timedelta(seconds=120):
        raise HTTPException(409, "对话已结束，无法继续获取提示", headers=NO_STORE)
    if sum(len(message.text) for message in payload.recent_messages) > 2500:
        raise HTTPException(422, "最近对话内容超过长度上限", headers=NO_STORE)
    last = payload.recent_messages[-1]
    if last.role != "agent" or last.id != payload.anchor_message_id:
        raise HTTPException(422, "提示锚点必须是最后一条 AI 消息", headers=NO_STORE)
    recent = [message.model_dump() for message in payload.recent_messages]
    result = await generate_hints(
        db,
        session,
        anchor_message_id=payload.anchor_message_id,
        recent_messages=recent,
        exclude_main=payload.exclude_main,
        want=payload.want,
    )
    return {
        "anchor_message_id": payload.anchor_message_id,
        **result,
        "expires_in_seconds": 120,
    }


@router.post("/sessions/{session_id}/translations")
async def translate_session_messages(
    session_id: str,
    payload: TranslationRequest,
    response: Response,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    from app.utils.conversation_sessions import NO_STORE
    from app.utils.conversation_translations import translate_items

    response.headers.update(NO_STORE)
    session = _owned_session(db, session_id, user.openid)
    if session is None:
        raise HTTPException(404, "对话会话不存在", headers=NO_STORE)
    if session.transcript_status == "deleted" or session.transcript_deleted_at is not None:
        raise HTTPException(410, "对话记录已删除", headers=NO_STORE)
    message_ids = [item.message_id for item in payload.items]
    if len(set(message_ids)) != len(message_ids):
        raise HTTPException(422, "翻译请求包含重复消息", headers=NO_STORE)
    results, error_code = await translate_items(
        db,
        session,
        payload.target_lang,
        [item.model_dump() for item in payload.items],
    )
    ready_count = sum(1 for item in results if item.get("status") == "ready")
    if ready_count == 0 and error_code == "provider_unavailable":
        raise HTTPException(
            503,
            {"message": "翻译服务暂时不可用", "code": "translation_unavailable"},
            headers=NO_STORE,
        )
    if ready_count == 0 and error_code == "rate_limited":
        raise HTTPException(429, "请求过于频繁，请稍后再试", headers=NO_STORE)
    return {
        "session_id": session.session_id,
        "target_lang": payload.target_lang,
        "items": results,
        "error_code": error_code,
    }


@router.post("/sessions/{session_id}/audio-diagnostics")
async def store_session_audio_diagnostics(
    session_id: str,
    request: Request,
    response: Response,
    payload: Any = Body(...),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    from app.utils.conversation_sessions import NO_STORE

    response.headers.update(NO_STORE)
    content_length = request.headers.get("content-length")
    if content_length and content_length.isdigit() and int(content_length) > 16_384:
        raise HTTPException(413, "音频诊断超过大小上限", headers=NO_STORE)
    raw_size = len(json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8"))
    if raw_size > 4096:
        raise HTTPException(413, "音频诊断超过大小上限", headers=NO_STORE)
    cleaned = _sanitize_audio_diagnostics(payload)
    session = _owned_session(db, session_id, user.openid)
    if session is None:
        raise HTTPException(404, "对话会话不存在", headers=NO_STORE)
    if session.transcript_status == "deleted" or session.transcript_deleted_at is not None:
        raise HTTPException(410, "对话记录已删除", headers=NO_STORE)
    session.audio_diagnostics_json = json.dumps(cleaned, ensure_ascii=False, separators=(",", ":"))
    db.commit()
    return {"accepted": True}


@router.get("/sessions/{session_id}/recap")
async def get_session_recap(
    session_id: str,
    response: Response,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    from app.utils.conversation_recap import ensure_recap_row, recap_state, schedule_recap_row
    from app.utils.conversation_sessions import NO_STORE

    response.headers.update(NO_STORE)
    session = _owned_session(db, session_id, user.openid)
    if session is None:
        raise HTTPException(404, "对话会话不存在", headers=NO_STORE)
    if session.transcript_status == "deleted" or session.transcript_deleted_at is not None:
        raise HTTPException(410, "对话记录已删除", headers=NO_STORE)
    if session.ended_at is None:
        raise HTTPException(409, "对话尚未结束", headers=NO_STORE)
    row = ensure_recap_row(db, session)
    if row is None:
        return {"status": "insufficient", "payload": None, "retryable": False, "error_code": None}
    if row.status == "pending":
        schedule_recap_row(db, session.session_id)
    return recap_state(row)


@router.post("/sessions/{session_id}/recap/retry")
async def retry_session_recap(
    session_id: str,
    response: Response,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    from app.utils.conversation_recap import recap_state, reset_recap_for_retry, schedule_recap_row
    from app.utils.conversation_sessions import NO_STORE

    response.headers.update(NO_STORE)
    session = _owned_session(db, session_id, user.openid)
    if session is None:
        raise HTTPException(404, "对话会话不存在", headers=NO_STORE)
    if session.transcript_status == "deleted" or session.transcript_deleted_at is not None:
        raise HTTPException(410, "对话记录已删除", headers=NO_STORE)
    if session.ended_at is None:
        raise HTTPException(409, "对话尚未结束", headers=NO_STORE)
    if rate_limited(f"recap-retry:{session.session_id}", 3, 60_000):
        raise HTTPException(429, "请求过于频繁，请稍后再试", headers=NO_STORE)
    row = reset_recap_for_retry(db, session)
    if row is None:
        raise HTTPException(409, "本次对话没有可整理的复盘内容", headers=NO_STORE)
    if row.status == "pending":
        schedule_recap_row(db, session.session_id)
    return recap_state(row)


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
            _ensure_ended_recap(db, session)
            return session_result(db, session)
        try:
            detail = await get_agent_session(get_settings(), session.provider_session_id)
        except FishUpstreamError as exc:
            logger.warning("Fish session detail failed: kind=%s status=%s", exc.kind, exc.status)
            _ensure_ended_recap(db, session)
            return session_result(db, session)
        result, _ = apply_fish_detail(db, session.session_id, detail)
        return result
    if session.provider in ("qwen", "gemini", "gemini_duplex"):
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
        _ensure_ended_recap(db, session)
        return session_result(db, session)
    if not session.conversation_id:
        result = settle_unidentified_elevenlabs(db, session_id, user.openid, payload.client_duration_seconds)
        db.refresh(session)
        _ensure_ended_recap(db, session)
        return result
    settings = get_settings()
    result = await settle_session(db, user.openid, session.conversation_id, payload.client_duration_seconds,
                                  api_base=settings.ELEVENLABS_API_BASE, api_key=settings.ELEVENLABS_API_KEY)
    db.refresh(session)
    _ensure_ended_recap(db, session)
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
        relay_rows = and_(row.provider.in_(("qwen", "gemini", "gemini_duplex")), row.started_at.isnot(None), row.ended_at.isnot(None),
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


def _unified_messages(session):
    projected = []
    for item in _transcript(session)["messages"]:
        if not isinstance(item, dict):
            continue
        role = item.get("role")
        text = item.get("text")
        if role not in ("user", "agent") or not isinstance(text, str):
            continue
        projected.append({
            "role": role,
            "text": text,
            "interrupted": bool(item.get("interrupted") is True),
        })
    return projected


def _unified_history_summary(session, recap_meta: Optional[dict] = None):
    from app.utils.conversation_policy import parse_policy_snapshot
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
    elif session.provider in ("qwen", "gemini", "gemini_duplex"):
        duration = round(session.relay_active_seconds) if session.relay_active_seconds is not None else None
        if status == "pending" and session.ended_at < now() - timedelta(seconds=30):
            # No worker can recover speech lost with a relay process.
            status = "unavailable"
    message_count = session.transcript_message_count
    if message_count is None and session.provider == "fish_audio":
        message_count = len(_transcript(session)["messages"])
    policy = parse_policy_snapshot(getattr(session, "policy_snapshot_json", None))
    correction_mode = (policy or {}).get("correction_mode") or "immersive"
    return {"session_id": session.session_id, "provider": session.provider,
            "mode": getattr(session, "mode", None) or "free",
            "scenario": history_scenario_summary(session),
            "started_at": _iso(session.started_at), "ended_at": _iso(session.ended_at),
            "duration_seconds": duration, "transcript_status": status, "message_count": message_count or 0,
            "model_ids": models, "model_attribution_complete": models_complete,
            "correction_mode": correction_mode,
            "recap_status": (recap_meta or {}).get("recap_status"),
            "recap_variant": (recap_meta or {}).get("recap_variant")}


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
    if view == "unified":
        recap_map = _recap_lookup(db, [row.session_id for row in rows])
        items = [_unified_history_summary(row, recap_map.get(row.session_id)) for row in rows]
    else:
        items = [_history_summary(row) for row in rows]
    return {"items": items, "total": total,
            "page": page, "size": size, "pages": (total + size - 1) // size}


@router.get("/history/{session_id}")
def conversation_history_detail(session_id: str, response: Response, view: Optional[Literal["unified"]] = None,
                                user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    from app.utils.conversation_sessions import NO_STORE
    response.headers.update(NO_STORE)
    session = _history_query(db, user.openid, view).filter_by(session_id=session_id).first()
    if session is None:
        raise HTTPException(404, "对话记录不存在", headers=NO_STORE)
    if view == "unified":
        recap_map = _recap_lookup(db, [session.session_id])
        return {**_unified_history_summary(session, recap_map.get(session.session_id)),
                "messages": _unified_messages(session)}
    return {**_history_summary(session), "messages": _transcript(session)["messages"]}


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
    session.audio_diagnostics_json = None
    session.transcript_status = "deleted"
    session.transcript_deleted_at = now()
    db.query(ConversationRecap).filter(ConversationRecap.session_id == session.session_id).delete(
        synchronize_session=False
    )
    db.query(ConversationTranslation).filter(ConversationTranslation.session_id == session.session_id).delete(
        synchronize_session=False
    )
    db.commit()
    return {"deleted": True}


from fastapi import WebSocket


@router.websocket("/relay")
async def qwen_relay(websocket: WebSocket):
    from app.utils.qwen_relay import relay_socket
    await relay_socket(websocket)

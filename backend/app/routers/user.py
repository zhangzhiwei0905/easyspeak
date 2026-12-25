"""User achievements API with permanent historical backfill."""

import re
from datetime import datetime, timedelta, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.user import User, UserNotificationLog, UserPushToken
from app.routers.auth import get_current_user
from app.schemas.user import (
    AccountDeleteRequest,
    AccountDeleteResponse,
    PushTestResponse,
    PushTokenRegisterRequest,
    PushTokenRegisterResponse,
    PushTokenUnregisterRequest,
    ReminderSettingsOut,
    ReminderSettingsUpdate,
    UserPreferencesResponse,
    UserPreferencesUpdate,
)
from app.utils.account_deletion import (
    build_account_deletion_record,
    has_live_conversation_lock,
    normalize_deletion_feedback,
    purge_user_owned_data,
)
from app.utils.apns import is_apns_configured
from app.utils.client_platform import detect_client_platform
from app.utils.push_notifications import dispatch_push_to_user
from app.utils.reminder_plan import (
    cancel_future_user_notifications,
    get_user_reminder_settings,
    normalize_hhmm,
)
from app.utils.achievements import collect_achievements, lock_achievement_user
from app.utils.activity import activity_snapshot, utc_iso
from app.utils.difficulty import (
    CURRENT_SURVEY_VERSION,
    cefr_for_difficulty,
    effective_difficulty_for_date,
    needs_level_survey,
    normalize_difficulty,
    parse_learning_scenarios,
    serialize_learning_scenarios,
)
from app.utils.publication import visible_before

router = APIRouter()


def _preferences_response(user: User) -> UserPreferencesResponse:
    pref = normalize_difficulty(user.difficulty_preference)
    needs = needs_level_survey(user)
    today_biz = visible_before()
    eff_today = effective_difficulty_for_date(user, today_biz)
    eff_date = user.difficulty_effective_date
    pending_date = eff_date if (eff_date is not None and eff_date > today_biz) else None
    return UserPreferencesResponse(
        difficulty_preference=pref,
        cefr_level=cefr_for_difficulty(pref),
        onboarding_completed=not needs,
        needs_onboarding=needs,
        difficulty_effective_date=pending_date,
        effective_difficulty_today=eff_today,
        learning_scenarios=parse_learning_scenarios(user.learning_scenarios),
        survey_completed=not needs,
        survey_version=user.survey_version,
    )


@router.get("/preferences", response_model=UserPreferencesResponse)
def get_preferences(user: User = Depends(get_current_user)):
    return _preferences_response(user)


@router.put("/preferences", response_model=UserPreferencesResponse)
def update_preferences(
    payload: UserPreferencesUpdate,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    now = datetime.now(timezone.utc)
    pref = normalize_difficulty(payload.difficulty_preference)
    is_first_survey_submit = (
        payload.survey_version == CURRENT_SURVEY_VERSION
        and user.survey_version != CURRENT_SURVEY_VERSION
    )
    is_initial = (user.onboarding_completed_at is None) or is_first_survey_submit
    if is_initial:
        user.difficulty_preference = pref
        user.previous_difficulty_preference = None
        user.difficulty_effective_date = None
        user.onboarding_completed_at = user.onboarding_completed_at or now
    else:
        today_biz = visible_before()
        current_active = effective_difficulty_for_date(user, today_biz)
        if pref == current_active:
            user.difficulty_preference = pref
            user.previous_difficulty_preference = None
            user.difficulty_effective_date = None
        else:
            user.previous_difficulty_preference = current_active
            user.difficulty_preference = pref
            user.difficulty_effective_date = today_biz + timedelta(days=1)

    if payload.learning_scenarios is not None:
        user.learning_scenarios = serialize_learning_scenarios(payload.learning_scenarios)
    if user.survey_version != CURRENT_SURVEY_VERSION or payload.survey_version == CURRENT_SURVEY_VERSION:
        user.survey_version = CURRENT_SURVEY_VERSION
        user.survey_completed_at = now
        user.survey_skipped = False

    db.commit()
    db.refresh(user)
    return _preferences_response(user)


@router.post("/onboarding/skip", response_model=UserPreferencesResponse)
def skip_onboarding(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    now = datetime.now(timezone.utc)
    if not user.difficulty_preference:
        user.difficulty_preference = normalize_difficulty(None)
    if user.onboarding_completed_at is None:
        user.onboarding_completed_at = now
    user.survey_version = CURRENT_SURVEY_VERSION
    user.survey_completed_at = now
    user.survey_skipped = True
    db.commit()
    db.refresh(user)
    return _preferences_response(user)


@router.get("/achievements")
def get_achievements(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Keep legacy GET backfill; write paths do not rely on visiting this endpoint."""
    user = lock_achievement_user(user, db)
    now = datetime.now(timezone.utc)
    achievements, _ = collect_achievements(
        user, db, now, activity_snapshot(user.openid, db, now),
    )
    db.commit()
    return {"achievements": achievements}


@router.get("/reminder-settings", response_model=ReminderSettingsOut)
def get_reminder_settings(user: User = Depends(get_current_user)):
    return get_user_reminder_settings(user)


@router.put("/reminder-settings", response_model=ReminderSettingsOut)
def update_reminder_settings(
    payload: ReminderSettingsUpdate,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    try:
        morning_time = normalize_hhmm(payload.reminder_time)
        evening_time = normalize_hhmm(payload.evening_nudge_time)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    user.reminder_enabled = bool(payload.reminder_enabled)
    user.morning_reminder_enabled = bool(payload.morning_reminder_enabled)
    user.reminder_time = morning_time
    user.evening_nudge_enabled = bool(payload.evening_nudge_enabled)
    user.evening_nudge_time = evening_time
    user.ai_practice_reminder_enabled = bool(payload.ai_practice_reminder_enabled)
    if payload.mark_guide_completed or payload.reminder_enabled:
        if getattr(user, "reminder_prompted_at", None) is None:
            user.reminder_prompted_at = datetime.now(timezone.utc)
    if not user.reminder_enabled:
        cancel_future_user_notifications(db, user.openid)
    db.commit()
    db.refresh(user)
    return get_user_reminder_settings(user)


APNS_TOKEN_RE = re.compile(r"^[0-9a-fA-F]{32,256}$")


@router.post("/push-token", response_model=PushTokenRegisterResponse)
def register_push_token(
    payload: PushTokenRegisterRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Register or refresh an iOS APNs device token for the current account."""
    clean_token = payload.token.strip().lower()
    if not APNS_TOKEN_RE.fullmatch(clean_token):
        raise HTTPException(status_code=422, detail="无效的 APNs 设备令牌")

    now_naive = datetime.utcnow()
    existing = db.query(UserPushToken).filter(UserPushToken.token == clean_token).first()
    if existing is not None:
        existing.openid = user.openid
        existing.platform = payload.platform
        existing.apns_env = payload.apns_env
        existing.app_version = payload.app_version
        existing.is_active = True
        existing.last_error = None
        existing.updated_at = now_naive
    else:
        db.add(UserPushToken(
            openid=user.openid,
            platform=payload.platform,
            token=clean_token,
            apns_env=payload.apns_env,
            app_version=payload.app_version,
            is_active=True,
            created_at=now_naive,
            updated_at=now_naive,
        ))

    if payload.permission_state == "granted":
        db.query(User).filter(User.openid == user.openid).update(
            {"reminder_permission": "granted"},
            synchronize_session=False,
        )

    configured = is_apns_configured()
    if configured:
        # Retire stale local-scheduled iOS future rows once remote APNs push takes over.
        (
            db.query(UserNotificationLog)
            .filter(
                UserNotificationLog.openid == user.openid,
                UserNotificationLog.platform == "ios",
                UserNotificationLog.status == "scheduled",
                UserNotificationLog.scheduled_at > now_naive,
            )
            .delete(synchronize_session=False)
        )

    db.commit()
    return PushTokenRegisterResponse(
        status="ok",
        apns_configured=configured,
        remote_push_active=configured,
    )


@router.post("/push-token/unregister")
def unregister_push_token(
    payload: PushTokenUnregisterRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Deactivate a device token when the user logs out of this account."""
    clean_token = payload.token.strip().lower()
    if APNS_TOKEN_RE.fullmatch(clean_token):
        (
            db.query(UserPushToken)
            .filter(
                UserPushToken.openid == user.openid,
                UserPushToken.token == clean_token,
            )
            .update(
                {"is_active": False, "updated_at": datetime.utcnow()},
                synchronize_session=False,
            )
        )
        db.commit()
    return {"status": "ok"}


@router.post("/push-token/test", response_model=PushTestResponse)
def send_test_push(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Trigger an immediate APNs test push to the current user's active iOS device(s)."""
    if not is_apns_configured():
        return PushTestResponse(ok=False, sent_count=0, detail="服务端尚未配置 APNs 推送密钥")

    cfg = get_user_reminder_settings(user)
    res = dispatch_push_to_user(
        db,
        user.openid,
        kind="daily_checkin",
        title="EasySpeak 远程推送测试成功",
        body=f"每日 09:00 主题推送与 {cfg['evening_nudge_time']} 状态提醒将实时下发。",
        route="/settings",
        log_notification=False,
    )
    sent = int(res.get("sent", 0))
    if sent <= 0:
        reason = res.get("last_reason") or res.get("skipped") or "未找到可用的 iOS 设备令牌"
        return PushTestResponse(ok=False, sent_count=0, detail=str(reason))
    return PushTestResponse(ok=True, sent_count=sent, detail=None)


@router.post("/account/delete", response_model=AccountDeleteResponse)
def delete_my_account(
    request: Request,
    payload: Optional[AccountDeleteRequest] = None,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Self-service account deletion with optional feedback snapshot and FK-safe data purge."""
    body = payload or AccountDeleteRequest()
    try:
        reasons, comment = normalize_deletion_feedback(body.reasons, body.comment)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    locked_user = db.query(User).filter(User.openid == user.openid).with_for_update().first()
    if locked_user is None:
        raise HTTPException(status_code=401, detail="User not found")

    if has_live_conversation_lock(db, locked_user.openid):
        raise HTTPException(
            status_code=409,
            detail="当前有进行中的 AI 对话，请先结束对话后再注销账号",
        )

    now_utc = datetime.now(timezone.utc)
    try:
        record = build_account_deletion_record(
            db,
            locked_user,
            reasons=reasons,
            comment=comment,
            delete_platform=detect_client_platform(request),
            now_utc=now_utc,
        )
        db.add(record)
        purge_user_owned_data(db, locked_user)
        db.commit()
    except Exception:
        db.rollback()
        raise

    return AccountDeleteResponse(
        status="ok",
        deleted_at=utc_iso(now_utc) or "",
    )

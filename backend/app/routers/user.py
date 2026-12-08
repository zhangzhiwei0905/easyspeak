"""User achievements API with permanent historical backfill."""

from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.user import User
from app.routers.auth import get_current_user
from app.schemas.user import (
    ReminderSettingsOut,
    ReminderSettingsUpdate,
    UserPreferencesResponse,
    UserPreferencesUpdate,
)
from app.utils.reminder_plan import (
    cancel_future_user_notifications,
    get_user_reminder_settings,
    normalize_hhmm,
)
from app.utils.achievements import collect_achievements, lock_achievement_user
from app.utils.activity import activity_snapshot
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

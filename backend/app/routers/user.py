"""User achievements API with permanent historical backfill."""

from datetime import datetime, timezone

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.user import User
from app.routers.auth import get_current_user
from app.schemas.user import UserPreferencesResponse, UserPreferencesUpdate
from app.utils.achievements import collect_achievements, lock_achievement_user
from app.utils.activity import activity_snapshot
from app.utils.difficulty import cefr_for_difficulty, normalize_difficulty

router = APIRouter()


def _preferences_response(user: User) -> UserPreferencesResponse:
    pref = normalize_difficulty(user.difficulty_preference)
    completed = user.onboarding_completed_at is not None
    return UserPreferencesResponse(
        difficulty_preference=pref,
        cefr_level=cefr_for_difficulty(pref),
        onboarding_completed=completed,
        needs_onboarding=not completed,
    )


@router.get("/preferences", response_model=UserPreferencesResponse)
async def get_preferences(user: User = Depends(get_current_user)):
    return _preferences_response(user)


@router.put("/preferences", response_model=UserPreferencesResponse)
async def update_preferences(
    payload: UserPreferencesUpdate,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    pref = normalize_difficulty(payload.difficulty_preference)
    user.difficulty_preference = pref
    if user.onboarding_completed_at is None:
        user.onboarding_completed_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(user)
    return _preferences_response(user)


@router.post("/onboarding/skip", response_model=UserPreferencesResponse)
async def skip_onboarding(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if not user.difficulty_preference:
        user.difficulty_preference = normalize_difficulty(None)
    if user.onboarding_completed_at is None:
        user.onboarding_completed_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(user)
    return _preferences_response(user)


@router.get("/achievements")
async def get_achievements(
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

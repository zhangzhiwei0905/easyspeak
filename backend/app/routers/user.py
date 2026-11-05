"""User achievements API with permanent historical backfill."""

from datetime import datetime, timezone

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.user import User
from app.routers.auth import get_current_user
from app.utils.achievements import collect_achievements, lock_achievement_user
from app.utils.activity import activity_snapshot

router = APIRouter()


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

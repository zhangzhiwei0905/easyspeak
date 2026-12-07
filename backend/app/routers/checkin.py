"""Read-only learning check-in status for the current user."""
from fastapi import APIRouter, Depends, Response
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.user import User
from app.routers.auth import get_current_user
from app.schemas.checkin import CheckInStatus, ReminderPlanResponse
from app.utils.checkin import checkin_status
from app.utils.reminder_plan import build_reminder_plan

router = APIRouter()


@router.get("/me", response_model=CheckInStatus)
def get_my_checkin(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Current 7-day cycle and today's completion state (no write on GET)."""
    return checkin_status(db, user.openid)


@router.get("/reminder-plan", response_model=ReminderPlanResponse)
def get_reminder_plan(
    response: Response,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Return user's reminder settings, today's check-in state and 7-day safe title previews."""
    response.headers["Cache-Control"] = "no-store"
    return build_reminder_plan(db, user)

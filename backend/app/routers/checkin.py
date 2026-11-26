"""Read-only learning check-in status for the current user."""
from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.user import User
from app.routers.auth import get_current_user
from app.schemas.checkin import CheckInStatus
from app.utils.checkin import checkin_status

router = APIRouter()


@router.get("/me", response_model=CheckInStatus)
async def get_my_checkin(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Current 7-day cycle and today's completion state (no write on GET)."""
    return checkin_status(db, user.openid)

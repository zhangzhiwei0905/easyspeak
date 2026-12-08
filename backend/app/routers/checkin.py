"""Read-only learning check-in status and reminder schedule sync for the current user."""
from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.user import User
from app.routers.auth import get_current_user
from app.schemas.checkin import (
    CheckInStatus,
    ReminderPlanResponse,
    ReminderScheduleSyncRequest,
    ReminderScheduleSyncResponse,
)
from app.utils.checkin import checkin_status
from app.utils.client_platform import detect_client_platform, normalize_platform
from app.utils.reminder_plan import build_reminder_plan, sync_user_notification_schedule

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


@router.post("/reminder-sync", response_model=ReminderScheduleSyncResponse)
def sync_reminder_schedule_endpoint(
    payload: ReminderScheduleSyncRequest,
    request: Request,
    response: Response,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Persist the user's device-scheduled local notification queue for admin visibility."""
    response.headers["Cache-Control"] = "no-store"
    platform = normalize_platform(payload.platform) or detect_client_platform(request)
    count = sync_user_notification_schedule(
        db,
        user,
        permission_state=payload.permission_state,
        platform=platform,
        scheduled=[item.model_dump() for item in payload.scheduled],
        delivered_slot_ids=payload.delivered_slot_ids,
        delivered_items=[item.model_dump() for item in payload.delivered_items],
        preserve_schedule=payload.preserve_schedule,
    )
    db.commit()
    return ReminderScheduleSyncResponse(status="ok", scheduled_count=count)

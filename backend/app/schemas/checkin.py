"""API payloads for learning-completion check-ins."""
from datetime import datetime
from typing import Literal, Optional
from pydantic import BaseModel, Field
from app.schemas.user import ReminderSettingsOut


class CheckInFeedback(BaseModel):
    """Reward receipt attached to the report that completed today's lesson."""
    checked_in: bool = False
    streak_day: int = 0
    reward_seconds: int = 0
    next_reward_seconds: int = 0
    reward_days: int = 7


class CheckInDay(BaseModel):
    day: int
    reward_seconds: int
    checked: bool = False
    today: bool = False


class CheckedInDay(BaseModel):
    date: str
    streak_day: int
    reward_seconds: int


class CheckInStatus(BaseModel):
    today: str
    checked_in: bool
    streak_day: int
    reward_seconds: int
    days: list[CheckInDay] = Field(default_factory=list)
    next_reward_seconds: int
    reward_days: int = 7
    checked_in_days: list[CheckedInDay] = Field(default_factory=list)


class ReminderDayPreview(BaseModel):
    date: str
    theme_zh: Optional[str] = None
    category_zh: Optional[str] = None
    introduction: Optional[str] = None
    is_today: bool = False


class ReminderPlanResponse(BaseModel):
    settings: ReminderSettingsOut
    today: str
    checked_in_today: bool
    streak_day: int
    consecutive_checkin_days: int = 0
    days_since_last_checkin: Optional[int] = None
    practiced_ai_today: bool = False
    apns_enabled: bool = False
    reward_seconds: int
    next_reward_seconds: int
    days: list[ReminderDayPreview] = Field(default_factory=list)


NotificationKindLiteral = Literal[
    "morning_theme",
    "daily_checkin",
    "streak_guard",
    "streak_broken",
    "inactive_nudge",
    "ai_practice",
    "feedback_reply",
]


class SyncedNotificationItem(BaseModel):
    slot_id: Optional[int] = None
    kind: NotificationKindLiteral
    title: str = Field(..., min_length=1, max_length=200)
    body: str = Field(..., min_length=1, max_length=1000)
    scheduled_at: datetime


class DeliveredNotificationItem(BaseModel):
    slot_id: Optional[int] = None
    kind: str = Field(default="daily_checkin", max_length=32)
    title: str = Field(..., min_length=1, max_length=200)
    body: str = Field(..., min_length=1, max_length=1000)
    sent_at: Optional[datetime] = None


class ReminderScheduleSyncRequest(BaseModel):
    permission_state: Literal["granted", "denied", "prompt", "unsupported"] = "granted"
    platform: Optional[Literal["ios", "android", "web"]] = None
    scheduled: list[SyncedNotificationItem] = Field(default_factory=list, max_length=24)
    delivered_slot_ids: list[int] = Field(default_factory=list, max_length=24)
    delivered_items: list[DeliveredNotificationItem] = Field(default_factory=list, max_length=24)
    preserve_schedule: bool = False


class ReminderScheduleSyncResponse(BaseModel):
    status: str = "ok"
    scheduled_count: int = 0

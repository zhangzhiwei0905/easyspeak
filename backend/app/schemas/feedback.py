"""Pydantic schemas for user feedback submission and admin moderation."""
from typing import Literal, Optional

from pydantic import BaseModel, Field

FeedbackStatus = Literal["pending", "accepted", "rejected"]


class FeedbackCreateRequest(BaseModel):
    content: str = Field(..., min_length=1, max_length=2000)


class UserFeedbackItem(BaseModel):
    id: int
    content: str
    status: FeedbackStatus
    reward_seconds: int
    admin_note: Optional[str] = None
    created_at: Optional[str] = None
    reviewed_at: Optional[str] = None


class UserFeedbackListResponse(BaseModel):
    items: list[UserFeedbackItem]
    reward_minutes: int


class AdminFeedbackItem(UserFeedbackItem):
    openid: str
    account_type: str
    account_label: str
    phone: Optional[str] = None


class AdminFeedbackListResponse(BaseModel):
    items: list[AdminFeedbackItem]
    total: int
    pending_count: int
    page: int
    page_size: int
    reward_minutes: int


class AdminFeedbackActionRequest(BaseModel):
    note: Optional[str] = Field(default=None, max_length=240)


class AdminFeedbackAcceptResponse(BaseModel):
    item: AdminFeedbackItem
    added_seconds: int
    balance_seconds: int


class AdminFeedbackRejectResponse(BaseModel):
    item: AdminFeedbackItem

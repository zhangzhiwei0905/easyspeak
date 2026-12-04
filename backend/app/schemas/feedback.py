"""Pydantic schemas for user feedback submission, conversation, and admin moderation."""
from typing import Literal, Optional

from pydantic import BaseModel, Field

FeedbackStatus = Literal["pending", "accepted", "rejected"]
FeedbackSenderRole = Literal["user", "admin"]


class FeedbackImageUploadResponse(BaseModel):
    filename: str
    url: str


class FeedbackMessageOut(BaseModel):
    id: int
    sender_role: FeedbackSenderRole
    content: str
    image_urls: list[str] = Field(default_factory=list)
    created_at: Optional[str] = None


class FeedbackMessageCreateRequest(BaseModel):
    content: str = Field(default="", max_length=2000)
    image_paths: list[str] = Field(default_factory=list)


class FeedbackCreateRequest(BaseModel):
    content: str = Field(default="", max_length=2000)
    image_paths: list[str] = Field(default_factory=list)


class UserFeedbackItem(BaseModel):
    id: int
    content: str
    image_urls: list[str] = Field(default_factory=list)
    status: FeedbackStatus
    reward_seconds: int
    admin_note: Optional[str] = None
    messages: list[FeedbackMessageOut] = Field(default_factory=list)
    user_unread_count: int = 0
    admin_unread_count: int = 0
    last_sender_role: FeedbackSenderRole = "user"
    last_message_at: Optional[str] = None
    created_at: Optional[str] = None
    reviewed_at: Optional[str] = None


class UserFeedbackListResponse(BaseModel):
    items: list[UserFeedbackItem]
    reward_minutes: int
    unread_count: int = 0


class FeedbackUnreadSummary(BaseModel):
    unread_count: int = 0
    unread_threads: int = 0
    latest_feedback_id: Optional[int] = None
    latest_status: Optional[FeedbackStatus] = None
    latest_reward_seconds: int = 0
    latest_preview: Optional[str] = None
    latest_at: Optional[str] = None


class AdminFeedbackItem(UserFeedbackItem):
    openid: str
    account_type: str
    account_label: str
    phone: Optional[str] = None


class AdminFeedbackListResponse(BaseModel):
    items: list[AdminFeedbackItem]
    total: int
    pending_count: int
    unread_admin_count: int = 0
    page: int
    page_size: int
    reward_minutes: int


class AdminFeedbackSummary(BaseModel):
    pending_count: int = 0
    unread_admin_count: int = 0


class AdminFeedbackActionRequest(BaseModel):
    note: Optional[str] = Field(default=None, max_length=1000)
    reward_minutes: Optional[int] = Field(default=None, ge=1, le=120)


class AdminFeedbackAcceptResponse(BaseModel):
    item: AdminFeedbackItem
    added_seconds: int
    balance_seconds: int


class AdminFeedbackRejectResponse(BaseModel):
    item: AdminFeedbackItem

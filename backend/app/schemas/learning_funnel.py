"""Pydantic schemas for learning funnel ingestion and admin analytics."""
from typing import Any, Literal, Optional, Union

from pydantic import BaseModel, Field


FunnelMetadataValue = Union[bool, int, str]


class FunnelEventIn(BaseModel):
    event_id: str = Field(min_length=1, max_length=64)
    event: Literal[
        "onboarding_viewed",
        "onboarding_completed",
        "home_viewed",
        "lesson_started",
        "phase_entered",
        "lesson_backgrounded",
        "lesson_exited",
        "lesson_completed",
        "trial_offered",
        "trial_started",
        "trial_skipped",
        "trial_completed",
        "camp_ad_viewed",
        "camp_ad_clicked",
        "camp_ad_dismissed",
        "camp_landing_viewed",
        "camp_enroll_clicked",
        "camp_redeem_submitted",
        "camp_onboarding_step",
        "camp_day_opened",
        "camp_step_entered",
        "camp_step_completed",
        "camp_lesson_exited",
        "camp_card_shared",
        "camp_phrasebook_viewed",
        "camp_report_viewed",
    ]
    occurred_at_ms: Optional[int] = None
    attempt_key: Optional[str] = Field(default=None, max_length=64)
    content_id: Optional[int] = Field(default=None, ge=0)
    learn_type: Optional[Literal["phrase", "word", "trial"]] = None
    phase: Optional[Literal["exposure", "quiz", "recall", "report"]] = None
    item_index: Optional[int] = Field(default=None, ge=0, le=500)
    item_total: Optional[int] = Field(default=None, ge=0, le=500)
    metadata: dict[str, Any] = Field(default_factory=dict)


class FunnelEventBatchIn(BaseModel):
    events: list[FunnelEventIn] = Field(default_factory=list, max_length=20)


class FunnelEventAccepted(BaseModel):
    accepted: int


class AdminFunnelStep(BaseModel):
    key: str
    label: str
    count: int


class AdminFunnelDropoff(BaseModel):
    learn_type: str
    phase: str
    position: str
    users: int


class AdminFunnelDailyPoint(BaseModel):
    date: str
    home_viewed: int
    lesson_started: int
    lesson_completed: int
    checkins: int


class AdminFunnelSummary(BaseModel):
    days: int
    tracking_since: Optional[str] = None
    cohort_steps: list[AdminFunnelStep] = Field(default_factory=list)
    activity_steps: list[AdminFunnelStep] = Field(default_factory=list)
    dropoffs: list[AdminFunnelDropoff] = Field(default_factory=list)
    daily: list[AdminFunnelDailyPoint] = Field(default_factory=list)


class AdminJourneyStop(BaseModel):
    business_date: str
    learn_type: Optional[str] = None
    phase: Optional[str] = None
    item_index: Optional[int] = None
    item_total: Optional[int] = None
    at: str


class AdminJourneyTimelineItem(BaseModel):
    at: str
    kind: Literal["funnel", "session", "checkin", "review", "exception"]
    event: str
    fields: dict[str, Any] = Field(default_factory=dict)


class AdminJourneyProblem(BaseModel):
    error_code: str
    stage: Optional[str] = None
    reason: str
    count: int
    last_at: str


class AdminUserLearningJourney(BaseModel):
    user_id: str
    registered_at: Optional[str] = None
    onboarding_completed_at: Optional[str] = None
    difficulty: Optional[str] = None
    first_lesson_at: Optional[str] = None
    lessons_completed: int = 0
    checkins: int = 0
    review_sessions: int = 0
    reviewed_items: int = 0
    last_active_at: Optional[str] = None
    last_stop: Optional[AdminJourneyStop] = None
    timeline: list[AdminJourneyTimelineItem] = Field(default_factory=list)
    problems: list[AdminJourneyProblem] = Field(default_factory=list)

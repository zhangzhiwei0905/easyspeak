"""Pydantic schemas for user auth and progress."""
from app.schemas.memory_activity import MemoryActivityContext, MemorySubmission
from pydantic import BaseModel, Field
from typing import Any, Literal, Optional
from datetime import date, datetime
from app.schemas.achievement import AchievementFeedback


class WxLoginRequest(BaseModel):
    code: str


class WebLoginRequest(BaseModel):
    access_code: str


class WxLoginResponse(BaseModel):
    token: str
    openid: str
    is_new_user: bool


class SmsSendRequest(BaseModel):
    phone: str


class SmsSendResponse(BaseModel):
    ok: bool
    registered: bool = False
    dev_code: Optional[str] = None  # 仅开发回退模式返回，生产绝不会


class SmsLoginRequest(BaseModel):
    phone: str
    code: str


class SmsLoginResponse(BaseModel):
    token: str
    openid: str
    phone: str
    is_new_user: bool
    needs_onboarding: bool = False
    difficulty_preference: Optional[str] = None


class EmailSendRequest(BaseModel):
    email: str


class EmailSendResponse(BaseModel):
    ok: bool
    registered: bool = False
    dev_code: Optional[str] = None


class EmailLoginRequest(BaseModel):
    email: str
    code: str


class EmailLoginResponse(BaseModel):
    token: str
    openid: str
    email: str
    is_new_user: bool
    needs_onboarding: bool = False
    difficulty_preference: Optional[str] = None


class UserPreferencesUpdate(BaseModel):
    difficulty_preference: Literal["beginner", "intermediate", "advanced"]
    learning_scenarios: Optional[list[str]] = None
    survey_version: Optional[str] = Field(default=None, max_length=16)


class UserPreferencesResponse(BaseModel):
    difficulty_preference: str
    cefr_level: str
    onboarding_completed: bool
    needs_onboarding: bool
    difficulty_effective_date: Optional[date] = None
    effective_difficulty_today: Optional[str] = None
    learning_scenarios: list[str] = Field(default_factory=list)
    survey_completed: bool = False
    survey_version: Optional[str] = None


class ReminderSettingsOut(BaseModel):
    reminder_enabled: bool = False
    morning_reminder_enabled: bool = True
    reminder_time: str = "09:00"
    evening_nudge_enabled: bool = True
    evening_nudge_time: str = "20:30"
    ai_practice_reminder_enabled: bool = True
    guide_completed: bool = False


class ReminderSettingsUpdate(BaseModel):
    reminder_enabled: bool
    morning_reminder_enabled: bool = True
    reminder_time: str = Field(default="09:00", max_length=5)
    evening_nudge_enabled: bool = True
    evening_nudge_time: str = Field(default="20:30", max_length=5)
    ai_practice_reminder_enabled: bool = True
    mark_guide_completed: bool = False


class TodayActivity(BaseModel):
    learn_sessions: int = 0
    review_items: int = 0
    quiz_answers: int = 0
    camp_activities: int = 0
    speaking_attempts: int = 0
    conversation_sessions: int = 0
    checkins: int = 0


class MemoryCounts(BaseModel):
    total: int = 0
    unlearned: int = 0
    consolidating: int = 0
    mastered: int = 0
    mastered_words: int = 0
    mastered_phrases: int = 0
    due: int = 0
    overdue: int = 0
    pending_error: int = 0
    legacy_pending: int = 0
    correction_today: int = 0
    checked_today: int = 0
    passed_today: int = 0
    review_excluded: int = 0


class MemoryQueueResponse(BaseModel):
    projection_version: int = 1
    policy_mode: str
    counts: MemoryCounts
    items: list[dict] = Field(default_factory=list)
    total: int = 0
    offset: int = 0
    limit: int = 50


class ProgressSummary(BaseModel):
    memory: Optional[MemoryCounts] = None
    study_streak: int = 0
    total_study_days: int = 0
    total_phrases: int = 0
    total_words: int = 0
    mastered_phrases: int = 0
    mastered_words: int = 0
    total_quiz: int = 0
    avg_accuracy: float = 0.0
    active_streak_days: int = 0
    last_active_date: Optional[date] = None
    today_activity: TodayActivity = Field(default_factory=TodayActivity)
    streak_sources: list[str] = Field(default_factory=list)


class CalendarDay(BaseModel):
    date: date
    studied: bool
    phrase_count: int = 0
    word_count: int = 0


class CalendarDayDetail(BaseModel):
    date: str
    has_content: bool = False
    learned: bool = False
    reviewed: int = 0
    reviewed_count: int = 0
    avg_mastery: float = 0.0
    review_phrase_count: int = 0
    review_word_count: int = 0
    forgot_count: int = 0
    fuzzy_count: int = 0
    remembered_count: int = 0
    solid_count: int = 0
    first_pass_rate: Optional[float] = None
    theme_zh: Optional[str] = None
    phrase_count: int = 0
    word_count: int = 0


class ReviewMemorySummary(BaseModel):
    forgetting_count: int = 0
    consolidating_count: int = 0
    mastered_count: int = 0
    new_count: int = 0


class ReviewScheduleCount(BaseModel):
    interval_days: int
    count: int = 0


class ReviewOverviewResponse(BaseModel):
    policy_mode: str = "disabled"
    memory: Optional[MemoryCounts] = None
    review_schedule: list[ReviewScheduleCount] = Field(default_factory=list)
    projection_version: int = 1
    due_count: int = 0
    recommended_batch_size: int = 20
    daily_target: int = 20
    excluded_count: int = 0
    today_review_count: int = 0
    calendar_dates: list[CalendarDayDetail] = []
    memory_summary: ReviewMemorySummary = ReviewMemorySummary()


class MasteryUpdate(BaseModel):
    memory: Optional[MemorySubmission] = None
    item_type: str  # 'phrase' or 'word'
    item_id: int
    mastery: int  # 0-5
    mastered_30d: bool = False
    question_type: Optional[str] = Field(default=None, max_length=64)


class ReviewCompleteResponse(BaseModel):
    memory_results: list[dict] = Field(default_factory=list)
    capability_refresh: bool = False
    updated: int = 0
    next_review_at: Optional[datetime] = None
    study_streak: int = 0
    achievement_feedback: AchievementFeedback = Field(default_factory=AchievementFeedback)


class ReviewItem(BaseModel):
    memory: Optional[dict] = None
    id: int
    item_type: str  # 'phrase' or 'word'
    text: str
    phonetic: Optional[str] = None
    meaning: Optional[str] = None
    explanation: Optional[str] = None
    examples: list[str] = []
    source: Optional[str] = None
    part_of_speech: Optional[str] = None
    next_review_at: Optional[datetime] = None
    review_quizzes: list[dict[str, Any]] = []
    stage2_quiz: Optional[dict[str, Any]] = None
    stage3_quiz: Optional[dict[str, Any]] = None
    final_quiz: Optional[dict[str, Any]] = None


class ReviewDueResponse(BaseModel):
    queue_filter: str = "due"
    projection_version: int = 1
    policy_mode: str = "disabled"
    memory_activity: Optional[MemoryActivityContext] = None
    items: list[ReviewItem] = []
    total: int = 0


class ExcludedReviewItem(BaseModel):
    item_type: Literal["word", "phrase"]
    item_id: int
    text: str
    meaning: Optional[str] = None


class ExcludedReviewListResponse(BaseModel):
    items: list[ExcludedReviewItem] = Field(default_factory=list)
    total: int = 0


class RestoreReviewRequest(BaseModel):
    item_type: Literal["word", "phrase"]
    item_id: int = Field(gt=0)


class PushTokenRegisterRequest(BaseModel):
    platform: Literal["ios"] = "ios"
    token: str = Field(..., min_length=32, max_length=256)
    apns_env: Literal["production", "sandbox"] = "production"
    app_version: Optional[str] = Field(default=None, max_length=32)
    permission_state: Optional[Literal["granted", "denied", "prompt"]] = "granted"


class PushTokenRegisterResponse(BaseModel):
    status: str = "ok"
    apns_configured: bool = False
    remote_push_active: bool = False


class PushTokenUnregisterRequest(BaseModel):
    token: str = Field(..., min_length=32, max_length=256)


class PushTestResponse(BaseModel):
    ok: bool
    sent_count: int = 0
    detail: Optional[str] = None


class AccountDeleteRequest(BaseModel):
    reasons: list[str] = Field(default_factory=list, max_length=12)
    comment: Optional[str] = Field(default=None, max_length=500)


class AccountDeleteResponse(BaseModel):
    status: str = "ok"
    deleted_at: str

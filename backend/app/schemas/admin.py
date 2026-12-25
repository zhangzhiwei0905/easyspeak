"""Admin API schemas：AI 配置、内容编辑、干扰项管理。"""
from datetime import date as date_type
from typing import Literal, Optional

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.daily import PhraseExample

AIProtocol = Literal["openai_compatible", "openai_responses", "anthropic", "gemini"]


class PromptModelBindingIn(BaseModel):
    provider_id: str = ""
    model: str = ""


class PromptModelBindingOut(BaseModel):
    provider_id: str
    provider_name: str = ""
    protocol: str = "openai_compatible"
    model: str = ""


class SceneModelBindingIn(BaseModel):
    provider_id: str = ""
    model: str = ""
    thinking_enabled: Optional[bool] = None


class SceneModelBindingOut(BaseModel):
    provider_id: str
    provider_name: str = ""
    protocol: str = "openai_compatible"
    model: str = ""
    thinking_enabled: Optional[bool] = None


class SceneRouteOut(BaseModel):
    scene_key: str
    label: str
    group: str = "efficiency"
    recommended_fast: bool = True
    description: str = ""
    binding: Optional[SceneModelBindingOut] = None


class PromptOut(BaseModel):
    model_config = ConfigDict(protected_namespaces=())

    key: str
    value: str
    default: str
    is_default: bool
    model_binding: Optional[PromptModelBindingOut] = None


class AIProviderCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=80)
    protocol: AIProtocol = "openai_compatible"
    base_url: str = Field(..., min_length=1, max_length=500)
    api_key: str = ""
    models: list[str] = Field(default_factory=list)
    default_model: str = Field("", max_length=120)
    temperature: float = Field(0.8, ge=0.0, le=2.0)
    thinking_enabled: bool = True
    enabled: bool = True
    is_default: bool = False


class AIProviderUpdate(BaseModel):
    name: Optional[str] = Field(None, min_length=1, max_length=80)
    protocol: Optional[AIProtocol] = None
    base_url: Optional[str] = Field(None, min_length=1, max_length=500)
    api_key: Optional[str] = None
    models: Optional[list[str]] = None
    default_model: Optional[str] = Field(None, max_length=120)
    temperature: Optional[float] = Field(None, ge=0.0, le=2.0)
    thinking_enabled: Optional[bool] = None
    enabled: Optional[bool] = None
    is_default: Optional[bool] = None


class AIProviderOut(BaseModel):
    id: str
    name: str
    protocol: str
    base_url: str
    models: list[str] = Field(default_factory=list)
    default_model: str = ""
    temperature: float = 0.8
    thinking_enabled: bool = True
    enabled: bool = True
    is_default: bool = False
    api_key_set: bool = False
    api_key_preview: str = ""
    created_at: Optional[str] = None
    updated_at: Optional[str] = None


class AIProviderTestRequest(BaseModel):
    provider_id: Optional[str] = None
    protocol: Optional[AIProtocol] = None
    base_url: Optional[str] = None
    api_key: Optional[str] = None
    model: Optional[str] = None
    temperature: Optional[float] = Field(None, ge=0.0, le=2.0)
    thinking_enabled: Optional[bool] = None


class AIProviderModelsRequest(BaseModel):
    provider_id: Optional[str] = None
    protocol: Optional[AIProtocol] = None
    base_url: Optional[str] = None
    api_key: Optional[str] = None


class AIProviderModelsResult(BaseModel):
    ok: bool
    protocol: str = "openai_compatible"
    models: list[str] = Field(default_factory=list)
    error: str = ""


class AIImageConfigOut(BaseModel):
    base_url: str
    model: str
    size: str
    api_key_set: bool
    api_key_preview: str
    enabled: bool
    sources: dict[str, str]
    provider_id: Optional[str] = None
    provider_name: str = ""
    protocol: str = "openai_compatible"


class AIConfigOut(BaseModel):
    base_url: str
    model: str
    temperature: float
    api_key_set: bool
    api_key_preview: str
    sources: dict[str, str]
    prompts: list[PromptOut]
    image: AIImageConfigOut
    providers: list[AIProviderOut] = Field(default_factory=list)
    scene_routes: list[SceneRouteOut] = Field(default_factory=list)
    default_provider_id: Optional[str] = None
    default_provider_name: str = ""


class AIConfigUpdate(BaseModel):
    text_provider_id: Optional[str] = None
    text_model: Optional[str] = None
    base_url: Optional[str] = None
    api_key: Optional[str] = None  # 传空串 = 清除 DB 覆盖、回退 env
    model: Optional[str] = None
    temperature: Optional[float] = Field(None, ge=0.0, le=2.0)
    prompts: Optional[dict[str, str]] = None  # key → 模板；空串 = 恢复默认
    prompt_models: Optional[dict[str, Optional[PromptModelBindingIn]]] = None
    scene_models: Optional[dict[str, Optional[SceneModelBindingIn]]] = None
    # 图像生成（OpenAI 兼容 images/generations）；支持直接选供应商或回退继承文本模型
    image_provider_id: Optional[str] = None
    image_base_url: Optional[str] = None
    image_api_key: Optional[str] = None
    image_model: Optional[str] = None
    image_size: Optional[str] = None
    image_enabled: Optional[bool] = None  # 付费开关，显式 true/false


class AITestRequest(BaseModel):
    base_url: Optional[str] = None
    api_key: Optional[str] = None  # None = 用已保存的；传明文则只测试不保存
    model: Optional[str] = None
    protocol: Optional[AIProtocol] = None
    provider_id: Optional[str] = None


class AIImageTestRequest(BaseModel):
    provider_id: Optional[str] = None
    base_url: Optional[str] = None
    api_key: Optional[str] = None
    model: Optional[str] = None
    size: Optional[str] = None


class AITestResult(BaseModel):
    ok: bool
    latency_ms: int
    model: str
    protocol: str = "openai_compatible"
    reply: str = ""
    error: str = ""


class GenerateDayResult(BaseModel):
    status: str
    date: date_type
    difficulty: str = "intermediate"
    cefr_level: str = "B1-B2"
    model: str
    content_id: int
    phrases: int
    words: int


class DayMetaUpdate(BaseModel):
    theme_zh: Optional[str] = None
    theme_en: Optional[str] = None
    introduction: Optional[str] = None
    practice_tips: Optional[str] = None
    status: Optional[str] = None
    cefr_level: Optional[str] = None


class PhraseUpdate(BaseModel):
    phrase: str = Field(min_length=1, max_length=200)
    meaning: Optional[str] = None
    explanation: str = Field(min_length=1)
    examples: list[PhraseExample] = []
    source: Optional[str] = None


class PhraseCreate(PhraseUpdate):
    pass


class WordUpdate(BaseModel):
    word: str = Field(min_length=1, max_length=100)
    phonetic: Optional[str] = None
    part_of_speech: Optional[str] = None
    meaning: Optional[str] = None
    example: Optional[str] = None
    example_cn: Optional[str] = None
    usage_note: Optional[str] = None
    context_meanings: list[dict] = Field(default_factory=list)


class WordCreate(WordUpdate):
    pass


class DistractorUpdate(BaseModel):
    distractors: list[str] = Field(min_length=1)


class AutofillUpdate(BaseModel):
    enabled: bool


class DayApplyRequest(BaseModel):
    """替换预览的落地结果：保留的旧条目 id + 采纳的新条目全量字段。"""
    keep_phrase_ids: list[int] = []
    new_phrases: list[PhraseCreate] = []
    keep_word_ids: list[int] = []
    new_words: list[WordCreate] = []
    # 主题信息（不传 = 保持现状）
    theme_zh: Optional[str] = None
    theme_en: Optional[str] = None
    introduction: Optional[str] = None
    practice_tips: Optional[str] = None


class AdminUserReminderPrefs(BaseModel):
    """用户通知提醒偏好快照（管理端「用户管理」）。"""
    reminder_enabled: bool = False
    morning_reminder_enabled: bool = True
    evening_nudge_enabled: bool = True
    evening_nudge_time: str = "20:30"
    ai_practice_reminder_enabled: bool = True
    permission_state: Optional[str] = None


class AdminUserNotificationItem(BaseModel):
    """用户最近已收到的通知快照（仅在用户开启通知时返回）。"""
    kind: str
    title: str
    body: str
    sent_at: str
    platform: Optional[str] = None


class AdminUserClientVersion(BaseModel):
    """用户最近访问客户端的底座版本与 OTA 热更新版本信息。"""
    last_platform: Optional[str] = None
    native_platform: Optional[str] = None
    native_version: Optional[str] = None
    native_build: Optional[int] = None
    native_latest: Optional[bool] = None
    target_native_version: Optional[str] = None
    target_native_build: Optional[int] = None
    ota_version: Optional[str] = None
    ota_latest: Optional[bool] = None
    target_ota_version: Optional[str] = None
    web_version: Optional[str] = None
    updated_at: Optional[str] = None


class AdminUserOut(BaseModel):
    """注册用户 + 使用情况聚合（管理端「用户记录」）。"""
    user_id: str
    openid: str
    phone: Optional[str] = None
    email: Optional[str] = None
    account_type: str
    account_label: str
    difficulty_preference: Optional[str] = None
    balance_seconds: int = 0
    conversation_seconds: int = 0
    conversation_sessions: int = 0
    register_platform: Optional[str] = None
    last_study_platform: Optional[str] = None
    study_platforms: list[str] = Field(default_factory=list)
    nickname: str = ""
    created_at: Optional[str] = None
    study_streak: int = 0
    total_study_days: int = 0
    last_study_date: Optional[str] = None
    last_active_date: Optional[str] = None
    last_active_at: Optional[str] = None
    learned_items: int = 0
    avg_mastery: Optional[float] = None
    learn_sessions: int = 0
    learn_seconds: int = 0
    last_learn_at: Optional[str] = None
    quiz_answers: int = 0
    last_quiz_at: Optional[str] = None
    review_count: int = 0
    achievements: int = 0
    is_new: bool = False
    quota_initialized: bool = False
    learning_scenarios: list[str] = Field(default_factory=list)
    survey_completed: bool = False
    survey_skipped: bool = False
    checked_in_today: bool = False
    checkin_days: int = 0
    active_streak_days: int = 0
    active_today: bool = False
    active_7d: bool = False
    registered_today: bool = False
    reminder_settings: AdminUserReminderPrefs = Field(default_factory=AdminUserReminderPrefs)
    recent_notifications: list[AdminUserNotificationItem] = Field(default_factory=list)
    client_version: Optional[AdminUserClientVersion] = None


class AdminDailyMetricPoint(BaseModel):
    date: str
    new_users: int = 0
    checkins: int = 0
    active_users: int = 0


class AdminUsersDashboard(BaseModel):
    as_of_date: str
    checkin_date: str
    total_users: int = 0
    new_today: int = 0
    new_yesterday: int = 0
    new_7d: int = 0
    new_30d: int = 0
    checked_in_today: int = 0
    checked_in_yesterday: int = 0
    checked_in_7d_users: int = 0
    total_checkin_users: int = 0
    active_today: int = 0
    active_yesterday: int = 0
    active_7d: int = 0
    streak_2_plus_users: int = 0
    streak_3_plus_users: int = 0
    streak_7_plus_users: int = 0
    max_active_streak: int = 0
    register_platform_counts: dict[str, int] = Field(
        default_factory=lambda: {"ios": 0, "android": 0, "web": 0, "unknown": 0}
    )
    study_platform_counts: dict[str, int] = Field(
        default_factory=lambda: {"ios": 0, "android": 0, "web": 0}
    )
    total_conversation_seconds: int = 0
    conversation_users: int = 0
    reminder_enabled_users: int = 0
    app_version: Optional[str] = None
    latest_ota_version: Optional[str] = None
    latest_ios_native: Optional[str] = None
    latest_android_native: Optional[str] = None
    outdated_native_users: int = 0
    outdated_ota_users: int = 0
    daily_trend: list[AdminDailyMetricPoint] = Field(default_factory=list)


class AdminSurveySummary(BaseModel):
    total_users: int = 0
    completed_count: int = 0
    skipped_count: int = 0
    pending_count: int = 0
    difficulty_counts: dict[str, int] = Field(
        default_factory=lambda: {"beginner": 0, "intermediate": 0, "advanced": 0}
    )
    scenario_counts: dict[str, int] = Field(
        default_factory=lambda: {"daily": 0, "work": 0, "drama": 0, "study": 0, "habit": 0}
    )


class AdminRetentionCohortRow(BaseModel):
    """按注册日统计的 D1/D3/D7 活跃留存队列。"""
    date: str
    size: int = 0
    d1_count: Optional[int] = None
    d1_rate: Optional[int] = None
    d3_count: Optional[int] = None
    d3_rate: Optional[int] = None
    d7_count: Optional[int] = None
    d7_rate: Optional[int] = None


class AdminActivityBreakdown(BaseModel):
    active_today: int = 0
    active_7d_only: int = 0
    dormant: int = 0


class AdminStreakBreakdown(BaseModel):
    zero: int = 0
    one: int = 0
    two_to_six: int = 0
    seven_plus: int = 0


class AdminVersionHealth(BaseModel):
    latest: int = 0
    outdated_native: int = 0
    outdated_ota: int = 0
    pending_report: int = 0


class AdminQuotaBuckets(BaseModel):
    uninitialized: int = 0
    zero: int = 0
    low: int = 0
    mid: int = 0
    high: int = 0


class AdminDeletionReasonCount(BaseModel):
    key: str
    label: str
    count: int = 0
    share: int = 0


class AdminDailyDeletionPoint(BaseModel):
    date: str
    deleted_count: int = 0


class AdminAccountDeletionSummary(BaseModel):
    total_deleted: int = 0
    deleted_today: int = 0
    deleted_7d: int = 0
    deleted_30d: int = 0
    with_feedback_count: int = 0
    feedback_rate: int = 0
    same_day_count: int = 0
    avg_lifetime_days: float = 0.0
    re_registered_count: int = 0
    no_reason_count: int = 0
    reason_counts: list[AdminDeletionReasonCount] = Field(default_factory=list)
    lifetime_buckets: dict[str, int] = Field(
        default_factory=lambda: {"same_day": 0, "d1_7": 0, "d8_30": 0, "d30_plus": 0}
    )
    platform_counts: dict[str, int] = Field(
        default_factory=lambda: {"ios": 0, "android": 0, "web": 0, "wechat": 0, "unknown": 0}
    )
    daily_trend: list[AdminDailyDeletionPoint] = Field(default_factory=list)


class AdminAccountDeletionItem(BaseModel):
    id: int
    account_type: str
    account_label: str
    reasons: list[str] = Field(default_factory=list)
    reason_labels: list[str] = Field(default_factory=list)
    comment: Optional[str] = None
    has_feedback: bool = False
    register_platform: Optional[str] = None
    delete_platform: Optional[str] = None
    last_study_platform: Optional[str] = None
    difficulty_preference: Optional[str] = None
    client_native_version: Optional[str] = None
    client_ota_version: Optional[str] = None
    user_created_at: Optional[str] = None
    last_active_at: Optional[str] = None
    lifetime_days: int = 0
    total_study_days: int = 0
    active_streak_days: int = 0
    checkin_days: int = 0
    learned_items: int = 0
    learn_sessions: int = 0
    learn_seconds: int = 0
    quiz_answers: int = 0
    review_count: int = 0
    speaking_attempts: int = 0
    conversation_sessions: int = 0
    conversation_seconds: int = 0
    remaining_quota_seconds: int = 0
    camp_enrolled: bool = False
    re_registered: bool = False
    deleted_at: Optional[str] = None


class AdminAccountDeletionListResponse(BaseModel):
    total: int
    filtered_total: int
    page: int = 1
    page_size: int = 20
    pages: int = 1
    summary: AdminAccountDeletionSummary
    items: list[AdminAccountDeletionItem] = Field(default_factory=list)


class AdminUsersAnalyticsResponse(BaseModel):
    """管理端用户运营分析聚合响应（支持 7 / 14 / 30 天）。"""
    days: int = 14
    total: int = 0
    new_count: int = 0
    today_count: int = 0
    last_seen_at: Optional[str] = None
    dashboard: AdminUsersDashboard
    survey_summary: AdminSurveySummary
    retention_cohorts: list[AdminRetentionCohortRow] = Field(default_factory=list)
    activity_breakdown: AdminActivityBreakdown = Field(default_factory=AdminActivityBreakdown)
    streak_breakdown: AdminStreakBreakdown = Field(default_factory=AdminStreakBreakdown)
    version_health: AdminVersionHealth = Field(default_factory=AdminVersionHealth)
    quota_buckets: AdminQuotaBuckets = Field(default_factory=AdminQuotaBuckets)
    deletion_summary: Optional[AdminAccountDeletionSummary] = None


class AdminUserList(BaseModel):
    total: int
    filtered_total: Optional[int] = None
    page: int = 1
    page_size: int = 20
    pages: int = 1
    new_count: int = 0
    today_count: int = 0
    last_seen_at: Optional[str] = None
    survey_summary: Optional[AdminSurveySummary] = None
    dashboard: Optional[AdminUsersDashboard] = None
    items: list[AdminUserOut] = []


class AdminUsersNewSummary(BaseModel):
    total: int
    new_count: int
    today_count: int
    last_seen_at: Optional[str] = None


class AdminQuotaAdjustRequest(BaseModel):
    """管理员直接调整用户 AI 对话额度（秒级权威单位）。"""
    mode: Literal["delta", "set"] = "delta"
    seconds: int = Field(..., ge=-600_000, le=600_000)
    note: Optional[str] = Field(default=None, max_length=200)


class AdminQuotaAdjustResponse(BaseModel):
    user_id: str
    previous_balance_seconds: int
    delta_seconds: int
    balance_seconds: int
    gifted_seconds: int
    transaction_id: int


class AuditDimensionScores(BaseModel):
    topic_relevance: int = Field(..., ge=0, le=100)
    difficulty_fit: int = Field(..., ge=0, le=100)
    authenticity: int = Field(..., ge=0, le=100)
    quiz_readiness: int = Field(..., ge=0, le=100)
    accuracy: int = Field(..., ge=0, le=100)


class AuditPhraseReviewItem(BaseModel):
    index: int = Field(..., ge=0)
    original_text: str = ""
    action: Literal["keep", "replace"]
    score: int = Field(..., ge=0, le=100)
    estimated_cefr: str = Field("", max_length=24)
    issues: list[str] = Field(default_factory=list)
    comment: str = Field("", max_length=500)
    replace_reason: str = Field("", max_length=500)
    replacement: Optional[PhraseCreate] = None


class AuditWordReviewItem(BaseModel):
    index: int = Field(..., ge=0)
    original_text: str = ""
    action: Literal["keep", "replace"]
    score: int = Field(..., ge=0, le=100)
    estimated_cefr: str = Field("", max_length=24)
    issues: list[str] = Field(default_factory=list)
    comment: str = Field("", max_length=500)
    replace_reason: str = Field("", max_length=500)
    replacement: Optional[WordCreate] = None


class AuditMetaUpdates(BaseModel):
    introduction: Optional[str] = None
    practice_tips: Optional[str] = None


class RevisionAuditSubmitRequest(BaseModel):
    auditor_model: str = Field(..., min_length=1, max_length=120)
    expected_payload_hash: str = Field(..., min_length=8, max_length=64)
    verdict: Literal["pass", "revised", "flag"]
    overall_score: int = Field(..., ge=0, le=100)
    post_revision_score: Optional[int] = Field(None, ge=0, le=100)
    dimension_scores: AuditDimensionScores
    summary: str = Field(..., min_length=1, max_length=2000)
    cross_tier_note: str = Field("", max_length=1000)
    phrase_reviews: list[AuditPhraseReviewItem] = Field(default_factory=list)
    word_reviews: list[AuditWordReviewItem] = Field(default_factory=list)
    meta_updates: Optional[AuditMetaUpdates] = None
    run_id: Optional[str] = Field(None, max_length=64)


class DayAIAuditRequest(BaseModel):
    provider_id: Optional[str] = None
    model: Optional[str] = None
    thinking_enabled: Optional[bool] = None
    difficulties: Optional[list[Literal["beginner", "intermediate", "advanced"]]] = None

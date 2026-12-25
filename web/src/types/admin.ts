/** 后台管理页数据类型（对应 backend/app/schemas/admin.py） */

import type { DifficultyTier, NativeReleaseInfo, OtaBundleInfo } from './api'

export interface InventoryDay {
  date: string
  difficulty?: DifficultyTier
  cefr_level?: string
  has_content: boolean
  has_draft?: boolean
  content_id?: number
  theme_zh?: string
  theme_en?: string
  category?: string
  category_zh?: string
  status?: string
  phrases_count?: number
  words_count?: number
}

export interface InventoryResponse {
  from: string
  to: string
  days: number
  available_count: number
  pending_review_count?: number
  missing_count: number
  missing_dates: string[]
  items: InventoryDay[]
}

export interface AdminLibraryResponse {
  items: {
    id: number
    date: string
    difficulty?: DifficultyTier
    cefr_level?: string
    theme_zh: string
    theme_en: string
    category: string
    category_zh: string
    state: 'public' | 'hidden'
    publication_state: PublicationState
    release_at: string
    reviewed_at: string | null
    phrase_count: number
    word_count: number
  }[]
  total: number
  page: number
  size: number
  pages: number
}

export interface AdminLibraryTierPreviewPhrase {
  phrase: string
  meaning: string
}

export interface AdminLibraryTierPreviewWord {
  word: string
  part_of_speech: string
  meaning: string
}

export interface AdminLibraryDayTier {
  id: number
  difficulty: DifficultyTier
  cefr_level: string
  theme_zh: string
  theme_en: string
  introduction: string
  state: 'public' | 'hidden'
  publication_state: PublicationState
  release_at: string
  reviewed_at: string | null
  phrase_count: number
  word_count: number
  matched: boolean
  phrases_preview: AdminLibraryTierPreviewPhrase[]
  words_preview: AdminLibraryTierPreviewWord[]
}

export interface AdminLibraryDay {
  date: string
  theme_zh: string
  theme_en: string
  category: string
  category_zh: string
  introduction: string
  image_url: string | null
  effective_image_url: string | null
  tier_count: number
  total_phrases: number
  total_words: number
  tiers: AdminLibraryDayTier[]
}

export interface AdminLibraryDaysResponse {
  items: AdminLibraryDay[]
  total: number
  total_items: number
  page: number
  size: number
  pages: number
}

export interface GenerationIssueResponse {
  items: Omit<GenJob, 'summary' | 'result'>[]
  total: number
  page: number
  pages: number
  size: number
  failed_count: number
  running_count: number
  active_provider_name?: string
  active_model?: string
  active_models?: Record<string, { provider_name: string; model: string }>
}

/* ===== 口语题库审核 ===== */

export type SpeakingQuestionStatus =
  | 'legacy'
  | 'pending'
  | 'published'
  | 'rejected'
  | 'disabled'

export type SpeakingDifficulty = 'basic' | 'intermediate' | 'advanced'
export type SpeakingRegister = 'casual' | 'neutral' | 'polite' | 'formal'

export interface AdminSpeakingCategory {
  id: number | null
  key: string
  title: string
  description: string
  version: number
  enabled: boolean
  pending_count: number
  published_count: number
  rejected_count: number
  disabled_count: number
  legacy_count: number
  required_count: number
  ready: boolean
}

export interface AdminSpeakingQuestion {
  id: number
  category: {
    id: number
    key: string
    title: string
  }
  sequence: number
  chinese_text: string
  communicative_intent: string
  reference_answers: string[]
  key_language: string[]
  difficulty: SpeakingDifficulty
  subscene_tags: string[]
  register: SpeakingRegister
  status: SpeakingQuestionStatus
  source: 'legacy' | 'ai'
  source_job_id: string | null
  version: number
  rejection_reason: string | null
  reviewed_at: string | null
  published_at: string | null
  created_at: string | null
  updated_at: string | null
}

export interface AdminSpeakingQuestionList {
  items: AdminSpeakingQuestion[]
  total: number
  page: number
  pages: number
  size: number
}

export interface SpeakingGenerationJob {
  id: string
  category_id: number
  category_key: string
  focus: string | null
  requested_count: number
  status: 'running' | 'done' | 'failed'
  model: string | null
  progress: number
  started_at: string
  finished_at: string | null
  duration_ms: number | null
  result: {
    candidate_count: number
    prompt_ids: number[]
  } | null
  error: string | null
  retry_of: string | null
}

export interface AdminExample {
  en: string
  cn: string
}

export interface AdminPhrase {
  id: number
  content_id: number
  phrase: string
  meaning: string | null
  explanation: string
  examples: AdminExample[]
  source: string | null
  sort_order: number
}

export interface AdminContextMeaning {
  context: string
  meaning: string
  example?: string | null
}

export interface AdminWord {
  id: number
  content_id: number
  word: string
  phonetic: string | null
  part_of_speech: string | null
  meaning: string | null
  example: string | null
  example_cn: string | null
  usage_note: string | null
  context_meanings: AdminContextMeaning[]
  sort_order: number
}

export interface AdminDay {
  id: number
  date: string
  difficulty?: DifficultyTier
  cefr_level?: string
  available_difficulties?: DifficultyTier[]
  theme_zh: string
  theme_en: string
  category: string
  category_zh: string
  introduction: string | null
  practice_tips: string | null
  status: string
  publication_state?: PublicationState
  release_at?: string
  reviewed_at?: string | null
  image_url?: string | null
  effective_image_url?: string | null
  phrases: AdminPhrase[]
  words: AdminWord[]
}

export interface CoverCategory {
  key: string
  label: string
  ready: boolean | null
  status: 'ready' | 'missing' | 'loading'
  source: 'local' | 'oss' | null
  url: string | null
}

export interface CoverDay {
  date: string
  difficulty?: DifficultyTier
  cefr_level?: string
  theme_zh: string
  theme_en: string
  category: string
  category_zh: string
  publication_state: PublicationState | null
  has_cover: boolean
  image_url: string | null
  effective_url: string | null
}

export interface CoversResponse {
  categories: CoverCategory[]
  days: CoverDay[]
}

export type PublicationState = 'pending' | 'approved' | 'published' | 'rejected' | 'hidden'

export type AIProtocol = 'openai_compatible' | 'openai_responses' | 'anthropic' | 'gemini'

export interface PromptModelBinding {
  provider_id: string
  provider_name: string
  protocol: AIProtocol | string
  model: string
}

export interface SceneModelBinding {
  provider_id: string
  provider_name: string
  protocol: AIProtocol | string
  model: string
  thinking_enabled?: boolean | null
}

export interface SceneRouteInfo {
  scene_key: string
  label: string
  group: 'efficiency' | 'quality' | string
  recommended_fast: boolean
  description: string
  binding?: SceneModelBinding | null
}

export interface AIProviderItem {
  id: string
  name: string
  protocol: AIProtocol | string
  base_url: string
  models: string[]
  default_model: string
  temperature: number
  thinking_enabled?: boolean
  enabled: boolean
  is_default: boolean
  api_key_set: boolean
  api_key_preview: string
  created_at: string | null
  updated_at: string | null
}

export interface PromptInfo {
  key: string
  value: string
  default: string
  is_default: boolean
  model_binding?: PromptModelBinding | null
}

export interface AIImageConfig {
  base_url: string
  model: string
  size: string
  api_key_set: boolean
  api_key_preview: string
  enabled: boolean
  sources: Record<string, string>
  provider_id?: string | null
  provider_name?: string
  protocol?: string
}

export interface AIConfig {
  base_url: string
  model: string
  temperature: number
  api_key_set: boolean
  api_key_preview: string
  sources: Record<string, string>
  prompts: PromptInfo[]
  image: AIImageConfig
  providers?: AIProviderItem[]
  scene_routes?: SceneRouteInfo[]
  default_provider_id?: string | null
  default_provider_name?: string
}

export interface AIProviderModelsResult {
  ok: boolean
  protocol: string
  models: string[]
  error: string
}

export interface AITestResult {
  ok: boolean
  latency_ms: number
  model: string
  protocol?: string
  reply: string
  error: string
}

export interface GenerateDayResult {
  status?: string
  date: string
  model?: string
  content_id?: number | null
  revision_id?: string
  phrases: number
  words: number
}

export interface DistractorEntry {
  id: number
  cache_key: string
  scope: string
  question_type: string
  item_id: number
  item_type: 'phrase' | 'word'
  item_text: string
  distractors: string[]
  created_at: string | null
  expired: boolean
}

export interface DistractorListResponse {
  content_id: number
  date: string
  items: DistractorEntry[]
}

export interface AutofillStatus {
  enabled: boolean
  running: boolean
  runway_days: number
  missing_count: number
  last_run: string | null
  last_result: {
    started: boolean
    running: boolean
    filled: number
    failed: number
    errors: string[]
    missing_before?: number
  } | null
}

/** 替换预览：generate/day/{date}/preview 返回的草稿（未落库） */
export interface DraftDay {
  date: string
  difficulty?: DifficultyTier
  cefr_level?: string
  theme_zh: string
  theme_en: string
  category: string
  category_zh: string
  introduction: string | null
  practice_tips: string | null
  phrases: {
    phrase: string
    meaning: string | null
    explanation: string
    examples: AdminExample[]
    source: string | null
  }[]
  words: {
    word: string
    phonetic: string | null
    part_of_speech: string | null
    meaning: string | null
    example: string | null
    example_cn: string | null
    usage_note: string | null
    context_meanings: AdminContextMeaning[]
  }[]
  model: string
}

export interface ApplyResult {
  status: string
  date: string
  revision_id?: string
  kept_phrases: number
  added_phrases: number
  kept_words: number
  added_words: number
}

export interface DayAuditTierProgress {
  difficulty: DifficultyTier
  state: 'queued' | 'thinking' | 'streaming' | 'repairing' | 'done'
  progress: number
  label: string
  verdict?: 'pass' | 'revised' | 'flag'
  score_text?: string
}

/** 生成任务（预览/重新生成/自动补货/按日审计），POST 后轮询 GET /admin/generate/job/{id} */
export interface GenJob {
  id: string
  kind: 'preview' | 'regenerate' | 'autofill' | 'image' | 'revision_image' | 'category' | 'distractor' | 'content_audit' | 'replace_theme'
  date: string
  difficulty?: DifficultyTier
  cefr_level?: string
  model: string
  provider_name?: string | null
  status: 'running' | 'done' | 'failed'
  /** 0-95 由流式输出估算，100 = 完成 */
  progress: number
  stage?: string
  stage_label?: string
  tier_progress?: Record<string, DayAuditTierProgress>
  started_at: string
  finished_at: string | null
  duration_ms: number | null
  summary: string
  result: unknown
  error: string | null
  revision_id?: string
  retry_of?: string | null
}

export type AuditStatus = 'unaudited' | 'pass' | 'revised' | 'flag' | 'reverted'

export interface AuditDimensionScores {
  topic_relevance: number
  difficulty_fit: number
  authenticity: number
  quiz_readiness: number
  accuracy: number
}

export interface AuditPhraseBefore {
  phrase: string
  meaning?: string | null
  explanation?: string | null
  examples?: AdminExample[]
  source?: string | null
}

export interface AuditWordBefore {
  word: string
  phonetic?: string | null
  part_of_speech?: string | null
  meaning?: string | null
  example?: string | null
  example_cn?: string | null
  usage_note?: string | null
  context_meanings?: AdminContextMeaning[]
}

export interface AuditReplacementPreview {
  kind: 'phrase' | 'word'
  index: number
  before: string
  after: string
}

export interface AuditItemReview<TBefore = AuditPhraseBefore | AuditWordBefore> {
  index: number
  original_text: string
  action: 'keep' | 'replace'
  score: number
  estimated_cefr: string
  issues: string[]
  comment: string
  replace_reason: string
  before?: TBefore
}

export interface ContentRevisionAudit {
  id: string
  revision_id: string
  auditor_model: string
  generator_model: string | null
  verdict: 'pass' | 'revised' | 'flag' | 'reverted'
  overall_score: number
  post_revision_score: number | null
  dimension_scores: AuditDimensionScores
  summary: string
  cross_tier_note: string
  replaced_phrase_count: number
  replaced_word_count: number
  replacements_preview?: AuditReplacementPreview[]
  can_revert: boolean
  created_at: string | null
  phrase_reviews?: AuditItemReview<AuditPhraseBefore>[]
  word_reviews?: AuditItemReview<AuditWordBefore>[]
  meta_before?: { introduction?: string | null; practice_tips?: string | null } | null
  meta_after?: { introduction?: string | null; practice_tips?: string | null } | null
}

export interface DayAuditTierPreview {
  difficulty: DifficultyTier
  cefr_level: string
  exists: boolean
  source_kind: 'pending_revision' | 'approved_revision' | 'published_content' | 'missing'
  status: string
  target_id: string | null
  revision_id: string | null
  content_id: number | null
  theme_zh: string
  theme_en: string
  category: string
  category_zh: string
  phrase_count: number
  word_count: number
  audit_status: AuditStatus
  audit: ContentRevisionAudit | null
}

export interface DayAuditResolvedProvider {
  provider_id: string
  provider_name: string
  protocol: AIProtocol | string
  model: string
  api_key_set: boolean
  source: string
  error?: string
}

export interface DayAuditPreview {
  date: string
  theme_zh: string
  theme_en: string
  category_zh: string
  available_count: number
  tiers: DayAuditTierPreview[]
  resolved_provider: DayAuditResolvedProvider
}

export interface DayAuditResultItem {
  revision_id: string | null
  difficulty: DifficultyTier
  cefr_level: string
  source_kind: 'pending_revision' | 'approved_revision' | 'published_content'
  staged_new_draft: boolean
  reopened_for_review?: boolean
  verdict: 'pass' | 'revised' | 'flag'
  overall_score: number
  post_revision_score: number | null
  dimension_scores: AuditDimensionScores
  summary: string
  cross_tier_note: string
  replaced_phrase_count: number
  replaced_word_count: number
  replacements_preview: AuditReplacementPreview[]
}

export interface DayAuditJobResult {
  date: string
  run_id: string
  auditor_model: string
  provider_id: string
  provider_name: string
  protocol: string
  audited_count: number
  staged_draft_count: number
  items: DayAuditResultItem[]
}

export interface DayReplaceThemeTierPreview {
  difficulty: DifficultyTier
  cefr_level: string
  exists: boolean
  source_kind: 'pending_revision' | 'approved_revision' | 'published_content' | 'missing'
  status: string
  phrase_count: number
  word_count: number
}

export interface DayReplaceThemeCategoryOption {
  key: string
  label: string
}

export interface DayReplaceThemePreview {
  date: string
  can_replace: boolean
  blocked_reason: string | null
  guard_stats: {
    live_tiers: number
    learn_sessions: number
    learn_drafts: number
    referenced_items: number
  }
  theme_zh: string
  theme_en: string
  category: string
  category_zh: string
  tiers: DayReplaceThemeTierPreview[]
  categories: DayReplaceThemeCategoryOption[]
  resolved_provider: {
    provider_id: string
    provider_name: string
    model: string
    api_key_set: boolean
    error?: string
  }
  running_job_id?: string | null
}

export interface DayReplaceThemeTierResult {
  difficulty: DifficultyTier
  cefr_level: string
  revision_id: string
  status: string
  phrase_count: number
  word_count: number
}

export interface DayReplaceThemeResult {
  date: string
  mode: 'auto' | 'custom'
  previous_theme_zh: string
  previous_theme_en: string
  theme_zh: string
  theme_en: string
  category: string
  category_zh: string
  cover_started: boolean
  cover_job_id: string | null
  tiers: DayReplaceThemeTierResult[]
}

export interface RevisionPhrasePreview {
  index: number
  phrase: string
  meaning: string
  source?: string
}

export interface RevisionWordPreview {
  index: number
  word: string
  part_of_speech?: string
  phonetic?: string
  meaning: string
}

export interface ContentRevision {
  id: string
  date: string
  difficulty?: DifficultyTier
  cefr_level?: string
  status: 'pending' | 'approved' | 'released' | 'rejected'
  created_at: string
  reviewed_at: string | null
  released_at: string | null
  release_at: string
  rejection_reason: string | null
  content_id: number | null
  theme_zh?: string
  theme_en?: string
  category_zh?: string
  introduction?: string
  practice_tips?: string
  phrase_count?: number
  word_count?: number
  phrases_preview?: RevisionPhrasePreview[]
  words_preview?: RevisionWordPreview[]
  generation_time_source?: 'generation_job' | 'legacy_content' | 'unknown'
  generation_started_at?: string | null
  generation_finished_at?: string | null
  generation_duration_ms?: number | null
  generation_model?: string | null
  generation_kind?: string | null
  generation_status?: 'running' | 'done' | 'failed' | null
  original_stored_at?: string | null
  category?: string
  cover_status?: 'running' | 'done' | 'failed' | 'not_generated'
  cover_started_at?: string | null
  cover_finished_at?: string | null
  cover_duration_ms?: number | null
  cover_model?: string | null
  cover_error?: string | null
  cover_image_url?: string | null
  effective_cover_url?: string | null
  payload_hash?: string
  audit_status?: AuditStatus
  audit?: ContentRevisionAudit | null
  content?: Omit<DraftDay, 'model'>
}

export interface DayReviewSummary {
  date: string
  total_tiers: number
  generated_tiers: DifficultyTier[]
  generated_count: number
  generating_count: number
  audited_count: number
  ai_pass_count: number
  ai_revised_count: number
  ai_flag_count: number
  replaced_total: number
  avg_score: number | null
  pending_count: number
  approved_count: number
  released_count: number
}

export interface ContentRevisionListResponse {
  items: ContentRevision[]
  total: number
  page?: number
  day_summaries?: Record<string, DayReviewSummary>
}

export interface BatchRevisionReviewResponse {
  action: 'publish' | 'reject'
  updated_count: number
  updated: ContentRevision[]
  failed_count: number
  failed: Array<{
    id: string
    status_code: number
    detail: string
  }>
}

/** 用户记录：注册用户 + 使用情况聚合（完整手机号仅管理员可见） */
export type AdminAccountType = 'sms' | 'email' | 'web' | 'wechat' | 'other'
export type AdminClientPlatform = 'ios' | 'android' | 'web' | 'wechat'

export interface AdminUserReminderPrefs {
  reminder_enabled: boolean
  morning_reminder_enabled: boolean
  evening_nudge_enabled: boolean
  evening_nudge_time: string
  ai_practice_reminder_enabled: boolean
  permission_state?: string | null
}

export interface AdminUserNotificationItem {
  kind: string
  title: string
  body: string
  sent_at: string
  platform?: string | null
}

export interface AdminUserClientVersion {
  last_platform?: AdminClientPlatform | null
  native_platform?: AdminClientPlatform | null
  native_version?: string | null
  native_build?: number | null
  native_latest?: boolean | null
  target_native_version?: string | null
  target_native_build?: number | null
  ota_version?: string | null
  ota_latest?: boolean | null
  target_ota_version?: string | null
  web_version?: string | null
  updated_at?: string | null
}

export interface AdminUser {
  user_id: string
  openid: string
  phone: string | null
  email?: string | null
  account_type: AdminAccountType
  account_label: string
  difficulty_preference?: DifficultyTier | null
  balance_seconds: number
  conversation_seconds?: number
  conversation_sessions?: number
  register_platform?: AdminClientPlatform | null
  last_study_platform?: AdminClientPlatform | null
  study_platforms?: AdminClientPlatform[]
  nickname: string
  created_at?: string | null
  study_streak: number
  total_study_days: number
  last_study_date?: string | null
  last_active_date?: string | null
  last_active_at?: string | null
  learned_items: number
  avg_mastery?: number | null
  learn_sessions: number
  learn_seconds: number
  last_learn_at?: string | null
  quiz_answers: number
  last_quiz_at?: string | null
  review_count: number
  achievements: number
  is_new?: boolean
  quota_initialized?: boolean
  learning_scenarios?: string[]
  survey_completed?: boolean
  survey_skipped?: boolean
  checked_in_today?: boolean
  checkin_days?: number
  active_streak_days?: number
  active_today?: boolean
  active_7d?: boolean
  registered_today?: boolean
  reminder_settings?: AdminUserReminderPrefs
  recent_notifications?: AdminUserNotificationItem[]
  client_version?: AdminUserClientVersion | null
}

export interface AdminDailyMetricPoint {
  date: string
  new_users: number
  checkins: number
  active_users: number
}

export interface AdminUsersDashboard {
  as_of_date: string
  checkin_date: string
  total_users: number
  new_today: number
  new_yesterday: number
  new_7d: number
  new_30d: number
  checked_in_today: number
  checked_in_yesterday: number
  checked_in_7d_users: number
  total_checkin_users: number
  active_today: number
  active_yesterday: number
  active_7d: number
  streak_2_plus_users: number
  streak_3_plus_users: number
  streak_7_plus_users: number
  max_active_streak: number
  register_platform_counts?: Record<string, number>
  study_platform_counts?: Record<string, number>
  total_conversation_seconds?: number
  conversation_users?: number
  reminder_enabled_users?: number
  app_version?: string | null
  latest_ota_version?: string | null
  latest_ios_native?: string | null
  latest_android_native?: string | null
  outdated_native_users?: number
  outdated_ota_users?: number
  daily_trend: AdminDailyMetricPoint[]
}

export interface AdminSurveySummary {
  total_users: number
  completed_count: number
  skipped_count: number
  pending_count: number
  difficulty_counts: Record<string, number>
  scenario_counts: Record<string, number>
}

export type AdminQuotaAdjustMode = 'delta' | 'set'

export interface AdminQuotaAdjustRequest {
  mode: AdminQuotaAdjustMode
  seconds: number
  note?: string
}

export interface AdminQuotaAdjustResponse {
  user_id: string
  previous_balance_seconds: number
  delta_seconds: number
  balance_seconds: number
  gifted_seconds: number
  transaction_id: number
}

export interface AdminRetentionCohortRow {
  date: string
  size: number
  d1_count: number | null
  d1_rate: number | null
  d3_count: number | null
  d3_rate: number | null
  d7_count: number | null
  d7_rate: number | null
}

export interface AdminActivityBreakdown {
  active_today: number
  active_7d_only: number
  dormant: number
}

export interface AdminStreakBreakdown {
  zero: number
  one: number
  two_to_six: number
  seven_plus: number
}

export interface AdminVersionHealth {
  latest: number
  outdated_native: number
  outdated_ota: number
  pending_report: number
}

export interface AdminQuotaBuckets {
  uninitialized: number
  zero: number
  low: number
  mid: number
  high: number
}

export interface AdminDeletionReasonCount {
  key: string
  label: string
  count: number
  share: number
}

export interface AdminDailyDeletionPoint {
  date: string
  deleted_count: number
}

export interface AdminAccountDeletionSummary {
  total_deleted: number
  deleted_today: number
  deleted_7d: number
  deleted_30d: number
  with_feedback_count: number
  feedback_rate: number
  same_day_count: number
  avg_lifetime_days: number
  re_registered_count: number
  no_reason_count: number
  reason_counts: AdminDeletionReasonCount[]
  lifetime_buckets: Record<string, number>
  platform_counts: Record<string, number>
  daily_trend: AdminDailyDeletionPoint[]
}

export interface AdminAccountDeletionItem {
  id: number
  account_type: AdminAccountType
  account_label: string
  reasons: string[]
  reason_labels: string[]
  comment: string | null
  has_feedback: boolean
  register_platform?: AdminClientPlatform | null
  delete_platform?: AdminClientPlatform | null
  last_study_platform?: AdminClientPlatform | null
  difficulty_preference?: DifficultyTier | null
  client_native_version?: string | null
  client_ota_version?: string | null
  user_created_at?: string | null
  last_active_at?: string | null
  lifetime_days: number
  total_study_days: number
  active_streak_days: number
  checkin_days: number
  learned_items: number
  learn_sessions: number
  learn_seconds: number
  quiz_answers: number
  review_count: number
  speaking_attempts: number
  conversation_sessions: number
  conversation_seconds: number
  remaining_quota_seconds: number
  camp_enrolled: boolean
  re_registered: boolean
  deleted_at?: string | null
}

export interface AdminAccountDeletionListResponse {
  total: number
  filtered_total: number
  page: number
  page_size: number
  pages: number
  summary: AdminAccountDeletionSummary
  items: AdminAccountDeletionItem[]
}

export interface AdminUsersAnalyticsResponse {
  days: number
  total: number
  new_count: number
  today_count: number
  last_seen_at: string | null
  dashboard: AdminUsersDashboard
  survey_summary: AdminSurveySummary
  retention_cohorts: AdminRetentionCohortRow[]
  activity_breakdown: AdminActivityBreakdown
  streak_breakdown: AdminStreakBreakdown
  version_health: AdminVersionHealth
  quota_buckets: AdminQuotaBuckets
  deletion_summary?: AdminAccountDeletionSummary
}

export interface AdminUserListResponse {
  total: number
  filtered_total?: number
  page?: number
  page_size?: number
  pages?: number
  new_count?: number
  today_count?: number
  last_seen_at?: string | null
  survey_summary?: AdminSurveySummary | null
  dashboard?: AdminUsersDashboard | null
  items: AdminUser[]
}

export interface AdminUsersNewSummary {
  total: number
  new_count: number
  today_count: number
  last_seen_at: string | null
}

/* ===== 用户异常（只读时间线） ===== */

export type UserExceptionSource = 'server' | 'browser'
export type UserExceptionKind = 'system' | 'business'
export type UserExceptionSeverity = 'error' | 'warning' | 'info'
export type UserExceptionAccountType = 'sms' | 'web' | 'wechat' | 'other' | 'anonymous'
export type UserExceptionMetadataValue = string | number | boolean

export interface UserException {
  event_id: string
  occurred_at: string
  received_at: string
  user_id: string | null
  authenticated: boolean
  account_type: UserExceptionAccountType
  account_label: string
  phone: string | null
  source: UserExceptionSource
  module: string
  kind: UserExceptionKind
  severity: UserExceptionSeverity
  error_code: string
  reason: string
  request_id: string | null
  session_id: string | null
  method: string | null
  route: string | null
  status_code: number | null
  app_version: string | null
  client_build: string | null
}

export interface UserExceptionDetail extends UserException {
  metadata: Record<string, UserExceptionMetadataValue | unknown>
}

export interface UserExceptionListResponse {
  total: number
  page: number
  pages: number
  size: number
  system_count: number
  business_count: number
  items: UserException[]
}

export interface UserExceptionHealth {
  status: 'ok' | 'degraded'
  queued: number
  dropped_count: number
  failed_batches: number
  persisted_count: number
  last_success_at: string | null
  last_error_at: string | null
  retained: number
  oldest_retained_at: string | null
}

export interface UserExceptionSummaryContext {
  offline: number
  muted: number
  platforms: Record<string, number>
  versions: string[]
}

export interface UserExceptionSummaryGroup {
  error_code: string
  stage: string | null
  module: string
  severity: UserExceptionSeverity
  reason: string
  count: number
  users: number
  last_seen: string
  context: UserExceptionSummaryContext
}

export interface UserExceptionSummaryResponse {
  days: number
  total_events: number
  groups: UserExceptionSummaryGroup[]
}

/* ===== 兑换码（对话额度） ===== */

/** POST /admin/redeem-codes 明文结果，仅此一次返回 */
export interface RedeemCodePlain {
  code: string
  minutes: number
  batch: string | null
}

export interface RedeemCodeGenerateResponse {
  codes: RedeemCodePlain[]
}

/** GET /admin/redeem-codes 列表项（码脱敏 ES-****-XXXX） */
export interface RedeemCodeItem {
  code_masked: string
  delete_ref: string
  minutes: number
  batch: string | null
  used_by: string | null
  used_at: string | null
  created_at: string
}

export interface RedeemCodeListResponse {
  items: RedeemCodeItem[]
  total: number
}

/* ===== User Feedback ===== */

export type AdminFeedbackStatus = 'pending' | 'accepted' | 'rejected'

export interface AdminFeedbackMessage {
  id: number
  sender_role: 'user' | 'admin'
  content: string
  image_urls: string[]
  created_at: string | null
}

export interface AdminFeedbackItem {
  id: number
  openid: string
  account_type: string
  account_label: string
  phone: string | null
  content: string
  image_urls: string[]
  status: AdminFeedbackStatus
  reward_seconds: number
  admin_note: string | null
  messages: AdminFeedbackMessage[]
  user_unread_count: number
  admin_unread_count: number
  last_sender_role: 'user' | 'admin'
  last_message_at: string | null
  created_at: string | null
  reviewed_at: string | null
}

export interface AdminFeedbackListResponse {
  items: AdminFeedbackItem[]
  total: number
  pending_count: number
  unread_admin_count: number
  page: number
  page_size: number
  reward_minutes: number
}

export interface AdminFeedbackAcceptResponse {
  item: AdminFeedbackItem
  added_seconds: number
  balance_seconds: number
}

export interface AdminFeedbackRejectResponse {
  item: AdminFeedbackItem
}

export interface AdminFeedbackSummary {
  pending_count: number
  unread_admin_count: number
}

export interface AdminAppReleaseConfig {
  ota: OtaBundleInfo | null
  pending_ota?: OtaBundleInfo | null
  previous_ota?: OtaBundleInfo | null
  android: NativeReleaseInfo | null
  ios: NativeReleaseInfo | null
}

/* ===== 学习漏斗与用户轨迹 ===== */

export interface AdminFunnelStep {
  key: string
  label: string
  count: number
}

export interface AdminFunnelDropoff {
  learn_type: string
  phase: string
  position: string
  users: number
}

export interface AdminFunnelDailyPoint {
  date: string
  home_viewed: number
  lesson_started: number
  lesson_completed: number
  checkins: number
}

export interface AdminFunnelSummary {
  days: number
  tracking_since: string | null
  cohort_steps: AdminFunnelStep[]
  activity_steps: AdminFunnelStep[]
  dropoffs: AdminFunnelDropoff[]
  daily: AdminFunnelDailyPoint[]
}

export interface AdminJourneyStop {
  business_date: string
  learn_type: string | null
  phase: string | null
  item_index: number | null
  item_total: number | null
  at: string
}

export interface AdminJourneyTimelineItem {
  at: string
  kind: 'funnel' | 'session' | 'checkin' | 'review' | 'exception'
  event: string
  fields: Record<string, unknown>
}

export interface AdminJourneyProblem {
  error_code: string
  stage: string | null
  reason: string
  count: number
  last_at: string
}

export interface AdminUserLearningJourney {
  user_id: string
  registered_at: string | null
  onboarding_completed_at: string | null
  difficulty: string | null
  first_lesson_at: string | null
  lessons_completed: number
  checkins: number
  review_sessions?: number
  reviewed_items?: number
  last_active_at: string | null
  last_stop: AdminJourneyStop | null
  timeline: AdminJourneyTimelineItem[]
  problems: AdminJourneyProblem[]
}

export interface AdminBarkConfig {
  enabled: boolean
  url_set: boolean
  url_preview: string
  notify_register: boolean
  notify_checkin: boolean
  group: string
  source: 'database' | 'env' | 'default'
}

export interface AdminBarkConfigUpdate {
  enabled?: boolean
  url?: string
  notify_register?: boolean
  notify_checkin?: boolean
  group?: string
}

export interface AdminBarkTestResult {
  ok: boolean
  message: string
  latency_ms: number
}

export interface AdminAICallLogItem {
  id: number
  created_at: string | null
  scene: string
  provider_id: string | null
  provider_name: string
  protocol: string
  model: string
  stream: boolean
  status: 'success' | 'error'
  duration_ms: number
  prompt_preview: string
  error_preview: string | null
}

export interface AdminAICallLogDetail {
  id: number
  created_at: string | null
  scene: string
  provider_id: string | null
  provider_name: string
  protocol: string
  model: string
  stream: boolean
  status: 'success' | 'error'
  duration_ms: number
  prompt_text: string
  error_log: string | null
}

export interface AdminAICallLogSummary {
  total_calls: number
  success_count: number
  error_count: number
  success_rate: number
  avg_duration_ms: number
  models: string[]
  scenes: string[]
}

export interface AdminAICallLogListResponse {
  summary: AdminAICallLogSummary
  items: AdminAICallLogItem[]
  total: number
  page: number
  pages: number
  size: number
}

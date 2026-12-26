/** 后端 /api/v1 schema 对应的前端类型（与 backend/app/schemas 对齐） */

export interface PhraseExample {
  en: string
  cn: string
}

export interface PhraseOut {
  id: number
  content_id: number
  phrase: string
  meaning: string | null
  explanation: string
  examples: PhraseExample[]
  source: string | null
  sort_order: number
}

export interface ContextMeaning {
  context: string
  meaning: string
  example?: string | null
}

export interface WordOut {
  id: number
  content_id: number
  word: string
  phonetic: string | null
  part_of_speech: string | null
  meaning: string | null
  example: string | null
  example_cn?: string | null
  usage_note: string | null
  context_meanings: ContextMeaning[]
  sort_order: number
  /** 'dict' = 双击查词加入的生词（无内容库词条）；null = 内容库单词 */
  source?: 'dict' | null
}

export type DifficultyTier = 'beginner' | 'intermediate' | 'advanced'

export interface DailyContent {
  id: number
  date: string
  theme_zh: string
  theme_en: string
  introduction: string | null
  practice_tips: string | null
  category: string
  category_zh: string
  difficulty?: DifficultyTier
  cefr_level?: string
  status: string
  image_url?: string | null
  phrases: PhraseOut[]
  words: WordOut[]
}

export interface DailyListItem {
  id: number
  date: string
  theme_zh: string
  theme_en: string
  category: string
  category_zh: string
  difficulty?: DifficultyTier
  cefr_level?: string
  phrase_count: number
  word_count: number
  image_url?: string | null
}

export interface PreviousContentInfo {
  id: number
  date: string
  theme_zh: string
  theme_en: string
  category_zh: string | null
}

export interface ThemePreviewInfo {
  theme_zh: string
  theme_en: string
  category_zh: string | null
  difficulty?: DifficultyTier
  cefr_level?: string
}

export interface TodayResponse {
  content: DailyContent | null
  progress: {
    phrases_learned: number
    phrases_total: number
    words_learned: number
    words_total: number
    active_draft_type?: 'phrase' | 'word' | null
    active_draft_updated_at?: number | null
  }
  review: { due_count: number }
  tomorrow: ThemePreviewInfo | null
  today_preview?: ThemePreviewInfo | null
  availability?: 'available' | 'before_release' | 'unavailable'
  release_at?: string | null
  business_date?: string | null
  checkin_deadline_at?: string | null
  previous_content?: PreviousContentInfo | null
  difficulty?: DifficultyTier
  cefr_level?: string
  fallback_from_difficulty?: DifficultyTier | null
}

export interface DailyListResponse {
  items: DailyListItem[]
  total: number
  page: number
  size: number
  pages: number
}

export interface CalendarEntry {
  date: string
  theme_zh: string | null
  has_content: boolean
}

export interface CategoryItem {
  key: string
  label: string
}

export interface SearchResponse {
  query: string
  themes: {
    id: number
    content_id: number
    theme_zh: string
    theme_en: string
    date: string
    category: string
    category_zh: string | null
  }[]
  phrases: {
    id: number
    content_id: number
    phrase: string
    meaning: string | null
    theme: string | null
    date: string
  }[]
  words: {
    id: number
    content_id: number
    word: string
    meaning: string | null
    theme: string | null
    date: string
  }[]
}

/* ===== Quiz ===== */

export interface QuizOption {
  key: string
  text: string
  is_answer?: boolean
}

export interface MemoryActivityContext {
  version: 2
  activity_id: string
  source: 'learn' | 'quiz' | 'review'
}
export interface MemoryAnswer {
  check_id: string
  answer?: string | boolean | null
  revealed?: boolean
  skipped?: boolean
}
export interface MemorySubmission extends MemoryActivityContext {
  items: { item_type: 'word' | 'phrase'; item_id: number; answers?: MemoryAnswer[];
    receipt_id?: number; completion_answers?: MemoryAnswer[]; known?: boolean; mastered_30d?: boolean }[]
}
export interface MemoryResult {
  item_type: 'word' | 'phrase'
  item_id: number
  receipt_id: number
  duplicate: boolean
  accepted: { decision: string; counted_check: boolean; passed_check: boolean; state: Record<string, unknown> }
  /** Versioned current state is distinct from the immutable accepted receipt. */
  current: { version: number; step: number; due_on: string; pending_error: boolean; legacy_pending: boolean }
}

export interface QuizQuestion {
  memory_activity?: MemoryActivityContext | null
  check_id?: string | null
  question_id: number
  question_type: string
  interaction_type: 'choice' | 'word_select' | 'listening_choice' | 'reorder'
  prompt: string
  options: QuizOption[]
  placeholder?: string | null
  accepted_answers: string[]
  hint?: string | null
  item_type?: 'phrase' | 'word' | null
  tts_text?: string | null
  explanation?: string | null
  meaning?: string | null
}

export interface QuizGenerateRequest {
  mode: 'random' | 'theme' | 'wrong_review'
  question_count?: number
  content_ids?: number[]
  question_types?: string[]
  category?: string[]
}

export interface QuizResultItem {
  question_id: number
  question_type: string
  prompt: string
  user_answer: string
  correct_answer: string
  correct: boolean
  hint: string | null
  tts_text?: string | null
  meaning?: string | null
  explanation?: string | null
}

export interface QuizResult {
  total: number
  correct: number
  accuracy: number
  details: QuizResultItem[]
  memory_results?: MemoryResult[]
  capability_refresh?: boolean
  achievement_feedback?: AchievementFeedback
}

export interface QuizStats {
  memory?: MemoryCounts | null
  total_answered: number
  total_correct: number
  accuracy: number
  streak_days: number
  weekly_answered: number
  weekly_goal: number
  weekly_percent: number
  wrong_count: number
  by_type: {
    question_type: string
    total_answered: number
    total_correct: number
    accuracy: number
  }[]
}

export interface QuizCategoryItem extends CategoryItem {
  content_count: number
  question_count: number
}

/* ===== Learn ===== */

export interface LearnQuizOption {
  key: string
  text: string
}

export interface LearnQuiz {
  question: string
  options: LearnQuizOption[]
  answer: string
  hint?: string | null
}

interface LearnItemBase {
  id: number
  type: 'phrase' | 'word'
  meaning: string
  stage2_quiz: LearnQuiz
  stage3_quiz: LearnQuiz
  stage4_quiz?: { type: string; prompt: string; word_tiles: string[]; correct_phrase: string } | null
}

export interface LearnPhraseItem extends LearnItemBase {
  type: 'phrase'
  phrase: string
  explanation: string
  example_en: string | null
  example_cn: string | null
  source: string | null
}

export interface LearnWordItem extends LearnItemBase {
  type: 'word'
  word: string
  phonetic: string | null
  part_of_speech: string | null
  example: string | null
  example_cn?: string | null
  usage_note: string | null
  context_meanings: ContextMeaning[]
}

export type LearnItem = LearnPhraseItem | LearnWordItem

export interface LearnSessionResponse {
  memory_activity?: MemoryActivityContext | null
  session_id: string
  learn_type: 'phrase' | 'word'
  theme_zh: string
  theme_en: string
  items: LearnItem[]
  total_items: number
  batch_size: number
  content_date?: string | null
  /** 服务器端该类型已全部有学习记录（换设备/旧缓存兜底） */
  already_completed?: boolean
  other_type_completed?: boolean
}

export interface LearnReportResponse {
  study_streak: number
  total_study_days: number
  daily_completed?: boolean
  check_in?: CheckInFeedback | null
  message: string
}

export interface CheckInFeedback {
  checked_in: boolean
  streak_day: number
  reward_seconds: number
  next_reward_seconds: number
  reward_days: number
}

export interface CheckInDay {
  day: number
  reward_seconds: number
  checked: boolean
  today: boolean
}

export interface CheckedInDay {
  date: string
  streak_day: number
  reward_seconds: number
}

export interface CheckInStatus {
  today: string
  checked_in: boolean
  streak_day: number
  reward_seconds: number
  days: CheckInDay[]
  next_reward_seconds: number
  reward_days: number
  checked_in_days: CheckedInDay[]
}

/* ===== Review ===== */

export interface MemoryCounts {
  total: number; unlearned: number; consolidating: number; mastered: number
  mastered_words: number; mastered_phrases: number
  due: number; overdue: number; pending_error: number; legacy_pending: number
  correction_today: number; checked_today: number; passed_today: number
  review_excluded?: number
}

export interface MemoryItem {
  item_type: 'word' | 'phrase'; item_id: number; text: string; meaning: string | null
  phase: 'mastered' | 'consolidating'; step: number; interval_days: number
  due_on: string; version: number; policy_version: string
  pending_error: boolean; legacy_pending: boolean; due: boolean; overdue: boolean
  correction_today: boolean; checked_today: boolean; passed_today: boolean
  review_excluded?: boolean
  quiz_type_history?: string[]
}

export interface MemoryQueueResponse {
  projection_version: number; policy_mode: 'disabled' | 'active' | 'frozen'
  counts: MemoryCounts; items: MemoryItem[]; total: number; offset: number; limit: number
}

export interface ReviewItem {
  memory?: MemoryItem | null
  id: number
  item_type: 'phrase' | 'word'
  text: string
  phonetic: string | null
  meaning: string | null
  explanation: string | null
  examples: string[]
  source: string | null
  part_of_speech: string | null
  next_review_at: string | null
  review_quizzes: QuizQuestion[]
}

export interface CalendarDayDetail {
  date: string
  has_content: boolean
  learned: boolean
  reviewed: number
  reviewed_count: number
  avg_mastery: number
  review_phrase_count: number
  review_word_count: number
  forgot_count: number
  fuzzy_count: number
  remembered_count: number
  solid_count: number
  first_pass_rate: number | null
  theme_zh: string | null
  phrase_count: number
  word_count: number
}

export interface ReviewOverview {
  policy_mode?: 'disabled' | 'active' | 'frozen'
  memory?: MemoryCounts | null
  review_schedule?: ReviewScheduleCount[]
  projection_version?: number
  due_count: number
  recommended_batch_size?: number
  daily_target?: number
  excluded_count?: number
  today_review_count: number
  calendar_dates: CalendarDayDetail[]
  memory_summary: {
    forgetting_count: number
    consolidating_count: number
    mastered_count: number
    new_count: number
  }
}

export interface ExcludedReviewItem {
  item_type: 'word' | 'phrase'
  item_id: number
  text: string
  meaning: string | null
}

export interface ExcludedReviewListResponse {
  items: ExcludedReviewItem[]
  total: number
}

export interface ReviewScheduleCount {
  interval_days: number
  count: number
}

export interface ProgressSummary {
  memory?: MemoryCounts | null
  study_streak: number
  total_study_days: number
  total_phrases: number
  total_words: number
  mastered_phrases: number
  mastered_words: number
  total_quiz: number
  avg_accuracy: number
  active_streak_days: number
  last_active_date: string | null
  today_activity: {
    learn_sessions: number
    review_items: number
    quiz_answers: number
    camp_activities?: number
    speaking_attempts?: number
    conversation_sessions?: number
    checkins?: number
  }
  streak_sources: string[]
}

/* ===== User ===== */

export interface Achievement {
  id: string
  name: string
  icon: string
  desc: string
  category: string
  category_zh: string
  unlocked: boolean
  unlocked_at: string | null
  progress?: number
  target?: number
  suffix?: string
}

export interface AchievementFeedback {
  newly_unlocked: Achievement[]
  daily_completed: boolean
  active_streak_days: number
}

export interface LoginResponse {
  token: string
  openid: string
  is_new_user: boolean
  phone?: string
  email?: string
  needs_onboarding?: boolean
  difficulty_preference?: DifficultyTier | null
}

export interface SmsSendResponse {
  ok: boolean
  registered: boolean
  dev_code?: string
}

export interface EmailSendResponse {
  ok: boolean
  registered: boolean
  dev_code?: string
}

export interface AuthMeResponse {
  authenticated: boolean
  openid: string
  email?: string | null
  account_type?: string
  difficulty_preference?: DifficultyTier
  cefr_level?: string
  needs_onboarding?: boolean
  difficulty_effective_date?: string | null
  effective_difficulty_today?: DifficultyTier | null
  learning_scenarios?: string[]
}

export interface UserPreferencesResponse {
  difficulty_preference: DifficultyTier
  cefr_level: string
  onboarding_completed: boolean
  needs_onboarding: boolean
  difficulty_effective_date?: string | null
  effective_difficulty_today?: DifficultyTier | null
  learning_scenarios?: string[]
  survey_completed?: boolean
  survey_version?: string | null
}

export interface DictLookup {
  word: string
  phonetic: string | null
  translation: string[]
  favorited: boolean
}

/* ===== 对话额度（quota） ===== */

export type QuotaTransactionKind = 'grant' | 'consume' | 'redeem' | 'check_in' | 'feedback' | 'adjust' | 'admin_adjust'

export interface QuotaTransaction {
  id: number
  kind: QuotaTransactionKind
  amount_seconds: number
  balance_after: number
  note: string | null
  created_at: string
}

export interface QuotaMe {
  balance_seconds: number
  gifted_seconds: number
  consumed_seconds: number
  gift_minutes: number
  active_session_id?: string | null
  transactions: QuotaTransaction[]
}

export interface QuotaRedeemResult {
  balance_seconds: number
  added_seconds: number
  camp_slug?: string | null
}

export type SessionEndResult = {
  session_id: string
  provider: ConversationProviderId
  duration_source: string | null
} & ({
  status: 'pending'
} | {
  status: 'settled' | 'settled_unverified'
  consumed_seconds: number
  verified: boolean
  balance_seconds: number
})

/** GET /conversation/token 响应；balance_seconds/session_limit_seconds 为额度扩展字段 */
export interface ConversationToken {
  token: string
  conversation_id?: string | null
  balance_seconds?: number
  session_limit_seconds?: number
}

/** POST /conversation/token 402 时 detail 为对象 */
export interface QuotaExhaustedDetail {
  message: string
  code: 'quota_exhausted'
  balance_seconds: number
}

export type ConversationProviderId = 'elevenlabs' | 'qwen' | 'fish_audio' | 'gemini' | 'gemini_duplex'
export type ConversationMode = 'topic' | 'free'
export type CorrectionMode = 'immersive' | 'coach'
export type RecapVariant = 'full' | 'coach' | 'light' | 'open_mic'
export type RecapStatus = 'pending' | 'ready' | 'failed' | 'insufficient'
export type AudioRouteKind = 'speaker' | 'receiver' | 'wired_headset' | 'bluetooth_hfp' | 'bluetooth_a2dp' | 'unknown'
export type AudioPlatformKind = 'ios_native' | 'android_native' | 'mobile_pwa' | 'desktop_web'
export type AudioGateMode = 'echo_safe' | 'full_duplex'

export interface ConversationPreferences {
  correction_mode: CorrectionMode
  show_translation_toggle: boolean
  translation_enabled: boolean
}

export interface ConversationSessionFeatures {
  correction_mode: CorrectionMode
  translation_enabled: boolean
  show_translation_toggle: boolean
  supports_hints: boolean
  supports_interrupt: boolean
  supports_wrap: boolean
  server_managed_wrap: boolean
  full_duplex?: boolean
}

export interface ConversationHintItem {
  main: string
  zh: string
  chunks: string[]
  starter: string
}

export interface ConversationHintsResponse {
  anchor_message_id: string
  hints: ConversationHintItem[]
  source: 'model' | 'fallback'
  fallback_used: boolean
  expires_in_seconds: number
}

export interface ConversationTranslationItem {
  message_id: string
  status: 'ready' | 'failed' | 'too_long'
  translation?: string
  error?: string
}

export interface ConversationTranslationsResponse {
  session_id: string
  target_lang: 'zh-CN'
  items: ConversationTranslationItem[]
  error_code?: string | null
}

export interface ConversationWrapConnectedResponse {
  session_id: string
  connected_at: string
  session_limit_seconds: number
  wrap_after_seconds: number
  wrap_at: string
  server_managed: boolean
}

export interface ConversationWrapCueResponse {
  session_id: string
  cue_id: string
  source: 'server' | 'client'
  instruction: string | null
  already_sent: boolean
  wrap_policy_version: string
}

export interface ConversationRecapUpgradeItem {
  you_said: string
  better: string
  note: string
}

export interface ConversationRecapVocabItem {
  term: string
  zh: string
}

export interface ConversationRecapPayload {
  version: number
  variant: RecapVariant
  tier: 'full' | 'light' | 'open_mic'
  date: string
  mode: ConversationMode
  duration_seconds: number
  correction_mode: CorrectionMode
  theme: { en: string; zh: string } | string | null
  summary_zh?: string | null
  headline: { en: string; zh: string; highlights: string[] } | null
  upgrades?: ConversationRecapUpgradeItem[]
  vocab?: ConversationRecapVocabItem[]
  expressions: { en: string; zh: string; source_type: 'scene' | 'transcript' | 'upgrade'; based_on: string | null }[]
  next_try: { en: string; zh: string } | null
  starters: { en: string; zh: string }[]
  coach: { you_said: string; better: string; note: string } | null
  light: { based_on: string } | null
  note: string | null
  evidence?: {
    user_turn_count?: number
    substantive_user_turns?: number
    message_sequences?: number[]
    transcript_revision?: number
  }
}

export interface ConversationRecapResponse {
  status: RecapStatus
  payload: ConversationRecapPayload | null
  retryable: boolean
  error_code: string | null
}

export interface AudioDiagnosticsPayload {
  audio_trace_id?: string
  platform?: AudioPlatformKind
  provider?: ConversationProviderId
  gate_mode?: AudioGateMode
  route_before?: AudioRouteKind
  route_after?: AudioRouteKind
  voice_session_config_count?: number
  audio_session_refresh_reasons?: string[]
  ai_playback_segments?: number
  gate_close_count?: number
  gate_blocked_audio_ms?: number
  server_vad_speech_started_during_ai?: boolean
  response_cancelled_during_ai?: boolean
  user_tap_interrupt_count?: number
  interrupt_fallback_reason?: string
  transcript_overlap_suspected?: boolean
  call_duration_bucket?: number
  playback_gap_count?: number
}

export interface ConversationPhraseTarget {
  id?: number
  phrase: string
  meaning: string
}

export interface ConversationWordTarget {
  id?: number
  word: string
  meaning: string
}

export interface ConversationScenarioPreview {
  content_id: number
  date: string
  theme_zh: string
  theme_en: string
  category: string
  category_zh: string
  difficulty: DifficultyTier
  cefr_level: string
  learner_difficulty: DifficultyTier
  learner_cefr: string
  learner_difficulty_label: string
  introduction: string
  target_phrases: ConversationPhraseTarget[]
  target_words: ConversationWordTarget[]
}

export interface ConversationScenariosResponse {
  supports_topic_mode: boolean
  learner_difficulty: DifficultyTier
  learner_cefr: string
  learner_difficulty_label: string
  today: ConversationScenarioPreview | null
  recent: ConversationScenarioPreview[]
}

export interface ConversationProviderChoices {
  default_provider: ConversationProviderId
  providers: ConversationProviderId[]
  history_view: 'unified'
  is_override?: boolean
  full_duplex?: boolean
}

export type SessionBootstrap = {
  version: 1
  session_id: string
  mode?: ConversationMode
  scenario?: ConversationScenarioPreview | null
  correction_mode?: CorrectionMode
  policy_version?: string
  session_features?: ConversationSessionFeatures
  hint_fallback?: ConversationHintItem[]
  balance_seconds: number
  session_limit_seconds: number
} & ({
  provider: 'elevenlabs'
  connection: {
    type: 'elevenlabs_webrtc'
    token: string
    conversation_id: string | null
    overrides?: {
      agent?: {
        prompt?: { prompt?: string }
        firstMessage?: string
      }
    }
  }
} | {
  provider: 'qwen'
  connection: { type: 'qwen_relay'; path: string; ticket: string; expires_at: string }
} | {
  provider: 'gemini'
  connection: { type: 'gemini_relay'; path: string; ticket: string; expires_at: string }
} | {
  provider: 'gemini_duplex'
  connection: { type: 'gemini_duplex_relay'; path: string; ticket: string; expires_at: string }
} | {
  provider: 'fish_audio'
  connection: {
    type: 'fish_audio_webrtc'
    session_token: {
      session_id: string
      expires_at: string
      max_duration_seconds: number
      transport: 'livekit'
      livekit_url: string
      token: string
    }
  }
})

export type SessionTerminationTarget = { session_id: string } | { start_attempt_id: string }

/** Credential-free control facts; revocation is not supplier closure or settlement. */
export interface SessionControl {
  session_id: string | null
  start_attempt_id: string | null
  provider: ConversationProviderId | null
  application_state: 'none' | 'active' | 'expired' | 'revoked' | 'ended'
  transport_state: 'not_started' | 'closed' | 'unconfirmed'
  settlement_state: string
}

export interface ConversationUserOverrideItem {
  openid: string
  provider: ConversationProviderId
  nickname: string | null
  account_label: string
  phone: string | null
  email: string | null
  account_type: string
}

export interface AdminVoiceUserLookupItem {
  openid: string
  nickname: string | null
  account_label: string
  phone: string | null
  email: string | null
  account_type: string
  override_provider: ConversationProviderId | null
}

export type ConversationPromptGroup = 'core' | 'rules' | 'difficulty' | 'opening'

export interface ConversationPromptItem {
  key: string
  label: string
  group: ConversationPromptGroup
  group_label: string
  description: string
  placeholders: string[]
  value: string
  default: string
  is_custom: boolean
}

export interface ConversationConfig {
  provider: ConversationProviderId
  source: 'database' | 'default'
  enabled_providers?: ConversationProviderId[]
  gemini_system_prompt?: string
  gemini_system_prompt_default?: string
  gemini_system_prompt_is_custom?: boolean
  gemini_duplex_system_prompt?: string
  gemini_duplex_system_prompt_default?: string
  gemini_duplex_system_prompt_is_custom?: boolean
  prompts?: ConversationPromptItem[]
  user_overrides?: ConversationUserOverrideItem[]
  providers: Record<'elevenlabs' | 'qwen', { ready: boolean; model: string | null; region: string | null }> & {
    // A new frontend can briefly talk to an older backend during rolling deploys.
    fish_audio?: { ready: boolean; model: string | null; region: string | null }
    gemini?: { ready: boolean; model: string | null; region: string | null }
    gemini_duplex?: { ready: boolean; model: string | null; region: string | null }
  }
}

export interface ConversationHistorySummary {
  session_id: string
  provider: ConversationProviderId
  mode?: ConversationMode
  scenario?: {
    content_id?: number | null
    date?: string | null
    theme_zh?: string | null
    theme_en?: string | null
    learner_difficulty?: DifficultyTier
    learner_cefr?: string | null
  } | null
  started_at: string | null
  ended_at: string | null
  duration_seconds: number | null
  transcript_status: 'pending' | 'ready' | 'partial' | 'failed' | 'unavailable'
  message_count: number
  model_ids?: string[]
  model_attribution_complete?: boolean
  correction_mode?: CorrectionMode
  recap_status?: RecapStatus | null
  recap_variant?: RecapVariant | null
  preview?: string
}

export interface ConversationHistoryMessage {
  sequence?: number
  role: 'user' | 'agent'
  text: string
  interrupted?: boolean
}

export interface ConversationHistoryPage {
  items: ConversationHistorySummary[]
  total: number
  page: number
  size: number
  pages: number
}

export interface ConversationHistoryDetail extends ConversationHistorySummary {
  messages: ConversationHistoryMessage[]
}

/* ===== Scenario translation speaking ===== */

export type SpeakingCategoryStatus = 'available' | 'preparing' | 'service_unavailable'

export interface SpeakingCategoryProgress {
  practiced_count: number
  published_count: number
  new_count: number
}

export interface SpeakingCategorySummary {
  id: number | null
  key: string
  title: string
  description: string
  version: number
  status: SpeakingCategoryStatus
  available: boolean
  published_count: number
  required_count: number
  progress: SpeakingCategoryProgress
}

export interface SpeakingCategoryDetail {
  id: number | null
  key: string
  title: string
  description: string
  version: number
}

export interface SpeakingSceneSummary {
  id: number
  slug: string
  title: string
  description: string
  difficulty: string
  setting: string
  communicative_goal: string
  prompt_count: number
}

export interface SpeakingPrompt {
  prompt_id: number
  sequence: number
  chinese_text: string
  communicative_intent: string
  reference_answers: string[]
  key_language: string[]
  difficulty: 'basic' | 'intermediate' | 'advanced'
  subscene_tags: string[]
  register: 'casual' | 'neutral' | 'polite' | 'formal'
  version: number
}

export interface SpeakingSceneDetail {
  scene_id: number
  slug: string
  title: string
  description: string
  setting: string
  user_role: string
  counterpart_role: string
  register: string
  difficulty: string
  communicative_goal: string
  objectives: string[]
  version: number
  prompts?: SpeakingPrompt[]
}

export interface SpeakingDimensionScores {
  semantic_accuracy: number
  grammar: number
  expression_flow: number
  naturalness: number
  context_fit: number
}

export interface SpeakingDiagnosisContrast {
  correct_option: string
  user_option: string
  difference_zh: string
  correct_example: string
  user_example: string
}

export interface SpeakingDiagnosis {
  original: string
  issue_type: string
  problem_zh: string
  contrast: SpeakingDiagnosisContrast | null
}

export interface SpeakingFeedback {
  score: number
  verdict: 'excellent' | 'good' | 'needs_improvement' | 'retry'
  dimension_scores: SpeakingDimensionScores
  corrected_translation: string
  most_natural_version: string
  alternative_versions: string[]
  diagnoses: SpeakingDiagnosis[]
  overall_comment_zh: string
  retry_focus: string
}

export interface SpeakingAttemptResult {
  attempt_id: string
  sequence: number
  transcript: string
  input_mode?: 'voice' | 'text'
  feedback: SpeakingFeedback
  evaluator: {
    model: string | null
    is_deepseek: boolean
  }
  can_advance: boolean
  created_at: string | null
}

export interface SpeakingRecapPrompt {
  sequence: number
  chinese_text: string
  score: number
}

export interface SpeakingSummary {
  score: number
  dimension_scores: SpeakingDimensionScores
  strengths: string[]
  recurring_problems: string[]
  recap_prompts: SpeakingRecapPrompt[]
  narrative_status: 'ready' | 'fallback'
}

export interface SpeakingSession {
  session_id: string
  category: SpeakingCategoryDetail
  scene: SpeakingSceneDetail
  current_sequence: number
  total_sequences: number
  status: 'in_progress' | 'completed'
  prompt: SpeakingPrompt | null
  attempt: SpeakingAttemptResult | null
  summary: SpeakingSummary | null
  summary_status: 'pending' | 'ready' | 'failed' | null
  summary_model?: string | null
}

export interface SpeakingSceneList {
  scenes: SpeakingSceneSummary[]
}

export interface SpeakingCategoryList {
  categories: SpeakingCategorySummary[]
}

/* ===== Feedback ===== */

export type FeedbackStatus = 'pending' | 'accepted' | 'rejected'
export type FeedbackSenderRole = 'user' | 'admin'

export interface FeedbackImageUploadResponse {
  filename: string
  url: string
}

export interface FeedbackMessage {
  id: number
  sender_role: FeedbackSenderRole
  content: string
  image_urls: string[]
  created_at: string | null
}

export interface FeedbackUnreadSummary {
  unread_count: number
  unread_threads: number
  latest_feedback_id: number | null
  latest_status: FeedbackStatus | null
  latest_reward_seconds: number
  latest_preview: string | null
  latest_at: string | null
}

export interface UserFeedbackItem {
  id: number
  content: string
  image_urls: string[]
  status: FeedbackStatus
  reward_seconds: number
  admin_note: string | null
  messages: FeedbackMessage[]
  user_unread_count: number
  admin_unread_count: number
  last_sender_role: FeedbackSenderRole
  last_message_at: string | null
  created_at: string | null
  reviewed_at: string | null
}

export interface UserFeedbackListResponse {
  items: UserFeedbackItem[]
  reward_minutes: number
  unread_count: number
}

/* ===== Mobile OTA & Native Releases ===== */

export interface OtaBundleInfo {
  version: string
  url: string
  sha256: string
  min_native_version: string
  min_native_build: number
  notes: string
  mandatory: boolean
  size_bytes?: number | null
  published_at?: string | null
}

export interface NativeReleaseInfo {
  latest_version: string
  latest_build: number
  min_version: string
  min_build: number
  url: string
  sha256?: string | null
  notes: string
  force_update: boolean
}

export interface AppUpdateCheckResponse {
  action: 'none' | 'ota_update' | 'native_update'
  mandatory: boolean
  ota?: OtaBundleInfo | null
  native?: NativeReleaseInfo | null
}

export interface OtaReleaseNoteEntry {
  version: string
  notes: string
  mandatory: boolean
  published_at?: string | null
}

export interface AppReleaseNotesResponse {
  min_version: string
  current_version?: string | null
  items: OtaReleaseNoteEntry[]
}

export interface AppDownloadPlatformInfo {
  url: string
  latest_version?: string | null
  notes: string
  channel: 'apk' | 'testflight' | 'appstore'
}

export interface AppDownloadsResponse {
  android: AppDownloadPlatformInfo
  ios: AppDownloadPlatformInfo
}

/* ===== Check-in Reminders ===== */

export type NotificationKind =
  | 'morning_theme'
  | 'daily_checkin'
  | 'streak_guard'
  | 'streak_broken'
  | 'inactive_nudge'
  | 'ai_practice'
  | 'feedback_reply'

export interface ReminderSettings {
  reminder_enabled: boolean
  morning_reminder_enabled: boolean
  reminder_time: string
  evening_nudge_enabled: boolean
  evening_nudge_time: string
  ai_practice_reminder_enabled: boolean
  guide_completed?: boolean
}

export interface ReminderSettingsUpdate extends ReminderSettings {
  mark_guide_completed?: boolean
}

export interface ReminderDayPreview {
  date: string
  theme_zh: string | null
  category_zh: string | null
  introduction?: string | null
  is_today: boolean
}

export interface ReminderPlanResponse {
  settings: ReminderSettings
  today: string
  checked_in_today: boolean
  streak_day: number
  consecutive_checkin_days?: number
  days_since_last_checkin?: number | null
  practiced_ai_today?: boolean
  apns_enabled?: boolean
  reward_seconds: number
  next_reward_seconds: number
  days: ReminderDayPreview[]
}

/* ===== 7-Day Travel Training Camp ===== */

export type CampStatus = 'onboarding' | 'active' | 'finished' | 'expired'
export type CampDayState = 'done' | 'today' | 'available' | 'locked'
export type CampReleaseStatus = 'hidden' | 'coming_soon' | 'allowlist' | 'public'
export type CampFreeOpenMode = 'timed' | 'always_free' | 'redeem_only'
export type CampFreeWindowState = 'always_free' | 'scheduled' | 'open' | 'ended' | 'redeem_only'

export interface CampNextBrief {
  slug: string
  episode: number
  icon: string
  title: string
  short_title: string
  level_tag: string
  release_status: CampReleaseStatus
  free_open_mode?: CampFreeOpenMode
  free_open_start_at?: string | null
  free_open_end_at?: string | null
  free_window_state?: CampFreeWindowState
  free_enroll_available?: boolean
  can_enroll: boolean
  preview_only: boolean
}

export interface CampClientMeta {
  slug: string
  episode: number
  icon: string
  title: string
  short_title: string
  eyebrow_en: string
  level_tag: string
  price_cents: number
  original_price_cents: number
  price_configured: boolean
  free_open_mode?: CampFreeOpenMode
  free_open_start_at?: string | null
  free_open_end_at?: string | null
  free_window_state?: CampFreeWindowState
  free_enroll_available?: boolean
  release_status: CampReleaseStatus
  context_label_zh: string
  context_question_zh: string
  context_hint_zh: string
  window_question_zh: string
  destinations: Array<{ key: string; label_zh: string }>
  depart_windows: Array<{ key: string; label_zh: string }>
  disclaimer_zh?: string | null
  phrasebook_title_zh: string
  emergency_eyebrow: string
  emergency_title_zh: string
  emergency_sub_zh?: string | null
  emergency_note_label_zh: string
  emergency_note_default: string
  emergency_privacy_tip_zh?: string | null
  next_camp?: CampNextBrief | null
}

export interface CampBaselineSummary {
  speak_avg: number
  listen_pct: number
  score: number
  scenes_ready: number
  scenes_total: number
}

export interface CampFinalSummary {
  task: number
  intel: number
  resp: number
  fluency: number
  total: number
  level: 'excellent' | 'pass' | 'retry'
  scenes_ready: number
  scenes_total: number
  weak_items: Array<{ id: string; en: string; zh: string; day: number }>
}

export interface CampEnrollmentSummary {
  status: CampStatus
  channel: string
  destination: string | null
  depart_window: string | null
  level?: string
  current_day: number
  completed_days: number
  start_date: string | null
  expires_on: string | null
  days_left: number | null
  today_done: boolean
  today_steps_done: string[]
  makeup_used: boolean
  makeup_available: boolean
  unlock_all: boolean
  baseline: CampBaselineSummary | null
  final: CampFinalSummary | null
  finished_at: string | null
}

export interface CampUserBrief {
  slug: string
  episode?: number
  icon?: string
  title: string
  short_title?: string
  eyebrow_en?: string
  subtitle: string
  level_tag?: string
  price_cents: number
  original_price_cents: number
  price_configured?: boolean
  free_open_mode?: CampFreeOpenMode
  free_open_start_at?: string | null
  free_open_end_at?: string | null
  free_window_state?: CampFreeWindowState
  free_enroll_available?: boolean
  release_status?: CampReleaseStatus
  can_enroll?: boolean
  preview_only?: boolean
  highlights_zh?: string[]
  disclaimer_zh?: string | null
  enrollment: CampEnrollmentSummary | null
}

export interface CampMeResponse {
  visible: boolean
  camps: CampUserBrief[]
}

export interface CampSyllabusItem {
  day: number
  title: string
  icon: string
  subtitle: string
  can_do: string
}

export interface CampStepOverview {
  key: string
  title: string
  minutes: number
  desc: string
}

export interface CampLandingResponse {
  slug: string
  episode?: number
  icon?: string
  title: string
  short_title?: string
  eyebrow_en?: string
  subtitle: string
  level_tag?: string
  content_version: string
  price_cents: number
  original_price_cents: number
  price_configured?: boolean
  free_open_mode?: CampFreeOpenMode
  free_open_start_at?: string | null
  free_open_end_at?: string | null
  free_window_state?: CampFreeWindowState
  free_enroll_available?: boolean
  suggested_price_zh?: string | null
  release_status?: CampReleaseStatus
  can_enroll?: boolean
  preview_only?: boolean
  window_days: number
  makeup_extend_days: number
  disclaimer_zh?: string | null
  next_camp?: CampNextBrief | null
  syllabus: CampSyllabusItem[]
  steps_overview: CampStepOverview[]
  rules_zh: string[]
  fit_zh: string[]
  not_fit_zh: string[]
  enrollment: CampEnrollmentSummary | null
}

export interface CampHomeDayItem {
  day: number
  title: string
  icon: string
  subtitle: string
  can_do: string
  state: CampDayState
  steps_done: string[]
  total_steps: number
  score: number | null
  completed_at: string | null
}

export interface CampHomeResponse {
  camp?: CampClientMeta
  enrollment: CampEnrollmentSummary
  destinations: Array<{ key: string; label_zh: string }>
  depart_windows: Array<{ key: string; label_zh: string }>
  days: CampHomeDayItem[]
  expires_on: string | null
  days_left: number | null
  makeup_available: boolean
  rules_zh: string[]
}

export interface CampReviewItem {
  id: string
  en: string
  zh: string
  hint_zh: string
}

export interface CampExpressionItem {
  id: string
  en: string
  zh: string
  function_zh: string
  slot: { token: string; options: string[]; options_zh?: string[] } | null
  example: string
  tip_zh: string
  replies: Array<{ en: string; zh: string }>
}

export interface CampListeningItem {
  id: string
  audio_en: string
  question_zh: string
  options_zh: string[]
  answer: number
  explain_zh: string
}

export interface CampSpeakingItem {
  id: string
  kind?: string
  scene_zh?: string
  zh_prompt: string
  intent: string
  reference: string[]
  hints?: string[]
}

export interface CampRoleplayTaskMeta {
  id: string
  label_zh: string
  criteria_en?: string
}

export interface CampDayContent {
  day: number
  title: string
  icon: string
  subtitle: string
  can_do: string
  culture_tip_zh?: string | null
  review_items?: CampReviewItem[]
  lifesavers?: Array<{ id: string; en: string; zh: string; when_zh: string }>
  baseline_speaking?: CampSpeakingItem[]
  baseline_listening?: CampListeningItem[]
  destinations?: Array<{ key: string; label_zh: string }>
  depart_windows?: Array<{ key: string; label_zh: string }>
  expressions?: CampExpressionItem[]
  listening?: CampListeningItem[]
  speaking?: CampSpeakingItem[]
  roleplay?: {
    ai_role: string
    user_role: string
    setting: string
    opening_line: string
    tasks: CampRoleplayTaskMeta[]
    complication: { after_user_turn: number; instruction_en: string; label_zh: string }
    lifesaver_hint: string
  }
  final_roleplay?: {
    ai_role: string
    user_role: string
    setting: string
    opening_line: string
    tasks: CampRoleplayTaskMeta[]
    lifesaver_hint: string
  }
  checkin_task?: {
    prompt_zh: string
    suggested: string[]
  }
}

export interface CampAttemptRecord {
  item_id: string
  step: string
  correct: boolean | null
  score: number | null
  hint_level: number
  skipped: boolean
  transcript: string | null
  input_mode: string | null
  feedback: SpeakingFeedback | null
}

export interface CampDayResponse {
  camp?: CampClientMeta
  enrollment: CampEnrollmentSummary
  content: CampDayContent
  progress: {
    day: number
    steps: Record<string, { done_at?: string; score?: number }>
    steps_done: string[]
    completed_at: string | null
    score: number | null
    attempts: Record<string, CampAttemptRecord>
  }
  retake_allowed: boolean
}

export interface CampCheckinFeedback {
  score?: number
  corrected_expression: string
  model_expression: string
  comment_zh: string
  highlights_zh?: string[]
  matched_keywords?: string[]
  suggested_count?: number
}

export interface CampDaySummary {
  day: number
  title: string
  subtitle: string
  can_do: string
  expressions_count: number
  core_expressions: Array<{ id: string; en: string; zh: string }>
  step_scores: Record<string, number>
  completed_days: number
  total_days: number
}

export interface CampSpeakResult {
  attempt_id: number
  day: number
  step: string
  item_id: string
  score: number
  hint_level: number
  skipped: boolean
  transcript: string
  input_mode: string
  feedback: (SpeakingFeedback & { raw_score?: number; hint_penalty?: number }) | CampCheckinFeedback | { matched_keywords?: string[]; suggested_count?: number } | null
}

export interface CampRoleplayStartResponse {
  session_id: string
  day: number
  opening: string
  tasks: Array<{ id: string; label_zh: string }>
  lifesaver_hint?: string | null
  max_user_turns: number
}

export interface CampRoleplayTurnResponse {
  reply: string
  transcript: string
  input_mode: string
  tasks: Record<string, boolean>
  complication_fired: boolean
  complication_label: string | null
  lifesaver_used: boolean
  user_turns: number
  ended: boolean
}

export interface CampRoleplayFinishResponse {
  session_id: string
  passed: boolean
  tasks: Record<string, boolean>
  score: number
  corrections: Array<{ said: string; better: string; why_zh: string }>
  rescue_zh: string
  dims?: { task: number; intel: number; resp: number; fluency: number }
}

export interface CampCheckinResponse {
  completed: boolean
  finished: boolean
  reward_seconds?: number
  score: number
  baseline?: CampBaselineSummary
  final?: CampFinalSummary
  day_summary?: CampDaySummary
  checkin_feedback?: CampCheckinFeedback | null
  checkin_transcript?: string
  enrollment: CampEnrollmentSummary
}

export interface CampReportResponse {
  camp?: CampClientMeta
  enrollment: CampEnrollmentSummary
  baseline: CampBaselineSummary | null
  final: CampFinalSummary | null
  day_scores: Array<{ day: number; title: string; icon: string; score: number | null; completed: boolean }>
  retake_allowed: boolean
  reward_granted: boolean
  certificate: {
    nickname: string
    date: string
    level: 'excellent' | 'pass' | 'retry' | 'in_progress'
    destination: string
    destination_zh: string
    context_label_zh?: string
    camp_title?: string
  }
}

export interface CampPhrasebookResponse {
  camp?: CampClientMeta
  enrollment_status?: CampStatus
  destination: string
  destination_zh: string
  lifesavers: Array<{ id: string; en: string; zh: string; when_zh: string }>
  emergency: Array<{ id: string; en: string; zh: string; use_note?: boolean }>
  days: Array<{
    day: number
    title: string
    icon: string
    expressions: Array<{ id: string; en: string; zh: string; tip_zh: string }>
  }>
}

/* ===== Admin Camp ===== */

export interface AdminCampSettings {
  enabled: boolean
  public: boolean
  coming_soon?: boolean
  release_status?: CampReleaseStatus
  allowlist: string
  slug: string
  episode?: number
  icon?: string
  title: string
  short_title?: string
  level_tag?: string
  suggested_price_zh?: string | null
  disclaimer_zh?: string | null
  next_camp_slug?: string | null
  price_cents: number
  original_price_cents: number
  price_configured?: boolean
  free_open_mode?: CampFreeOpenMode
  free_open_start_at?: string | null
  free_open_end_at?: string | null
  free_window_state?: CampFreeWindowState
  free_enroll_available?: boolean
  content_version: string
}

export interface AdminCampCatalogItem {
  slug: string
  episode: number
  icon: string
  title: string
  short_title: string
  subtitle: string
  level_tag: string
  suggested_price_zh?: string | null
  disclaimer_zh?: string | null
  next_camp_slug?: string | null
  content_version: string
  settings: {
    slug: string
    enabled: boolean
    public: boolean
    coming_soon: boolean
    release_status: CampReleaseStatus
    allowlist: string
    price_cents: number
    original_price_cents: number
    price_configured: boolean
    free_open_mode?: CampFreeOpenMode
    free_open_start_at?: string | null
    free_open_end_at?: string | null
    free_window_state?: CampFreeWindowState
    free_enroll_available?: boolean
  }
  stats: {
    students_total: number
    active_students: number
    finished_students: number
    orders_total: number
    codes_total: number
    codes_used: number
    codes_unused: number
  }
}

export interface AdminCampCatalogResponse {
  items: AdminCampCatalogItem[]
}

export interface AdminCampOverview {
  funnel: Array<{ key: string; label: string; count: number }>
  by_channel: { free: number; redeem: number; admin: number }
  daily: Array<{ date: string; enrolls: number; checkins: number }>
  codes: { total: number; used: number }
  totals: { enrolled: number; finished: number; passed: number; orders: number }
}

export interface AdminCampOrderItem {
  order_no: string
  user: { openid: string; openid_masked: string; nickname: string; account_label: string; account_type: string }
  channel: string
  amount_cents: number
  original_cents: number
  redeem_code_masked: string | null
  status: string
  client_platform: string | null
  created_at: string | null
}

export interface AdminCampStudentItem {
  openid: string
  openid_masked: string
  nickname: string
  account_label: string
  account_type: string
  phone?: string | null
  email?: string | null
  channel: string
  enrolled_at: string | null
  destination: string | null
  destination_zh?: string | null
  context_label_zh?: string
  level?: string
  status: CampStatus
  completed_days: number
  day0_completed?: boolean
  current_day: number
  current_day_steps_done?: number
  current_day_steps_total?: number
  days_summary?: Array<{
    day: number
    status: 'completed' | 'in_progress' | 'not_started'
    steps_done: number
    steps_total: number
    score: number | null
  }>
  unlock_all: boolean
  expires_on: string | null
  last_active_at: string | null
  baseline_score: number | null
  final_score: number | null
  final_level: string | null
}

export interface AdminCampStudentDetail {
  user: {
    openid: string
    openid_masked: string
    nickname: string
    account_label: string
    account_type: string
    phone?: string | null
    email?: string | null
  }
  camp?: { slug: string; title: string; context_label_zh: string }
  summary?: {
    completed_days: number
    day0_completed: boolean
    current_day: number
    total_steps_done: number
    total_steps: number
    total_attempts: number
    total_roleplays: number
    avg_day_score: number | null
    days_left: number | null
  }
  enrollment: {
    id: number
    status: CampStatus
    channel: string
    destination: string | null
    destination_zh?: string | null
    depart_window: string | null
    level?: string
    start_date: string | null
    expires_on: string | null
    makeup_used: boolean
    unlock_all: boolean
    baseline: CampBaselineSummary | null
    final: CampFinalSummary | null
    finished_at: string | null
    last_active_at: string | null
    created_at: string | null
  }
  days: Array<{
    day: number
    title: string
    steps: Record<string, { done_at?: string; score?: number }>
    required_steps?: string[]
    steps_detail?: Array<{
      key: string
      label: string
      done: boolean
      done_at: string | null
      score: number | null
    }>
    steps_done?: number
    steps_total?: number
    status?: 'completed' | 'in_progress' | 'not_started'
    unlocked?: boolean
    attempt_count?: number
    roleplay_count?: number
    started_at: string | null
    completed_at: string | null
    score: number | null
  }>
  attempts: Array<{
    id: number
    day: number
    step: string
    step_label?: string
    item_id: string
    prompt_zh?: string | null
    correct: boolean | null
    score: number | null
    hint_level: number
    skipped: boolean
    transcript: string | null
    input_mode: string | null
    created_at: string | null
  }>
  roleplays: Array<{
    id: string
    day: number
    status: string
    turns: Array<{ role: 'ai' | 'user'; text: string; at: string; mode?: string }>
    tasks: Record<string, boolean>
    complication_fired: boolean
    lifesaver_used: boolean
    user_turns: number
    passed: boolean | null
    result: { score?: number; corrections?: Array<{ said: string; better: string; why_zh: string }>; rescue_zh?: string } | null
    created_at: string | null
    ended_at: string | null
  }>
  funnel_timeline: Array<{ event: string; at: string | null; metadata: Record<string, unknown> }>
}

export interface AdminCampRedeemCodeItem {
  code_masked: string
  batch: string | null
  note: string | null
  used_by: string | null
  used_at: string | null
  created_at: string | null
}

export interface SentenceFavoriteOut {
  id: number
  text: string
  translation: string | null
  note: string | null
  source_type: string
  source_label: string | null
  created_at: string | null
}

export interface AccountDeleteRequest {
  reasons: string[]
  comment?: string | null
}

export interface AccountDeleteResponse {
  status: string
  deleted_at: string
}

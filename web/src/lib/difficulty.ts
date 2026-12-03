export type DifficultyTier = 'beginner' | 'intermediate' | 'advanced'

export const SURVEY_VERSION = 'v1'

export type LearningScenarioId = 'daily' | 'work' | 'drama' | 'study' | 'habit'

export interface LearningScenarioOption {
  id: LearningScenarioId
  title: string
  desc: string
}

export const LEARNING_SCENARIOS: LearningScenarioOption[] = [
  { id: 'daily', title: '日常出行与生活沟通', desc: '点餐、问路、看病、闲聊等高频表达' },
  { id: 'work', title: '职场汇报与会议讨论', desc: '表达观点、委婉协商、同步项目进度' },
  { id: 'drama', title: '追剧看电影积累地道表达', desc: '听懂母语者真实俚语、情绪与语气词' },
  { id: 'study', title: '校园 / 海外留学生活', desc: '课堂研讨发言、小组协作与社交破冰' },
  { id: 'habit', title: '每天 5 分钟保持语感', desc: '碎片时间跟读复习，不想完全生疏' },
]

const SCENARIO_TITLE_MAP: Record<string, string> = Object.fromEntries(
  LEARNING_SCENARIOS.map((s) => [s.id, s.title]),
)

export function scenarioLabel(id: string): string {
  return SCENARIO_TITLE_MAP[id] ?? id
}

export interface DifficultyOption {
  tier: DifficultyTier
  label: string
  cefr: string
  cefrCode: string
  shortLabel: string
  summary: string
  samples: string[]
}

export const DIFFICULTY_OPTIONS: DifficultyOption[] = [
  {
    tier: 'beginner',
    label: '初级',
    cefr: 'A1–A2',
    cefrCode: 'A1-A2',
    shortLabel: '初级 A1–A2',
    summary: '日常高频基础表达，句式短直清晰、容易开口',
    samples: ['For here or to go?', 'Take your time.'],
  },
  {
    tier: 'intermediate',
    label: '中级',
    cefr: 'B1–B2',
    cefrCode: 'B1-B2',
    shortLabel: '中级 B1–B2',
    summary: '自然地道的日常与职场表达，适合持续进阶',
    samples: ['play it by ear', 'meet halfway'],
  },
  {
    tier: 'advanced',
    label: '高级',
    cefr: 'C1–C2',
    cefrCode: 'C1-C2',
    shortLabel: '高级 C1–C2',
    summary: '高阶习语、职场博弈与母语级细腻语气词',
    samples: ['play devil\'s advocate', 'read between the lines'],
  },
]

const OPTION_MAP: Record<DifficultyTier, DifficultyOption> = {
  beginner: DIFFICULTY_OPTIONS[0],
  intermediate: DIFFICULTY_OPTIONS[1],
  advanced: DIFFICULTY_OPTIONS[2],
}

export function normalizeDifficultyTier(value?: string | null): DifficultyTier {
  if (value === 'beginner' || value === 'intermediate' || value === 'advanced') {
    return value
  }
  return 'intermediate'
}

export function difficultyMeta(
  tier?: string | null,
  cefrOverride?: string | null,
): {
  tier: DifficultyTier
  label: string
  cefr: string
  badgeText: string
  pillClass: string
} {
  const normalized = normalizeDifficultyTier(tier)
  const info = OPTION_MAP[normalized]
  const cefr = cefrOverride?.trim() ? cefrOverride.replace('-', '–') : info.cefr
  return {
    tier: normalized,
    label: info.label,
    cefr,
    badgeText: `${cefr} · ${info.label}`,
    pillClass: `difficulty-pill is-${normalized}`,
  }
}

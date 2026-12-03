export type DifficultyTier = 'beginner' | 'intermediate' | 'advanced'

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

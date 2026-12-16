import type {
  ConversationRecapPayload,
  ConversationRecapUpgradeItem,
  ConversationRecapVocabItem,
  RecapVariant,
} from '../../types/api'

export const CARD_WIDTH = 1080
export const CARD_HEIGHT = 1350

export const CARD_PAD_TOP = 62
export const CARD_PAD_X = 68
export const CARD_PAD_BOTTOM = 52
export const CARD_INNER_WIDTH = CARD_WIDTH - CARD_PAD_X * 2

export const CARD_FONT_FAMILY =
  "'Host Grotesk', 'Instrument Sans', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', system-ui, sans-serif"

export const BUBBLE_PALETTE = {
  cream: '#fffdf5',
  paper: '#ffffff',
  ink: '#253044',
  outline: '#252b3a',
  violet: '#6434df',
  violetSoft: '#f2ecff',
  mint: '#9bf1cd',
  mintSoft: '#e8fbf2',
  amber: '#ffd05b',
  amberSoft: '#fff7de',
  pink: '#ff78c5',
  pinkSoft: '#ffeaf6',
  muted: '#59657c',
  borderMuted: '#d6deec',
} as const

export interface RenderedRecapCard {
  blob: Blob
  dataUrl: string
  width: number
  height: number
  filename: string
  payload: ConversationRecapPayload
}

export function variantBadgeLabel(variant: RecapVariant): string {
  switch (variant) {
    case 'coach':
      return '实时教练复盘'
    case 'light':
      return '开口小卡片'
    case 'open_mic':
      return '开口热身卡'
    default:
      return '今日开口复盘'
  }
}

export function formatRecapDuration(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds || 0))
  const mins = Math.floor(safe / 60)
  const secs = safe % 60
  if (mins === 0) return `${secs} 秒`
  return secs > 0 ? `${mins} 分 ${secs} 秒` : `${mins} 分钟`
}

export function expressionTagLabel(sourceType: 'scene' | 'transcript' | 'upgrade'): string {
  if (sourceType === 'scene') return '场景目标'
  if (sourceType === 'upgrade') return '升级表达'
  return '原声亮点'
}

export function buildRecapFilename(payload: ConversationRecapPayload): string {
  const safeDate = (payload.date || 'today').replace(/[^0-9-]/g, '') || 'today'
  return `easyspeak-recap-${safeDate}-${payload.variant}.png`
}

export function formatRecapTheme(payload: ConversationRecapPayload): string {
  let themeEn = ''
  let themeZh = ''
  if (typeof payload.theme === 'string') {
    themeZh = payload.theme.trim()
  } else if (payload.theme && typeof payload.theme === 'object') {
    if (typeof payload.theme.en === 'string') themeEn = payload.theme.en.trim()
    if (typeof payload.theme.zh === 'string') themeZh = payload.theme.zh.trim()
  }
  if (payload.mode === 'topic') {
    if (themeEn && themeZh && themeEn !== themeZh) {
      return `场景实战 · ${themeEn}（${themeZh}）`
    }
    const label = themeZh || themeEn
    return label ? `场景实战 · ${label}` : '场景实战'
  }
  return payload.correction_mode === 'coach'
    ? '自由对话 · 实时教练模式'
    : '自由对话 · 沉浸畅聊模式'
}

export function resolveRecapHeadline(payload: ConversationRecapPayload): {
  en: string
  zh: string
  highlights: string[]
} {
  if (payload.headline && typeof payload.headline.en === 'string' && payload.headline.en.trim()) {
    return {
      en: payload.headline.en.trim(),
      zh: typeof payload.headline.zh === 'string' ? payload.headline.zh.trim() : '',
      highlights: Array.isArray(payload.headline.highlights) ? payload.headline.highlights : [],
    }
  }
  const starter = payload.starters?.find((item) => typeof item?.en === 'string' && item.en.trim())
  if (starter) {
    return {
      en: starter.en.trim(),
      zh: typeof starter.zh === 'string' ? starter.zh.trim() : '',
      highlights: [],
    }
  }
  return {
    en: 'Today I practiced speaking English out loud.',
    zh: '今天勇敢开口练了英语。',
    highlights: [],
  }
}

export function resolveRecapUpgrades(payload: ConversationRecapPayload): ConversationRecapUpgradeItem[] {
  if (Array.isArray(payload.upgrades) && payload.upgrades.length > 0) {
    return payload.upgrades.filter((item) => Boolean(item?.you_said?.trim() && item?.better?.trim()))
  }
  if (payload.coach?.you_said?.trim() && payload.coach?.better?.trim()) {
    return [{
      you_said: payload.coach.you_said,
      better: payload.coach.better,
      note: payload.coach.note || '',
    }]
  }
  if (payload.light?.based_on?.trim()) {
    const headline = resolveRecapHeadline(payload)
    return [{
      you_said: payload.light.based_on,
      better: headline.en,
      note: payload.note || headline.zh,
    }]
  }
  return []
}

export function resolveRecapVocab(payload: ConversationRecapPayload): ConversationRecapVocabItem[] {
  if (Array.isArray(payload.vocab) && payload.vocab.length > 0) {
    return payload.vocab.filter((item) => Boolean(item?.term?.trim()))
  }
  if (Array.isArray(payload.expressions) && payload.expressions.length > 0) {
    return payload.expressions
      .filter((item) => Boolean(item?.en?.trim()))
      .map((item) => ({ term: item.en, zh: item.zh || '' }))
  }
  return []
}

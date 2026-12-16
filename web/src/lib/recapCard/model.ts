import type { ConversationRecapPayload, RecapVariant } from '../../types/api'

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

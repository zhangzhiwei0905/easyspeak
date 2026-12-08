import type { DifficultyTier } from './difficulty'
import { formatDateTime } from './format'
import { PUBLICATION_LABELS } from './publicationState'
import type {
  AuditDimensionScores,
  AuditStatus,
  ContentRevision,
} from '../types/admin'

export type ReviewDrawerTab = 'diff' | 'phrases' | 'words'

export interface DayReviewGroup {
  date: string
  items: ContentRevision[]
}

export const REVISION_STATUS_LABELS: Record<ContentRevision['status'], string> = {
  pending: PUBLICATION_LABELS.pending,
  approved: PUBLICATION_LABELS.approved,
  released: PUBLICATION_LABELS.published,
  rejected: PUBLICATION_LABELS.rejected,
}

export const GENERATION_KIND_LABELS: Record<string, string> = {
  preview: '预览生成',
  regenerate: '手动生成',
  autofill: '自动补货',
}

export const COVER_STATUS_LABELS: Record<NonNullable<ContentRevision['cover_status']>, string> = {
  running: '生成中',
  done: '已生成',
  failed: '生成失败',
  not_generated: '未生成',
}

export const AUDIT_DIMENSIONS: Array<{ key: keyof AuditDimensionScores; label: string }> = [
  { key: 'topic_relevance', label: '主题' },
  { key: 'difficulty_fit', label: '难度' },
  { key: 'authenticity', label: '地道' },
  { key: 'quiz_readiness', label: '出题' },
  { key: 'accuracy', label: '严谨' },
]

export const AUDIT_FILTER_OPTIONS: Array<{ value: string; label: string }> = [
  { value: '', label: '全部' },
  { value: 'revised', label: 'AI 已精修' },
  { value: 'pass', label: 'AI 复审通过' },
  { value: 'flag', label: 'AI 预警' },
  { value: 'unaudited', label: '待 AI 复审' },
  { value: 'reverted', label: '已恢复原稿' },
]

export const TIER_RANK: Record<DifficultyTier, number> = {
  beginner: 0,
  intermediate: 1,
  advanced: 2,
}

export function revisionActivityMs(item: ContentRevision): number {
  const candidates = [item.created_at, item.status === 'approved' ? item.reviewed_at : null, item.audit?.created_at]
  let best = 0
  for (const ts of candidates) {
    if (!ts) continue
    const parsed = Date.parse(ts)
    if (Number.isFinite(parsed) && parsed > best) best = parsed
  }
  return best
}

export function dedupeActiveRevisions(items: ContentRevision[]): ContentRevision[] {
  const winners = new Map<string, ContentRevision>()
  for (const item of items) {
    const key = `${item.date}::${item.difficulty ?? 'intermediate'}`
    const prev = winners.get(key)
    if (!prev) {
      winners.set(key, item)
      continue
    }
    const prevMs = revisionActivityMs(prev)
    const curMs = revisionActivityMs(item)
    if (curMs > prevMs || (curMs === prevMs && item.status === 'pending' && prev.status !== 'pending')) {
      winners.set(key, item)
    }
  }
  const keepIds = new Set(Array.from(winners.values()).map((it) => it.id))
  return items.filter((it) => keepIds.has(it.id))
}

export function scoreTone(score: number | null | undefined): 'high' | 'mid' | 'low' {
  if (score == null) return 'mid'
  if (score >= 85) return 'high'
  if (score >= 75) return 'mid'
  return 'low'
}

export function coverStatus(item: ContentRevision): NonNullable<ContentRevision['cover_status']> {
  return item.cover_status ?? 'not_generated'
}

export function formatGenerationMeta(item: ContentRevision): string {
  if (item.generation_time_source === 'generation_job') {
    const ts = item.generation_finished_at || item.generation_started_at
    const timeText = ts ? formatDateTime(ts) : '已记录'
    const kindText = item.generation_kind ? (GENERATION_KIND_LABELS[item.generation_kind] ?? item.generation_kind) : ''
    const modelText = item.generation_model || ''
    return `生成：${[timeText, modelText || kindText].filter(Boolean).join(' · ')}`
  }
  if (item.generation_time_source === 'legacy_content' && item.original_stored_at) {
    return `入库：${formatDateTime(item.original_stored_at)}`
  }
  return `创建：${formatDateTime(item.created_at)}`
}

export function statusPillClass(status: ContentRevision['status']): string {
  if (status === 'released') return 'admin-pill is-published'
  if (status === 'approved') return 'admin-pill is-approved'
  if (status === 'pending') return 'admin-pill is-pending'
  return 'admin-pill is-rejected'
}

export function getAuditBadge(item: ContentRevision): { label: string; className: string } {
  const state: AuditStatus = item.audit_status ?? 'unaudited'
  const audit = item.audit
  if (state === 'pass') {
    return {
      label: `AI 复审通过 · ${audit?.overall_score ?? '-'}分`,
      className: 'admin-pill is-published',
    }
  }
  if (state === 'revised') {
    const replaced = (audit?.replaced_phrase_count ?? 0) + (audit?.replaced_word_count ?? 0)
    const scoreText = audit?.post_revision_score != null
      ? `${audit.overall_score} → ${audit.post_revision_score}分`
      : `${audit?.overall_score ?? '-'}分`
    return {
      label: `AI 已精修（换 ${replaced} 条）· ${scoreText}`,
      className: 'admin-pill is-pending',
    }
  }
  if (state === 'flag') {
    return {
      label: `AI 预警 · ${audit?.overall_score ?? '-'}分`,
      className: 'admin-pill is-rejected',
    }
  }
  if (state === 'reverted') {
    return {
      label: audit ? `已恢复原稿 · 初评 ${audit.overall_score}分` : '已恢复原稿',
      className: 'admin-pill is-neutral',
    }
  }
  return {
    label: '待 AI 复审',
    className: 'admin-pill is-neutral',
  }
}

export function shanghaiCalendarDate(offsetDays = 0): string {
  let baseStr: string
  try {
    baseStr = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date())
  } catch {
    baseStr = new Date().toISOString().slice(0, 10)
  }
  if (offsetDays === 0) return baseStr
  const [y, m, d] = baseStr.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + offsetDays)).toISOString().slice(0, 10)
}

export function relativeDayTag(dateStr: string): '今日' | '明日' | null {
  if (dateStr === shanghaiCalendarDate(0)) return '今日'
  if (dateStr === shanghaiCalendarDate(1)) return '明日'
  return null
}

export function leadRevisionOfDay(items: ContentRevision[]): ContentRevision {
  return items.find((it) => it.difficulty === 'intermediate') ?? items[0]
}

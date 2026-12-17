import type { DifficultyTier } from './difficulty'
import { formatDateTime } from './format'
import { PUBLICATION_LABELS } from './publicationState'
import type {
  AuditDimensionScores,
  AuditStatus,
  ContentRevision,
  DayReviewSummary,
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
  replace_theme: '替换主题',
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

export const REVIEW_STATUS_TABS: Array<{ value: string; label: string }> = [
  { value: 'active', label: '待处理' },
  { value: 'pending', label: '待评审' },
  { value: 'approved', label: '已评审未发布' },
  { value: 'released', label: '已发布' },
  { value: 'rejected', label: '已驳回' },
]

export const AUDIT_FILTER_OPTIONS: Array<{ value: string; label: string }> = [
  { value: '', label: '全部 AI 评审' },
  { value: 'pending_audit', label: '待 AI 评审' },
  { value: 'passed', label: 'AI 评审通过' },
  { value: 'flag', label: 'AI 预警' },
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
      label: `AI 评审通过 · ${audit?.overall_score ?? '-'}分`,
      className: 'admin-pill is-published',
    }
  }
  if (state === 'revised') {
    const replaced = (audit?.replaced_phrase_count ?? 0) + (audit?.replaced_word_count ?? 0)
    const scoreText = audit?.post_revision_score != null
      ? `${audit.overall_score} → ${audit.post_revision_score}分`
      : `${audit?.overall_score ?? '-'}分`
    return {
      label: `AI 评审通过（精修 ${replaced} 处）· ${scoreText}`,
      className: 'admin-pill is-published',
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
      label: audit ? `待 AI 评审（已恢复原稿 · 初评 ${audit.overall_score}分）` : '待 AI 评审（已恢复原稿）',
      className: 'admin-pill is-neutral',
    }
  }
  return {
    label: '待 AI 评审',
    className: 'admin-pill is-neutral',
  }
}

export interface DayReviewConclusion {
  generation: {
    generatedCount: number
    totalTiers: number
    generatingCount: number
    isComplete: boolean
    label: string
    tone: 'ok' | 'warn' | 'pending'
    coverFlag: 'failed' | 'running' | null
  }
  ai: {
    state: 'passed' | 'pending_audit' | 'flag'
    label: string
    detail: string
    pillClass: string
  }
  review: {
    state: ContentRevision['status']
    label: string
    detail: string
    pillClass: string
  }
}

export function summarizeDayReview(
  group: DayReviewGroup,
  serverSummary?: DayReviewSummary,
): DayReviewConclusion {
  const uniqueTiers = new Set(group.items.map((it) => it.difficulty ?? 'intermediate'))
  const totalTiers = serverSummary?.total_tiers || 3
  const generatedCount = serverSummary ? serverSummary.generated_count : uniqueTiers.size
  const generatingCount = serverSummary
    ? serverSummary.generating_count
    : group.items.filter((it) => it.generation_status === 'running').length

  const coverFlag: 'failed' | 'running' | null = group.items.some((it) => coverStatus(it) === 'failed')
    ? 'failed'
    : group.items.some((it) => coverStatus(it) === 'running')
      ? 'running'
      : null

  const generation = generatingCount > 0
    ? {
        generatedCount,
        totalTiers,
        generatingCount,
        isComplete: false,
        label: `生成中 ${generatedCount}/${totalTiers}`,
        tone: 'pending' as const,
        coverFlag,
      }
    : generatedCount >= totalTiers
      ? {
          generatedCount,
          totalTiers,
          generatingCount,
          isComplete: true,
          label: `已生成 ${generatedCount}/${totalTiers}`,
          tone: 'ok' as const,
          coverFlag,
        }
      : {
          generatedCount,
          totalTiers,
          generatingCount,
          isComplete: false,
          label: `待补全 ${generatedCount}/${totalTiers}`,
          tone: 'warn' as const,
          coverFlag,
        }

  const auditedItems = group.items.filter(
    (it) => it.audit_status === 'pass' || it.audit_status === 'revised' || it.audit_status === 'flag',
  )
  const auditedCount = serverSummary ? serverSummary.audited_count : auditedItems.length
  const aiPassCount = serverSummary
    ? serverSummary.ai_pass_count
    : auditedItems.filter((it) => it.audit_status === 'pass' || it.audit_status === 'revised').length
  const aiFlagCount = serverSummary
    ? serverSummary.ai_flag_count
    : auditedItems.filter((it) => it.audit_status === 'flag').length
  const replacedTotal = serverSummary
    ? serverSummary.replaced_total
    : auditedItems.reduce(
        (acc, it) => acc + (it.audit?.replaced_phrase_count ?? 0) + (it.audit?.replaced_word_count ?? 0),
        0,
      )
  const fallbackScores = auditedItems
    .map((it) => it.audit?.post_revision_score ?? it.audit?.overall_score)
    .filter((val): val is number => typeof val === 'number')
  const avgScore = serverSummary
    ? serverSummary.avg_score
    : fallbackScores.length > 0
      ? Math.round(fallbackScores.reduce((a, b) => a + b, 0) / fallbackScores.length)
      : null

  const ai: DayReviewConclusion['ai'] = aiFlagCount > 0
    ? {
        state: 'flag',
        label: 'AI 预警',
        detail: `${aiFlagCount} 档需关注`,
        pillClass: 'admin-pill is-rejected',
      }
    : generatedCount > 0 && auditedCount >= generatedCount && aiPassCount >= generatedCount
      ? {
          state: 'passed',
          label: 'AI 评审通过',
          detail: [
            avgScore != null ? `${avgScore}分` : '',
            replacedTotal > 0 ? `精修 ${replacedTotal} 处` : '',
          ].filter(Boolean).join(' · '),
          pillClass: 'admin-pill is-published',
        }
      : {
          state: 'pending_audit',
          label: '待 AI 评审',
          detail: auditedCount > 0 ? `已评 ${auditedCount}/${generatedCount} 档` : '尚未评审',
          pillClass: 'admin-pill is-neutral',
        }

  const pendingCount = group.items.filter((it) => it.status === 'pending').length
  const approvedCount = group.items.filter((it) => it.status === 'approved').length
  const releasedCount = group.items.filter((it) => it.status === 'released').length

  const review: DayReviewConclusion['review'] = pendingCount > 0
    ? {
        state: 'pending',
        label: REVISION_STATUS_LABELS.pending,
        detail: approvedCount > 0
          ? `${pendingCount} 待评 · ${approvedCount} 待发布`
          : group.items.length > 1 && pendingCount < group.items.length
            ? `${pendingCount}/${group.items.length} 档待评`
            : '',
        pillClass: statusPillClass('pending'),
      }
    : approvedCount > 0
      ? {
          state: 'approved',
          label: REVISION_STATUS_LABELS.approved,
          detail: '',
          pillClass: statusPillClass('approved'),
        }
      : releasedCount > 0
        ? {
            state: 'released',
            label: REVISION_STATUS_LABELS.released,
            detail: '',
            pillClass: statusPillClass('released'),
          }
        : {
            state: 'rejected',
            label: REVISION_STATUS_LABELS.rejected,
            detail: '',
            pillClass: statusPillClass('rejected'),
          }

  return { generation, ai, review }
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

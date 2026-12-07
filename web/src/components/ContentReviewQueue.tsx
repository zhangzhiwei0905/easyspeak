import { useEffect, useMemo, useState } from 'react'
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Loader2,
  RefreshCw,
  RotateCcw,
  Sparkles,
  X,
} from 'lucide-react'
import { adminApi } from '../lib/adminApi'
import { DIFFICULTY_OPTIONS, difficultyMeta, type DifficultyTier } from '../lib/difficulty'
import { formatDateTime } from '../lib/format'
import { PUBLICATION_LABELS } from '../lib/publicationState'
import { toast } from '../lib/toast'
import { useAdminApi } from '../hooks/useAdminApi'
import type {
  AuditDimensionScores,
  AuditItemReview,
  AuditPhraseBefore,
  AuditReplacementPreview,
  AuditStatus,
  AuditWordBefore,
  BatchRevisionReviewResponse,
  ContentRevision,
} from '../types/admin'
import ThemeCover from './ThemeCover'

const STATUS: Record<ContentRevision['status'], string> = {
  pending: PUBLICATION_LABELS.pending,
  approved: PUBLICATION_LABELS.approved,
  released: PUBLICATION_LABELS.published,
  rejected: PUBLICATION_LABELS.rejected,
}

const GENERATION_KIND: Record<string, string> = {
  preview: '预览生成',
  regenerate: '手动生成',
  autofill: '自动补货',
}

const COVER_STATUS: Record<NonNullable<ContentRevision['cover_status']>, string> = {
  running: '生成中',
  done: '已生成',
  failed: '生成失败',
  not_generated: '未生成',
}

const AUDIT_DIMENSIONS: Array<{ key: keyof AuditDimensionScores; label: string }> = [
  { key: 'topic_relevance', label: '主题' },
  { key: 'difficulty_fit', label: '难度' },
  { key: 'authenticity', label: '地道' },
  { key: 'quiz_readiness', label: '出题' },
  { key: 'accuracy', label: '严谨' },
]

const AUDIT_FILTER_OPTIONS: Array<{ value: string; label: string }> = [
  { value: '', label: '全部' },
  { value: 'revised', label: 'AI 已精修' },
  { value: 'pass', label: 'AI 复审通过' },
  { value: 'flag', label: 'AI 预警' },
  { value: 'unaudited', label: '待 AI 复审' },
  { value: 'reverted', label: '已恢复原稿' },
]

type DrawerTab = 'diff' | 'phrases' | 'words'

const TIER_RANK: Record<DifficultyTier, number> = {
  beginner: 0,
  intermediate: 1,
  advanced: 2,
}

function revisionActivityMs(item: ContentRevision): number {
  const candidates = [item.created_at, item.status === 'approved' ? item.reviewed_at : null, item.audit?.created_at]
  let best = 0
  for (const ts of candidates) {
    if (!ts) continue
    const parsed = Date.parse(ts)
    if (Number.isFinite(parsed) && parsed > best) best = parsed
  }
  return best
}

function dedupeActiveRevisions(items: ContentRevision[]): ContentRevision[] {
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

function scoreTone(score: number | null | undefined): 'high' | 'mid' | 'low' {
  if (score == null) return 'mid'
  if (score >= 85) return 'high'
  if (score >= 75) return 'mid'
  return 'low'
}

function coverStatus(item: ContentRevision) {
  return item.cover_status ?? 'not_generated'
}

function formatGenerationMeta(item: ContentRevision) {
  if (item.generation_time_source === 'generation_job') {
    const ts = item.generation_finished_at || item.generation_started_at
    const timeText = ts ? formatDateTime(ts) : '已记录'
    const kindText = item.generation_kind ? (GENERATION_KIND[item.generation_kind] ?? item.generation_kind) : ''
    const modelText = item.generation_model || ''
    return `生成：${[timeText, modelText || kindText].filter(Boolean).join(' · ')}`
  }
  if (item.generation_time_source === 'legacy_content' && item.original_stored_at) {
    return `入库：${formatDateTime(item.original_stored_at)}`
  }
  return `创建：${formatDateTime(item.created_at)}`
}

function statusPillClass(status: ContentRevision['status']) {
  if (status === 'released') return 'admin-pill is-published'
  if (status === 'approved') return 'admin-pill is-approved'
  if (status === 'pending') return 'admin-pill is-pending'
  return 'admin-pill is-rejected'
}

function getAuditBadge(item: ContentRevision): { label: string; className: string } {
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

export default function ContentReviewQueue({
  onAuditDay,
  refreshSignal = 0,
}: {
  onAuditDay?: (dateStr: string) => void
  refreshSignal?: number
} = {}) {
  const [page, setPage] = useState(1)
  const [status, setStatus] = useState('active')
  const [difficulty, setDifficulty] = useState('')
  const [auditState, setAuditState] = useState('')
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [drawerTabs, setDrawerTabs] = useState<Record<string, DrawerTab>>({})
  const [dayTierFocus, setDayTierFocus] = useState<Record<string, DifficultyTier | 'all'>>({})
  const [highlightKey, setHighlightKey] = useState<string | null>(null)
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [batchRejectOpen, setBatchRejectOpen] = useState(false)
  const [batchRejectReason, setBatchRejectReason] = useState('')
  const [batchError, setBatchError] = useState<string | null>(null)
  const [batchBusy, setBatchBusy] = useState<'publish' | 'reject' | null>(null)
  const [quickBusyId, setQuickBusyId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [coverBusy, setCoverBusy] = useState(false)
  const [revertBusy, setRevertBusy] = useState(false)
  const [reason, setReason] = useState('')

  const list = useAdminApi<{ items: ContentRevision[]; total: number }>(
    () => adminApi.get(
      `/admin/content/revisions?page=${page}&limit=20${status ? `&status=${status}` : ''}${difficulty ? `&difficulty=${difficulty}` : ''}${auditState ? `&audit_state=${auditState}` : ''}`,
    ),
    [page, status, difficulty, auditState, refreshSignal],
  )
  const detail = useAdminApi<ContentRevision | null>(
    () => (expandedId ? adminApi.get(`/admin/content/revisions/${expandedId}`) : Promise.resolve(null)),
    [expandedId],
  )

  const refreshList = list.refresh
  useEffect(() => {
    const timer = window.setInterval(() => { if (!document.hidden) refreshList() }, 30000)
    return () => clearInterval(timer)
  }, [refreshList])

  const items = useMemo(() => {
    const raw = list.data?.items ?? []
    return status === 'active' ? dedupeActiveRevisions(raw) : raw
  }, [list.data?.items, status])
  const dayGroups = useMemo(() => {
    const map = new Map<string, ContentRevision[]>()
    for (const item of items) {
      const group = map.get(item.date)
      if (group) group.push(item)
      else map.set(item.date, [item])
    }
    return Array.from(map.entries()).map(([dateStr, groupItems]) => {
      const sorted = [...groupItems].sort((a, b) => {
        const ra = TIER_RANK[a.difficulty ?? 'intermediate'] ?? 9
        const rb = TIER_RANK[b.difficulty ?? 'intermediate'] ?? 9
        return ra - rb
      })
      return { date: dateStr, items: sorted }
    })
  }, [items])
  const pendingIds = items.filter((item) => item.status === 'pending').map((item) => item.id)
  const allPendingSelected = pendingIds.length > 0 && pendingIds.every((id) => selectedIds.includes(id))
  const totalPages = Math.max(1, Math.ceil((list.data?.total ?? 0) / 20))
  const visiblePage = Math.min(page, totalPages)

  useEffect(() => {
    setSelectedIds([])
    setBatchRejectOpen(false)
    setBatchError(null)
    setDayTierFocus({})
  }, [page, status, difficulty, auditState])

  useEffect(() => {
    const valid = new Set(pendingIds)
    setSelectedIds((current) => current.filter((id) => valid.has(id)))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list.data])

  const row = detail.data?.id === expandedId ? detail.data : null
  const rowCoverStatus = row ? coverStatus(row) : 'not_generated'
  const refreshDetail = detail.refresh

  useEffect(() => {
    if (!expandedId || rowCoverStatus !== 'running') return
    const timer = window.setInterval(() => { if (!document.hidden) refreshDetail() }, 3000)
    return () => window.clearInterval(timer)
  }, [refreshDetail, rowCoverStatus, expandedId])

  const toggleSelection = (id: string, checked: boolean) => {
    setSelectedIds((current) => (
      checked ? [...new Set([...current, id])] : current.filter((item) => item !== id)
    ))
    setBatchError(null)
  }

  const toggleAllPending = () => {
    setSelectedIds(allPendingSelected ? [] : pendingIds)
    setBatchRejectOpen(false)
    setBatchError(null)
  }

  const toggleExpand = (item: ContentRevision, targetTab?: DrawerTab, focusKey?: string) => {
    if (!targetTab && expandedId === item.id) {
      setExpandedId(null)
      setHighlightKey(null)
      setReason('')
      return
    }
    const replaced = (item.audit?.replaced_phrase_count ?? 0) + (item.audit?.replaced_word_count ?? 0)
    const defaultTab: DrawerTab = replaced > 0 ? 'diff' : 'phrases'
    setDrawerTabs((prev) => ({
      ...prev,
      [item.id]: targetTab ?? prev[item.id] ?? defaultTab,
    }))
    setHighlightKey(focusKey ?? null)
    setReason('')
    setExpandedId(item.id)
  }

  const batchReview = async (action: 'publish' | 'reject') => {
    if (selectedIds.length === 0 || batchBusy || busy) return
    const trimmed = batchRejectReason.trim()
    if (action === 'reject' && !trimmed) {
      setBatchError('请填写批量驳回原因')
      return
    }
    setBatchBusy(action)
    setBatchError(null)
    try {
      const res = await adminApi.post<BatchRevisionReviewResponse>(
        '/admin/content/revisions/batch-review',
        {
          ids: selectedIds,
          action,
          ...(action === 'reject' ? { reason: trimmed } : {}),
        },
      )
      if (res.failed_count > 0) {
        const firstReason = res.failed[0]?.detail ?? '部分条目状态已变化'
        toast(`成功 ${res.updated_count} 篇，失败 ${res.failed_count} 篇（${firstReason}）`)
        setBatchError(`${res.failed_count} 篇未处理：${firstReason}`)
      } else {
        toast(action === 'publish' ? `已批量通过并发布 ${res.updated_count} 篇课程` : `已批量驳回 ${res.updated_count} 篇草稿`)
      }
      setSelectedIds([])
      setBatchRejectOpen(false)
      setBatchRejectReason('')
      list.refresh()
    } catch (error) {
      setBatchError(error instanceof Error ? error.message : '批量审核失败，请重试')
    } finally {
      setBatchBusy(null)
    }
  }

  const batchPublishDate = async (dateStr: string, ids: string[]) => {
    if (ids.length === 0 || batchBusy || busy) return
    setBatchBusy('publish')
    setBatchError(null)
    try {
      const res = await adminApi.post<BatchRevisionReviewResponse>(
        '/admin/content/revisions/batch-review',
        { ids, action: 'publish' },
      )
      if (res.failed_count > 0) {
        const firstReason = res.failed[0]?.detail ?? '部分条目状态已变化'
        toast(`${dateStr}：成功 ${res.updated_count} 篇，失败 ${res.failed_count} 篇（${firstReason}）`)
        setBatchError(`${res.failed_count} 篇未处理：${firstReason}`)
      } else {
        toast(`${dateStr} 同日 ${res.updated_count} 档已全部通过并发布`)
      }
      setSelectedIds((current) => current.filter((id) => !ids.includes(id)))
      list.refresh()
    } catch (error) {
      setBatchError(error instanceof Error ? error.message : '整日审核失败，请重试')
    } finally {
      setBatchBusy(null)
    }
  }

  const quickPublish = async (item: ContentRevision) => {
    if (quickBusyId || batchBusy || busy) return
    setQuickBusyId(item.id)
    try {
      const result = await adminApi.post<ContentRevision>(`/admin/content/revisions/${item.id}/publish`, {})
      toast(`${item.date} ${STATUS[result.status]}`)
      if (expandedId === item.id) setExpandedId(null)
      list.refresh()
    } catch (error) {
      toast(error instanceof Error ? error.message : '审核失败，请重试')
    } finally {
      setQuickBusyId(null)
    }
  }

  const review = async (action: 'publish' | 'reject') => {
    if (!expandedId || busy) return
    if (action === 'reject' && !reason.trim()) {
      toast('请填写驳回原因')
      return
    }
    setBusy(true)
    try {
      const result = await adminApi.post<ContentRevision>(
        `/admin/content/revisions/${expandedId}/${action}${action === 'reject' ? `?reason=${encodeURIComponent(reason.trim())}` : ''}`,
        {},
      )
      toast(STATUS[result.status])
      setReason('')
      setExpandedId(null)
      list.refresh()
    } catch (error) {
      toast(error instanceof Error ? error.message : '审核失败，请重试')
    } finally {
      setBusy(false)
    }
  }

  const retryCover = async () => {
    if (!expandedId || coverBusy) return
    setCoverBusy(true)
    try {
      await adminApi.post<{ job_id: string; status: string }>(`/admin/content/revisions/${expandedId}/image/retry`, {})
      toast('已开始重新生成封面')
      detail.refresh()
      list.refresh()
    } catch (error) {
      toast(error instanceof Error ? error.message : '封面重试启动失败，请重试')
    } finally {
      setCoverBusy(false)
    }
  }

  const revertAudit = async () => {
    if (!expandedId || revertBusy) return
    setRevertBusy(true)
    try {
      await adminApi.post<ContentRevision>(`/admin/content/revisions/${expandedId}/audit/revert`, {})
      toast('已恢复替换前原稿')
      setDrawerTabs((prev) => ({ ...prev, [expandedId]: 'phrases' }))
      setHighlightKey(null)
      if (auditState === 'revised') setAuditState('')
      detail.refresh()
      list.refresh()
    } catch (error) {
      toast(error instanceof Error ? error.message : '恢复原稿失败，请重试')
    } finally {
      setRevertBusy(false)
    }
  }

  return (
    <section className="admin-panel admin-review-panel admin-review" aria-label="内容审核">
      <div className="admin-review__header-stack">
        <div className="admin-review__head">
          <div className="admin-review__title-group">
            <h2>内容审核</h2>
            {list.data && <span className="admin-pill is-neutral">共 {list.data.total} 篇</span>}
          </div>
          <div className="admin-review__controls">
            <select
              aria-label="难度筛选"
              className="admin-input"
              value={difficulty}
              onChange={(event) => { setDifficulty(event.target.value); setPage(1) }}
            >
              <option value="">全部难度</option>
              {DIFFICULTY_OPTIONS.map((opt) => (
                <option key={opt.tier} value={opt.tier}>{opt.shortLabel}</option>
              ))}
            </select>
            <select
              aria-label="审核状态"
              className="admin-input"
              value={status}
              onChange={(event) => { setStatus(event.target.value); setPage(1) }}
            >
              <option value="active">待处理</option>
              <option value="">全部状态</option>
              {Object.entries(STATUS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
            <button className="icon-button" title="刷新审核列表" aria-label="刷新审核列表" onClick={list.refresh}>
              <RefreshCw size={16} />
            </button>
          </div>
        </div>

        <div className="admin-audit-pills" role="group" aria-label="AI 审计筛选">
          {AUDIT_FILTER_OPTIONS.map((opt) => {
            const active = auditState === opt.value
            return (
              <button
                key={opt.value || 'all'}
                type="button"
                aria-pressed={active}
                className={`admin-pill admin-audit-pill${active ? ' is-active' : ''}`}
                onClick={() => { setAuditState(opt.value); setPage(1) }}
              >
                {opt.label}
              </button>
            )
          })}
        </div>
      </div>

      {pendingIds.length > 0 && (
        <div className="admin-batch-bar" role="region" aria-label="批量审核操作">
          <div className="admin-batch-bar__main">
            <label className="admin-batch-bar__select">
              <input
                type="checkbox"
                checked={allPendingSelected}
                disabled={Boolean(batchBusy)}
                onChange={toggleAllPending}
              />
              <span>全选本页待审核</span>
            </label>
            <span className="admin-batch-bar__count">
              已选 <b>{selectedIds.length}</b> / {pendingIds.length} 篇
            </span>
            <div className="admin-batch-bar__actions">
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={selectedIds.length === 0 || Boolean(batchBusy)}
                onClick={() => void batchReview('publish')}
              >
                {batchBusy === 'publish' ? <Loader2 size={15} className="spin" /> : <Check size={15} />}
                批量通过并发布
              </button>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                disabled={selectedIds.length === 0 || Boolean(batchBusy)}
                aria-expanded={batchRejectOpen}
                onClick={() => {
                  setBatchRejectOpen((open) => !open)
                  setBatchError(null)
                }}
              >
                <X size={15} />批量驳回
              </button>
            </div>
          </div>

          {batchRejectOpen && (
            <div className="admin-batch-bar__reject">
              <label className="admin-field" style={{ flex: 1 }}>
                <span className="admin-field__label">统一驳回原因（将应用到已选 {selectedIds.length} 篇草稿）</span>
                <input
                  className="admin-input"
                  maxLength={1000}
                  value={batchRejectReason}
                  placeholder="例如：主题与近期重复，需重新生成"
                  onChange={(event) => {
                    setBatchRejectReason(event.target.value)
                    setBatchError(null)
                  }}
                />
              </label>
              <div className="admin-batch-bar__actions">
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  disabled={Boolean(batchBusy)}
                  onClick={() => { setBatchRejectOpen(false); setBatchError(null) }}
                >
                  取消
                </button>
                <button
                  type="button"
                  className="btn btn-outline btn-sm is-danger"
                  disabled={selectedIds.length === 0 || Boolean(batchBusy)}
                  onClick={() => void batchReview('reject')}
                >
                  {batchBusy === 'reject' ? <Loader2 size={15} className="spin" /> : <X size={15} />}
                  确认批量驳回
                </button>
              </div>
            </div>
          )}

          {batchError && <p className="admin-inline-error" role="alert">{batchError}</p>}
        </div>
      )}

      {list.error && <p className="admin-inline-error" role="alert">{list.error}</p>}
      {list.loading && !list.data && (
        <div className="admin-list-loading" role="status">
          <Loader2 className="spin" size={18} aria-label="加载审核列表" />正在加载审核列表…
        </div>
      )}
      {!list.loading && items.length === 0 && <div className="admin-empty">暂无审核记录</div>}

      {dayGroups.length > 0 && (
        <div className="admin-review-list">
          {dayGroups.map((group) => {
            const lead = group.items.find((it) => it.difficulty === 'intermediate') ?? group.items[0]
            const datePendingIds = group.items.filter((it) => it.status === 'pending').map((it) => it.id)
            const dateApprovedCount = group.items.filter((it) => it.status === 'approved').length
            const focusedTier = dayTierFocus[group.date] ?? 'all'
            const hasFocusedTier = focusedTier !== 'all' && group.items.some((it) => (it.difficulty ?? 'intermediate') === focusedTier)
            const activeTierFilter: DifficultyTier | 'all' = hasFocusedTier ? focusedTier : 'all'
            const visibleDayItems = activeTierFilter === 'all'
              ? group.items
              : group.items.filter((it) => (it.difficulty ?? 'intermediate') === activeTierFilter)
            const coverItem = group.items.find((it) => it.cover_image_url) ?? lead
            const dayCoverFailed = group.items.some((it) => coverStatus(it) === 'failed')
            const dayCoverRunning = group.items.some((it) => coverStatus(it) === 'running')

            return (
              <section className="admin-day-group" key={group.date} aria-label={`${group.date} 每日课程审核`}>
                <div className="admin-review-date-bar">
                  <div className="admin-day-group__lead">
                    <div className="admin-review__thumb admin-day-group__cover">
                      <ThemeCover
                        theme={lead.theme_zh || group.date}
                        category={lead.category || 'daily'}
                        imageUrl={coverItem.cover_image_url ?? coverItem.effective_cover_url}
                        className="admin-review__thumb-img"
                      />
                      {dayCoverFailed && <span className="admin-review__thumb-flag is-error">封面失败</span>}
                      {!dayCoverFailed && dayCoverRunning && <span className="admin-review__thumb-flag">配图中</span>}
                    </div>
                    <div className="admin-day-group__heading">
                      <div className="admin-day-group__title-row">
                        <strong className="mono admin-day-group__date">{group.date}</strong>
                        <strong className="admin-day-group__theme">{lead.theme_zh || '未命名主题'}</strong>
                        {lead.theme_en && <span className="muted admin-review__theme-en">{lead.theme_en}</span>}
                        {lead.category_zh && <span className="admin-pill is-neutral">{lead.category_zh}</span>}
                      </div>
                      <div className="admin-review-date-bar__meta">
                        <span>
                          共 {group.items.length} 档
                          {datePendingIds.length > 0 ? `（${datePendingIds.length} 档待审核` : '（'}
                          {dateApprovedCount > 0
                            ? `${datePendingIds.length > 0 ? ' · ' : ''}${dateApprovedCount} 档已审批待推送）`
                            : datePendingIds.length > 0
                              ? '）'
                              : '已处理）'}
                        </span>
                        <span>定时开放：{formatDateTime(lead.release_at)}（上海）</span>
                      </div>
                    </div>
                  </div>
                  <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                    {onAuditDay && (
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        disabled={Boolean(batchBusy || quickBusyId)}
                        onClick={() => onAuditDay(group.date)}
                      >
                        <Sparkles size={14} />AI 审核本日
                      </button>
                    )}
                    {datePendingIds.length >= 2 && (
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={Boolean(batchBusy || quickBusyId)}
                        onClick={() => void batchPublishDate(group.date, datePendingIds)}
                      >
                        <Check size={14} />该日全部通过
                      </button>
                    )}
                  </div>
                </div>

                {group.items.length >= 2 && (
                  <div className="admin-day-tier-strip" role="group" aria-label={`${group.date} 三档难度聚焦`}>
                    <button
                      type="button"
                      aria-pressed={activeTierFilter === 'all'}
                      className={`admin-day-tier-tab${activeTierFilter === 'all' ? ' is-active' : ''}`}
                      onClick={() => setDayTierFocus((prev) => ({ ...prev, [group.date]: 'all' }))}
                    >
                      <span>三档全览</span>
                      <span className="mono">{group.items.length}</span>
                    </button>
                    {group.items.map((tierItem) => {
                      const tierKey = tierItem.difficulty ?? 'intermediate'
                      const tMeta = difficultyMeta(tierItem.difficulty, tierItem.cefr_level)
                      const tScore = tierItem.audit?.post_revision_score ?? tierItem.audit?.overall_score
                      const isTabActive = activeTierFilter === tierKey
                      return (
                        <button
                          key={tierItem.id}
                          type="button"
                          aria-pressed={isTabActive}
                          className={`admin-day-tier-tab is-tier-${tMeta.tier}${isTabActive ? ' is-active' : ''}`}
                          onClick={() => setDayTierFocus((prev) => ({
                            ...prev,
                            [group.date]: prev[group.date] === tierKey ? 'all' : tierKey,
                          }))}
                        >
                          <span className={`admin-difficulty-pill is-${tMeta.tier}`}>{tMeta.label}</span>
                          <span className="admin-day-tier-tab__status">{STATUS[tierItem.status]}</span>
                          <span className={`admin-day-tier-tab__score is-${tierItem.audit ? scoreTone(tScore) : 'none'}`}>
                            {tierItem.audit
                              ? `${tScore ?? '-'}分${tierItem.audit.verdict === 'flag' ? ' 预警' : ''}`
                              : '待审'}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                )}

                <div className="admin-day-group__cards">
                  {visibleDayItems.map((item) => {
                    const isPending = item.status === 'pending'
                    const isChecked = selectedIds.includes(item.id)
                    const isExpanded = expandedId === item.id
                    const cStatus = coverStatus(item)
                    const diffMeta = difficultyMeta(item.difficulty, item.cefr_level)
                    const auditPill = getAuditBadge(item)
                    const replacedTotal = (item.audit?.replaced_phrase_count ?? 0) + (item.audit?.replaced_word_count ?? 0)
                    const previews = item.audit?.replacements_preview ?? []
                    const activeDrawerTab = drawerTabs[item.id] ?? (replacedTotal > 0 ? 'diff' : 'phrases')
                    const replacedByKey = new Map<string, AuditReplacementPreview>(
                      previews.map((rep) => [`${rep.kind}-${rep.index}`, rep]),
                    )
                    const finalScore = item.audit?.post_revision_score ?? item.audit?.overall_score
                    const hasPreviewContent = (item.phrases_preview?.length ?? 0) > 0 || (item.words_preview?.length ?? 0) > 0

                    return (
                      <article
                        key={item.id}
                        className={`admin-review__card${isChecked ? ' is-selected' : ''}${isExpanded ? ' is-expanded' : ''}`}
                      >
                        <div className="admin-review__card-top">
                          <div className="admin-review__card-main">
                            {isPending && (
                              <div className="admin-review__check">
                                <input
                                  type="checkbox"
                                  aria-label={`选择 ${item.date} ${diffMeta.badgeText} ${item.theme_zh || ''}`.trim()}
                                  checked={isChecked}
                                  disabled={Boolean(batchBusy)}
                                  onChange={(event) => toggleSelection(item.id, event.target.checked)}
                                />
                              </div>
                            )}

                            <div className="admin-review__info">
                              <div className="admin-review__headline">
                                <span className={`admin-difficulty-pill is-${diffMeta.tier}`}>{diffMeta.badgeText}</span>
                                <span className={statusPillClass(item.status)}>{STATUS[item.status]}</span>
                                {item.theme_zh && item.theme_zh !== lead.theme_zh && (
                                  <strong className="admin-review__card-theme">{item.theme_zh}</strong>
                                )}
                                {item.phrase_count != null && item.word_count != null && (
                                  <strong className="admin-review__counts">{item.phrase_count} 短语 · {item.word_count} 单词</strong>
                                )}
                              </div>
                              <div className="admin-review__metrics">
                                <span>{formatGenerationMeta(item)}</span>
                                <span>
                                  {item.audit
                                    ? `审计：${item.audit.created_at ? formatDateTime(item.audit.created_at) : '已完成'} · ${item.audit.auditor_model}`
                                    : '审计：等待下轮巡检'}
                                </span>
                                <span className={cStatus === 'failed' ? 'is-error-text' : ''}>封面：{COVER_STATUS[cStatus]}</span>
                              </div>
                            </div>
                          </div>

                          <div className="admin-review__card-actions">
                            <span className={auditPill.className}>{auditPill.label}</span>
                            {isPending && (
                              <button
                                type="button"
                                className="btn btn-primary btn-sm"
                                disabled={Boolean(quickBusyId || batchBusy)}
                                onClick={() => void quickPublish(item)}
                              >
                                {quickBusyId === item.id ? <Loader2 size={14} className="spin" /> : <Check size={14} />}
                                通过
                              </button>
                            )}
                            <button
                              type="button"
                              className="btn btn-outline btn-sm"
                              aria-expanded={isExpanded}
                              onClick={() => toggleExpand(item)}
                            >
                              {isExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                              {isExpanded
                                ? '收起'
                                : replacedTotal > 0
                                  ? `展开对比 (${replacedTotal})`
                                  : isPending
                                    ? '展开内容'
                                    : '查看内容'}
                            </button>
                          </div>
                        </div>

                        <div className="admin-review__focus-grid">
                          <div className="admin-review__content-focus">
                            <div className="admin-review__focus-head">
                              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                                <span className="admin-review__focus-title">最终推送内容</span>
                                <span className="admin-pill is-neutral">
                                  {item.audit_status === 'revised' ? 'AI 精修定稿' : '当前推送定稿'}
                                </span>
                              </div>
                              <button
                                type="button"
                                className="text-action admin-review__focus-link"
                                onClick={() => toggleExpand(item, 'phrases')}
                              >
                                {isExpanded ? '收起完整例句' : '查看完整例句与解析'}
                              </button>
                            </div>

                            {item.introduction && (
                              <p className="admin-review__focus-intro">导语：{item.introduction}</p>
                            )}

                            {hasPreviewContent ? (
                              <div className="admin-preview-columns">
                                {(item.phrases_preview?.length ?? 0) > 0 && (
                                  <div className="admin-preview-col">
                                    <div className="admin-preview-col__title">核心短语 ({item.phrases_preview?.length})</div>
                                    <ul className="admin-preview-list">
                                      {item.phrases_preview?.map((p) => {
                                        const rep = replacedByKey.get(`phrase-${p.index}`)
                                        return (
                                          <li key={`p-${p.index}`} className={`admin-preview-item${rep ? ' is-ai-replaced' : ''}`}>
                                            <button
                                              type="button"
                                              className="admin-preview-item__btn"
                                              onClick={() => toggleExpand(item, rep ? 'diff' : 'phrases', rep ? `phrase-${p.index}` : undefined)}
                                            >
                                              <span className="admin-preview-item__idx mono">{p.index + 1}.</span>
                                              <span className="admin-preview-item__body">
                                                <span className="admin-preview-item__text">
                                                  <strong>{p.phrase}</strong>
                                                  {rep && <span className="admin-preview-tag">AI 精修</span>}
                                                </span>
                                                <span className="admin-preview-item__meaning">{p.meaning}</span>
                                                {rep && (
                                                  <span className="admin-preview-item__orig">原：{rep.before}</span>
                                                )}
                                              </span>
                                            </button>
                                          </li>
                                        )
                                      })}
                                    </ul>
                                  </div>
                                )}

                                {(item.words_preview?.length ?? 0) > 0 && (
                                  <div className="admin-preview-col">
                                    <div className="admin-preview-col__title">核心单词 ({item.words_preview?.length})</div>
                                    <ul className="admin-preview-list">
                                      {item.words_preview?.map((w) => {
                                        const rep = replacedByKey.get(`word-${w.index}`)
                                        return (
                                          <li key={`w-${w.index}`} className={`admin-preview-item${rep ? ' is-ai-replaced' : ''}`}>
                                            <button
                                              type="button"
                                              className="admin-preview-item__btn"
                                              onClick={() => toggleExpand(item, rep ? 'diff' : 'words', rep ? `word-${w.index}` : undefined)}
                                            >
                                              <span className="admin-preview-item__idx mono">{w.index + 1}.</span>
                                              <span className="admin-preview-item__body">
                                                <span className="admin-preview-item__text">
                                                  <strong>{w.word}</strong>
                                                  {w.part_of_speech && <span className="mono hint">{w.part_of_speech}</span>}
                                                  {rep && <span className="admin-preview-tag">AI 精修</span>}
                                                </span>
                                                <span className="admin-preview-item__meaning">{w.meaning}</span>
                                                {rep && (
                                                  <span className="admin-preview-item__orig">原：{rep.before}</span>
                                                )}
                                              </span>
                                            </button>
                                          </li>
                                        )
                                      })}
                                    </ul>
                                  </div>
                                )}
                              </div>
                            ) : (
                              <p className="admin-review__focus-empty">
                                点击右侧「展开内容」查看完整词条、例句与出题解析。
                              </p>
                            )}
                          </div>

                          {item.audit ? (
                            <div className="admin-review__ai-box">
                              <div className="admin-ai-score-hero">
                                <div className={`admin-ai-score-ring is-${scoreTone(finalScore)}`}>
                                  <strong className="mono">{finalScore ?? '-'}</strong>
                                  <span>分</span>
                                </div>
                                <div className="admin-ai-score-meta">
                                  <span className="admin-review__ai-title">
                                    <Sparkles size={14} aria-hidden />
                                    AI 审计评价（{item.audit.auditor_model}）
                                  </span>
                                  <span className="hint" style={{ fontSize: 11.5 }}>
                                    {item.audit.verdict === 'revised' && item.audit.post_revision_score != null
                                      ? `初评 ${item.audit.overall_score} 分 → 精修 ${item.audit.post_revision_score} 分`
                                      : `综合评分 ${item.audit.overall_score} 分`}
                                  </span>
                                </div>
                              </div>

                              <div className="admin-audit-dim-chips">
                                {AUDIT_DIMENSIONS.map(({ key, label }) => {
                                  const dimVal = item.audit?.dimension_scores?.[key] ?? 0
                                  const dimClass = dimVal < 75 ? ' is-low' : dimVal >= 85 ? ' is-high' : ''
                                  return (
                                    <span key={key} className={`admin-audit-dim-chip${dimClass}`}>
                                      {label} <b className="mono">{dimVal}</b>
                                    </span>
                                  )
                                })}
                              </div>

                              <p className="admin-review__ai-summary">{item.audit.summary}</p>
                              {item.audit.cross_tier_note && (
                                <p className="admin-review__ai-note">梯度对照：{item.audit.cross_tier_note}</p>
                              )}
                              {previews.length > 0 && (
                                <div className="admin-review__replace-strip">
                                  <span className="admin-review__replace-label">
                                    已自动替换 {previews.length} 处低质条目（点击展开对照）：
                                  </span>
                                  <div className="admin-review__replace-chips">
                                    {previews.map((rep) => (
                                      <button
                                        key={`${rep.kind}-${rep.index}`}
                                        type="button"
                                        className="admin-replace-chip"
                                        onClick={() => toggleExpand(item, 'diff', `${rep.kind}-${rep.index}`)}
                                      >
                                        <span className="admin-replace-chip__before">{rep.before}</span>
                                        <span aria-hidden>→</span>
                                        <b className="admin-replace-chip__after">{rep.after}</b>
                                      </button>
                                    ))}
                                  </div>
                                </div>
                              )}
                            </div>
                          ) : (
                            <div className="admin-review__ai-pending">
                              <p style={{ margin: 0 }}>
                                尚未触发跨模型自动审计（每天 09:00 / 18:00 自动巡检）；你也可立即三档并发分析，或结合左侧最终内容直接通过。
                              </p>
                              {onAuditDay && (
                                <button
                                  type="button"
                                  className="btn btn-outline btn-sm"
                                  style={{ alignSelf: 'flex-start', marginTop: 8 }}
                                  disabled={Boolean(batchBusy || quickBusyId)}
                                  onClick={() => onAuditDay(item.date)}
                                >
                                  <Sparkles size={14} />立即 AI 审核本日
                                </button>
                              )}
                            </div>
                          )}
                        </div>

                        {item.rejection_reason && (
                          <div className="admin-review__reject-note">驳回原因：{item.rejection_reason}</div>
                        )}

                        {isExpanded && (
                          <div className="admin-review__drawer" role="region" aria-label="草稿详情与替换对比">
                            {detail.error && (
                              <div role="alert" className="admin-inline-error">
                                {detail.error}
                                <button className="btn btn-outline btn-sm" onClick={detail.refresh}>重试</button>
                              </div>
                            )}

                            {(!row || detail.loading) && !detail.error && (
                              <div className="admin-list-loading" style={{ minHeight: 88 }}>
                                <Loader2 className="spin" size={16} aria-label="加载生成内容" />加载草稿详情…
                              </div>
                            )}

                            {row?.content && (
                              <>
                                <div className="admin-review__drawer-head">
                                  <div className="admin-segment admin-segment--compact" role="tablist" aria-label="草稿详情视图">
                                    {replacedTotal > 0 && (
                                      <button
                                        type="button"
                                        role="tab"
                                        aria-selected={activeDrawerTab === 'diff'}
                                        className={`admin-segment__btn${activeDrawerTab === 'diff' ? ' is-active' : ''}`}
                                        onClick={() => setDrawerTabs((prev) => ({ ...prev, [item.id]: 'diff' }))}
                                      >
                                        替换对比 ({replacedTotal})
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      role="tab"
                                      aria-selected={activeDrawerTab === 'phrases'}
                                      className={`admin-segment__btn${activeDrawerTab === 'phrases' ? ' is-active' : ''}`}
                                      onClick={() => setDrawerTabs((prev) => ({ ...prev, [item.id]: 'phrases' }))}
                                    >
                                      短语 ({row.content.phrases.length})
                                    </button>
                                    <button
                                      type="button"
                                      role="tab"
                                      aria-selected={activeDrawerTab === 'words'}
                                      className={`admin-segment__btn${activeDrawerTab === 'words' ? ' is-active' : ''}`}
                                      onClick={() => setDrawerTabs((prev) => ({ ...prev, [item.id]: 'words' }))}
                                    >
                                      单词 ({row.content.words.length})
                                    </button>
                                  </div>

                                  <div className="admin-review__drawer-tools">
                                    {row.status === 'pending' && row.audit?.can_revert && (
                                      <button
                                        type="button"
                                        className="btn btn-outline btn-sm"
                                        disabled={revertBusy || busy}
                                        onClick={() => void revertAudit()}
                                      >
                                        {revertBusy ? <Loader2 size={14} className="spin" /> : <RotateCcw size={14} />}
                                        恢复替换前原稿
                                      </button>
                                    )}
                                    {rowCoverStatus === 'failed' && row.status !== 'rejected' && (
                                      <button
                                        type="button"
                                        className="btn btn-outline btn-sm"
                                        disabled={coverBusy}
                                        onClick={() => void retryCover()}
                                      >
                                        {coverBusy ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />}
                                        重试生成封面
                                      </button>
                                    )}
                                  </div>
                                </div>

                                {row.audit && (
                                  <div className="admin-review__drawer-meta">
                                    <span>生成模型：<b>{row.audit.generator_model || row.generation_model || '未知'}</b></span>
                                    <span>审计模型：<b>{row.audit.auditor_model}</b></span>
                                    <span>
                                      评分：<b>原稿 {row.audit.overall_score} 分</b>
                                      {row.audit.verdict === 'revised' && row.audit.post_revision_score != null && (
                                        <> → <b>精修 {row.audit.post_revision_score} 分</b></>
                                      )}
                                    </span>
                                    {row.cover_error && <span className="is-error-text">封面异常：{row.cover_error}</span>}
                                  </div>
                                )}

                                {(row.content.introduction || row.content.practice_tips) && (
                                  <div className="admin-review__intro-box">
                                    {row.content.introduction && <p><b>导语：</b>{row.content.introduction}</p>}
                                    {row.content.practice_tips && <p><b>练习建议：</b>{row.content.practice_tips}</p>}
                                    {row.audit?.meta_before && row.audit?.meta_after && (
                                      <details className="admin-audit-diff">
                                        <summary>导语 / 练习建议精修对比</summary>
                                        <div className="admin-audit-diff__body">
                                          <p><b>原导语：</b>{row.audit.meta_before.introduction || '—'}</p>
                                          <p><b>原练习建议：</b>{row.audit.meta_before.practice_tips || '—'}</p>
                                        </div>
                                      </details>
                                    )}
                                  </div>
                                )}

                                {(() => {
                                  const phraseReviews = new Map<number, AuditItemReview<AuditPhraseBefore>>(
                                    (row.audit?.phrase_reviews ?? []).map((rev) => [rev.index, rev]),
                                  )
                                  const wordReviews = new Map<number, AuditItemReview<AuditWordBefore>>(
                                    (row.audit?.word_reviews ?? []).map((rev) => [rev.index, rev]),
                                  )

                                  if (activeDrawerTab === 'diff') {
                                    const replacedPhrases = row.content.phrases
                                      .map((phrase, index) => ({ phrase, index, review: phraseReviews.get(index) }))
                                      .filter((entry) => entry.review?.action === 'replace')
                                    const replacedWords = row.content.words
                                      .map((word, index) => ({ word, index, review: wordReviews.get(index) }))
                                      .filter((entry) => entry.review?.action === 'replace')

                                    if (replacedPhrases.length === 0 && replacedWords.length === 0) {
                                      return <p className="hint">本篇暂无被 AI 替换的条目。</p>
                                    }

                                    return (
                                      <div className="admin-diff-list">
                                        {replacedPhrases.map(({ phrase, index, review: pRev }) => (
                                          <div
                                            key={`diff-p-${index}`}
                                            className={`admin-diff-card${highlightKey === `phrase-${index}` ? ' is-highlighted' : ''}`}
                                          >
                                            <div className="admin-diff-card__head">
                                              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                                                <span className="admin-pill is-pending">短语 #{index + 1}</span>
                                                {pRev?.estimated_cefr && <span className="admin-pill is-neutral">{pRev.estimated_cefr}</span>}
                                                <span className="mono hint">初评 {pRev?.score ?? '-'} 分</span>
                                              </div>
                                              {pRev?.replace_reason && (
                                                <span className="admin-diff-card__reason">{pRev.replace_reason}</span>
                                              )}
                                            </div>
                                            <div className="admin-diff-grid">
                                              <div className="admin-diff-box is-before">
                                                <div className="admin-diff-box__label">替换前原稿</div>
                                                <p className="admin-diff-box__title">{pRev?.before?.phrase || pRev?.original_text || '—'}</p>
                                                {pRev?.before?.meaning && <p>{pRev.before.meaning}</p>}
                                                {pRev?.before?.explanation && <p className="muted">{pRev.before.explanation}</p>}
                                                {(pRev?.before?.examples ?? []).map((ex, k) => (
                                                  <p key={k}>{ex.en} {ex.cn ? `（${ex.cn}）` : ''}</p>
                                                ))}
                                              </div>
                                              <div className="admin-diff-box is-after">
                                                <div className="admin-diff-box__label">{row.audit?.auditor_model || 'AI'} 替换后</div>
                                                <p className="admin-diff-box__title">{phrase.phrase}</p>
                                                {phrase.meaning && <p>{phrase.meaning}</p>}
                                                <p className="muted">{phrase.explanation}</p>
                                                {phrase.examples.map((ex, k) => (
                                                  <p key={k}>{ex.en} {ex.cn ? `（${ex.cn}）` : ''}</p>
                                                ))}
                                              </div>
                                            </div>
                                          </div>
                                        ))}

                                        {replacedWords.map(({ word, index, review: wRev }) => (
                                          <div
                                            key={`diff-w-${index}`}
                                            className={`admin-diff-card${highlightKey === `word-${index}` ? ' is-highlighted' : ''}`}
                                          >
                                            <div className="admin-diff-card__head">
                                              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                                                <span className="admin-pill is-pending">单词 #{index + 1}</span>
                                                {wRev?.estimated_cefr && <span className="admin-pill is-neutral">{wRev.estimated_cefr}</span>}
                                                <span className="mono hint">初评 {wRev?.score ?? '-'} 分</span>
                                              </div>
                                              {wRev?.replace_reason && (
                                                <span className="admin-diff-card__reason">{wRev.replace_reason}</span>
                                              )}
                                            </div>
                                            <div className="admin-diff-grid">
                                              <div className="admin-diff-box is-before">
                                                <div className="admin-diff-box__label">替换前原稿</div>
                                                <p className="admin-diff-box__title">
                                                  {wRev?.before?.word || wRev?.original_text || '—'} {wRev?.before?.phonetic || ''} {wRev?.before?.part_of_speech || ''}
                                                </p>
                                                {wRev?.before?.meaning && <p>{wRev.before.meaning}</p>}
                                                {wRev?.before?.example && <p>{wRev.before.example}</p>}
                                                {wRev?.before?.example_cn && <p className="muted">{wRev.before.example_cn}</p>}
                                              </div>
                                              <div className="admin-diff-box is-after">
                                                <div className="admin-diff-box__label">{row.audit?.auditor_model || 'AI'} 替换后</div>
                                                <p className="admin-diff-box__title">
                                                  {word.word} {word.phonetic || ''} {word.part_of_speech || ''}
                                                </p>
                                                {word.meaning && <p>{word.meaning}</p>}
                                                {word.example && <p>{word.example}</p>}
                                                {word.example_cn && <p className="muted">{word.example_cn}</p>}
                                                {word.usage_note && <p className="hint">{word.usage_note}</p>}
                                              </div>
                                            </div>
                                          </div>
                                        ))}
                                      </div>
                                    )
                                  }

                                  if (activeDrawerTab === 'phrases') {
                                    return (
                                      <div className="admin-review__item-list">
                                        {row.content.phrases.map((phrase, index) => {
                                          const pRev = phraseReviews.get(index)
                                          const replaced = pRev?.action === 'replace'
                                          return (
                                            <article className={`admin-review__entry${replaced ? ' is-replaced' : ''}`} key={index}>
                                              <div className="admin-review__entry-head">
                                                <strong>{index + 1}. {phrase.phrase}</strong>
                                                {pRev ? (
                                                  <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                                                    {replaced && (
                                                      <span className="admin-pill is-pending">已由 {row.audit?.auditor_model} 替换</span>
                                                    )}
                                                    {pRev.estimated_cefr && <span className="admin-pill is-neutral">{pRev.estimated_cefr}</span>}
                                                    <span className="mono hint">{pRev.score} 分</span>
                                                  </div>
                                                ) : row.audit ? (
                                                  <span className="admin-pill is-neutral">AI 校验通过</span>
                                                ) : null}
                                              </div>
                                              <p>{phrase.meaning}</p>
                                              <p className="muted">{phrase.explanation}</p>
                                              {phrase.examples.map((example, j) => (
                                                <div key={j}><p>{example.en}</p><p className="muted">{example.cn}</p></div>
                                              ))}
                                              {phrase.source && <p className="hint">{phrase.source}</p>}
                                              {pRev && (pRev.comment || (replaced && (pRev.replace_reason || pRev.before))) && (
                                                <div className="admin-audit-entry">
                                                  {pRev.comment && (
                                                    <div className="admin-audit-entry__meta">
                                                      <span>AI 评语：{pRev.comment}</span>
                                                    </div>
                                                  )}
                                                  {replaced && pRev.replace_reason && (
                                                    <p className="admin-audit-entry__reason">替换理由：{pRev.replace_reason}</p>
                                                  )}
                                                  {replaced && pRev.before && (
                                                    <details className="admin-audit-diff">
                                                      <summary>查看替换前原内容</summary>
                                                      <div className="admin-audit-diff__body">
                                                        <p><b>原短语：</b>{pRev.before.phrase || '—'}</p>
                                                        <p><b>原释义：</b>{pRev.before.meaning || '—'}</p>
                                                        <p><b>原解析：</b>{pRev.before.explanation || '—'}</p>
                                                        {(pRev.before.examples ?? []).map((ex, idx) => (
                                                          <p key={idx}><b>原例句：</b>{ex.en} {ex.cn ? `（${ex.cn}）` : ''}</p>
                                                        ))}
                                                      </div>
                                                    </details>
                                                  )}
                                                </div>
                                              )}
                                            </article>
                                          )
                                        })}
                                      </div>
                                    )
                                  }

                                  return (
                                    <div className="admin-review__item-list">
                                      {row.content.words.map((word, index) => {
                                        const wRev = wordReviews.get(index)
                                        const replaced = wRev?.action === 'replace'
                                        return (
                                          <article className={`admin-review__entry${replaced ? ' is-replaced' : ''}`} key={index}>
                                            <div className="admin-review__entry-head">
                                              <strong>{index + 1}. {word.word} <span className="mono hint">{word.phonetic} {word.part_of_speech}</span></strong>
                                              {wRev ? (
                                                <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                                                  {replaced && (
                                                    <span className="admin-pill is-pending">已由 {row.audit?.auditor_model} 替换</span>
                                                  )}
                                                  {wRev.estimated_cefr && <span className="admin-pill is-neutral">{wRev.estimated_cefr}</span>}
                                                  <span className="mono hint">{wRev.score} 分</span>
                                                </div>
                                              ) : row.audit ? (
                                                <span className="admin-pill is-neutral">AI 校验通过</span>
                                              ) : null}
                                            </div>
                                            <p>{word.meaning}</p>
                                            <p>{word.example}</p>
                                            <p className="muted">{word.example_cn}</p>
                                            <p className="hint">{word.usage_note}</p>
                                            {word.context_meanings?.map((context, j) => (
                                              <p key={j}>{context.context}：{context.meaning} {context.example}</p>
                                            ))}
                                            {wRev && (wRev.comment || (replaced && (wRev.replace_reason || wRev.before))) && (
                                              <div className="admin-audit-entry">
                                                {wRev.comment && (
                                                  <div className="admin-audit-entry__meta">
                                                    <span>AI 评语：{wRev.comment}</span>
                                                  </div>
                                                )}
                                                {replaced && wRev.replace_reason && (
                                                  <p className="admin-audit-entry__reason">替换理由：{wRev.replace_reason}</p>
                                                )}
                                                {replaced && wRev.before && (
                                                  <details className="admin-audit-diff">
                                                    <summary>查看替换前原内容</summary>
                                                    <div className="admin-audit-diff__body">
                                                      <p><b>原单词：</b>{wRev.before.word || '—'} {wRev.before.phonetic || ''} {wRev.before.part_of_speech || ''}</p>
                                                      <p><b>原释义：</b>{wRev.before.meaning || '—'}</p>
                                                      <p><b>原例句：</b>{wRev.before.example || '—'} {wRev.before.example_cn ? `（${wRev.before.example_cn}）` : ''}</p>
                                                      {wRev.before.usage_note && <p><b>原用法：</b>{wRev.before.usage_note}</p>}
                                                    </div>
                                                  </details>
                                                )}
                                              </div>
                                            )}
                                          </article>
                                        )
                                      })}
                                    </div>
                                  )
                                })()}

                                {(row.status === 'pending' || row.status === 'approved') && (
                                  <div className="admin-review__drawer-foot">
                                    <input
                                      type="text"
                                      className="admin-input"
                                      aria-label={row.status === 'approved' ? '撤回原因' : '驳回原因'}
                                      placeholder={row.status === 'approved' ? '如需撤回请填写原因' : '如需驳回请填写原因（例：高级难度偏浅，重新生成）'}
                                      value={reason}
                                      maxLength={1000}
                                      disabled={busy}
                                      onChange={(event) => setReason(event.target.value)}
                                    />
                                    <div className="admin-review__drawer-foot-btns">
                                      <button
                                        type="button"
                                        className="btn btn-outline btn-sm is-danger"
                                        disabled={busy || !reason.trim()}
                                        onClick={() => void review('reject')}
                                      >
                                        <X size={15} />{row.status === 'approved' ? '撤回发布' : '驳回'}
                                      </button>
                                      {row.status === 'pending' && (
                                        <button
                                          type="button"
                                          className="btn btn-primary btn-sm"
                                          disabled={busy}
                                          onClick={() => void review('publish')}
                                        >
                                          {busy ? <Loader2 size={15} className="spin" /> : <Check size={15} />}
                                          通过并发布
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        className="btn btn-outline btn-sm"
                                        disabled={busy}
                                        onClick={() => setExpandedId(null)}
                                      >
                                        收起
                                      </button>
                                    </div>
                                  </div>
                                )}
                              </>
                            )}
                          </div>
                        )}
                      </article>
                    )
                  })}
                </div>
              </section>
            )
          })}
        </div>
      )}

      {(list.data?.total ?? 0) > 20 && (
        <nav className="admin-pagination" aria-label="审核记录分页">
          <span className="hint">共 {list.data?.total} 篇</span>
          <div>
            <button
              className="icon-button"
              aria-label="上一页审核记录"
              disabled={visiblePage === 1}
              onClick={() => setPage(visiblePage - 1)}
            >
              <ChevronLeft size={18} />
            </button>
            <span className="mono">{visiblePage} / {totalPages}</span>
            <button
              className="icon-button"
              aria-label="下一页审核记录"
              disabled={visiblePage >= totalPages}
              onClick={() => setPage(visiblePage + 1)}
            >
              <ChevronRight size={18} />
            </button>
          </div>
        </nav>
      )}
    </section>
  )
}

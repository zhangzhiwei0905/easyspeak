import { useEffect, useImperativeHandle, useMemo, useState, type Ref } from 'react'
import {
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  Loader2,
  RefreshCw,
  Repeat2,
  Search,
  Sparkles,
  X,
  ZoomIn,
} from 'lucide-react'
import { adminApi } from '../lib/adminApi'
import {
  AUDIT_FILTER_OPTIONS,
  REVIEW_STATUS_TABS,
  TIER_RANK,
  dedupeActiveRevisions,
  leadRevisionOfDay,
  relativeDayTag,
  shanghaiCalendarDate,
  summarizeDayReview,
  type DayReviewGroup,
  type ReviewDrawerTab,
} from '../lib/contentReview'
import type { DifficultyTier } from '../lib/difficulty'
import { toast } from '../lib/toast'
import { useAdminApi } from '../hooks/useAdminApi'
import type {
  BatchRevisionReviewResponse,
  ContentRevision,
  ContentRevisionListResponse,
} from '../types/admin'
import AdminCoverPreviewModal, { type CoverPreviewTarget } from './AdminCoverPreviewModal'
import DayReviewFocusModal from './DayReviewFocusModal'
import ThemeCover from './ThemeCover'

const PAGE_SIZE = 60

export interface ContentReviewQueueHandle {
  openDay: (dateStr: string) => void
}

export default function ContentReviewQueue({
  queueRef,
  onAuditDay,
  onReplaceTheme,
  refreshSignal = 0,
  replaceModalOpen = false,
}: {
  queueRef?: Ref<ContentReviewQueueHandle>
  onAuditDay?: (dateStr: string) => void
  onReplaceTheme?: (dateStr: string) => void
  refreshSignal?: number
  replaceModalOpen?: boolean
} = {}) {
  const [page, setPage] = useState(1)
  const [status, setStatus] = useState('active')
  const [auditState, setAuditState] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [batchRejectOpen, setBatchRejectOpen] = useState(false)
  const [batchRejectReason, setBatchRejectReason] = useState('')
  const [batchError, setBatchError] = useState<string | null>(null)
  const [batchBusy, setBatchBusy] = useState<'publish' | 'reject' | null>(null)
  const [quickBusyId, setQuickBusyId] = useState<string | null>(null)
  const [coverPreview, setCoverPreview] = useState<CoverPreviewTarget | null>(null)
  const [modalState, setModalState] = useState<{
    date: string
    tier: DifficultyTier | 'all'
    subTab?: ReviewDrawerTab
    highlightKey?: string | null
  } | null>(null)

  const list = useAdminApi<ContentRevisionListResponse>(
    () => adminApi.get(
      `/admin/content/revisions?page=${page}&limit=${PAGE_SIZE}${status ? `&status=${status}` : ''}${auditState ? `&audit_state=${auditState}` : ''}`,
    ),
    [page, status, auditState, refreshSignal],
  )

  const refreshList = list.refresh
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!document.hidden) refreshList()
    }, 30000)
    return () => clearInterval(timer)
  }, [refreshList])

  const items = useMemo(() => {
    const raw = list.data?.items ?? []
    return status === 'active' ? dedupeActiveRevisions(raw) : raw
  }, [list.data?.items, status])

  const dayGroups = useMemo<DayReviewGroup[]>(() => {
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

  const normalizedQuery = searchQuery.trim().toLowerCase()
  const filteredDayGroups = useMemo(() => {
    if (!normalizedQuery) return dayGroups
    return dayGroups.filter((group) => {
      if (group.date.toLowerCase().includes(normalizedQuery)) return true
      return group.items.some((item) =>
        [item.theme_zh, item.theme_en, item.category_zh]
          .filter(Boolean)
          .some((field) => String(field).toLowerCase().includes(normalizedQuery)),
      )
    })
  }, [dayGroups, normalizedQuery])

  const visibleItems = useMemo(
    () => filteredDayGroups.flatMap((g) => g.items),
    [filteredDayGroups],
  )
  const pendingIds = useMemo(
    () => visibleItems.filter((item) => item.status === 'pending').map((item) => item.id),
    [visibleItems],
  )
  const allPendingSelected = pendingIds.length > 0 && pendingIds.every((id) => selectedIds.includes(id))
  const totalPages = Math.max(1, Math.ceil((list.data?.total ?? 0) / PAGE_SIZE))
  const visiblePage = Math.min(page, totalPages)

  const todayDateStr = shanghaiCalendarDate(0)
  const hasTodayGroup = useMemo(
    () => dayGroups.some((g) => g.date === todayDateStr),
    [dayGroups, todayDateStr],
  )

  useEffect(() => {
    setSelectedIds([])
    setBatchRejectOpen(false)
    setBatchError(null)
  }, [page, status, auditState, normalizedQuery])

  useEffect(() => {
    const valid = new Set(pendingIds)
    setSelectedIds((current) => current.filter((id) => valid.has(id)))
  }, [pendingIds])

  useEffect(() => {
    if (!modalState || list.loading || !list.data) return
    const exists = dayGroups.some((g) => g.date === modalState.date)
    if (!exists) {
      setModalState(null)
    }
  }, [modalState, dayGroups, list.loading, list.data])

  const openDayModal = (
    dateStr: string,
    tier: DifficultyTier | 'all' = 'all',
    subTab?: ReviewDrawerTab,
    highlightKey?: string | null,
  ) => {
    setModalState({
      date: dateStr,
      tier,
      subTab,
      highlightKey: highlightKey ?? null,
    })
  }

  useImperativeHandle(queueRef, () => ({
    openDay: (dateStr: string) => openDayModal(dateStr, 'all'),
  }))

  const toggleDaySelection = (ids: string[], checked: boolean) => {
    setSelectedIds((current) => (
      checked
        ? [...new Set([...current, ...ids])]
        : current.filter((id) => !ids.includes(id))
    ))
    setBatchError(null)
  }

  const toggleAllPending = () => {
    setSelectedIds(allPendingSelected ? [] : pendingIds)
    setBatchRejectOpen(false)
    setBatchError(null)
  }

  const batchReview = async (action: 'publish' | 'reject') => {
    if (selectedIds.length === 0 || batchBusy) return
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
    if (ids.length === 0 || batchBusy || quickBusyId) return
    setBatchBusy('publish')
    setBatchError(null)
    setQuickBusyId(dateStr)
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
      setQuickBusyId(null)
    }
  }

  const modalDayGroups = useMemo(() => {
    if (
      modalState
      && filteredDayGroups.length > 0
      && filteredDayGroups.some((g) => g.date === modalState.date)
    ) {
      return filteredDayGroups
    }
    return dayGroups
  }, [modalState, filteredDayGroups, dayGroups])

  const daySummaries = list.data?.day_summaries

  return (
    <section className="admin-panel admin-review-panel admin-review" aria-label="内容审核">
      <div className="admin-review__header-stack">
        <div className="admin-review__head">
          <div className="admin-review__title-group">
            <h2>内容审核</h2>
            {list.data && (
              <span className="admin-pill is-neutral">
                {normalizedQuery
                  ? `匹配 ${filteredDayGroups.length} 日`
                  : `共 ${filteredDayGroups.length} 日`}
              </span>
            )}
          </div>

          <div className="admin-review__head-actions">
            {hasTodayGroup && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => {
                  if (searchQuery) setSearchQuery('')
                  openDayModal(todayDateStr, 'all')
                }}
              >
                <Eye size={14} />聚焦审核今日
              </button>
            )}
            <button
              type="button"
              className="btn btn-outline btn-sm admin-review__refresh-btn"
              title="刷新审核列表"
              aria-label="刷新审核列表"
              onClick={list.refresh}
            >
              <RefreshCw size={14} className={list.loading ? 'spin' : undefined} />
              <span>刷新</span>
            </button>
          </div>
        </div>

        <div className="admin-review__filter-bar">
          <div className="admin-segment admin-segment--compact" role="group" aria-label="评审状态筛选">
            {REVIEW_STATUS_TABS.map((tab) => {
              const active = status === tab.value
              return (
                <button
                  key={tab.value}
                  type="button"
                  aria-pressed={active}
                  className={`admin-segment__btn${active ? ' is-active' : ''}`}
                  onClick={() => { setStatus(tab.value); setPage(1) }}
                >
                  {tab.label}
                </button>
              )
            })}
          </div>

          <div className="admin-review__toolbar-filters">
            <div className="admin-review__search">
              <Search size={15} aria-hidden />
              <input
                type="text"
                aria-label="按日期或主题筛选"
                placeholder="搜索日期或主题（如 12-18 / 机场）"
                value={searchQuery}
                maxLength={100}
                onChange={(event) => setSearchQuery(event.target.value)}
              />
              {searchQuery && (
                <button
                  type="button"
                  className="icon-button"
                  aria-label="清空日期或主题筛选"
                  title="清空筛选"
                  onClick={() => setSearchQuery('')}
                >
                  <X size={14} />
                </button>
              )}
            </div>

            <select
              aria-label="AI 评审筛选"
              className="admin-input admin-review__ai-select"
              value={auditState}
              onChange={(event) => { setAuditState(event.target.value); setPage(1) }}
            >
              {AUDIT_FILTER_OPTIONS.map((opt) => (
                <option key={opt.value || 'all'} value={opt.value}>{opt.label}</option>
              ))}
            </select>
          </div>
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
              <span>全选本页待评审</span>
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
      {!list.loading && items.length > 0 && filteredDayGroups.length === 0 && (
        <div className="admin-empty admin-review__search-empty">
          <span>没有匹配该日期或主题的审核记录</span>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            onClick={() => setSearchQuery('')}
          >
            清空筛选
          </button>
        </div>
      )}

      {filteredDayGroups.length > 0 && (
        <div className="admin-review-board">
          <div className="admin-review-board__head" aria-hidden="true">
            <span />
            <span>封面</span>
            <span>日期与主题</span>
            <span>内容生成</span>
            <span>AI 评审</span>
            <span>审核状态</span>
            <span className="admin-review-board__head-actions">操作</span>
          </div>

          <div className="admin-review-list">
            {filteredDayGroups.map((group) => {
              const lead = leadRevisionOfDay(group.items)
              const coverItem = group.items.find((it) => it.cover_image_url) ?? lead
              const resolvedCoverUrl = coverItem.cover_image_url ?? coverItem.effective_cover_url
              const dayTag = relativeDayTag(group.date)
              const datePendingIds = group.items.filter((it) => it.status === 'pending').map((it) => it.id)
              const selectedDayCount = datePendingIds.filter((id) => selectedIds.includes(id)).length
              const isDayAllSelected = datePendingIds.length > 0 && selectedDayCount === datePendingIds.length
              const isDaySomeSelected = selectedDayCount > 0 && selectedDayCount < datePendingIds.length
              const summary = summarizeDayReview(group, daySummaries?.[group.date])

              return (
                <section
                  key={group.date}
                  data-date={group.date}
                  aria-label={`${group.date} 每日课程审核`}
                  className={`admin-day-card admin-day-row${dayTag === '今日' ? ' is-today' : ''}${selectedDayCount > 0 ? ' is-selected' : ''}`}
                >
                  <div className="admin-day-row__check">
                    {datePendingIds.length > 0 && (
                      <input
                        type="checkbox"
                        ref={(el) => { if (el) el.indeterminate = isDaySomeSelected }}
                        aria-label={`选择 ${group.date} ${lead.theme_zh || ''} 全部待审`.trim()}
                        checked={isDayAllSelected}
                        disabled={Boolean(batchBusy)}
                        onChange={(event) => toggleDaySelection(datePendingIds, event.target.checked)}
                      />
                    )}
                  </div>

                  <button
                    type="button"
                    className="admin-day-row__cover-btn admin-cover-zoomable"
                    aria-label={`查看大图：${group.date} ${lead.theme_zh || '封面'}`}
                    title="点击查看大图"
                    onClick={() => setCoverPreview({
                      theme: lead.theme_zh || group.date,
                      category: lead.category || 'daily',
                      imageUrl: resolvedCoverUrl,
                      title: `${group.date} · ${lead.theme_zh || '未命名主题'}`,
                      subtitle: coverItem.cover_image_url ? '本日专属封面' : '大类默认封面',
                    })}
                  >
                    <ThemeCover
                      theme={lead.theme_zh || group.date}
                      category={lead.category || 'daily'}
                      imageUrl={resolvedCoverUrl}
                      alt={`${group.date} ${lead.theme_zh || '封面'}`}
                      className="admin-day-row__cover-img"
                      loading="lazy"
                    />
                    <span className="admin-cover-zoomable__badge" aria-hidden>
                      <ZoomIn size={11} />
                    </span>
                  </button>

                  <button
                    type="button"
                    className="admin-day-card__title-btn admin-day-row__main"
                    onClick={() => openDayModal(group.date, 'all')}
                  >
                    <div className="admin-day-row__topic">
                      <div className="admin-day-row__topic-top">
                        <strong className="mono admin-day-group__date">{group.date}</strong>
                        {dayTag && (
                          <span className={`admin-day-tag${dayTag === '今日' ? ' is-today' : ''}`}>{dayTag}</span>
                        )}
                        <strong className="admin-day-group__theme">{lead.theme_zh || '未命名主题'}</strong>
                      </div>
                      {lead.category_zh && (
                        <span className="admin-day-row__sub">{lead.category_zh}</span>
                      )}
                    </div>

                    <div className="admin-day-row__gen">
                      <span className={`admin-gen-pill is-${summary.generation.tone}`}>
                        {summary.generation.tone === 'ok' ? (
                          <CheckCircle2 size={13} aria-hidden />
                        ) : summary.generation.tone === 'pending' ? (
                          <Loader2 size={13} className="spin" aria-hidden />
                        ) : (
                          <Clock size={13} aria-hidden />
                        )}
                        {summary.generation.label}
                      </span>
                      {summary.generation.coverFlag === 'failed' && (
                        <span className="admin-day-row__sub is-error-text">封面异常</span>
                      )}
                      {summary.generation.coverFlag === 'running' && (
                        <span className="admin-day-row__sub">配图中</span>
                      )}
                    </div>

                    <div className="admin-day-row__ai">
                      <span className={summary.ai.pillClass}>{summary.ai.label}</span>
                      {summary.ai.detail && (
                        <span className="admin-day-row__sub">{summary.ai.detail}</span>
                      )}
                    </div>

                    <div className="admin-day-row__status">
                      <span className={summary.review.pillClass}>{summary.review.label}</span>
                      {summary.review.detail && (
                        <span className="admin-day-row__sub">{summary.review.detail}</span>
                      )}
                    </div>
                  </button>

                  <div className="admin-day-row__actions">
                    {onReplaceTheme && (
                      <button
                        type="button"
                        className="icon-button"
                        aria-label={`替换主题 ${group.date}`}
                        title="替换本日主题（三档重生成）"
                        disabled={Boolean(batchBusy || quickBusyId)}
                        onClick={() => onReplaceTheme(group.date)}
                      >
                        <Repeat2 size={15} />
                      </button>
                    )}
                    {onAuditDay && (
                      <button
                        type="button"
                        className="btn btn-outline btn-sm admin-day-row__audit-btn"
                        aria-label={`AI 评审 ${group.date}`}
                        title="AI 评审本日（三档联合）"
                        disabled={Boolean(batchBusy || quickBusyId)}
                        onClick={() => onAuditDay(group.date)}
                      >
                        <Sparkles size={14} />AI 评审
                      </button>
                    )}
                    {datePendingIds.length > 0 && (
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        disabled={Boolean(batchBusy || quickBusyId)}
                        onClick={() => void batchPublishDate(group.date, datePendingIds)}
                      >
                        {quickBusyId === group.date ? <Loader2 size={14} className="spin" /> : <Check size={14} />}
                        {datePendingIds.length >= 2 ? '整日通过' : '通过'}
                      </button>
                    )}
                    <button
                      type="button"
                      className="icon-button admin-day-row__detail-btn"
                      aria-label={`查看 ${group.date} 审核详情`}
                      title="查看内容与 AI 详情"
                      onClick={() => openDayModal(group.date, 'all')}
                    >
                      <ChevronRight size={16} />
                    </button>
                  </div>
                </section>
              )
            })}
          </div>
        </div>
      )}

      {(list.data?.total ?? 0) > PAGE_SIZE && (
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

      <DayReviewFocusModal
        open={Boolean(modalState)}
        dayGroups={modalDayGroups}
        activeDate={modalState?.date ?? null}
        initialTier={modalState?.tier ?? 'all'}
        initialSubTab={modalState?.subTab}
        initialHighlightKey={modalState?.highlightKey ?? null}
        refreshSignal={refreshSignal}
        replaceModalOpen={replaceModalOpen}
        onSelectDate={(nextDate) => {
          setModalState((prev) => (prev ? { date: nextDate, tier: 'all', subTab: undefined, highlightKey: null } : prev))
        }}
        onClose={() => setModalState(null)}
        onReplaceTheme={onReplaceTheme}
        onMutated={list.refresh}
        onAuditReverted={() => {
          if (auditState === 'passed' || auditState === 'revised' || auditState === 'pass') setAuditState('')
        }}
      />

      <AdminCoverPreviewModal preview={coverPreview} onClose={() => setCoverPreview(null)} />
    </section>
  )
}

import { useEffect, useMemo, useState } from 'react'
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Eye,
  Loader2,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from 'lucide-react'
import { adminApi } from '../lib/adminApi'
import {
  AUDIT_FILTER_OPTIONS,
  REVISION_STATUS_LABELS,
  TIER_RANK,
  coverStatus,
  dedupeActiveRevisions,
  getAuditBadge,
  leadRevisionOfDay,
  relativeDayTag,
  shanghaiCalendarDate,
  statusPillClass,
  type DayReviewGroup,
  type ReviewDrawerTab,
} from '../lib/contentReview'
import { DIFFICULTY_OPTIONS, difficultyMeta, type DifficultyTier } from '../lib/difficulty'
import { formatDateTime } from '../lib/format'
import { toast } from '../lib/toast'
import { useAdminApi } from '../hooks/useAdminApi'
import type { BatchRevisionReviewResponse, ContentRevision } from '../types/admin'
import DayReviewFocusModal from './DayReviewFocusModal'
import ThemeCover from './ThemeCover'

const PAGE_SIZE = 60

export default function ContentReviewQueue({
  onAuditDay,
  refreshSignal = 0,
  auditModalOpen = false,
}: {
  onAuditDay?: (dateStr: string) => void
  refreshSignal?: number
  auditModalOpen?: boolean
} = {}) {
  const [page, setPage] = useState(1)
  const [status, setStatus] = useState('active')
  const [difficulty, setDifficulty] = useState('')
  const [auditState, setAuditState] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [batchRejectOpen, setBatchRejectOpen] = useState(false)
  const [batchRejectReason, setBatchRejectReason] = useState('')
  const [batchError, setBatchError] = useState<string | null>(null)
  const [batchBusy, setBatchBusy] = useState<'publish' | 'reject' | null>(null)
  const [quickBusyId, setQuickBusyId] = useState<string | null>(null)
  const [modalState, setModalState] = useState<{
    date: string
    tier: DifficultyTier | 'all'
    subTab?: ReviewDrawerTab
    highlightKey?: string | null
  } | null>(null)

  const list = useAdminApi<{ items: ContentRevision[]; total: number }>(
    () => adminApi.get(
      `/admin/content/revisions?page=${page}&limit=${PAGE_SIZE}${status ? `&status=${status}` : ''}${difficulty ? `&difficulty=${difficulty}` : ''}${auditState ? `&audit_state=${auditState}` : ''}`,
    ),
    [page, status, difficulty, auditState, refreshSignal],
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
  }, [page, status, difficulty, auditState, normalizedQuery])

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

  return (
    <section className="admin-panel admin-review-panel admin-review" aria-label="内容审核">
      <div className="admin-review__header-stack">
        <div className="admin-review__head">
          <div className="admin-review__title-group">
            <h2>内容审核</h2>
            {list.data && (
              <span className="admin-pill is-neutral">
                {filteredDayGroups.length > 0
                  ? normalizedQuery
                    ? `匹配 ${filteredDayGroups.length} 日 · ${visibleItems.length} 篇`
                    : `共 ${filteredDayGroups.length} 日 · ${list.data.total} 篇`
                  : `共 ${list.data.total} 篇`}
              </span>
            )}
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
          </div>

          <div className="admin-review__controls">
            <div className="admin-review__search">
              <Search size={15} aria-hidden />
              <input
                type="text"
                aria-label="按日期或主题筛选"
                placeholder="按日期或主题筛选（如 2026-12-12 / 机场安检）"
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
              {Object.entries(REVISION_STATUS_LABELS).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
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
        <div className="admin-review-list">
          {filteredDayGroups.map((group) => {
            const lead = leadRevisionOfDay(group.items)
            const dayTag = relativeDayTag(group.date)
            const datePendingIds = group.items.filter((it) => it.status === 'pending').map((it) => it.id)
            const dateApprovedCount = group.items.filter((it) => it.status === 'approved').length
            const coverItem = group.items.find((it) => it.cover_image_url) ?? lead
            const dayCoverFailed = group.items.some((it) => coverStatus(it) === 'failed')
            const dayCoverRunning = group.items.some((it) => coverStatus(it) === 'running')
            const selectedDayCount = datePendingIds.filter((id) => selectedIds.includes(id)).length
            const isDayAllSelected = datePendingIds.length > 0 && selectedDayCount === datePendingIds.length
            const isDaySomeSelected = selectedDayCount > 0 && selectedDayCount < datePendingIds.length

            return (
              <section
                key={group.date}
                data-date={group.date}
                aria-label={`${group.date} 每日课程审核`}
                className={`admin-day-card${dayTag === '今日' ? ' is-today' : ''}${selectedDayCount > 0 ? ' is-selected' : ''}`}
              >
                <div className="admin-day-card__top">
                  <div className="admin-day-card__lead">
                    {datePendingIds.length > 0 && (
                      <div className="admin-review__check">
                        <input
                          type="checkbox"
                          ref={(el) => { if (el) el.indeterminate = isDaySomeSelected }}
                          aria-label={`选择 ${group.date} ${lead.theme_zh || ''} 全部待审`.trim()}
                          checked={isDayAllSelected}
                          disabled={Boolean(batchBusy)}
                          onChange={(event) => toggleDaySelection(datePendingIds, event.target.checked)}
                        />
                      </div>
                    )}

                    <button
                      type="button"
                      className="admin-day-card__title-btn"
                      onClick={() => openDayModal(group.date, 'all')}
                    >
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
                          {dayTag && (
                            <span className={`admin-day-tag${dayTag === '今日' ? ' is-today' : ''}`}>{dayTag}</span>
                          )}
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
                    </button>
                  </div>

                  <div className="admin-day-card__actions">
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
                        className="btn btn-outline btn-sm"
                        disabled={Boolean(batchBusy || quickBusyId)}
                        onClick={() => void batchPublishDate(group.date, datePendingIds)}
                      >
                        {quickBusyId === group.date ? <Loader2 size={14} className="spin" /> : <Check size={14} />}
                        该日全部通过
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => openDayModal(group.date, 'all')}
                    >
                      <Eye size={14} />
                      {datePendingIds.length > 0 ? '聚焦审核' : '查看审核'}
                    </button>
                  </div>
                </div>

                <div className="admin-day-card__tiers" role="group" aria-label={`${group.date} 难度档位快捷入口`}>
                  {group.items.map((item) => {
                    const diffMeta = difficultyMeta(item.difficulty, item.cefr_level)
                    const auditPill = getAuditBadge(item)
                    const tierKey = item.difficulty ?? 'intermediate'
                    return (
                      <button
                        key={item.id}
                        type="button"
                        className="admin-day-tier-chip"
                        onClick={() => openDayModal(group.date, tierKey)}
                      >
                        <span className={`admin-difficulty-pill is-${diffMeta.tier}`}>{diffMeta.badgeText}</span>
                        <span className={statusPillClass(item.status)}>{REVISION_STATUS_LABELS[item.status]}</span>
                        <span className={auditPill.className}>{auditPill.label}</span>
                        {item.phrase_count != null && item.word_count != null && (
                          <span className="admin-day-tier-chip__counts">{item.phrase_count} 短语 · {item.word_count} 单词</span>
                        )}
                        <ChevronRight size={14} className="admin-day-tier-chip__arrow" aria-hidden />
                      </button>
                    )
                  })}
                </div>
              </section>
            )
          })}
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
        auditModalOpen={auditModalOpen}
        onSelectDate={(nextDate) => {
          setModalState((prev) => (prev ? { date: nextDate, tier: 'all', subTab: undefined, highlightKey: null } : prev))
        }}
        onClose={() => setModalState(null)}
        onAuditDay={onAuditDay}
        onMutated={list.refresh}
        onAuditReverted={() => {
          if (auditState === 'revised') setAuditState('')
        }}
      />
    </section>
  )
}

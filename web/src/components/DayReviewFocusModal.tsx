import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Eye,
  Loader2,
  RefreshCw,
  Repeat2,
  RotateCcw,
  Sparkles,
  X,
  ZoomIn,
} from 'lucide-react'
import { adminApi } from '../lib/adminApi'
import {
  AUDIT_DIMENSIONS,
  COVER_STATUS_LABELS,
  REVISION_STATUS_LABELS,
  coverStatus,
  formatGenerationMeta,
  getAuditBadge,
  leadRevisionOfDay,
  relativeDayTag,
  scoreTone,
  statusPillClass,
  type DayReviewGroup,
  type ReviewDrawerTab,
} from '../lib/contentReview'
import { difficultyMeta, type DifficultyTier } from '../lib/difficulty'
import { formatDateTime } from '../lib/format'
import { toast } from '../lib/toast'
import { useAdminApi } from '../hooks/useAdminApi'
import type {
  AuditItemReview,
  AuditPhraseBefore,
  AuditReplacementPreview,
  AuditWordBefore,
  BatchRevisionReviewResponse,
  ContentRevision,
  GenJob,
} from '../types/admin'
import {
  IMAGE_GEN_STEPS,
  computeElapsedSeconds,
  currentTimestampMs,
  pollGenJob,
} from '../lib/aiJobProgress'
import AdminCoverPreviewModal, { type CoverPreviewTarget } from './AdminCoverPreviewModal'
import { AIJobProgressCard } from './AIJobProgress'
import ThemeCover from './ThemeCover'

export default function DayReviewFocusModal({
  open,
  dayGroups,
  activeDate,
  initialTier,
  initialSubTab,
  initialHighlightKey = null,
  refreshSignal,
  replaceModalOpen = false,
  onSelectDate,
  onClose,
  onReplaceTheme,
  onMutated,
  onAuditReverted,
}: {
  open: boolean
  dayGroups: DayReviewGroup[]
  activeDate: string | null
  initialTier: DifficultyTier | 'all'
  initialSubTab?: ReviewDrawerTab
  initialHighlightKey?: string | null
  refreshSignal: number
  replaceModalOpen?: boolean
  onSelectDate: (dateStr: string) => void
  onClose: () => void
  onReplaceTheme?: (dateStr: string) => void
  onMutated: () => void
  onAuditReverted: () => void
}) {
  const lastGroupRef = useRef<DayReviewGroup | null>(null)
  const bodyRef = useRef<HTMLDivElement | null>(null)

  const matchedGroup = useMemo(
    () => (open && activeDate ? dayGroups.find((g) => g.date === activeDate) ?? null : null),
    [open, activeDate, dayGroups],
  )
  if (matchedGroup) {
    lastGroupRef.current = matchedGroup
  }
  const group = open && activeDate
    ? (matchedGroup ?? (lastGroupRef.current?.date === activeDate ? lastGroupRef.current : null))
    : null

  const [activeTier, setActiveTier] = useState<DifficultyTier | 'all'>(initialTier)
  const [subTabs, setSubTabs] = useState<Record<string, ReviewDrawerTab>>({})
  const [highlightKey, setHighlightKey] = useState<string | null>(initialHighlightKey)
  const [reason, setReason] = useState('')
  const [detailTick, setDetailTick] = useState(0)

  const [busy, setBusy] = useState(false)
  const [dayBatchBusy, setDayBatchBusy] = useState(false)
  const [quickBusyId, setQuickBusyId] = useState<string | null>(null)
  const [coverBusy, setCoverBusy] = useState(false)
  const [coverJob, setCoverJob] = useState<{ revisionId: string; job: GenJob; startedAtMs: number } | null>(null)
  const [coverNowMs, setCoverNowMs] = useState(() => Date.now())
  const coverAbortRef = useRef<AbortController | null>(null)
  const [revertBusy, setRevertBusy] = useState(false)
  const [coverPreview, setCoverPreview] = useState<CoverPreviewTarget | null>(null)

  useEffect(() => {
    if (!coverJob || coverJob.job.status !== 'running') return
    const timer = window.setInterval(() => setCoverNowMs(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [coverJob])

  useEffect(() => () => { coverAbortRef.current?.abort() }, [])

  useEffect(() => {
    if (!open) {
      lastGroupRef.current = null
      setCoverPreview(null)
      return
    }
    setActiveTier(initialTier)
    setHighlightKey(initialHighlightKey ?? null)
    setReason('')
    setCoverPreview(null)
    if (initialSubTab && group) {
      const targetItem = initialTier !== 'all'
        ? group.items.find((it) => (it.difficulty ?? 'intermediate') === initialTier)
        : (group.items.length === 1 ? group.items[0] : null)
      if (targetItem) {
        setSubTabs((prev) => ({ ...prev, [targetItem.id]: initialSubTab }))
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, activeDate, initialTier, initialSubTab, initialHighlightKey])

  const resolvedTier: DifficultyTier | 'all' = useMemo(() => {
    if (!group || group.items.length === 0) return 'all'
    if (group.items.length === 1) return group.items[0].difficulty ?? 'intermediate'
    if (activeTier !== 'all' && group.items.some((it) => (it.difficulty ?? 'intermediate') === activeTier)) {
      return activeTier
    }
    return 'all'
  }, [group, activeTier])

  const activeItem = useMemo(() => {
    if (!group || resolvedTier === 'all') return null
    return group.items.find((it) => (it.difficulty ?? 'intermediate') === resolvedTier) ?? null
  }, [group, resolvedTier])

  const activeItemId = open && activeItem ? activeItem.id : null
  const activeCoverJob = coverJob && activeItemId && coverJob.revisionId === activeItemId ? coverJob : null

  useEffect(() => {
    const controller = coverAbortRef.current
    return () => { controller?.abort() }
  }, [open, activeItemId])
  const detail = useAdminApi<ContentRevision | null>(
    () => (activeItemId ? adminApi.get(`/admin/content/revisions/${activeItemId}`) : Promise.resolve(null)),
    [activeItemId, detailTick, refreshSignal],
  )

  const row = detail.data?.id === activeItemId ? detail.data : null
  const heroItem = row ?? activeItem
  const rowCoverStatus = heroItem ? coverStatus(heroItem) : 'not_generated'
  const refreshDetail = detail.refresh

  useEffect(() => {
    if (!open || !activeItemId || rowCoverStatus !== 'running') return
    const timer = window.setInterval(() => {
      if (!document.hidden) refreshDetail()
    }, 3000)
    return () => window.clearInterval(timer)
  }, [open, activeItemId, rowCoverStatus, refreshDetail])

  useEffect(() => {
    if (!open) return
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prevOverflow
    }
  }, [open])

  const hasActiveMutation = busy || dayBatchBusy || Boolean(quickBusyId) || revertBusy || coverBusy

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      if (replaceModalOpen || Boolean(coverPreview) || hasActiveMutation) return
      event.preventDefault()
      onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, replaceModalOpen, coverPreview, hasActiveMutation, onClose])

  useEffect(() => {
    if (!open || !bodyRef.current || highlightKey) return
    bodyRef.current.scrollTop = 0
  }, [open, activeDate, resolvedTier, highlightKey])

  if (!open || !group) return null

  const lead = leadRevisionOfDay(group.items)
  const dayTag = relativeDayTag(group.date)
  const datePendingIds = group.items.filter((it) => it.status === 'pending').map((it) => it.id)
  const dateApprovedCount = group.items.filter((it) => it.status === 'approved').length
  const coverItem = group.items.find((it) => it.cover_image_url) ?? lead
  const dayCoverFailed = group.items.some((it) => coverStatus(it) === 'failed')
  const dayCoverRunning = group.items.some((it) => coverStatus(it) === 'running')
  const currentIndex = dayGroups.findIndex((g) => g.date === group.date)

  const handleChangeDate = (nextDate: string) => {
    if (!nextDate || nextDate === group.date || hasActiveMutation) return
    setHighlightKey(null)
    setReason('')
    onSelectDate(nextDate)
  }

  const switchToTier = (
    item: ContentRevision,
    targetTab?: ReviewDrawerTab,
    focusKey?: string,
  ) => {
    const replaced = (item.audit?.replaced_phrase_count ?? 0) + (item.audit?.replaced_word_count ?? 0)
    const defaultTab: ReviewDrawerTab = replaced > 0 ? 'diff' : 'phrases'
    setSubTabs((prev) => ({
      ...prev,
      [item.id]: targetTab ?? prev[item.id] ?? defaultTab,
    }))
    setHighlightKey(focusKey ?? null)
    setReason('')
    setActiveTier(item.difficulty ?? 'intermediate')
  }

  const quickPublish = async (item: ContentRevision) => {
    if (hasActiveMutation) return
    setQuickBusyId(item.id)
    try {
      const result = await adminApi.post<ContentRevision>(`/admin/content/revisions/${item.id}/publish`, {})
      toast(`${item.date} ${REVISION_STATUS_LABELS[result.status]}`)
      onMutated()
      setDetailTick((n) => n + 1)
    } catch (error) {
      toast(error instanceof Error ? error.message : '审核失败，请重试')
    } finally {
      setQuickBusyId(null)
    }
  }

  const batchPublishDay = async () => {
    if (datePendingIds.length === 0 || hasActiveMutation) return
    setDayBatchBusy(true)
    try {
      const res = await adminApi.post<BatchRevisionReviewResponse>(
        '/admin/content/revisions/batch-review',
        { ids: datePendingIds, action: 'publish' },
      )
      if (res.failed_count > 0) {
        const firstReason = res.failed[0]?.detail ?? '部分条目状态已变化'
        toast(`${group.date}：成功 ${res.updated_count} 篇，失败 ${res.failed_count} 篇（${firstReason}）`)
      } else {
        toast(`${group.date} 同日 ${res.updated_count} 档已全部通过并发布`)
      }
      onMutated()
      setDetailTick((n) => n + 1)
    } catch (error) {
      toast(error instanceof Error ? error.message : '整日审核失败，请重试')
    } finally {
      setDayBatchBusy(false)
    }
  }

  const reviewTier = async (action: 'publish' | 'reject') => {
    if (!activeItem || hasActiveMutation) return
    const trimmed = reason.trim()
    if (action === 'reject' && !trimmed) {
      toast('请填写驳回原因')
      return
    }
    setBusy(true)
    try {
      const result = await adminApi.post<ContentRevision>(
        `/admin/content/revisions/${activeItem.id}/${action}${action === 'reject' ? `?reason=${encodeURIComponent(trimmed)}` : ''}`,
        {},
      )
      toast(`${activeItem.date} ${REVISION_STATUS_LABELS[result.status]}`)
      setReason('')
      onMutated()
      setDetailTick((n) => n + 1)
      if (action === 'publish' && group.items.length >= 2) {
        const nextPending = group.items.find(
          (it) => it.id !== activeItem.id && it.status === 'pending',
        )
        if (nextPending) {
          setActiveTier(nextPending.difficulty ?? 'intermediate')
          setHighlightKey(null)
        }
      }
    } catch (error) {
      toast(error instanceof Error ? error.message : '审核失败，请重试')
    } finally {
      setBusy(false)
    }
  }

  const retryCover = async () => {
    if (!activeItem || coverBusy) return
    coverAbortRef.current?.abort()
    const controller = new AbortController()
    coverAbortRef.current = controller
    const now = currentTimestampMs()
    const targetRevisionId = activeItem.id
    setCoverNowMs(now)
    setCoverBusy(true)
    try {
      const { job_id } = await adminApi.post<{ job_id: string; status: string }>(
        `/admin/content/revisions/${targetRevisionId}/image/retry`,
        {},
      )
      setCoverJob({
        revisionId: targetRevisionId,
        startedAtMs: now,
        job: {
          id: job_id,
          kind: 'revision_image',
          date: activeItem.date,
          model: '',
          status: 'running',
          progress: 10,
          stage: 'preparing',
          stage_label: '正在准备草稿封面提示词…',
          started_at: new Date(now).toISOString(),
          finished_at: null,
          duration_ms: null,
          summary: '',
          result: null,
          error: null,
        },
      })
      const job = await pollGenJob(job_id, {
        intervalMs: 850,
        signal: controller.signal,
        onUpdate: (snap) => setCoverJob((prev) => (
          prev && prev.revisionId === targetRevisionId ? { ...prev, job: snap } : prev
        )),
      })
      if (job.status === 'done') {
        toast('主题封面已就绪')
        setCoverJob(null)
        detail.refresh()
        onMutated()
      } else {
        toast(job.error || '封面生成失败，请重试')
        detail.refresh()
        onMutated()
      }
    } catch (error) {
      if ((error as DOMException)?.name === 'AbortError') return
      const msg = error instanceof Error ? error.message : '封面重试启动失败，请重试'
      setCoverJob((prev) => (
        prev && prev.revisionId === targetRevisionId
          ? { ...prev, job: { ...prev.job, status: 'failed', error: msg } }
          : prev
      ))
      toast(msg)
    } finally {
      setCoverBusy(false)
    }
  }

  const revertAudit = async () => {
    if (!activeItem || revertBusy || busy) return
    setRevertBusy(true)
    try {
      await adminApi.post<ContentRevision>(`/admin/content/revisions/${activeItem.id}/audit/revert`, {})
      toast('已恢复替换前原稿')
      setSubTabs((prev) => ({ ...prev, [activeItem.id]: 'phrases' }))
      setHighlightKey(null)
      onAuditReverted()
      detail.refresh()
      onMutated()
    } catch (error) {
      toast(error instanceof Error ? error.message : '恢复原稿失败，请重试')
    } finally {
      setRevertBusy(false)
    }
  }

  const activeReplacedTotal = heroItem
    ? (heroItem.audit?.replaced_phrase_count ?? 0) + (heroItem.audit?.replaced_word_count ?? 0)
    : 0
  const rawSubTab = activeItem
    ? (subTabs[activeItem.id] ?? (activeReplacedTotal > 0 ? 'diff' : 'phrases'))
    : 'phrases'
  const activeSubTab: ReviewDrawerTab = (rawSubTab === 'diff' && activeReplacedTotal === 0) ? 'phrases' : rawSubTab

  return (
    <div
      className="modal-mask admin-day-focus-mask"
      role="dialog"
      aria-modal="true"
      aria-label="单日内容聚焦审核"
      onClick={(event) => {
        if (event.target === event.currentTarget && !hasActiveMutation) onClose()
      }}
    >
      <div className="modal admin-day-focus-modal">
        <header className="admin-day-focus__header">
          <div className="admin-day-focus__header-top">
            <div className="admin-day-group__lead">
              <button
                type="button"
                className="admin-review__thumb admin-day-group__cover admin-cover-zoomable"
                aria-label={`查看大图：${group.date} ${lead.theme_zh || '封面'}`}
                title="点击查看大图"
                onClick={() => setCoverPreview({
                  theme: lead.theme_zh || group.date,
                  category: lead.category || 'daily',
                  imageUrl: coverItem.cover_image_url ?? coverItem.effective_cover_url,
                  title: `${group.date} · ${lead.theme_zh || '未命名主题'}`,
                  subtitle: coverItem.cover_image_url ? '本日专属封面' : '大类默认封面',
                })}
              >
                <ThemeCover
                  theme={lead.theme_zh || group.date}
                  category={lead.category || 'daily'}
                  imageUrl={coverItem.cover_image_url ?? coverItem.effective_cover_url}
                  alt={`${group.date} ${lead.theme_zh || '封面'}`}
                  className="admin-review__thumb-img"
                />
                <span className="admin-cover-zoomable__badge" aria-hidden>
                  <ZoomIn size={11} />
                </span>
                {dayCoverFailed && <span className="admin-review__thumb-flag is-error">封面失败</span>}
                {!dayCoverFailed && dayCoverRunning && <span className="admin-review__thumb-flag">配图中</span>}
              </button>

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
                    {datePendingIds.length > 0 ? `（${datePendingIds.length} 档待评审` : '（'}
                    {dateApprovedCount > 0
                      ? `${datePendingIds.length > 0 ? ' · ' : ''}${dateApprovedCount} 档已评审未发布）`
                      : datePendingIds.length > 0
                        ? '）'
                        : '已处理）'}
                  </span>
                  <span>定时开放：{formatDateTime(lead.release_at)}（上海）</span>
                </div>
              </div>
            </div>

            <div className="admin-day-focus__header-actions">
              {dayGroups.length > 1 && (
                <div className="admin-day-focus__day-nav" role="group" aria-label="切换审核日期">
                  <button
                    type="button"
                    className="icon-button"
                    aria-label="上一日课程"
                    title="上一日课程"
                    disabled={currentIndex <= 0 || hasActiveMutation}
                    onClick={() => handleChangeDate(dayGroups[currentIndex - 1].date)}
                  >
                    <ChevronLeft size={16} />
                  </button>
                  <select
                    className="admin-input admin-day-focus__day-select"
                    aria-label="切换审核日期与主题"
                    disabled={hasActiveMutation}
                    value={group.date}
                    onChange={(event) => handleChangeDate(event.target.value)}
                  >
                    {dayGroups.map((g) => {
                      const gLead = leadRevisionOfDay(g.items)
                      const gPending = g.items.filter((it) => it.status === 'pending').length
                      const tag = relativeDayTag(g.date)
                      return (
                        <option key={g.date} value={g.date}>
                          {g.date}{tag ? ` (${tag})` : ''} · {gLead.theme_zh || '未命名主题'}（{gPending > 0 ? `${gPending}待评审` : `共${g.items.length}档`}）
                        </option>
                      )
                    })}
                  </select>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label="下一日课程"
                    title="下一日课程"
                    disabled={currentIndex < 0 || currentIndex >= dayGroups.length - 1 || hasActiveMutation}
                    onClick={() => handleChangeDate(dayGroups[currentIndex + 1].date)}
                  >
                    <ChevronRight size={16} />
                  </button>
                </div>
              )}

              {onReplaceTheme && (
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  disabled={hasActiveMutation}
                  onClick={() => onReplaceTheme(group.date)}
                >
                  <Repeat2 size={14} />替换主题
                </button>
              )}

              <button
                type="button"
                className="icon-button"
                aria-label="关闭内容审核弹框"
                title="关闭"
                disabled={hasActiveMutation}
                onClick={onClose}
              >
                <X size={18} />
              </button>
            </div>
          </div>

          {group.items.length >= 2 && (
            <div className="admin-day-focus__tier-tabs" role="tablist" aria-label={`${group.date} 三档难度聚焦`}>
              <button
                type="button"
                role="tab"
                aria-selected={resolvedTier === 'all'}
                className={`admin-day-tier-tab${resolvedTier === 'all' ? ' is-active' : ''}`}
                onClick={() => {
                  setActiveTier('all')
                  setHighlightKey(null)
                  setReason('')
                }}
              >
                <span>三档总览</span>
                <span className="mono">{group.items.length}</span>
              </button>
              {group.items.map((tierItem) => {
                const tierKey = tierItem.difficulty ?? 'intermediate'
                const tMeta = difficultyMeta(tierItem.difficulty, tierItem.cefr_level)
                const tScore = tierItem.audit?.post_revision_score ?? tierItem.audit?.overall_score
                const isTabActive = resolvedTier === tierKey
                return (
                  <button
                    key={tierItem.id}
                    type="button"
                    role="tab"
                    aria-selected={isTabActive}
                    className={`admin-day-tier-tab is-tier-${tMeta.tier}${isTabActive ? ' is-active' : ''}`}
                    onClick={() => switchToTier(tierItem)}
                  >
                    <span className={`admin-difficulty-pill is-${tMeta.tier}`}>{tMeta.label}</span>
                    <span className="admin-day-tier-tab__status">{REVISION_STATUS_LABELS[tierItem.status]}</span>
                    <span className={`admin-day-tier-tab__score is-${tierItem.audit ? scoreTone(tScore) : 'none'}`}>
                      {tierItem.audit
                        ? `${tScore ?? '-'}分${tierItem.audit.verdict === 'flag' ? ' 预警' : ''}`
                        : '待 AI 评'}
                    </span>
                  </button>
                )
              })}
            </div>
          )}
        </header>

        <div className="admin-day-focus__body" ref={bodyRef}>
          {resolvedTier === 'all' ? (
            <div className="admin-day-group__cards">
              {group.items.map((item) => {
                const isPending = item.status === 'pending'
                const cStatus = coverStatus(item)
                const diffMeta = difficultyMeta(item.difficulty, item.cefr_level)
                const auditPill = getAuditBadge(item)
                const replacedTotal = (item.audit?.replaced_phrase_count ?? 0) + (item.audit?.replaced_word_count ?? 0)
                const previews = item.audit?.replacements_preview ?? []
                const replacedByKey = new Map<string, AuditReplacementPreview>(
                  previews.map((rep) => [`${rep.kind}-${rep.index}`, rep]),
                )
                const finalScore = item.audit?.post_revision_score ?? item.audit?.overall_score
                const hasPreviewContent = (item.phrases_preview?.length ?? 0) > 0 || (item.words_preview?.length ?? 0) > 0

                return (
                  <article key={item.id} className="admin-review__card">
                    <div className="admin-review__card-top">
                      <div className="admin-review__card-main">
                        <div className="admin-review__info">
                          <div className="admin-review__headline">
                            <span className={`admin-difficulty-pill is-${diffMeta.tier}`}>{diffMeta.badgeText}</span>
                            <span className={statusPillClass(item.status)}>{REVISION_STATUS_LABELS[item.status]}</span>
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
                            <span className={cStatus === 'failed' ? 'is-error-text' : ''}>
                              封面：{COVER_STATUS_LABELS[cStatus]}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="admin-review__card-actions">
                        <span className={auditPill.className}>{auditPill.label}</span>
                        {isPending && (
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            disabled={hasActiveMutation}
                            onClick={() => void quickPublish(item)}
                          >
                            {quickBusyId === item.id ? <Loader2 size={14} className="spin" /> : <Check size={14} />}
                            通过
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          onClick={() => switchToTier(item, replacedTotal > 0 ? 'diff' : 'phrases')}
                        >
                          <Eye size={14} />
                          {replacedTotal > 0 ? `修改对比 (${replacedTotal})` : '深入审校'}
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
                            onClick={() => switchToTier(item, 'phrases')}
                          >
                            查看完整例句与解析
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
                                          onClick={() => switchToTier(item, rep ? 'diff' : 'phrases', rep ? `phrase-${p.index}` : undefined)}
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
                                          onClick={() => switchToTier(item, rep ? 'diff' : 'words', rep ? `word-${w.index}` : undefined)}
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
                            点击右侧「深入审校」查看完整词条、例句与出题解析。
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
                                AI 评审结论（{item.audit.auditor_model}）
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
                                AI 已修改 {previews.length} 处条目（点击展开修改前后对比）：
                              </span>
                              <div className="admin-review__replace-chips">
                                {previews.map((rep) => (
                                  <button
                                    key={`${rep.kind}-${rep.index}`}
                                    type="button"
                                    className="admin-replace-chip"
                                    onClick={() => switchToTier(item, 'diff', `${rep.kind}-${rep.index}`)}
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
                            尚未触发跨模型自动审计（每天 09:00 / 18:00 自动巡检）；可在内容审核列表行末点击「AI 评审」立即三档并发分析，或结合左侧最终内容直接通过。
                          </p>
                        </div>
                      )}
                    </div>

                    {item.rejection_reason && (
                      <div className="admin-review__reject-note">驳回原因：{item.rejection_reason}</div>
                    )}
                  </article>
                )
              })}
            </div>
          ) : activeItem && heroItem ? (
            <div className="admin-day-focus__detail">
              <div className="admin-day-focus__tier-hero">
                <div className="admin-day-focus__cover-card">
                  <button
                    type="button"
                    className="admin-day-focus__cover-wrap admin-cover-zoomable"
                    aria-label={`查看大图：${heroItem.date} ${heroItem.theme_zh || '封面'}`}
                    title="点击查看大图"
                    onClick={() => setCoverPreview({
                      theme: heroItem.theme_zh || heroItem.date,
                      category: heroItem.category || 'daily',
                      imageUrl: heroItem.cover_image_url ?? heroItem.effective_cover_url,
                      title: `${heroItem.date} · ${heroItem.theme_zh || '未命名主题'}`,
                      subtitle: heroItem.cover_image_url ? '本日专属封面' : '大类默认封面',
                    })}
                  >
                    <ThemeCover
                      theme={heroItem.theme_zh || heroItem.date}
                      category={heroItem.category || 'daily'}
                      imageUrl={heroItem.cover_image_url ?? heroItem.effective_cover_url}
                      alt={`${heroItem.date} ${heroItem.theme_zh || '封面'}`}
                      className="admin-day-focus__cover-img"
                    />
                    <span className="admin-cover-zoomable__badge" aria-hidden>
                      <ZoomIn size={13} />
                    </span>
                  </button>
                  <div className="admin-day-focus__cover-info">
                    <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                      <span className={`admin-difficulty-pill is-${difficultyMeta(heroItem.difficulty, heroItem.cefr_level).tier}`}>
                        {difficultyMeta(heroItem.difficulty, heroItem.cefr_level).badgeText}
                      </span>
                      <span className={statusPillClass(heroItem.status)}>
                        {REVISION_STATUS_LABELS[heroItem.status]}
                      </span>
                      {heroItem.phrase_count != null && heroItem.word_count != null && (
                        <span className="mono hint" style={{ fontSize: 12 }}>
                          {heroItem.phrase_count} 短语 · {heroItem.word_count} 单词
                        </span>
                      )}
                    </div>
                    <div className="admin-review__metrics">
                      <span>{formatGenerationMeta(heroItem)}</span>
                      <span className={rowCoverStatus === 'failed' ? 'is-error-text' : ''}>
                        封面：{COVER_STATUS_LABELS[rowCoverStatus]}
                      </span>
                      {heroItem.cover_error && <span className="is-error-text">异常：{heroItem.cover_error}</span>}
                    </div>
                    {rowCoverStatus === 'failed' && heroItem.status !== 'rejected' && (
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        style={{ alignSelf: 'flex-start' }}
                        disabled={coverBusy || hasActiveMutation}
                        onClick={() => void retryCover()}
                      >
                        {coverBusy ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />}
                        重试生成封面
                      </button>
                    )}
                    {activeCoverJob && (
                      <AIJobProgressCard
                        compact
                        title={activeCoverJob.job.status === 'failed' ? '封面生成失败' : 'AI 正在重新生成封面'}
                        status={activeCoverJob.job.status}
                        progress={activeCoverJob.job.progress ?? 0}
                        stage={activeCoverJob.job.stage}
                        stageLabel={activeCoverJob.job.stage_label}
                        steps={IMAGE_GEN_STEPS}
                        providerName={activeCoverJob.job.provider_name}
                        model={activeCoverJob.job.model}
                        elapsedSec={computeElapsedSeconds(activeCoverJob.job.started_at, activeCoverJob.startedAtMs, coverNowMs)}
                        error={activeCoverJob.job.error}
                        summary={activeCoverJob.job.summary}
                      />
                    )}
                  </div>
                </div>

                {heroItem.audit ? (
                  <div className="admin-review__ai-box">
                    <div className="admin-ai-score-hero">
                      <div className={`admin-ai-score-ring is-${scoreTone(heroItem.audit.post_revision_score ?? heroItem.audit.overall_score)}`}>
                        <strong className="mono">{heroItem.audit.post_revision_score ?? heroItem.audit.overall_score ?? '-'}</strong>
                        <span>分</span>
                      </div>
                      <div className="admin-ai-score-meta">
                        <span className="admin-review__ai-title">
                          <Sparkles size={14} aria-hidden />
                          AI 评审结论（{heroItem.audit.auditor_model}）
                        </span>
                        <span className="hint" style={{ fontSize: 11.5 }}>
                          {heroItem.audit.verdict === 'revised' && heroItem.audit.post_revision_score != null
                            ? `初评 ${heroItem.audit.overall_score} 分 → 精修 ${heroItem.audit.post_revision_score} 分`
                            : `综合评分 ${heroItem.audit.overall_score} 分`}
                          {heroItem.audit.generator_model || heroItem.generation_model
                            ? ` · 生成模型 ${heroItem.audit.generator_model || heroItem.generation_model}`
                            : ''}
                        </span>
                      </div>
                      {heroItem.status === 'pending' && heroItem.audit.can_revert && (
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          style={{ marginLeft: 'auto' }}
                          disabled={revertBusy || hasActiveMutation}
                          onClick={() => void revertAudit()}
                        >
                          {revertBusy ? <Loader2 size={14} className="spin" /> : <RotateCcw size={14} />}
                          恢复修改前原稿
                        </button>
                      )}
                    </div>

                    <div className="admin-audit-dim-chips">
                      {AUDIT_DIMENSIONS.map(({ key, label }) => {
                        const dimVal = heroItem.audit?.dimension_scores?.[key] ?? 0
                        const dimClass = dimVal < 75 ? ' is-low' : dimVal >= 85 ? ' is-high' : ''
                        return (
                          <span key={key} className={`admin-audit-dim-chip${dimClass}`}>
                            {label} <b className="mono">{dimVal}</b>
                          </span>
                        )
                      })}
                    </div>

                    <p className="admin-review__ai-summary">{heroItem.audit.summary}</p>
                    {heroItem.audit.cross_tier_note && (
                      <p className="admin-review__ai-note">梯度对照：{heroItem.audit.cross_tier_note}</p>
                    )}

                    {(heroItem.audit.replacements_preview?.length ?? 0) > 0 && (
                      <div className="admin-review__replace-strip">
                        <span className="admin-review__replace-label">
                          AI 已修改 {heroItem.audit.replacements_preview?.length} 处条目（点击定位对照）：
                        </span>
                        <div className="admin-review__replace-chips">
                          {heroItem.audit.replacements_preview?.map((rep) => (
                            <button
                              key={`${rep.kind}-${rep.index}`}
                              type="button"
                              className="admin-replace-chip"
                              onClick={() => {
                                setSubTabs((prev) => ({ ...prev, [activeItem.id]: 'diff' }))
                                setHighlightKey(`${rep.kind}-${rep.index}`)
                              }}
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
                      尚未触发跨模型自动审计（每天 09:00 / 18:00 自动巡检）；可在内容审核列表行末点击「AI 评审」立即三档并发分析，或直接审校下方完整词条。
                    </p>
                  </div>
                )}
              </div>

              {heroItem.rejection_reason && (
                <div className="admin-review__reject-note">驳回原因：{heroItem.rejection_reason}</div>
              )}

              <div className="admin-review__drawer" role="region" aria-label="草稿详情与替换对比">
                {detail.error && (
                  <div role="alert" className="admin-inline-error">
                    {detail.error}
                    <button type="button" className="btn btn-outline btn-sm" onClick={detail.refresh}>重试</button>
                  </div>
                )}

                {!row && !detail.error && (
                  <div className="admin-list-loading" style={{ minHeight: 110 }}>
                    <Loader2 className="spin" size={16} aria-label="加载生成内容" />加载草稿详情…
                  </div>
                )}

                {row?.content && (
                  <>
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

                    <div className="admin-review__drawer-head">
                      <div className="admin-segment admin-segment--compact" role="tablist" aria-label="草稿详情视图">
                        {activeReplacedTotal > 0 && (
                          <button
                            type="button"
                            role="tab"
                            aria-selected={activeSubTab === 'diff'}
                            className={`admin-segment__btn${activeSubTab === 'diff' ? ' is-active' : ''}`}
                            onClick={() => setSubTabs((prev) => ({ ...prev, [activeItem.id]: 'diff' }))}
                          >
                            修改对比 ({activeReplacedTotal})
                          </button>
                        )}
                        <button
                          type="button"
                          role="tab"
                          aria-selected={activeSubTab === 'phrases'}
                          className={`admin-segment__btn${activeSubTab === 'phrases' ? ' is-active' : ''}`}
                          onClick={() => setSubTabs((prev) => ({ ...prev, [activeItem.id]: 'phrases' }))}
                        >
                          短语 ({row.content.phrases.length})
                        </button>
                        <button
                          type="button"
                          role="tab"
                          aria-selected={activeSubTab === 'words'}
                          className={`admin-segment__btn${activeSubTab === 'words' ? ' is-active' : ''}`}
                          onClick={() => setSubTabs((prev) => ({ ...prev, [activeItem.id]: 'words' }))}
                        >
                          单词 ({row.content.words.length})
                        </button>
                      </div>
                    </div>

                    {(() => {
                      const phraseReviews = new Map<number, AuditItemReview<AuditPhraseBefore>>(
                        (row.audit?.phrase_reviews ?? []).map((rev) => [rev.index, rev]),
                      )
                      const wordReviews = new Map<number, AuditItemReview<AuditWordBefore>>(
                        (row.audit?.word_reviews ?? []).map((rev) => [rev.index, rev]),
                      )

                      if (activeSubTab === 'diff') {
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
                                    <div className="admin-diff-box__label">修改前原稿</div>
                                    <p className="admin-diff-box__title">{pRev?.before?.phrase || pRev?.original_text || '—'}</p>
                                    {pRev?.before?.meaning && <p>{pRev.before.meaning}</p>}
                                    {pRev?.before?.explanation && <p className="muted">{pRev.before.explanation}</p>}
                                    {(pRev?.before?.examples ?? []).map((ex, k) => (
                                      <p key={k}>{ex.en} {ex.cn ? `（${ex.cn}）` : ''}</p>
                                    ))}
                                  </div>
                                  <div className="admin-diff-box is-after">
                                    <div className="admin-diff-box__label">{row.audit?.auditor_model || 'AI'} 修改后</div>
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
                                    <div className="admin-diff-box__label">修改前原稿</div>
                                    <p className="admin-diff-box__title">
                                      {wRev?.before?.word || wRev?.original_text || '—'} {wRev?.before?.phonetic || ''} {wRev?.before?.part_of_speech || ''}
                                    </p>
                                    {wRev?.before?.meaning && <p>{wRev.before.meaning}</p>}
                                    {wRev?.before?.example && <p>{wRev.before.example}</p>}
                                    {wRev?.before?.example_cn && <p className="muted">{wRev.before.example_cn}</p>}
                                  </div>
                                  <div className="admin-diff-box is-after">
                                    <div className="admin-diff-box__label">{row.audit?.auditor_model || 'AI'} 修改后</div>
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

                      if (activeSubTab === 'phrases') {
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
                                          <summary>查看修改前原内容</summary>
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
                                        <summary>查看修改前原内容</summary>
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
                  </>
                )}
              </div>
            </div>
          ) : null}
        </div>

        <footer className="admin-day-focus__footer">
          {resolvedTier === 'all' ? (
            <>
              <div className="admin-day-focus__footer-summary">
                <span>
                  本日 {datePendingIds.length} 档待评审
                  {dateApprovedCount > 0 ? ` · ${dateApprovedCount} 档已评审未发布` : ''}
                </span>
              </div>
              <div className="admin-day-focus__footer-actions">
                {datePendingIds.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={hasActiveMutation}
                    onClick={() => void batchPublishDay()}
                  >
                    {dayBatchBusy ? <Loader2 size={14} className="spin" /> : <Check size={14} />}
                    {datePendingIds.length >= 2
                      ? `该日全部通过 (${datePendingIds.length} 档)`
                      : '通过本日待评审课程'}
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  disabled={hasActiveMutation}
                  onClick={onClose}
                >
                  关闭
                </button>
              </div>
            </>
          ) : activeItem ? (
            <div className="admin-day-focus__footer-single">
              {(activeItem.status === 'pending' || activeItem.status === 'approved') && (
                <input
                  type="text"
                  className="admin-input"
                  aria-label={activeItem.status === 'approved' ? '撤回原因' : '驳回原因'}
                  placeholder={activeItem.status === 'approved' ? '如需撤回请填写原因' : '如需驳回请填写原因（例：高级难度偏浅，重新生成）'}
                  value={reason}
                  maxLength={1000}
                  disabled={hasActiveMutation}
                  onChange={(event) => setReason(event.target.value)}
                />
              )}
              <div className="admin-day-focus__footer-actions">
                {group.items.length >= 2 && (
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    disabled={hasActiveMutation}
                    onClick={() => {
                      setActiveTier('all')
                      setHighlightKey(null)
                      setReason('')
                    }}
                  >
                    返回三档总览
                  </button>
                )}
                {(activeItem.status === 'pending' || activeItem.status === 'approved') && (
                  <button
                    type="button"
                    className="btn btn-outline btn-sm is-danger"
                    disabled={hasActiveMutation || !reason.trim()}
                    onClick={() => void reviewTier('reject')}
                  >
                    <X size={15} />{activeItem.status === 'approved' ? '撤回发布' : '驳回'}
                  </button>
                )}
                {activeItem.status === 'pending' && (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={hasActiveMutation}
                    onClick={() => void reviewTier('publish')}
                  >
                    {busy ? <Loader2 size={15} className="spin" /> : <Check size={15} />}
                    通过并发布
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  disabled={hasActiveMutation}
                  onClick={onClose}
                >
                  关闭
                </button>
              </div>
            </div>
          ) : null}
        </footer>
      </div>

      <AdminCoverPreviewModal preview={coverPreview} onClose={() => setCoverPreview(null)} />
    </div>
  )
}

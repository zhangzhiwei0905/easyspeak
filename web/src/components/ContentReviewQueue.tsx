import { Fragment, useEffect, useRef, useState } from 'react'
import { Check, ChevronLeft, ChevronRight, Eye, Loader2, RefreshCw, RotateCcw, Sparkles, X } from 'lucide-react'
import { adminApi } from '../lib/adminApi'
import { DIFFICULTY_OPTIONS, difficultyMeta } from '../lib/difficulty'
import { formatDateTime } from '../lib/format'
import { PUBLICATION_LABELS } from '../lib/publicationState'
import { toast } from '../lib/toast'
import { useAdminApi } from '../hooks/useAdminApi'
import type {
  AuditDimensionScores,
  AuditItemReview,
  AuditStatus,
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
  { key: 'topic_relevance', label: '主题贴合' },
  { key: 'difficulty_fit', label: '难度匹配' },
  { key: 'authenticity', label: '地道价值' },
  { key: 'quiz_readiness', label: '出题适配' },
  { key: 'accuracy', label: '严谨准确' },
]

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
    const score = audit?.post_revision_score ?? audit?.overall_score ?? '-'
    return {
      label: `AI 已精修（换 ${replaced} 条）· ${score}分`,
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
      label: '已恢复原稿',
      className: 'admin-pill is-neutral',
    }
  }
  return {
    label: '待 AI 复审',
    className: 'admin-pill is-neutral',
  }
}

function coverStatus(item: ContentRevision) {
  return item.cover_status ?? 'not_generated'
}

function revisionTime(item: ContentRevision) {
  if (item.generation_time_source === 'generation_job') {
    return item.generation_finished_at
      ? `课程生成完成：${formatDateTime(item.generation_finished_at)}`
      : `课程生成开始：${formatDateTime(item.generation_started_at)}`
  }
  if (item.generation_time_source === 'legacy_content' && item.original_stored_at) {
    return `原始入库：${formatDateTime(item.original_stored_at)}`
  }
  return '课程生成时间：暂无原始记录'
}

function coverTime(item: ContentRevision) {
  const status = coverStatus(item)
  if (status === 'not_generated') return '封面：未生成'
  if (status === 'running') {
    return item.cover_started_at
      ? `封面生成开始：${formatDateTime(item.cover_started_at)}`
      : '封面：生成中'
  }
  if (item.cover_finished_at) {
    return `封面${status === 'done' ? '生成完成' : '生成失败'}：${formatDateTime(item.cover_finished_at)}`
  }
  return `封面：${COVER_STATUS[status]}`
}

function statusPillClass(status: ContentRevision['status']) {
  if (status === 'released') return 'admin-pill is-published'
  if (status === 'approved') return 'admin-pill is-approved'
  if (status === 'pending') return 'admin-pill is-pending'
  return 'admin-pill is-rejected'
}

export default function ContentReviewQueue() {
  const [page, setPage] = useState(1)
  const [status, setStatus] = useState('active')
  const [difficulty, setDifficulty] = useState('')
  const [auditState, setAuditState] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [batchRejectOpen, setBatchRejectOpen] = useState(false)
  const [batchRejectReason, setBatchRejectReason] = useState('')
  const [batchError, setBatchError] = useState<string | null>(null)
  const [batchBusy, setBatchBusy] = useState<'publish' | 'reject' | null>(null)
  const [quickBusyId, setQuickBusyId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [coverBusy, setCoverBusy] = useState(false)
  const [revertBusy, setRevertBusy] = useState(false)
  const [onlyReplaced, setOnlyReplaced] = useState(false)
  const [reason, setReason] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)

  const list = useAdminApi<{ items: ContentRevision[]; total: number }>(
    () => adminApi.get(
      `/admin/content/revisions?page=${page}&limit=20${status ? `&status=${status}` : ''}${difficulty ? `&difficulty=${difficulty}` : ''}${auditState ? `&audit_state=${auditState}` : ''}`,
    ),
    [page, status, difficulty, auditState],
  )
  const detail = useAdminApi<ContentRevision | null>(
    () => (selected ? adminApi.get(`/admin/content/revisions/${selected}`) : Promise.resolve(null)),
    [selected],
  )

  const refreshList = list.refresh
  useEffect(() => {
    const timer = window.setInterval(() => { if (!document.hidden) refreshList() }, 30000)
    return () => clearInterval(timer)
  }, [refreshList])

  const items = list.data?.items ?? []
  const pendingIds = items.filter((item) => item.status === 'pending').map((item) => item.id)
  const allPendingSelected = pendingIds.length > 0 && pendingIds.every((id) => selectedIds.includes(id))
  const totalPages = Math.max(1, Math.ceil((list.data?.total ?? 0) / 20))
  const visiblePage = Math.min(page, totalPages)

  useEffect(() => {
    setSelectedIds([])
    setBatchRejectOpen(false)
    setBatchError(null)
  }, [page, status, difficulty, auditState])

  useEffect(() => {
    setOnlyReplaced(false)
  }, [selected])

  useEffect(() => {
    const valid = new Set(pendingIds)
    setSelectedIds((current) => current.filter((id) => valid.has(id)))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list.data])

  useEffect(() => {
    if (selected && !dialog.current?.open) dialog.current?.showModal()
    if (!selected && dialog.current?.open) dialog.current.close()
  }, [selected])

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
      list.refresh()
    } catch (error) {
      toast(error instanceof Error ? error.message : '审核失败，请重试')
    } finally {
      setQuickBusyId(null)
    }
  }

  const nextPendingAfterSelected = selected
    ? pendingIds.find((id) => id !== selected) ?? null
    : null

  const review = async (action: 'publish' | 'reject', advanceNext = false) => {
    if (!selected || busy) return
    setBusy(true)
    try {
      const result = await adminApi.post<ContentRevision>(
        `/admin/content/revisions/${selected}/${action}${action === 'reject' ? `?reason=${encodeURIComponent(reason.trim())}` : ''}`,
        {},
      )
      toast(STATUS[result.status])
      const nextId = advanceNext ? nextPendingAfterSelected : null
      setReason('')
      setSelected(nextId)
      list.refresh()
    } catch (error) {
      toast(error instanceof Error ? error.message : '审核失败，请重试')
    } finally {
      setBusy(false)
    }
  }

  const row = detail.data?.id === selected ? detail.data : null
  const rowCoverStatus = row ? coverStatus(row) : 'not_generated'
  const refreshDetail = detail.refresh

  useEffect(() => {
    if (!selected || rowCoverStatus !== 'running') return
    const timer = window.setInterval(() => { if (!document.hidden) refreshDetail() }, 3000)
    return () => window.clearInterval(timer)
  }, [refreshDetail, rowCoverStatus, selected])

  const retryCover = async () => {
    if (!selected || coverBusy) return
    setCoverBusy(true)
    try {
      await adminApi.post<{ job_id: string; status: string }>(`/admin/content/revisions/${selected}/image/retry`, {})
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
    if (!selected || revertBusy) return
    setRevertBusy(true)
    try {
      await adminApi.post<ContentRevision>(`/admin/content/revisions/${selected}/audit/revert`, {})
      toast('已恢复替换前原稿')
      setOnlyReplaced(false)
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
      <div className="admin-review__head">
        <div className="admin-review__title-group">
          <h2>内容审核</h2>
          {list.data && <span className="admin-pill is-neutral">共 {list.data.total} 篇</span>}
        </div>
        <div className="admin-review__controls">
          <select
            aria-label="AI 审计筛选"
            className="admin-input"
            value={auditState}
            onChange={(event) => { setAuditState(event.target.value); setPage(1) }}
          >
            <option value="">全部审计状态</option>
            <option value="unaudited">待 AI 复审</option>
            <option value="pass">AI 复审通过</option>
            <option value="revised">AI 已精修</option>
            <option value="flag">AI 预警</option>
            <option value="reverted">已恢复原稿</option>
          </select>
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

      {items.length > 0 && (
        <div className="admin-review-list">
          {(() => {
            const totalByDate = new Map<string, number>()
            const pendingByDate = new Map<string, string[]>()
            for (const item of items) {
              totalByDate.set(item.date, (totalByDate.get(item.date) ?? 0) + 1)
              if (item.status === 'pending') {
                const group = pendingByDate.get(item.date)
                if (group) group.push(item.id)
                else pendingByDate.set(item.date, [item.id])
              }
            }
            let lastDate: string | null = null
            return items.map((item) => {
              const isPending = item.status === 'pending'
              const isChecked = selectedIds.includes(item.id)
              const cStatus = coverStatus(item)
              const diffMeta = difficultyMeta(item.difficulty, item.cefr_level)
              const auditPill = getAuditBadge(item)
              const dateTotal = totalByDate.get(item.date) ?? 1
              const datePendingIds = pendingByDate.get(item.date) ?? []
              const showDateHeader = item.date !== lastDate
              lastDate = item.date
              return (
                <Fragment key={item.id}>
                  {showDateHeader && (
                    <div className="admin-review-date-bar">
                      <span>
                        <strong className="mono">{item.date}</strong> · 共 {dateTotal} 档
                        {datePendingIds.length > 0 ? `（${datePendingIds.length} 档待审核）` : ''}
                      </span>
                      {datePendingIds.length >= 2 && (
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          disabled={Boolean(batchBusy || quickBusyId)}
                          onClick={() => void batchPublishDate(item.date, datePendingIds)}
                        >
                          <Check size={14} />该日全部通过
                        </button>
                      )}
                    </div>
                  )}
                  <article className={`admin-review__row${isChecked ? ' is-selected' : ''}`}>
                    <div className="admin-review__check">
                      {isPending && (
                        <input
                          type="checkbox"
                          aria-label={`选择 ${item.date} ${diffMeta.badgeText} ${item.theme_zh || ''}`.trim()}
                          checked={isChecked}
                          disabled={Boolean(batchBusy)}
                          onChange={(event) => toggleSelection(item.id, event.target.checked)}
                        />
                      )}
                    </div>

                    <div className="admin-review__thumb">
                      <ThemeCover
                        theme={item.theme_zh || item.date}
                        category={item.category || 'daily'}
                        imageUrl={item.cover_image_url ?? item.effective_cover_url}
                        className="admin-review__thumb-img"
                      />
                      {cStatus === 'failed' && <span className="admin-review__thumb-flag is-error">封面失败</span>}
                      {cStatus === 'running' && <span className="admin-review__thumb-flag">配图中</span>}
                    </div>

                    <div className="admin-review__info">
                      <div className="admin-review__headline">
                        <span className="mono admin-review__date">{item.date}</span>
                        <span className={`admin-difficulty-pill is-${diffMeta.tier}`}>{diffMeta.badgeText}</span>
                        <strong>{item.theme_zh || '未命名主题'}</strong>
                        <span className={statusPillClass(item.status)}>{STATUS[item.status]}</span>
                        <span className={auditPill.className}>{auditPill.label}</span>
                        {item.category_zh && <span className="admin-pill is-neutral">{item.category_zh}</span>}
                      </div>
                      <div className="admin-review__meta-line">
                        {item.phrase_count != null && item.word_count != null && (
                          <span>{item.phrase_count} 短语 · {item.word_count} 单词</span>
                        )}
                        <span>定时开放：{formatDateTime(item.release_at)}（上海时间）</span>
                        <span>{revisionTime(item)}</span>
                        <span>{coverTime(item)}</span>
                        {item.audit && (
                          <span>审计模型：{item.audit.auditor_model}</span>
                        )}
                      </div>
                      {item.audit?.summary && (
                        <div className="admin-review__audit-note">AI 评价：{item.audit.summary}</div>
                      )}
                      {item.rejection_reason && (
                        <div className="admin-review__reject-note">驳回原因：{item.rejection_reason}</div>
                      )}
                    </div>

                    <div className="admin-review__row-actions">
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
                        onClick={() => { setSelected(item.id); setReason('') }}
                      >
                        <Eye size={14} />{isPending ? '查看并审核' : '查看内容'}
                      </button>
                    </div>
                  </article>
                </Fragment>
              )
            })
          })()}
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

      <dialog
        className="admin-review-dialog"
        ref={dialog}
        aria-label="审核生成内容"
        onCancel={(event) => { if (busy) event.preventDefault(); else setSelected(null) }}
        onClose={() => { if (!dialog.current?.open) setSelected(null) }}
      >
        <div className="admin-review__head">
          <h2>审核生成内容</h2>
          <button className="icon-button" aria-label="关闭审核内容" disabled={busy} onClick={() => setSelected(null)}>
            <X size={18} />
          </button>
        </div>
        {detail.error && (
          <div role="alert" className="admin-inline-error">
            {detail.error}
            <button className="btn btn-outline btn-sm" onClick={detail.refresh}>重试</button>
          </div>
        )}
        {selected && !row && !detail.error && (
          <div className="admin-list-loading"><Loader2 className="spin" aria-label="加载生成内容" />加载中…</div>
        )}
        {row?.content && (
          <>
            <h3>{row.content.theme_zh}</h3>
            <p className="muted">{row.content.theme_en}</p>
            <section className="admin-review__cover" aria-label="主题封面">
              <ThemeCover
                theme={row.content.theme_zh}
                category={row.category ?? row.content.category}
                imageUrl={row.cover_image_url ?? row.effective_cover_url}
                className="admin-review__cover-image"
              />
              <div className="admin-review__cover-meta">
                <div className="admin-review__cover-status">
                  <strong>主题封面</strong>
                  <span className={`src-badge${rowCoverStatus === 'failed' ? ' is-error' : ''}`}>
                    {COVER_STATUS[rowCoverStatus]}
                  </span>
                </div>
                <p className="hint">{coverTime(row)}</p>
                {rowCoverStatus === 'failed' && row.status !== 'rejected' && (
                  <>
                    {row.cover_error && <p className="admin-review__cover-error" role="alert">{row.cover_error}</p>}
                    <button className="btn btn-outline btn-sm" disabled={coverBusy} onClick={() => void retryCover()}>
                      {coverBusy ? <Loader2 size={15} className="spin" /> : <RefreshCw size={15} />}重试生成封面
                    </button>
                  </>
                )}
              </div>
            </section>
            <dl className="admin-review__times">
              <dt>课程日期</dt><dd>{row.date}</dd>
              {(() => {
                const detailMeta = difficultyMeta(row.difficulty ?? row.content.difficulty, row.cefr_level ?? row.content.cefr_level)
                return (
                  <>
                    <dt>难度档位</dt>
                    <dd><span className={`admin-difficulty-pill is-${detailMeta.tier}`}>{detailMeta.badgeText}</span></dd>
                  </>
                )
              })()}
              {row.generation_time_source === 'generation_job' ? (
                <>
                  <dt>课程生成开始</dt><dd>{formatDateTime(row.generation_started_at)}</dd>
                  <dt>课程生成完成</dt><dd>{formatDateTime(row.generation_finished_at)}</dd>
                  {row.generation_duration_ms != null && <><dt>课程生成耗时</dt><dd>{Math.round(row.generation_duration_ms / 1000)} 秒</dd></>}
                  {row.generation_kind && <><dt>课程生成来源</dt><dd>{GENERATION_KIND[row.generation_kind] ?? row.generation_kind}</dd></>}
                  {row.generation_model && <><dt>课程生成模型</dt><dd>{row.generation_model}</dd></>}
                </>
              ) : (
                <>
                  <dt>课程生成时间</dt><dd>未保留原始生成记录</dd>
                  {row.original_stored_at && <><dt>原始入库时间</dt><dd>{formatDateTime(row.original_stored_at)}</dd></>}
                </>
              )}
              {rowCoverStatus === 'not_generated' ? (
                <><dt>封面生成时间</dt><dd>暂无生成记录</dd></>
              ) : (
                <>
                  <dt>封面生成开始</dt><dd>{formatDateTime(row.cover_started_at)}</dd>
                  <dt>封面生成完成</dt><dd>{formatDateTime(row.cover_finished_at)}</dd>
                  {row.cover_duration_ms != null && <><dt>封面生成耗时</dt><dd>{Math.round(row.cover_duration_ms / 1000)} 秒</dd></>}
                  {row.cover_model && <><dt>封面生成模型</dt><dd>{row.cover_model}</dd></>}
                </>
              )}
              <dt>草稿创建时间</dt><dd>{formatDateTime(row.created_at)}</dd>
              <dt>审核时间</dt><dd>{formatDateTime(row.reviewed_at)}</dd>
              <dt>定时开放</dt><dd>{formatDateTime(row.release_at)}（上海时间）</dd>
              <dt>实际发布时间</dt><dd>{formatDateTime(row.released_at)}</dd>
              <dt>状态</dt><dd>{STATUS[row.status]}</dd>
            </dl>
            {(() => {
              const audit = row.audit
              const auditPill = getAuditBadge(row)
              const replacedTotal = (audit?.replaced_phrase_count ?? 0) + (audit?.replaced_word_count ?? 0)
              return (
                <section className="admin-audit-card" aria-label="跨模型交叉审计报告">
                  <div className="admin-audit-card__head">
                    <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                      <Sparkles size={16} aria-hidden />
                      <strong>跨模型交叉审计报告</strong>
                      <span className={auditPill.className}>{auditPill.label}</span>
                    </div>
                    {audit && row.status === 'pending' && audit.can_revert && (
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
                  </div>
                  {!audit ? (
                    <p className="hint" style={{ margin: 0 }}>
                      该草稿尚未完成跨模型自动审计（每 3 小时由 Gemini 4 Neon 自动巡检），你仍可直接审阅并决定是否通过。
                    </p>
                  ) : (
                    <>
                      <div className="admin-audit-card__models">
                        <span>生成模型：<b>{audit.generator_model || row.generation_model || '未知'}</b></span>
                        <span>审计模型：<b>{audit.auditor_model}</b></span>
                        <span>
                          评分：<b>原稿 {audit.overall_score} 分</b>
                          {audit.verdict === 'revised' && audit.post_revision_score != null && (
                            <> → <b>精修 {audit.post_revision_score} 分</b></>
                          )}
                        </span>
                        {audit.created_at && <span>审计时间：{formatDateTime(audit.created_at)}</span>}
                      </div>
                      <div className="admin-audit-dims">
                        {AUDIT_DIMENSIONS.map(({ key, label }) => {
                          const val = audit.dimension_scores?.[key] ?? 0
                          return (
                            <div key={key} className="admin-audit-dim">
                              <div className="admin-audit-dim__top">
                                <span>{label}</span>
                                <b className="mono">{val}</b>
                              </div>
                              <div className="admin-audit-dim__bar" aria-hidden>
                                <span style={{ width: `${Math.max(0, Math.min(100, val))}%` }} />
                              </div>
                            </div>
                          )
                        })}
                      </div>
                      <p className="admin-audit-card__summary">{audit.summary}</p>
                      {audit.cross_tier_note && (
                        <p className="hint" style={{ margin: 0 }}>梯度对照：{audit.cross_tier_note}</p>
                      )}
                      {audit.meta_before && audit.meta_after && (
                        <details className="admin-audit-diff">
                          <summary>导语 / 练习建议已精修（点击对比）</summary>
                          <div className="admin-audit-diff__body">
                            <p><b>原导语：</b>{audit.meta_before.introduction || '—'}</p>
                            <p><b>新导语：</b>{audit.meta_after.introduction || '—'}</p>
                            <p><b>原练习建议：</b>{audit.meta_before.practice_tips || '—'}</p>
                            <p><b>新练习建议：</b>{audit.meta_after.practice_tips || '—'}</p>
                          </div>
                        </details>
                      )}
                      {replacedTotal > 0 && (
                        <div className="admin-audit-card__filter">
                          <button
                            type="button"
                            className={`btn btn-sm ${!onlyReplaced ? 'btn-primary' : 'btn-outline'}`}
                            onClick={() => setOnlyReplaced(false)}
                          >
                            全部条目
                          </button>
                          <button
                            type="button"
                            className={`btn btn-sm ${onlyReplaced ? 'btn-primary' : 'btn-outline'}`}
                            onClick={() => setOnlyReplaced(true)}
                          >
                            仅看被替换条目 ({replacedTotal})
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </section>
              )
            })()}
            {row.content.introduction && <p>{row.content.introduction}</p>}
            {row.content.practice_tips && <p>{row.content.practice_tips}</p>}
            {(() => {
              const phraseReviews = new Map<number, AuditItemReview>(
                (row.audit?.phrase_reviews ?? []).map((rev) => [rev.index, rev]),
              )
              const wordReviews = new Map<number, AuditItemReview>(
                (row.audit?.word_reviews ?? []).map((rev) => [rev.index, rev]),
              )
              const visiblePhrases = row.content.phrases
                .map((phrase, index) => ({ phrase, index, review: phraseReviews.get(index) }))
                .filter(({ review }) => !onlyReplaced || review?.action === 'replace')
              const visibleWords = row.content.words
                .map((word, index) => ({ word, index, review: wordReviews.get(index) }))
                .filter(({ review }) => !onlyReplaced || review?.action === 'replace')
              return (
                <>
                  <h3>短语 · {row.content.phrases.length}</h3>
                  {visiblePhrases.length === 0 && <p className="hint">无被替换短语</p>}
                  {visiblePhrases.map(({ phrase, index, review }) => {
                    const replaced = review?.action === 'replace'
                    const before = replaced ? (review?.before as { phrase?: string; meaning?: string; explanation?: string; examples?: { en: string; cn: string }[]; source?: string } | undefined) : undefined
                    return (
                      <article className={`admin-review__entry${replaced ? ' is-replaced' : ''}`} key={index}>
                        <strong>{phrase.phrase}</strong>
                        <p>{phrase.meaning}</p>
                        <p>{phrase.explanation}</p>
                        {phrase.examples.map((example, j) => (
                          <div key={j}><p>{example.en}</p><p className="muted">{example.cn}</p></div>
                        ))}
                        {phrase.source && <p className="hint">{phrase.source}</p>}
                        {review && (
                          <div className="admin-audit-entry">
                            <div className="admin-audit-entry__meta">
                              <span className={`admin-pill ${replaced ? 'is-pending' : 'is-neutral'}`}>
                                {replaced ? `已由 ${row.audit?.auditor_model} 替换` : '保留'}
                              </span>
                              {review.estimated_cefr && <span className="admin-pill is-neutral">{review.estimated_cefr}</span>}
                              <span className="mono">{review.score} 分</span>
                              <span>{review.comment}</span>
                            </div>
                            {replaced && review.replace_reason && (
                              <p className="admin-audit-entry__reason">替换理由：{review.replace_reason}</p>
                            )}
                            {replaced && before && (
                              <details className="admin-audit-diff">
                                <summary>查看替换前原内容</summary>
                                <div className="admin-audit-diff__body">
                                  <p><b>原短语：</b>{before.phrase || '—'}</p>
                                  <p><b>原释义：</b>{before.meaning || '—'}</p>
                                  <p><b>原解析：</b>{before.explanation || '—'}</p>
                                  {(before.examples ?? []).map((ex, idx) => (
                                    <p key={idx}><b>原例句：</b>{ex.en} {ex.cn ? `（${ex.cn}）` : ''}</p>
                                  ))}
                                  {before.source && <p><b>原出处：</b>{before.source}</p>}
                                </div>
                              </details>
                            )}
                          </div>
                        )}
                      </article>
                    )
                  })}
                  <h3>单词 · {row.content.words.length}</h3>
                  {visibleWords.length === 0 && <p className="hint">无被替换单词</p>}
                  {visibleWords.map(({ word, index, review }) => {
                    const replaced = review?.action === 'replace'
                    const before = replaced ? (review?.before as { word?: string; phonetic?: string; part_of_speech?: string; meaning?: string; example?: string; example_cn?: string; usage_note?: string } | undefined) : undefined
                    return (
                      <article className={`admin-review__entry${replaced ? ' is-replaced' : ''}`} key={index}>
                        <strong>{word.word}</strong>
                        <p>{word.phonetic} {word.part_of_speech}</p>
                        <p>{word.meaning}</p>
                        <p>{word.example}</p>
                        <p className="muted">{word.example_cn}</p>
                        <p>{word.usage_note}</p>
                        {word.context_meanings?.map((context, j) => (
                          <p key={j}>{context.context}：{context.meaning} {context.example}</p>
                        ))}
                        {review && (
                          <div className="admin-audit-entry">
                            <div className="admin-audit-entry__meta">
                              <span className={`admin-pill ${replaced ? 'is-pending' : 'is-neutral'}`}>
                                {replaced ? `已由 ${row.audit?.auditor_model} 替换` : '保留'}
                              </span>
                              {review.estimated_cefr && <span className="admin-pill is-neutral">{review.estimated_cefr}</span>}
                              <span className="mono">{review.score} 分</span>
                              <span>{review.comment}</span>
                            </div>
                            {replaced && review.replace_reason && (
                              <p className="admin-audit-entry__reason">替换理由：{review.replace_reason}</p>
                            )}
                            {replaced && before && (
                              <details className="admin-audit-diff">
                                <summary>查看替换前原内容</summary>
                                <div className="admin-audit-diff__body">
                                  <p><b>原单词：</b>{before.word || '—'} {before.phonetic || ''} {before.part_of_speech || ''}</p>
                                  <p><b>原释义：</b>{before.meaning || '—'}</p>
                                  <p><b>原例句：</b>{before.example || '—'} {before.example_cn ? `（${before.example_cn}）` : ''}</p>
                                  {before.usage_note && <p><b>原用法：</b>{before.usage_note}</p>}
                                </div>
                              </details>
                            )}
                          </div>
                        )}
                      </article>
                    )
                  })}
                </>
              )
            })()}
            {row.rejection_reason && <p role="status">驳回原因：{row.rejection_reason}</p>}
            {(row.status === 'pending' || row.status === 'approved') && (
              <div className="admin-review__actions">
                <label>
                  {row.status === 'approved' ? '撤回原因' : '驳回原因'}
                  <textarea
                    className="admin-input"
                    value={reason}
                    maxLength={1000}
                    disabled={busy}
                    onChange={(event) => setReason(event.target.value)}
                  />
                </label>
                <div className="admin-review__dialog-btns">
                  <button
                    className="btn btn-outline"
                    disabled={busy || !reason.trim()}
                    onClick={() => void review('reject')}
                  >
                    <X size={16} />{row.status === 'approved' ? '撤回发布' : '驳回'}
                  </button>
                  {row.status === 'pending' && (
                    <div className="admin-review__dialog-approve">
                      {nextPendingAfterSelected && (
                        <button
                          className="btn btn-outline"
                          disabled={busy}
                          onClick={() => void review('publish', true)}
                        >
                          {busy ? <Loader2 size={16} className="spin" /> : <Check size={16} />}通过并看下一篇
                        </button>
                      )}
                      <button className="btn btn-primary" disabled={busy} onClick={() => void review('publish')}>
                        {busy ? <Loader2 size={16} className="spin" /> : <Check size={16} />}审核通过并发布
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </dialog>
    </section>
  )
}

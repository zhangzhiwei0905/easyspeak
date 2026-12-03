import { Fragment, useEffect, useRef, useState } from 'react'
import { Check, ChevronLeft, ChevronRight, Eye, Loader2, RefreshCw, X } from 'lucide-react'
import { adminApi } from '../lib/adminApi'
import { DIFFICULTY_OPTIONS, difficultyMeta } from '../lib/difficulty'
import { formatDateTime } from '../lib/format'
import { PUBLICATION_LABELS } from '../lib/publicationState'
import { toast } from '../lib/toast'
import { useAdminApi } from '../hooks/useAdminApi'
import type { BatchRevisionReviewResponse, ContentRevision } from '../types/admin'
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
  const [selected, setSelected] = useState<string | null>(null)
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [batchRejectOpen, setBatchRejectOpen] = useState(false)
  const [batchRejectReason, setBatchRejectReason] = useState('')
  const [batchError, setBatchError] = useState<string | null>(null)
  const [batchBusy, setBatchBusy] = useState<'publish' | 'reject' | null>(null)
  const [quickBusyId, setQuickBusyId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [coverBusy, setCoverBusy] = useState(false)
  const [reason, setReason] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)

  const list = useAdminApi<{ items: ContentRevision[]; total: number }>(
    () => adminApi.get(
      `/admin/content/revisions?page=${page}&limit=20${status ? `&status=${status}` : ''}${difficulty ? `&difficulty=${difficulty}` : ''}`,
    ),
    [page, status, difficulty],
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
  }, [page, status, difficulty])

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

  return (
    <section className="admin-panel admin-review-panel admin-review" aria-label="内容审核">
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
                        {item.category_zh && <span className="admin-pill is-neutral">{item.category_zh}</span>}
                      </div>
                      <div className="admin-review__meta-line">
                        {item.phrase_count != null && item.word_count != null && (
                          <span>{item.phrase_count} 短语 · {item.word_count} 单词</span>
                        )}
                        <span>定时开放：{formatDateTime(item.release_at)}（上海时间）</span>
                        <span>{revisionTime(item)}</span>
                        <span>{coverTime(item)}</span>
                      </div>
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
            {row.content.introduction && <p>{row.content.introduction}</p>}
            {row.content.practice_tips && <p>{row.content.practice_tips}</p>}
            <h3>短语 · {row.content.phrases.length}</h3>
            {row.content.phrases.map((phrase, i) => (
              <article className="admin-review__entry" key={i}>
                <strong>{phrase.phrase}</strong>
                <p>{phrase.meaning}</p>
                <p>{phrase.explanation}</p>
                {phrase.examples.map((example, j) => (
                  <div key={j}><p>{example.en}</p><p className="muted">{example.cn}</p></div>
                ))}
                {phrase.source && <p className="hint">{phrase.source}</p>}
              </article>
            ))}
            <h3>单词 · {row.content.words.length}</h3>
            {row.content.words.map((word, i) => (
              <article className="admin-review__entry" key={i}>
                <strong>{word.word}</strong>
                <p>{word.phonetic} {word.part_of_speech}</p>
                <p>{word.meaning}</p>
                <p>{word.example}</p>
                <p className="muted">{word.example_cn}</p>
                <p>{word.usage_note}</p>
                {word.context_meanings?.map((context, j) => (
                  <p key={j}>{context.context}：{context.meaning} {context.example}</p>
                ))}
              </article>
            ))}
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

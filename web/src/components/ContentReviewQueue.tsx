import { useEffect, useRef, useState } from 'react'
import { Check, ChevronLeft, ChevronRight, Eye, Loader2, RefreshCw, X } from 'lucide-react'
import { adminApi } from '../lib/adminApi'
import { formatDateTime } from '../lib/format'
import { PUBLICATION_LABELS } from '../lib/publicationState'
import { toast } from '../lib/toast'
import { useAdminApi } from '../hooks/useAdminApi'
import type { ContentRevision } from '../types/admin'
import ThemeCover from './ThemeCover'

const STATUS: Record<ContentRevision['status'], string> = {
  pending: PUBLICATION_LABELS.pending, approved: PUBLICATION_LABELS.approved,
  released: PUBLICATION_LABELS.published, rejected: PUBLICATION_LABELS.rejected,
}

const GENERATION_KIND: Record<string, string> = {
  preview: '预览生成', regenerate: '手动生成', autofill: '自动补货',
}

const COVER_STATUS: Record<NonNullable<ContentRevision['cover_status']>, string> = {
  running: '生成中', done: '已生成', failed: '生成失败', not_generated: '未生成',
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

export default function ContentReviewQueue() {
  const [page, setPage] = useState(1)
  const [status, setStatus] = useState('active')
  const [selected, setSelected] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [coverBusy, setCoverBusy] = useState(false)
  const [reason, setReason] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  const list = useAdminApi<{ items: ContentRevision[]; total: number }>(
    () => adminApi.get(`/admin/content/revisions?page=${page}&limit=20${status ? `&status=${status}` : ''}`), [page, status],
  )
  const detail = useAdminApi<ContentRevision | null>(
    () => selected ? adminApi.get(`/admin/content/revisions/${selected}`) : Promise.resolve(null), [selected],
  )
  const refreshList = list.refresh
  useEffect(() => {
    const timer = window.setInterval(() => { if (!document.hidden) refreshList() }, 30000)
    return () => clearInterval(timer)
  }, [refreshList])
  const visiblePage = Math.min(page, Math.max(1, Math.ceil((list.data?.total ?? 0) / 20)))
  useEffect(() => {
    if (selected && !dialog.current?.open) dialog.current?.showModal()
    if (!selected && dialog.current?.open) dialog.current.close()
  }, [selected])
  const review = async (action: 'publish' | 'reject') => {
    if (!selected || busy) return
    setBusy(true)
    try {
      const result = await adminApi.post<ContentRevision>(
        `/admin/content/revisions/${selected}/${action}${action === 'reject' ? `?reason=${encodeURIComponent(reason.trim())}` : ''}`, {},
      )
      toast(STATUS[result.status])
      setSelected(null)
      list.refresh()
    } catch (error) {
      toast(error instanceof Error ? error.message : '审核失败，请重试')
    } finally { setBusy(false) }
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
    } finally { setCoverBusy(false) }
  }
  return (
    <section className="admin-review">
      <div className="admin-review__head">
        <h2>内容审核</h2>
        <select aria-label="审核状态" className="admin-input" value={status}
          onChange={(event) => { setStatus(event.target.value); setPage(1) }}>
          <option value="active">待处理</option>
          <option value="">全部状态</option>
          {Object.entries(STATUS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        <button className="icon-button" title="刷新审核列表" aria-label="刷新审核列表" onClick={list.refresh}><RefreshCw size={16} /></button>
      </div>
      {list.error && <p role="alert">{list.error}</p>}
      {list.loading && !list.data && <Loader2 className="spin" aria-label="加载审核列表" />}
      {!list.loading && list.data?.items.length === 0 && <p className="muted">暂无审核记录</p>}
      {list.data?.items.map((item) => (
        <div className="admin-review__row" key={item.id}>
          <div><strong>{item.date} {item.theme_zh}</strong><span className="src-badge">{STATUS[item.status]}</span>
            <div className="hint">{revisionTime(item)}</div>
            <div className="hint">{coverTime(item)}</div>
            <div className="hint">定时开放：{formatDateTime(item.release_at)}（上海时间）</div>
          </div>
          <button className="btn btn-outline" onClick={() => { setSelected(item.id); setReason('') }}><Eye size={16} />{item.status === 'pending' ? '查看并审核' : '查看内容'}</button>
        </div>
      ))}
      {(list.data?.total ?? 0) > 20 && <div className="admin-review__head">
        <button className="icon-button" aria-label="上一页审核记录" disabled={visiblePage === 1} onClick={() => setPage(visiblePage - 1)}><ChevronLeft size={18} /></button>
        <span>{visiblePage} / {Math.ceil((list.data?.total ?? 0) / 20)}</span>
        <button className="icon-button" aria-label="下一页审核记录" disabled={visiblePage * 20 >= (list.data?.total ?? 0)} onClick={() => setPage(visiblePage + 1)}><ChevronRight size={18} /></button>
      </div>}
      <dialog className="admin-review-dialog" ref={dialog} aria-label="审核生成内容"
        onCancel={(event) => { if (busy) event.preventDefault(); else setSelected(null) }}
        onClose={() => { if (!dialog.current?.open) setSelected(null) }}>
        <div className="admin-review__head">
          <h2>审核生成内容</h2>
          <button className="icon-button" aria-label="关闭审核内容" disabled={busy} onClick={() => setSelected(null)}><X size={18} /></button>
        </div>
        {detail.error && <div role="alert">{detail.error}<button className="btn btn-outline" onClick={detail.refresh}>重试</button></div>}
        {!row && !detail.error && <Loader2 className="spin" aria-label="加载生成内容" />}
        {row?.content && <>
          <h3>{row.content.theme_zh}</h3><p>{row.content.theme_en}</p>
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
              {rowCoverStatus === 'failed' && row.status !== 'rejected' && <>
                {row.cover_error && <p className="admin-review__cover-error" role="alert">{row.cover_error}</p>}
                <button className="btn btn-outline" disabled={coverBusy} onClick={() => void retryCover()}>
                  {coverBusy ? <Loader2 size={16} className="spin" /> : <RefreshCw size={16} />}重试生成封面
                </button>
              </>}
            </div>
          </section>
          <dl className="admin-review__times">
            <dt>课程日期</dt><dd>{row.date}</dd>
            {row.generation_time_source === 'generation_job' ? <>
              <dt>课程生成开始</dt><dd>{formatDateTime(row.generation_started_at)}</dd>
              <dt>课程生成完成</dt><dd>{formatDateTime(row.generation_finished_at)}</dd>
              {row.generation_duration_ms != null && <><dt>课程生成耗时</dt><dd>{Math.round(row.generation_duration_ms / 1000)} 秒</dd></>}
              {row.generation_kind && <><dt>课程生成来源</dt><dd>{GENERATION_KIND[row.generation_kind] ?? row.generation_kind}</dd></>}
              {row.generation_model && <><dt>课程生成模型</dt><dd>{row.generation_model}</dd></>}
            </> : <>
              <dt>课程生成时间</dt><dd>未保留原始生成记录</dd>
              {row.original_stored_at && <><dt>原始入库时间</dt><dd>{formatDateTime(row.original_stored_at)}</dd></>}
            </>}
            {rowCoverStatus === 'not_generated' ? <>
              <dt>封面生成时间</dt><dd>暂无生成记录</dd>
            </> : <>
              <dt>封面生成开始</dt><dd>{formatDateTime(row.cover_started_at)}</dd>
              <dt>封面生成完成</dt><dd>{formatDateTime(row.cover_finished_at)}</dd>
              {row.cover_duration_ms != null && <><dt>封面生成耗时</dt><dd>{Math.round(row.cover_duration_ms / 1000)} 秒</dd></>}
              {row.cover_model && <><dt>封面生成模型</dt><dd>{row.cover_model}</dd></>}
            </>}
            <dt>草稿创建时间</dt><dd>{formatDateTime(row.created_at)}</dd>
            <dt>审核时间</dt><dd>{formatDateTime(row.reviewed_at)}</dd>
            <dt>定时开放</dt><dd>{formatDateTime(row.release_at)}（上海时间）</dd>
            <dt>实际发布时间</dt><dd>{formatDateTime(row.released_at)}</dd>
            <dt>状态</dt><dd>{STATUS[row.status]}</dd>
          </dl>
          {row.content.introduction && <p>{row.content.introduction}</p>}
          {row.content.practice_tips && <p>{row.content.practice_tips}</p>}
          <h3>短语 · {row.content.phrases.length}</h3>
          {row.content.phrases.map((phrase, i) => <article className="admin-review__entry" key={i}>
            <strong>{phrase.phrase}</strong><p>{phrase.meaning}</p><p>{phrase.explanation}</p>
            {phrase.examples.map((example, j) => <div key={j}><p>{example.en}</p><p className="muted">{example.cn}</p></div>)}
            {phrase.source && <p className="hint">{phrase.source}</p>}
          </article>)}
          <h3>单词 · {row.content.words.length}</h3>
          {row.content.words.map((word, i) => <article className="admin-review__entry" key={i}>
            <strong>{word.word}</strong><p>{word.phonetic} {word.part_of_speech}</p><p>{word.meaning}</p>
            <p>{word.example}</p><p className="muted">{word.example_cn}</p><p>{word.usage_note}</p>
            {word.context_meanings?.map((context, j) => <p key={j}>{context.context}：{context.meaning} {context.example}</p>)}
          </article>)}
          {row.rejection_reason && <p role="status">驳回原因：{row.rejection_reason}</p>}
          {(row.status === 'pending' || row.status === 'approved') && <div className="admin-review__actions">
            <label>{row.status === 'approved' ? '撤回原因' : '驳回原因'}<textarea className="admin-input" value={reason} maxLength={1000} disabled={busy} onChange={(event) => setReason(event.target.value)} /></label>
            <div className="admin-review__head">
              <button className="btn btn-outline" disabled={busy || !reason.trim()} onClick={() => void review('reject')}><X size={16} />{row.status === 'approved' ? '撤回发布' : '驳回'}</button>
              {row.status === 'pending' && <button className="btn btn-primary" disabled={busy} onClick={() => void review('publish')}>
                {busy ? <Loader2 size={16} className="spin" /> : <Check size={16} />}审核通过并发布
              </button>}
            </div>
          </div>}
        </>}
      </dialog>
    </section>
  )
}

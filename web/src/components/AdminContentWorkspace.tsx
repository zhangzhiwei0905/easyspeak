import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { AlertTriangle, Check, ChevronLeft, ChevronRight, Eye, Loader2, Pencil, RefreshCw, RotateCcw, Search, Sparkles, X } from 'lucide-react'
import { adminApi } from '../lib/adminApi'
import { DIFFICULTY_OPTIONS, difficultyMeta, type DifficultyTier } from '../lib/difficulty'
import { useAdminApi } from '../hooks/useAdminApi'
import { formatDateTime } from '../lib/format'
import { toast } from '../lib/toast'
import { ErrorState } from './States'
import AdminDayAuditModal from './AdminDayAuditModal'
import ContentReviewQueue from './ContentReviewQueue'
import type { AdminLibraryResponse, AutofillStatus, GenerationIssueResponse } from '../types/admin'

function Pager({ page, pages, total, onPage, label }: {
  page: number; pages: number; total: number; onPage: (page: number) => void; label: string
}) {
  return (
    <nav className="admin-pagination" aria-label={label}>
      <span className="hint">共 {total} 项</span>
      <div>
        <button className="icon-button" aria-label={`${label}上一页`} title="上一页" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          <ChevronLeft size={18} />
        </button>
        <span className="mono">{page} / {pages}</span>
        <button className="icon-button" aria-label={`${label}下一页`} title="下一页" disabled={page >= pages} onClick={() => onPage(page + 1)}>
          <ChevronRight size={18} />
        </button>
      </div>
    </nav>
  )
}

function AutofillControl() {
  const status = useAdminApi<AutofillStatus>(() => adminApi.get('/admin/autofill'), [])
  const [busy, setBusy] = useState(false)
  const toggle = async () => {
    if (!status.data || busy) return
    setBusy(true)
    try {
      await adminApi.put('/admin/autofill', { enabled: !status.data.enabled })
      status.refresh()
    } catch (error) {
      toast(error instanceof Error ? error.message : '操作失败')
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => {
    if (!status.data?.running) return
    const timer = window.setInterval(status.refresh, 5000)
    return () => clearInterval(timer)
  }, [status.data?.running, status.refresh])
  return (
    <div className="admin-autofill">
      <div>
        <strong>自动补货</strong>
        <span className="hint">
          {status.error ? '状态不可用' : status.loading && !status.data ? '加载中' : status.data?.running ? '正在生成' : status.data?.enabled ? '已开启' : '已关闭'}
        </span>
      </div>
      <button
        className={`admin-switch${status.data?.enabled ? ' is-on' : ''}`}
        role="switch"
        aria-label="自动补货"
        aria-checked={status.data?.enabled ?? false}
        disabled={busy || !status.data || !!status.error}
        onClick={() => void toggle()}
      >
        <span className="admin-switch__knob" />
      </button>
      {status.error && (
        <button className="icon-button" aria-label="重试读取补货状态" title="重试" onClick={status.refresh}>
          <RefreshCw size={16} />
        </button>
      )}
    </div>
  )
}

export default function AdminContentWorkspace({ onPick }: {
  onPick: (date: string, difficulty?: DifficultyTier) => void
}) {
  const [params, setParams] = useSearchParams()
  const view = params.get('view') === 'library' ? 'library' : params.get('view') === 'issues' ? 'issues' : 'review'
  const [auditModalDate, setAuditModalDate] = useState<string | null>(null)
  const [auditOpen, setAuditOpen] = useState(false)
  const [refreshSignal, setRefreshSignal] = useState(0)
  const issues = useAdminApi<GenerationIssueResponse>(() => adminApi.get('/admin/generate/issues?size=1'), [view])
  const refreshIssues = issues.refresh
  useEffect(() => {
    const timer = window.setInterval(() => { if (!document.hidden) refreshIssues() }, 30000)
    return () => clearInterval(timer)
  }, [refreshIssues])

  const failedCount = issues.data?.failed_count ?? 0
  const switchView = (key: 'review' | 'library' | 'issues') => {
    setParams((previous) => {
      const next = new URLSearchParams(previous)
      next.set('view', key)
      return next
    }, { replace: true })
  }

  const openDayAudit = (dateStr?: string) => {
    setAuditModalDate(dateStr ?? null)
    setAuditOpen(true)
  }

  return (
    <div className="admin-workspace">
      <header className="admin-workspace__head">
        <div>
          <h1>每日课程</h1>
          <p className="muted">批量审核待发布草稿、管理已入库课程与自动补货任务</p>
        </div>
        <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => openDayAudit()}
          >
            <Sparkles size={15} />AI 按日分析
          </button>
          <AutofillControl />
        </div>
      </header>

      {failedCount > 0 && view !== 'issues' && (
        <div className="admin-alert-bar" role="status">
          <AlertTriangle size={16} aria-hidden />
          <span>当前有 <strong>{failedCount}</strong> 个自动生成任务失败，可立即查看并重试。</span>
          <button type="button" className="btn btn-outline btn-sm" onClick={() => switchView('issues')}>
            查看异常
          </button>
        </div>
      )}

      <div className="admin-segment" role="tablist" aria-label="课程管理视图">
        {([['review', '内容审核'], ['library', '内容库'], ['issues', '生成异常']] as const).map(([key, label]) => (
          <button
            key={key}
            role="tab"
            aria-label={label}
            aria-selected={view === key}
            className={`admin-segment__btn${view === key ? ' is-active' : ''}`}
            onClick={() => switchView(key)}
          >
            {label}
            {key === 'issues' && failedCount > 0 && (
              <span className="admin-tab-count" aria-hidden>{failedCount}</span>
            )}
          </button>
        ))}
      </div>

      {view === 'review' && (
        <ContentReviewQueue
          onAuditDay={openDayAudit}
          refreshSignal={refreshSignal}
          auditModalOpen={auditOpen}
        />
      )}
      {view === 'library' && <ContentLibrary onPick={onPick} onAuditDay={openDayAudit} />}
      {view === 'issues' && <GenerationIssues />}

      <AdminDayAuditModal
        open={auditOpen}
        initialDate={auditModalDate ?? undefined}
        onClose={() => setAuditOpen(false)}
        onCompleted={() => setRefreshSignal((n) => n + 1)}
      />
    </div>
  )
}

function ContentLibrary({ onPick, onAuditDay }: {
  onPick: (date: string, difficulty?: DifficultyTier) => void
  onAuditDay?: (dateStr: string) => void
}) {
  const [params, setParams] = useSearchParams()
  const rawPage = Number(params.get('lib_page') ?? 1)
  const page = Number.isSafeInteger(rawPage) && rawPage > 0 ? rawPage : 1
  const query = params.get('lib_q') ?? ''
  const rawSize = Number(params.get('lib_size') ?? 10)
  const size = [10, 20, 50].includes(rawSize) ? rawSize : 10
  const category = params.get('lib_category') ?? ''
  const difficulty = params.get('lib_difficulty') ?? ''
  const filters = new URLSearchParams({ page: String(page), size: String(size) })
  if (query) filters.set('q', query)
  if (category) filters.set('category', category)
  if (difficulty) filters.set('difficulty', difficulty)
  const data = useAdminApi<AdminLibraryResponse>(
    () => adminApi.get(`/admin/content/library?${filters}`),
    [page, size, query, category, difficulty],
  )
  const categories = useAdminApi<{ key: string; label: string }[]>(() => adminApi.get('/admin/content/categories'), [])
  const update = (key: string, value: string) => setParams((previous) => {
    const next = new URLSearchParams(previous)
    if (value) next.set(key, value)
    else next.delete(key)
    if (key !== 'lib_page') next.delete('lib_page')
    return next
  }, { replace: true })
  const result = data.data

  return (
    <section className="admin-panel admin-library" aria-label="已入库课程">
      <div className="admin-section-head">
        <h2>内容库</h2>
        <button className="icon-button" title="刷新内容库" aria-label="刷新内容库" onClick={data.refresh}>
          <RefreshCw size={17} />
        </button>
      </div>
      <div className="admin-library__filters">
        <LibrarySearch key={query} query={query} onSearch={(value) => update('lib_q', value)} />
        <label>
          <span>大主题</span>
          <select className="admin-input" aria-label="大主题" value={category} onChange={(event) => update('lib_category', event.target.value)}>
            <option value="">全部大主题</option>
            {categories.data?.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}
          </select>
        </label>
        <label>
          <span>难度</span>
          <select className="admin-input" aria-label="难度" value={difficulty} onChange={(event) => update('lib_difficulty', event.target.value)}>
            <option value="">全部难度</option>
            {DIFFICULTY_OPTIONS.map((opt) => <option key={opt.tier} value={opt.tier}>{opt.shortLabel}</option>)}
          </select>
        </label>
      </div>
      {categories.error && (
        <div className="admin-inline-error" role="alert">
          分类加载失败<button className="text-action" onClick={categories.refresh}>重试</button>
        </div>
      )}
      {data.error ? (
        <ErrorState message={data.error} onRetry={data.refresh} />
      ) : data.loading ? (
        <div className="admin-list-loading" role="status"><Loader2 className="spin" size={20} />加载内容</div>
      ) : result && (
        <>
          {result.items.length === 0 ? (
            <div className="admin-empty">没有符合条件的内容</div>
          ) : (
            <table className="admin-library__table">
              <thead>
                <tr>
                  <th>课程日期</th>
                  <th>主题</th>
                  <th>难度</th>
                  <th>大主题</th>
                  <th>内容</th>
                  <th><span className="sr-only">管理</span></th>
                </tr>
              </thead>
              <tbody>
                {result.items.map((item) => {
                  const diffMeta = difficultyMeta(item.difficulty, item.cefr_level)
                  return (
                    <tr key={item.id}>
                      <td className="admin-cell-date mono">{item.date}</td>
                      <td className="admin-cell-theme">
                        <strong>{item.theme_zh}</strong>
                        <span className="muted">{item.theme_en}</span>
                      </td>
                      <td className="admin-cell-difficulty">
                        <span className={`admin-difficulty-pill is-${diffMeta.tier}`}>{diffMeta.badgeText}</span>
                      </td>
                      <td className="admin-cell-category">{item.category_zh}</td>
                      <td className="admin-cell-count">{item.phrase_count} 短语 · {item.word_count} 单词</td>
                      <td className="admin-cell-action">
                        <div className="row" style={{ gap: 4, justifyContent: 'flex-end' }}>
                          {onAuditDay && (
                            <button
                              className="icon-button"
                              aria-label={`AI 审核 ${item.date} 三档`}
                              title="AI 审核该日（三档联合）"
                              onClick={() => onAuditDay(item.date)}
                            >
                              <Sparkles size={16} />
                            </button>
                          )}
                          <button
                            className="icon-button"
                            aria-label={`管理 ${item.theme_zh}`}
                            title="管理内容"
                            onClick={() => onPick(item.date, item.difficulty)}
                          >
                            <Pencil size={17} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
          <div className="admin-library__footer">
            <label>
              每页{' '}
              <select className="admin-input" aria-label="每页课程数" value={size} onChange={(event) => update('lib_size', event.target.value)}>
                {[10, 20, 50].map((value) => <option key={value} value={value}>{value} 条</option>)}
              </select>
            </label>
            <Pager label="内容库分页" page={result.page} pages={result.pages} total={result.total} onPage={(next) => update('lib_page', String(next))} />
          </div>
        </>
      )}
    </section>
  )
}

function LibrarySearch({ query, onSearch }: { query: string; onSearch: (query: string) => void }) {
  const [draft, setDraft] = useState(query)
  const composing = useRef(false)
  return (
    <form className="admin-library__search" role="search" onSubmit={(event) => { event.preventDefault(); if (!composing.current) onSearch(draft.trim()) }}>
      <Search size={17} aria-hidden />
      <input
        aria-label="搜索课程内容"
        placeholder="主题、日期、短语或单词"
        value={draft}
        maxLength={200}
        onChange={(event) => setDraft(event.target.value)}
        onCompositionStart={() => { composing.current = true }}
        onCompositionEnd={() => { composing.current = false }}
        onKeyDown={(event) => { if (event.key === 'Enter' && (composing.current || event.nativeEvent.isComposing || event.keyCode === 229)) event.preventDefault() }}
      />
      {draft && (
        <button type="button" className="icon-button" aria-label="清空内容搜索" title="清空" onClick={() => { setDraft(''); onSearch('') }}>
          <X size={16} />
        </button>
      )}
      <button className="icon-button" type="submit" aria-label="搜索内容" title="搜索">
        <Search size={17} />
      </button>
    </form>
  )
}

function GenerationIssues() {
  const [page, setPage] = useState(1)
  const data = useAdminApi<GenerationIssueResponse>(() => adminApi.get(`/admin/generate/issues?page=${page}&size=20`), [page])
  const [busy, setBusy] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [retryError, setRetryError] = useState<string | null>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const selected = data.data?.items.find((item) => item.id === selectedId)
  const refresh = data.refresh
  const runningCount = data.data?.running_count ?? 0
  useEffect(() => {
    if (selected && !dialog.current?.open) dialog.current?.showModal()
    if (!selected && dialog.current?.open) dialog.current.close()
  }, [selected])
  useEffect(() => {
    if (runningCount <= 0) return
    const timer = window.setInterval(() => { if (!document.hidden) refresh() }, 5000)
    return () => clearInterval(timer)
  }, [refresh, runningCount])
  const retry = async (id: string) => {
    if (busy) return
    setBusy(id)
    setRetryError(null)
    try {
      await adminApi.post(`/admin/generate/job/${id}/retry`, {})
      setSelectedId(null)
      data.refresh()
      toast('已开始重新生成')
    } catch (error) {
      setRetryError(error instanceof Error ? error.message : '重试失败')
    } finally {
      setBusy(null)
    }
  }
  return (
    <section className="admin-panel admin-issues" aria-label="生成异常">
      <div className="admin-section-head">
        <h2>生成异常</h2>
        <button className="icon-button" title="刷新生成异常" aria-label="刷新生成异常" onClick={data.refresh}>
          <RefreshCw size={17} />
        </button>
      </div>
      {retryError && <p className="admin-inline-error" role="alert">{retryError}</p>}
      {data.error ? (
        <ErrorState message={data.error} onRetry={data.refresh} />
      ) : !data.data ? (
        <div className="admin-list-loading" role="status"><Loader2 className="spin" size={20} />加载任务</div>
      ) : (
        <>
          {data.data.items.length === 0 && <div className="admin-empty"><Check size={20} />暂无生成异常</div>}
          {data.data.items.map((item) => {
            const issueMeta = difficultyMeta(item.difficulty)
            return (
              <article className="admin-issue-row" key={item.id}>
                <div>
                  <strong className="mono">{item.date}</strong>
                  <span className={`admin-difficulty-pill is-${issueMeta.tier}`} style={{ marginLeft: 8 }}>{issueMeta.badgeText}</span>
                  <span className={`admin-status${item.status === 'failed' ? ' is-error' : ''}`}>
                    {item.status === 'failed' ? '生成失败' : item.retry_of ? '重试中' : '生成中'}
                  </span>
                  <p className="hint">{formatDateTime(item.finished_at || item.started_at)} · {item.model || '模型未记录'}</p>
                  {item.error && <p className="admin-issue-row__error">{item.error}</p>}
                </div>
                <div className="admin-issue-row__actions">
                  <button className="icon-button" title="查看错误详情" aria-label={`查看 ${item.date} 错误详情`} onClick={() => setSelectedId(item.id)}>
                    <Eye size={17} />
                  </button>
                  <button className="btn btn-outline btn-sm" disabled={!!busy || item.status !== 'failed'} onClick={() => void retry(item.id)}>
                    {busy === item.id ? <Loader2 size={15} className="spin" /> : <RotateCcw size={15} />}重新生成
                  </button>
                </div>
              </article>
            )
          })}
          <Pager label="生成异常分页" page={data.data.page} pages={data.data.pages} total={data.data.total} onPage={setPage} />
        </>
      )}
      <dialog ref={dialog} className="admin-review-dialog" aria-label="生成错误详情" onCancel={() => setSelectedId(null)} onClose={() => { if (!dialog.current?.open) setSelectedId(null) }}>
        <div className="admin-section-head">
          <h2>生成错误详情</h2>
          <button className="icon-button" aria-label="关闭错误详情" title="关闭" onClick={() => setSelectedId(null)}>
            <X size={18} />
          </button>
        </div>
        {selected && (
          <>
            {retryError && <p className="admin-inline-error" role="alert">{retryError}</p>}
            <dl className="admin-review__times">
              <dt>课程日期</dt><dd>{selected.date}</dd>
              <dt>难度档位</dt><dd>{difficultyMeta(selected.difficulty).badgeText}</dd>
              <dt>任务编号</dt><dd className="mono">{selected.id}</dd>
              <dt>开始时间</dt><dd>{formatDateTime(selected.started_at)}</dd>
              <dt>结束时间</dt><dd>{formatDateTime(selected.finished_at)}</dd>
              <dt>模型</dt><dd>{selected.model || '未记录'}</dd>
            </dl>
            <pre className="admin-error-log">{selected.error || '任务正在执行'}</pre>
            <button className="btn btn-primary" disabled={!!busy || selected.status !== 'failed'} onClick={() => void retry(selected.id)}>
              <RotateCcw size={16} />重新生成
            </button>
          </>
        )}
      </dialog>
    </section>
  )
}

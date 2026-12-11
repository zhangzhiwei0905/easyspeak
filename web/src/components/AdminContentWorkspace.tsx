import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { AlertTriangle, Check, Eye, Loader2, RefreshCw, RotateCcw, Sparkles, X } from 'lucide-react'
import { adminApi } from '../lib/adminApi'
import { difficultyMeta, type DifficultyTier } from '../lib/difficulty'
import { useAdminApi } from '../hooks/useAdminApi'
import { formatDateTime } from '../lib/format'
import { toast } from '../lib/toast'
import { ErrorState } from './States'
import AdminContentLibrary from './AdminContentLibrary'
import AdminDayAuditModal from './AdminDayAuditModal'
import AdminPager from './AdminPager'
import ContentReviewQueue from './ContentReviewQueue'
import type { AutofillStatus, GenerationIssueResponse } from '../types/admin'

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
      {view === 'library' && <AdminContentLibrary onPick={onPick} onAuditDay={openDayAudit} />}
      {view === 'issues' && <GenerationIssues onRetried={issues.refresh} />}

      <AdminDayAuditModal
        open={auditOpen}
        initialDate={auditModalDate ?? undefined}
        onClose={() => setAuditOpen(false)}
        onCompleted={() => setRefreshSignal((n) => n + 1)}
      />
    </div>
  )
}

function GenerationIssues({ onRetried }: { onRetried?: () => void }) {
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
      const res = await adminApi.post<{ job_id: string; status: string; model?: string; provider_name?: string }>(
        `/admin/generate/job/${id}/retry`,
        {},
      )
      setSelectedId(null)
      data.refresh()
      onRetried?.()
      const usedModel = res?.model
        ? `${res.provider_name ? `${res.provider_name} · ` : ''}${res.model}`
        : ''
      toast(usedModel ? `已开始使用 ${usedModel} 重新生成` : '已开始重新生成')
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
      {data.data?.active_model && (
        <div className="admin-issues__active-model">
          <span>
            当前重新生成将采用：
            <strong>
              {data.data.active_provider_name ? `${data.data.active_provider_name} · ` : ''}
              <span className="mono">{data.data.active_model}</span>
            </strong>
          </span>
          {data.data.active_models && Object.keys(data.data.active_models).length > 0 && (
            <span className="hint" style={{ fontSize: 12 }}>
              重新生成将实时读取当前已保存的供应商与模型配置
            </span>
          )}
        </div>
      )}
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
                  <p className="hint">
                    {formatDateTime(item.finished_at || item.started_at)} · {item.provider_name ? `${item.provider_name} · ` : ''}{item.model || '模型未记录'}
                  </p>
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
          <AdminPager label="生成异常分页" page={data.data.page} pages={data.data.pages} total={data.data.total} onPage={setPage} />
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
              <dt>模型</dt><dd>{selected.provider_name ? `${selected.provider_name} · ` : ''}{selected.model || '未记录'}</dd>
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

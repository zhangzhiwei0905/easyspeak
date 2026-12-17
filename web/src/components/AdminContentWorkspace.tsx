import { useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { AlertTriangle, Check, Eye, Loader2, RefreshCw, RotateCcw, Sparkles, X } from 'lucide-react'
import { adminApi } from '../lib/adminApi'
import { difficultyMeta, type DifficultyTier } from '../lib/difficulty'
import { useAdminApi } from '../hooks/useAdminApi'
import { formatDateTime } from '../lib/format'
import { toast } from '../lib/toast'
import { CONTENT_GEN_STEPS, computeElapsedSeconds, currentTimestampMs } from '../lib/aiJobProgress'
import { AIJobProgressCard } from './AIJobProgress'
import { ErrorState } from './States'
import AdminContentLibrary from './AdminContentLibrary'
import AdminDayAuditModal from './AdminDayAuditModal'
import AdminPager from './AdminPager'
import AdminReplaceThemeModal from './AdminReplaceThemeModal'
import ContentReviewQueue, { type ContentReviewQueueHandle } from './ContentReviewQueue'
import type { AutofillStatus, GenerationIssueResponse, GenJob } from '../types/admin'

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
  const [replaceModalDate, setReplaceModalDate] = useState<string | null>(null)
  const [replaceOpen, setReplaceOpen] = useState(false)
  const [refreshSignal, setRefreshSignal] = useState(0)
  const reviewQueueRef = useRef<ContentReviewQueueHandle | null>(null)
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

  const openReplaceTheme = (dateStr: string) => {
    setReplaceModalDate(dateStr)
    setReplaceOpen(true)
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
          queueRef={reviewQueueRef}
          onAuditDay={openDayAudit}
          onReplaceTheme={openReplaceTheme}
          refreshSignal={refreshSignal}
          auditModalOpen={auditOpen}
          replaceModalOpen={replaceOpen}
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

      <AdminReplaceThemeModal
        open={replaceOpen}
        date={replaceModalDate}
        onClose={() => setReplaceOpen(false)}
        onCompleted={() => setRefreshSignal((n) => n + 1)}
        onOpenReview={(dateStr) => {
          setRefreshSignal((n) => n + 1)
          reviewQueueRef.current?.openDay(dateStr)
        }}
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
  const [trackedJobs, setTrackedJobs] = useState<Record<string, GenJob>>({})
  const [trackedStartMs, setTrackedStartMs] = useState<Record<string, number>>({})
  const [nowMs, setNowMs] = useState(() => Date.now())
  const notifiedJobsRef = useRef<Set<string>>(new Set())
  const latestIssuesRef = useRef(data.data)
  const dialog = useRef<HTMLDialogElement>(null)
  const selected = data.data?.items.find((item) => item.id === selectedId)
  const refresh = data.refresh
  const runningCount = data.data?.running_count ?? 0

  useEffect(() => {
    latestIssuesRef.current = data.data
  }, [data.data])

  useEffect(() => {
    if (selected && !dialog.current?.open) dialog.current?.showModal()
    if (!selected && dialog.current?.open) dialog.current.close()
  }, [selected])

  const activeRunningIds = useMemo(() => {
    const ids = new Set<string>()
    for (const item of data.data?.items ?? []) {
      if (item.status === 'running') ids.add(item.id)
    }
    for (const [id, job] of Object.entries(trackedJobs)) {
      if (job.status === 'running') ids.add(id)
    }
    return [...ids]
  }, [data.data?.items, trackedJobs])
  const activeRunningKey = activeRunningIds.join(',')

  useEffect(() => {
    if (!activeRunningKey && runningCount <= 0) return
    const timer = window.setInterval(() => {
      if (!document.hidden) refresh()
    }, 1500)
    return () => clearInterval(timer)
  }, [activeRunningKey, refresh, runningCount])

  useEffect(() => {
    if (!activeRunningKey) return
    const ticker = window.setInterval(() => setNowMs(Date.now()), 1000)
    const ids = activeRunningKey.split(',').filter(Boolean)
    let cancelled = false

    const pollOnce = async () => {
      if (document.hidden) return
      const results = await Promise.allSettled(
        ids.map((id) => adminApi.get<GenJob>(`/admin/generate/job/${id}`)),
      )
      if (cancelled) return
      let refreshed = false
      const updates: Record<string, GenJob> = {}
      const staleIds: string[] = []
      const snapshot = latestIssuesRef.current
      const currentItems = snapshot?.items ?? []
      const currentRunningCount = snapshot?.running_count ?? 0
      results.forEach((outcome, index) => {
        const jobId = ids[index]
        if (outcome.status !== 'fulfilled') {
          const stillListed = currentItems.some((item) => item.id === jobId)
          if (!stillListed && snapshot && currentRunningCount === 0) {
            staleIds.push(jobId)
          }
          return
        }
        const job = outcome.value
        if (!job?.id) return
        updates[job.id] = job
        if ((job.status === 'done' || job.status === 'failed') && !notifiedJobsRef.current.has(job.id)) {
          notifiedJobsRef.current.add(job.id)
          const sec = Math.max(0, Math.round((job.duration_ms ?? 0) / 1000))
          const modelLabel = [job.provider_name, job.model].filter(Boolean).join(' · ')
          if (job.status === 'done') {
            toast(`${job.date} 重新生成完成${modelLabel ? `（${modelLabel}` : ''}${modelLabel && sec > 0 ? `，耗时 ${sec}s` : ''}${modelLabel ? '）' : ''}`)
          } else {
            toast(job.error || `${job.date} 重新生成失败`)
          }
          refreshed = true
        }
      })
      if (Object.keys(updates).length > 0 || staleIds.length > 0) {
        setTrackedJobs((prev) => {
          const next = { ...prev, ...updates }
          for (const staleId of staleIds) {
            if (next[staleId]?.status === 'running') {
              delete next[staleId]
            }
          }
          return next
        })
      }
      if (refreshed) {
        refresh()
        onRetried?.()
      }
    }

    void pollOnce()
    const timer = window.setInterval(() => void pollOnce(), 900)
    return () => {
      cancelled = true
      window.clearInterval(ticker)
      window.clearInterval(timer)
    }
  }, [activeRunningKey, onRetried, refresh])

  const retry = async (id: string) => {
    if (busy) return
    setBusy(id)
    setRetryError(null)
    const sourceItem = data.data?.items.find((item) => item.id === id)
    try {
      const res = await adminApi.post<{ job_id: string; status: string; model?: string; provider_name?: string }>(
        `/admin/generate/job/${id}/retry`,
        {},
      )
      setSelectedId(null)
      const now = currentTimestampMs()
      const seedModel = res?.model || sourceItem?.model || ''
      const seedProvider = res?.provider_name ?? sourceItem?.provider_name ?? null
      setTrackedStartMs((prev) => ({ ...prev, [res.job_id]: now }))
      setTrackedJobs((prev) => ({
        ...prev,
        [res.job_id]: {
          id: res.job_id,
          kind: 'regenerate',
          date: sourceItem?.date ?? '',
          difficulty: sourceItem?.difficulty,
          cefr_level: sourceItem?.cefr_level,
          model: seedModel,
          provider_name: seedProvider,
          status: 'running',
          progress: 5,
          stage: 'preparing',
          stage_label: '已启动任务，正在准备主题与历史去重词库…',
          started_at: new Date(now).toISOString(),
          finished_at: null,
          duration_ms: null,
          summary: '',
          result: null,
          error: null,
          retry_of: id,
        },
      }))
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

  const issueItemIds = new Set((data.data?.items ?? []).map((item) => item.id))
  const orphanTrackedJobs = Object.values(trackedJobs).filter((job) => !issueItemIds.has(job.id))
  const runningOrphanCount = orphanTrackedJobs.filter((job) => job.status === 'running').length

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
      {orphanTrackedJobs.map((job) => (
        <div key={job.id} className="admin-issues__live-banner">
          <AIJobProgressCard
            compact
            title={`${job.date || '当前任务'}${job.difficulty ? `（${difficultyMeta(job.difficulty).badgeText}）` : ''} ${job.status === 'done' ? '重新生成已完成' : job.status === 'failed' ? '重新生成失败' : '正在重新生成'}`}
            status={job.status}
            progress={job.progress ?? 0}
            stage={job.stage}
            stageLabel={job.stage_label}
            steps={CONTENT_GEN_STEPS}
            providerName={job.provider_name}
            model={job.model}
            elapsedSec={job.duration_ms != null ? Math.round(job.duration_ms / 1000) : computeElapsedSeconds(job.started_at, trackedStartMs[job.id], nowMs)}
            summary={job.summary}
            error={job.error}
            actions={job.status !== 'running' ? (
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => setTrackedJobs((prev) => {
                  const next = { ...prev }
                  delete next[job.id]
                  return next
                })}
              >
                <X size={13} />收起
              </button>
            ) : undefined}
          />
        </div>
      ))}
      {data.error ? (
        <ErrorState message={data.error} onRetry={data.refresh} />
      ) : !data.data ? (
        <div className="admin-list-loading" role="status"><Loader2 className="spin" size={20} />加载任务</div>
      ) : (
        <>
          {data.data.items.length === 0 && runningOrphanCount === 0 && (
            <div className="admin-empty"><Check size={20} />暂无生成异常</div>
          )}
          {data.data.items.map((item) => {
            const issueMeta = difficultyMeta(item.difficulty)
            const liveJob = trackedJobs[item.id]
            const effectiveStatus = liveJob?.status ?? item.status
            const effectiveProgress = liveJob?.progress ?? item.progress ?? 0
            const effectiveStage = liveJob?.stage ?? item.stage
            const effectiveStageLabel = liveJob?.stage_label ?? item.stage_label
            const effectiveProvider = liveJob?.provider_name ?? item.provider_name
            const effectiveModel = liveJob?.model ?? item.model
            const effectiveError = liveJob?.error ?? item.error
            return (
              <article className="admin-issue-row" key={item.id}>
                <div>
                  <strong className="mono">{item.date}</strong>
                  <span className={`admin-difficulty-pill is-${issueMeta.tier}`} style={{ marginLeft: 8 }}>{issueMeta.badgeText}</span>
                  <span className={`admin-status${effectiveStatus === 'failed' ? ' is-error' : ''}`}>
                    {effectiveStatus === 'failed' ? '生成失败' : effectiveStatus === 'done' ? '已完成' : item.retry_of ? '重试中' : '生成中'}
                  </span>
                  <p className="hint">
                    {formatDateTime(item.finished_at || item.started_at)} · {effectiveProvider ? `${effectiveProvider} · ` : ''}{effectiveModel || '模型未记录'}
                  </p>
                  {effectiveError && effectiveStatus !== 'running' && (
                    <p className="admin-issue-row__error">{effectiveError}</p>
                  )}
                  {effectiveStatus === 'running' && (
                    <AIJobProgressCard
                      compact
                      className="admin-issue-row__progress"
                      status="running"
                      progress={effectiveProgress}
                      stage={effectiveStage}
                      stageLabel={effectiveStageLabel || 'AI 正在后台生成课程内容…'}
                      steps={CONTENT_GEN_STEPS}
                      providerName={effectiveProvider}
                      model={effectiveModel}
                      elapsedSec={computeElapsedSeconds(liveJob?.started_at ?? item.started_at, trackedStartMs[item.id], nowMs)}
                    />
                  )}
                </div>
                <div className="admin-issue-row__actions">
                  <button className="icon-button" title="查看错误详情" aria-label={`查看 ${item.date} 错误详情`} onClick={() => setSelectedId(item.id)}>
                    <Eye size={17} />
                  </button>
                  <button className="btn btn-outline btn-sm" disabled={!!busy || effectiveStatus !== 'failed'} onClick={() => void retry(item.id)}>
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

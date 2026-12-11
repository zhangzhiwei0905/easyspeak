import { useEffect, useRef, useState } from 'react'
import {
  Check, ChevronLeft, ChevronRight, Eye, Loader2, Pencil, RefreshCw,
  RotateCcw, Search, Sparkles, X,
} from 'lucide-react'
import { adminApi } from '../lib/adminApi'
import { formatDateTime } from '../lib/format'
import { toast } from '../lib/toast'
import { useAdminApi } from '../hooks/useAdminApi'
import type {
  AdminSpeakingCategory, AdminSpeakingQuestion, AdminSpeakingQuestionList,
  SpeakingDifficulty, SpeakingGenerationJob, SpeakingQuestionStatus,
  SpeakingRegister,
} from '../types/admin'
import { computeElapsedSeconds } from '../lib/aiJobProgress'
import { ErrorState } from './States'

const STATUS_LABELS: Record<SpeakingQuestionStatus, string> = {
  legacy: '历史题',
  pending: '待审核',
  published: '已发布',
  rejected: '已驳回',
  disabled: '已停用',
}

const DIFFICULTY_LABELS: Record<SpeakingDifficulty, string> = {
  basic: '基础',
  intermediate: '进阶',
  advanced: '挑战',
}

const REGISTER_LABELS: Record<SpeakingRegister, string> = {
  casual: '轻松口语',
  neutral: '日常口语',
  polite: '礼貌表达',
  formal: '正式表达',
}

type QuestionDraft = {
  chinese_text: string
  communicative_intent: string
  reference_answers: string
  key_language: string
  difficulty: SpeakingDifficulty
  subscene_tags: string
  register: SpeakingRegister
}

function draftFromQuestion(question: AdminSpeakingQuestion): QuestionDraft {
  return {
    chinese_text: question.chinese_text,
    communicative_intent: question.communicative_intent,
    reference_answers: question.reference_answers.join('\n'),
    key_language: question.key_language.join('\n'),
    difficulty: question.difficulty,
    subscene_tags: question.subscene_tags.join('、'),
    register: question.register,
  }
}

function splitLines(value: string) {
  return value.split('\n').map((item) => item.trim()).filter(Boolean)
}

function splitTags(value: string) {
  return value.split(/[、,，]/).map((item) => item.trim()).filter(Boolean)
}

function payloadFromDraft(draft: QuestionDraft) {
  return {
    chinese_text: draft.chinese_text.trim(),
    communicative_intent: draft.communicative_intent.trim(),
    reference_answers: splitLines(draft.reference_answers),
    key_language: splitLines(draft.key_language),
    difficulty: draft.difficulty,
    subscene_tags: splitTags(draft.subscene_tags),
    register: draft.register,
  }
}

function statusClass(status: string) {
  if (status === 'published') return 'admin-status is-published'
  if (status === 'pending') return 'admin-status is-pending'
  if (status === 'rejected') return 'admin-status is-rejected'
  return 'admin-status'
}

export default function AdminSpeakingWorkspace() {
  const [categoryKey, setCategoryKey] = useState('life')
  const [status, setStatus] = useState<'' | SpeakingQuestionStatus>('')
  const [query, setQuery] = useState('')
  const [queryDraft, setQueryDraft] = useState('')
  const [page, setPage] = useState(1)
  const [focus, setFocus] = useState('')
  const [jobs, setJobs] = useState<Record<string, SpeakingGenerationJob>>({})
  const [editing, setEditing] = useState<AdminSpeakingQuestion | null>(null)
  const [draft, setDraft] = useState<QuestionDraft | null>(null)
  const [rejectReason, setRejectReason] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [dialogError, setDialogError] = useState<string | null>(null)
  const [selectedIds, setSelectedIds] = useState<number[]>([])
  const [batchRejectOpen, setBatchRejectOpen] = useState(false)
  const [batchRejectReason, setBatchRejectReason] = useState('')
  const [batchError, setBatchError] = useState<string | null>(null)
  const [nowMs, setNowMs] = useState(() => Date.now())
  const dialogRef = useRef<HTMLDialogElement>(null)

  const categories = useAdminApi<{ categories: AdminSpeakingCategory[] }>(
    () => adminApi.get('/admin/speaking/categories'),
    [],
  )
  const selectedCategory = categories.data?.categories.find(
    (item) => item.key === categoryKey,
  )
  const filters = new URLSearchParams({
    category: categoryKey,
    page: String(page),
    size: '20',
  })
  if (status) filters.set('status', status)
  if (query) filters.set('q', query)
  const questions = useAdminApi<AdminSpeakingQuestionList>(
    () => adminApi.get(`/admin/speaking/questions?${filters}`),
    [categoryKey, status, query, page],
  )
  const result = questions.data
  const pendingPageIds = result?.items
    .filter((question) => question.status === 'pending')
    .map((question) => question.id) ?? []
  const allPendingSelected = pendingPageIds.length > 0
    && pendingPageIds.every((id) => selectedIds.includes(id))
  const currentJob = jobs[categoryKey] ?? null
  const runningJobIds = Object.values(jobs)
    .filter((generationJob) => generationJob.status === 'running')
    .map((generationJob) => generationJob.id)
    .sort()
    .join(',')
  const categoryTitle = (key: string) => (
    categories.data?.categories.find((category) => category.key === key)?.title ?? key
  )

  const refreshAll = () => {
    categories.refresh()
    questions.refresh()
  }

  useEffect(() => {
    if (!runningJobIds) return
    const elapsedTicker = window.setInterval(() => setNowMs(Date.now()), 1000)
    const ids = runningJobIds.split(',')
    let cancelled = false
    let polling = false
    let reportedPollError = false

    const poll = async () => {
      if (polling) return
      polling = true
      try {
        const settled = await Promise.allSettled(ids.map((jobId) => (
          adminApi.get<SpeakingGenerationJob>(`/admin/speaking/generate/jobs/${jobId}`)
        )))
        if (cancelled) return

        const updates = settled.flatMap((item) => (
          item.status === 'fulfilled' ? [item.value] : []
        ))
        const pollError = settled.find((item) => item.status === 'rejected')
        if (pollError?.status === 'rejected' && !reportedPollError) {
          toast(pollError.reason instanceof Error ? pollError.reason.message : '任务状态读取失败')
          reportedPollError = true
        } else if (!pollError) {
          reportedPollError = false
        }

        if (updates.length === 0) return
        setJobs((current) => {
          const next = { ...current }
          for (const update of updates) {
            const currentKey = Object.keys(current).find(
              (key) => current[key].id === update.id,
            )
            if (currentKey) next[update.category_key || currentKey] = update
          }
          return next
        })

        const finished = updates.filter((update) => update.status !== 'running')
        for (const finishedJob of finished) {
          const title = categoryTitle(finishedJob.category_key)
          if (finishedJob.status === 'done') {
            toast(
              `${title}：已生成 ${finishedJob.result?.candidate_count ?? finishedJob.requested_count} 道待审核题`,
            )
          } else {
            toast(`${title}：${finishedJob.error || '补题失败'}`)
          }
        }
        if (finished.length > 0) refreshAll()
      } finally {
        polling = false
      }
    }

    const timer = window.setInterval(() => void poll(), 700)
    return () => {
      cancelled = true
      window.clearInterval(timer)
      window.clearInterval(elapsedTicker)
    }
    // Category/question refreshers intentionally use the current hooks.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runningJobIds])

  useEffect(() => {
    setSelectedIds([])
    setBatchRejectOpen(false)
    setBatchError(null)
  }, [categoryKey, status, query, page])

  useEffect(() => {
    const available = new Set(
      questions.data?.items
        .filter((question) => question.status === 'pending')
        .map((question) => question.id) ?? [],
    )
    setSelectedIds((current) => current.filter((id) => available.has(id)))
  }, [questions.data])

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (editing && !dialog.open) {
      dialog.showModal()
      setRejectReason('')
      setDialogError(null)
    } else if (!editing && dialog.open) {
      dialog.close()
    }
  }, [editing])

  const chooseCategory = (key: string) => {
    setCategoryKey(key)
    setPage(1)
    setEditing(null)
  }

  const search = () => {
    setQuery(queryDraft.trim())
    setPage(1)
  }

  const startGeneration = async () => {
    if (busy) return
    const targetKey = categoryKey
    setBusy(`generate:${targetKey}`)
    try {
      const response = await adminApi.post<{ job: SpeakingGenerationJob }>(
        `/admin/speaking/categories/${targetKey}/generate`,
        focus.trim() ? { focus: focus.trim() } : {},
      )
      setJobs((current) => ({
        ...current,
        [response.job.category_key || targetKey]: response.job,
      }))
      setFocus('')
      toast(`${categoryTitle(targetKey)}补题已开始，可切换其他分类继续生成`)
    } catch (error) {
      toast(error instanceof Error ? error.message : '补题任务启动失败')
    } finally {
      setBusy(null)
    }
  }

  const retryGeneration = async () => {
    if (!currentJob || busy) return
    setBusy('retry')
    try {
      const response = await adminApi.post<{ job: SpeakingGenerationJob }>(
        `/admin/speaking/generate/jobs/${currentJob.id}/retry`,
        {},
      )
      setJobs((current) => ({
        ...current,
        [response.job.category_key || categoryKey]: response.job,
      }))
      toast('已重新开始补题')
    } catch (error) {
      toast(error instanceof Error ? error.message : '重试失败')
    } finally {
      setBusy(null)
    }
  }

  const toggleQuestionSelection = (questionId: number, checked: boolean) => {
    setSelectedIds((current) => (
      checked
        ? [...new Set([...current, questionId])]
        : current.filter((id) => id !== questionId)
    ))
    setBatchError(null)
  }

  const togglePendingPage = () => {
    setSelectedIds(allPendingSelected ? [] : pendingPageIds)
    setBatchRejectOpen(false)
    setBatchError(null)
  }

  const batchReview = async (action: 'publish' | 'reject') => {
    if (selectedIds.length === 0 || busy) return
    const reason = batchRejectReason.trim()
    if (action === 'reject' && !reason) {
      setBatchError('请填写批量驳回原因')
      return
    }
    setBusy(`batch-${action}`)
    setBatchError(null)
    try {
      const response = await adminApi.post<{ updated_count: number }>(
        '/admin/speaking/questions/batch-review',
        {
          ids: selectedIds,
          action,
          ...(action === 'reject' ? { reason } : {}),
        },
      )
      toast(
        action === 'publish'
          ? `已批量发布 ${response.updated_count} 道题`
          : `已批量驳回 ${response.updated_count} 道题`,
      )
      setSelectedIds([])
      setBatchRejectOpen(false)
      setBatchRejectReason('')
      refreshAll()
    } catch (error) {
      setBatchError(error instanceof Error ? error.message : '批量审核失败')
    } finally {
      setBusy(null)
    }
  }

  const openQuestion = (question: AdminSpeakingQuestion) => {
    setEditing(question)
    setDraft(draftFromQuestion(question))
  }

  const saveQuestion = async () => {
    if (!editing || !draft) return null
    const updated = await adminApi.put<AdminSpeakingQuestion>(
      `/admin/speaking/questions/${editing.id}`,
      payloadFromDraft(draft),
    )
    setEditing(updated)
    setDraft(draftFromQuestion(updated))
    refreshAll()
    return updated
  }

  const runQuestionAction = async (
    action: 'save' | 'publish' | 'reject' | 'disable',
  ) => {
    if (!editing || !draft || busy) return
    setBusy(action)
    setDialogError(null)
    try {
      if (action === 'save') {
        await saveQuestion()
        toast('题目已保存')
      } else if (action === 'publish') {
        const saved = await saveQuestion()
        if (!saved) return
        await adminApi.post(`/admin/speaking/questions/${saved.id}/publish`, {})
        toast('题目已发布，可进入新会话题库')
        setEditing(null)
        refreshAll()
      } else if (action === 'reject') {
        if (!rejectReason.trim()) {
          setDialogError('请填写驳回原因')
          return
        }
        const saved = await saveQuestion()
        if (!saved) return
        await adminApi.post(`/admin/speaking/questions/${saved.id}/reject`, {
          reason: rejectReason.trim(),
        })
        toast('题目已驳回')
        setEditing(null)
        refreshAll()
      } else {
        await adminApi.post(`/admin/speaking/questions/${editing.id}/disable`, {})
        toast('题目已停用')
        setEditing(null)
        refreshAll()
      }
    } catch (error) {
      setDialogError(error instanceof Error ? error.message : '操作失败')
    } finally {
      setBusy(null)
    }
  }

  const editable = Boolean(editing && !['legacy', 'disabled'].includes(editing.status))

  return (
    <section className="speaking-admin" aria-label="口语题库">
      <header className="speaking-admin__head">
        <div>
          <h1>口语题库</h1>
          <p className="muted">AI 生成候选题，管理员审核后进入学习者题库。</p>
        </div>
        <button className="icon-button" aria-label="刷新口语题库" title="刷新" onClick={refreshAll}>
          <RefreshCw size={17} />
        </button>
      </header>

      {categories.error ? (
        <ErrorState message={categories.error} onRetry={categories.refresh} />
      ) : (
        <div className="speaking-admin__categories" role="tablist" aria-label="口语分类">
          {categories.data?.categories.map((category) => (
            <button
              key={category.key}
              type="button"
              role="tab"
              aria-selected={category.key === categoryKey}
              className={category.key === categoryKey ? 'is-active' : ''}
              onClick={() => chooseCategory(category.key)}
            >
              <span>
                <strong>{category.title}</strong>
                <small>{category.ready ? '已开放' : `题库 ${category.published_count}/${category.required_count}`}</small>
              </span>
              <b>{category.pending_count > 0 ? category.pending_count : category.published_count}</b>
            </button>
          ))}
        </div>
      )}

      {selectedCategory && (
        <div className="speaking-admin__summary">
          <div>
            <strong>{selectedCategory.title}</strong>
            <span>{selectedCategory.description}</span>
          </div>
          <dl>
            <div><dt>待审核</dt><dd>{selectedCategory.pending_count}</dd></div>
            <div><dt>已发布</dt><dd>{selectedCategory.published_count}</dd></div>
            <div><dt>开放门槛</dt><dd>{selectedCategory.required_count}</dd></div>
          </dl>
        </div>
      )}

      <div className="speaking-admin__generator">
        <label>
          <span>补充方向（可选）</span>
          <input
            className="admin-input"
            value={focus}
            maxLength={300}
            placeholder="如：租房、约时间、邻里沟通"
            onChange={(event) => setFocus(event.target.value)}
          />
        </label>
        <button
          className="btn btn-primary"
          disabled={Boolean(busy) || currentJob?.status === 'running'}
          onClick={() => void startGeneration()}
        >
          {busy === `generate:${categoryKey}`
            ? <Loader2 className="spin" size={16} />
            : <Sparkles size={16} />}
          AI 补 20 道候选题
        </button>
        {currentJob && (
          <div className={`speaking-admin__job is-${currentJob.status}`} role="status">
            <span>
              {currentJob.status === 'running'
                ? currentJob.progress < 20
                  ? '正在准备题目上下文'
                  : currentJob.progress < 90
                    ? 'AI 正在生成并校验候选题'
                    : '正在写入待审核题库'
                : currentJob.status === 'done'
                  ? `已生成 ${currentJob.result?.candidate_count ?? 20} 道`
                  : currentJob.error || '生成失败'}
            </span>
            <small>
              {currentJob.model || '模型记录中'} · {formatDateTime(currentJob.started_at)}
              {currentJob.status === 'running' && (
                <span className="speaking-admin__elapsed mono"> · 已耗时 {computeElapsedSeconds(currentJob.started_at, undefined, nowMs)}s</span>
              )}
            </small>
            {currentJob.status === 'running' && (
              <div className="speaking-admin__job-progress">
                <div
                  role="progressbar"
                  aria-label="AI 生成进度"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={currentJob.progress}
                >
                  <span
                    style={{ width: `${Math.max(0, Math.min(100, currentJob.progress))}%` }}
                  />
                </div>
                <b>{currentJob.progress}%</b>
              </div>
            )}
            {currentJob.status === 'failed' && (
              <button
                className="icon-button"
                aria-label="重试补题"
                title="重试补题"
                disabled={busy === 'retry'}
                onClick={() => void retryGeneration()}
              >
                {busy === 'retry' ? <Loader2 className="spin" size={16} /> : <RotateCcw size={16} />}
              </button>
            )}
          </div>
        )}
      </div>

      <div className="speaking-admin__filters">
        <form role="search" onSubmit={(event) => { event.preventDefault(); search() }}>
          <Search size={17} aria-hidden />
          <input
            aria-label="搜索口语题"
            placeholder="中文题干或沟通意图"
            value={queryDraft}
            maxLength={120}
            onChange={(event) => setQueryDraft(event.target.value)}
          />
          {queryDraft && (
            <button
              type="button"
              className="icon-button"
              aria-label="清空口语题搜索"
              title="清空"
              onClick={() => { setQueryDraft(''); setQuery(''); setPage(1) }}
            >
              <X size={16} />
            </button>
          )}
          <button type="submit" className="icon-button" aria-label="搜索口语题" title="搜索">
            <Search size={17} />
          </button>
        </form>
        <select
          className="admin-input"
          aria-label="题目状态"
          value={status}
          onChange={(event) => {
            setStatus(event.target.value as '' | SpeakingQuestionStatus)
            setPage(1)
          }}
        >
          <option value="">全部状态</option>
          {Object.entries(STATUS_LABELS).map(([key, label]) => (
            <option key={key} value={key}>{label}</option>
          ))}
        </select>
      </div>

      {questions.error ? (
        <ErrorState message={questions.error} onRetry={questions.refresh} />
      ) : questions.loading && !result ? (
        <div className="admin-list-loading" role="status">
          <Loader2 className="spin" size={20} />加载题目
        </div>
      ) : result && (
        <>
          {pendingPageIds.length > 0 && (
            <div className="speaking-admin__batch">
              <div className="speaking-admin__batch-main">
                <label className="speaking-admin__batch-select">
                  <input
                    type="checkbox"
                    checked={allPendingSelected}
                    disabled={Boolean(busy)}
                    onChange={togglePendingPage}
                  />
                  <span>选择本页待审核</span>
                </label>
                <b>已选 {selectedIds.length} 题</b>
                <div className="speaking-admin__batch-actions">
                  <button
                    className="btn btn-primary"
                    disabled={selectedIds.length === 0 || Boolean(busy)}
                    onClick={() => void batchReview('publish')}
                  >
                    {busy === 'batch-publish'
                      ? <Loader2 className="spin" size={16} />
                      : <Check size={16} />}
                    批量通过
                  </button>
                  <button
                    className="btn btn-outline"
                    disabled={selectedIds.length === 0 || Boolean(busy)}
                    aria-expanded={batchRejectOpen}
                    onClick={() => {
                      setBatchRejectOpen((open) => !open)
                      setBatchError(null)
                    }}
                  >
                    <X size={16} />批量驳回
                  </button>
                </div>
              </div>
              {batchRejectOpen && (
                <div className="speaking-admin__batch-reject">
                  <label>
                    <span>批量驳回原因</span>
                    <input
                      className="admin-input"
                      maxLength={500}
                      value={batchRejectReason}
                      placeholder="填写统一原因，将应用到已选题目"
                      onChange={(event) => {
                        setBatchRejectReason(event.target.value)
                        setBatchError(null)
                      }}
                    />
                  </label>
                  <div className="speaking-admin__batch-actions">
                    <button
                      className="btn btn-outline"
                      disabled={Boolean(busy)}
                      onClick={() => {
                        setBatchRejectOpen(false)
                        setBatchError(null)
                      }}
                    >
                      取消
                    </button>
                    <button
                      className="btn btn-outline is-danger"
                      disabled={selectedIds.length === 0 || Boolean(busy)}
                      onClick={() => void batchReview('reject')}
                    >
                      {busy === 'batch-reject'
                        ? <Loader2 className="spin" size={16} />
                        : <X size={16} />}
                      确认驳回
                    </button>
                  </div>
                </div>
              )}
              {batchError && (
                <p className="admin-inline-error" role="alert">{batchError}</p>
              )}
            </div>
          )}
          {result.items.length === 0 ? (
            <div className="admin-empty">没有符合条件的中译英题</div>
          ) : (
            <div className="speaking-admin__list">
              <div className="speaking-admin__list-head" aria-hidden>
                <span />
                <span>中文题干</span><span>内容信息</span><span>状态</span><span>操作</span>
              </div>
              {result.items.map((question) => (
                <article className="speaking-admin__question" key={question.id}>
                  <div className="speaking-admin__question-select">
                    {question.status === 'pending' && (
                      <input
                        type="checkbox"
                        aria-label={`选择 ${question.chinese_text}`}
                        checked={selectedIds.includes(question.id)}
                        disabled={Boolean(busy)}
                        onChange={(event) => (
                          toggleQuestionSelection(question.id, event.target.checked)
                        )}
                      />
                    )}
                  </div>
                  <div className="speaking-admin__question-main">
                    <strong>{question.chinese_text}</strong>
                    <p>{question.communicative_intent}</p>
                  </div>
                  <div className="speaking-admin__question-meta">
                    <span>{question.subscene_tags.join(' · ') || '综合表达'}</span>
                    <span>{DIFFICULTY_LABELS[question.difficulty]} · {REGISTER_LABELS[question.register]}</span>
                    <span>更新 {formatDateTime(question.updated_at)}</span>
                  </div>
                  <div className="speaking-admin__question-status">
                    <span className={statusClass(question.status)}>{STATUS_LABELS[question.status]}</span>
                    {question.rejection_reason && <small>{question.rejection_reason}</small>}
                  </div>
                  <div className="speaking-admin__question-actions">
                    <button
                      className="icon-button"
                      aria-label={`${
                        !['legacy', 'disabled'].includes(question.status) ? '编辑' : '查看'
                      } ${question.chinese_text}`}
                      title={!['legacy', 'disabled'].includes(question.status) ? '编辑审核' : '查看题目'}
                      onClick={() => openQuestion(question)}
                    >
                      {!['legacy', 'disabled'].includes(question.status)
                        ? <Pencil size={17} />
                        : <Eye size={17} />}
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
          <nav className="admin-pagination" aria-label="口语题库分页">
            <span className="hint">共 {result.total} 题</span>
            <div>
              <button className="icon-button" aria-label="口语题库上一页" title="上一页" disabled={result.page <= 1} onClick={() => setPage(result.page - 1)}>
                <ChevronLeft size={18} />
              </button>
              <span className="mono">{result.page} / {result.pages}</span>
              <button className="icon-button" aria-label="口语题库下一页" title="下一页" disabled={result.page >= result.pages} onClick={() => setPage(result.page + 1)}>
                <ChevronRight size={18} />
              </button>
            </div>
          </nav>
        </>
      )}

      <dialog
        ref={dialogRef}
        className="admin-review-dialog speaking-admin__dialog"
        aria-labelledby="speaking-question-dialog-title"
        onCancel={() => setEditing(null)}
        onClose={() => { if (!dialogRef.current?.open) setEditing(null) }}
      >
        {editing && draft && (
          <>
            <div className="admin-section-head">
              <div>
                <h2 id="speaking-question-dialog-title">题目详情</h2>
                <p className="hint">
                  {editing.category.title} · 版本 {editing.version} · {STATUS_LABELS[editing.status]}
                </p>
              </div>
              <button className="icon-button" aria-label="关闭题目详情" title="关闭" onClick={() => setEditing(null)}>
                <X size={18} />
              </button>
            </div>
            <div className="speaking-admin__dialog-grid">
              <label>
                <span>中文原句</span>
                <textarea className="admin-textarea" rows={3} disabled={!editable} value={draft.chinese_text} onChange={(event) => setDraft({ ...draft, chinese_text: event.target.value })} />
              </label>
              <label>
                <span>沟通意图</span>
                <textarea className="admin-textarea" rows={3} disabled={!editable} value={draft.communicative_intent} onChange={(event) => setDraft({ ...draft, communicative_intent: event.target.value })} />
              </label>
              <label>
                <span>参考英文（每行一条，最多 3 条）</span>
                <textarea className="admin-textarea" rows={4} disabled={!editable} value={draft.reference_answers} onChange={(event) => setDraft({ ...draft, reference_answers: event.target.value })} />
              </label>
              <label>
                <span>关键表达（每行一条，最多 4 条）</span>
                <textarea className="admin-textarea" rows={4} disabled={!editable} value={draft.key_language} onChange={(event) => setDraft({ ...draft, key_language: event.target.value })} />
              </label>
              <label>
                <span>子场景（用顿号或逗号分隔）</span>
                <input className="admin-input" disabled={!editable} value={draft.subscene_tags} onChange={(event) => setDraft({ ...draft, subscene_tags: event.target.value })} />
              </label>
              <div className="speaking-admin__dialog-selects">
                <label>
                  <span>难度</span>
                  <select className="admin-input" disabled={!editable} value={draft.difficulty} onChange={(event) => setDraft({ ...draft, difficulty: event.target.value as SpeakingDifficulty })}>
                    {Object.entries(DIFFICULTY_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                </label>
                <label>
                  <span>口语语域</span>
                  <select className="admin-input" disabled={!editable} value={draft.register} onChange={(event) => setDraft({ ...draft, register: event.target.value as SpeakingRegister })}>
                    {Object.entries(REGISTER_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                </label>
              </div>
            </div>
            <dl className="speaking-admin__source">
              <div><dt>来源</dt><dd>{editing.source === 'ai' ? 'AI 候选题' : '历史题'}</dd></div>
              <div><dt>任务编号</dt><dd className="mono">{editing.source_job_id || '—'}</dd></div>
              <div><dt>发布时间</dt><dd>{formatDateTime(editing.published_at)}</dd></div>
            </dl>
            {editing.rejection_reason && (
              <p className="admin-inline-error">驳回原因：{editing.rejection_reason}</p>
            )}
            {editable && editing.status === 'pending' && (
              <label className="speaking-admin__reject">
                <span>驳回原因（驳回时必填）</span>
                <input className="admin-input" maxLength={500} value={rejectReason} placeholder="说明为什么不适合进入题库" onChange={(event) => setRejectReason(event.target.value)} />
              </label>
            )}
            {dialogError && <p className="admin-inline-error" role="alert">{dialogError}</p>}
            {editable && (
              <footer className="speaking-admin__dialog-actions">
                <button className="btn btn-outline" disabled={Boolean(busy)} onClick={() => void runQuestionAction('save')}>
                  {busy === 'save' ? <Loader2 className="spin" size={16} /> : <Check size={16} />}保存
                </button>
                {editing.status === 'pending' && (
                  <>
                    <button className="btn btn-primary" disabled={Boolean(busy)} onClick={() => void runQuestionAction('publish')}>
                      {busy === 'publish' ? <Loader2 className="spin" size={16} /> : <Check size={16} />}审核通过
                    </button>
                    <button className="btn btn-outline" disabled={Boolean(busy)} onClick={() => void runQuestionAction('reject')}>
                      <X size={16} />驳回
                    </button>
                  </>
                )}
                <button className="text-action speaking-admin__disable" disabled={Boolean(busy)} onClick={() => void runQuestionAction('disable')}>
                  停用题目
                </button>
              </footer>
            )}
          </>
        )}
      </dialog>
    </section>
  )
}

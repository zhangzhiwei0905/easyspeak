import { useEffect, useState } from 'react'
import { AlertTriangle, ArrowRight, Check, Loader2, Repeat2, Sparkles, X } from 'lucide-react'
import { adminApi } from '../lib/adminApi'
import { difficultyMeta } from '../lib/difficulty'
import { toast } from '../lib/toast'
import type {
  DayAuditTierProgress,
  DayReplaceThemePreview,
  DayReplaceThemeResult,
  GenJob,
} from '../types/admin'

const REPLACE_STEPS: Array<{ key: string; index: number; label: string }> = [
  { key: 'preparing', index: 1, label: '校验与词库' },
  { key: 'lead_generating', index: 2, label: '中级定题' },
  { key: 'siblings_generating', index: 3, label: '三档并发' },
  { key: 'saving', index: 4, label: '替换待审' },
]

const ORDERED_TIERS = ['intermediate', 'beginner', 'advanced'] as const

const SOURCE_STATUS_LABELS: Record<string, string> = {
  pending: '待评审',
  approved: '已评审未发布',
  released: '已发布',
  published: '已公开发布',
  hidden: '已隐藏',
  missing: '未生成',
}

function stepRankForReplaceStage(stage: string, progress: number): number {
  if (stage === 'done' || progress >= 100) return 5
  if (stage === 'saving' || progress >= 93) return 4
  if (stage === 'siblings_generating' || progress >= 38) return 3
  if (stage === 'lead_generating' || progress >= 10) return 2
  return 1
}

export default function AdminReplaceThemeModal({
  open,
  date,
  onClose,
  onCompleted,
  onOpenReview,
}: {
  open: boolean
  date: string | null
  onClose: () => void
  onCompleted?: (dateStr: string) => void
  onOpenReview?: (dateStr: string) => void
}) {
  if (!open || !date) return null
  return (
    <AdminReplaceThemeModalInner
      key={date}
      date={date}
      onClose={onClose}
      onCompleted={onCompleted}
      onOpenReview={onOpenReview}
    />
  )
}

function AdminReplaceThemeModalInner({
  date,
  onClose,
  onCompleted,
  onOpenReview,
}: {
  date: string
  onClose: () => void
  onCompleted?: (dateStr: string) => void
  onOpenReview?: (dateStr: string) => void
}) {
  const [preview, setPreview] = useState<DayReplaceThemePreview | null>(null)
  const [previewLoading, setPreviewLoading] = useState(true)
  const [previewError, setPreviewError] = useState<string | null>(null)

  const [mode, setMode] = useState<'auto' | 'custom'>('auto')
  const [autoCategory, setAutoCategory] = useState('')
  const [customCategory, setCustomCategory] = useState('life')
  const [customThemeZh, setCustomThemeZh] = useState('')
  const [customThemeEn, setCustomThemeEn] = useState('')

  const [jobId, setJobId] = useState<string | null>(null)
  const [progress, setProgress] = useState(0)
  const [stage, setStage] = useState('preparing')
  const [stageLabel, setStageLabel] = useState('')
  const [tierProgress, setTierProgress] = useState<Record<string, DayAuditTierProgress>>({})
  const [elapsed, setElapsed] = useState(0)
  const [runningModel, setRunningModel] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [runError, setRunError] = useState<string | null>(null)
  const [result, setResult] = useState<DayReplaceThemeResult | null>(null)

  useEffect(() => {
    let cancelled = false
    void adminApi
      .get<DayReplaceThemePreview>(`/admin/content/day/${date}/replace-theme-preview`)
      .then((res) => {
        if (cancelled) return
        setPreview(res)
        setCustomCategory(res.category || res.categories[0]?.key || 'life')
        if (res.running_job_id) {
          setJobId(res.running_job_id)
          setRunningModel(res.resolved_provider.model || '')
          setProgress(12)
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setPreviewError(err instanceof Error ? err.message : '加载日期主题信息失败')
        }
      })
      .finally(() => {
        if (!cancelled) setPreviewLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [date])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      if (jobId || submitting) return
      event.preventDefault()
      event.stopPropagation()
      onClose()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [jobId, submitting, onClose])

  useEffect(() => {
    if (!jobId) return
    let stopped = false
    const poll = async () => {
      try {
        const job = await adminApi.get<GenJob>(`/admin/generate/job/${jobId}`)
        if (stopped) return
        setProgress(job.progress ?? 0)
        if (job.stage) setStage(job.stage)
        if (job.stage_label || job.summary) setStageLabel(job.stage_label || job.summary)
        if (job.tier_progress) setTierProgress(job.tier_progress)
        if (job.status === 'done') {
          const doneResult = job.result as DayReplaceThemeResult | null
          setResult(doneResult)
          setJobId(null)
          setProgress(100)
          setStage('done')
          toast(`${date} 已替换为「${doneResult?.theme_zh || '新主题'}」`)
          onCompleted?.(date)
        } else if (job.status === 'failed') {
          setRunError(job.error || '替换主题失败，请重试')
          setJobId(null)
        }
      } catch {
        /* 轮询网络抖动忽略，下一轮继续 */
      }
    }
    void poll()
    const pollTimer = window.setInterval(() => void poll(), 900)
    const secTimer = window.setInterval(() => setElapsed((s) => s + 1), 1000)
    return () => {
      stopped = true
      window.clearInterval(pollTimer)
      window.clearInterval(secTimer)
    }
  }, [jobId, date, onCompleted])

  const defaultProvider = preview?.resolved_provider
  const blocked = Boolean(preview && !preview.can_replace)
  const missingKey = Boolean(defaultProvider && !defaultProvider.api_key_set)
  const busy = Boolean(jobId || submitting)

  const handleSubmit = async () => {
    if (!preview || !preview.can_replace || missingKey || busy) return
    setRunError(null)

    const trimmedZh = customThemeZh.trim()
    const trimmedEn = customThemeEn.trim()
    if (mode === 'custom') {
      if (!customCategory) {
        setRunError('请选择所属大类')
        return
      }
      if (trimmedZh.length < 2 || trimmedZh.length > 30) {
        setRunError('中文新主题长度须在 2-30 字之间')
        return
      }
      if (trimmedEn && (trimmedEn.length < 2 || trimmedEn.length > 80)) {
        setRunError('英文新主题长度须在 2-80 字符之间')
        return
      }
    }

    setResult(null)
    setSubmitting(true)
    setProgress(4)
    setStage('preparing')
    setStageLabel('第 1/4 步 · 正在校验替换条件与历史去重词库…')
    setTierProgress({
      intermediate: { difficulty: 'intermediate', state: 'queued', progress: 0, label: '等待生成并锁定新主题…' },
      beginner: { difficulty: 'beginner', state: 'queued', progress: 0, label: '等待新主题确定…' },
      advanced: { difficulty: 'advanced', state: 'queued', progress: 0, label: '等待新主题确定…' },
    })
    setElapsed(0)
    try {
      const resp = await adminApi.post<{
        job_id: string
        status: string
        model?: string
      }>(`/admin/content/day/${date}/replace-theme`, {
        mode,
        category: mode === 'custom' ? customCategory : (autoCategory || undefined),
        theme_zh: mode === 'custom' ? trimmedZh : undefined,
        theme_en: mode === 'custom' && trimmedEn ? trimmedEn : undefined,
      })
      setRunningModel(resp.model || defaultProvider?.model || '')
      setJobId(resp.job_id)
    } catch (err) {
      setRunError(err instanceof Error ? err.message : '启动替换主题任务失败')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div
      className="modal-mask admin-day-audit-mask"
      role="dialog"
      aria-modal="true"
      aria-label="替换当日主题"
      onClick={(event) => {
        if (event.target === event.currentTarget && !busy) onClose()
      }}
    >
      <div className="modal admin-day-audit-modal admin-replace-theme-modal">
        <div className="admin-section-head" style={{ marginBottom: 4 }}>
          <div>
            <h3 style={{ fontSize: 18, display: 'flex', alignItems: 'center', gap: 6 }}>
              <Repeat2 size={17} aria-hidden />
              替换当日主题（三档同步重生成）
            </h3>
            <p className="hint" style={{ fontSize: 12.5 }}>
              按新主题同步重生成「初级 / 中级 / 高级」三档草稿及主题封面，全部落为「待评审」，审核通过后生效。
            </p>
          </div>
          <button
            type="button"
            className="icon-button"
            aria-label="关闭替换主题弹窗"
            disabled={busy}
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </div>

        {previewLoading ? (
          <div className="admin-list-loading" style={{ minHeight: 84 }} role="status">
            <Loader2 size={16} className="spin" />正在读取 {date} 课程与保护状态…
          </div>
        ) : previewError ? (
          <p className="admin-inline-error" role="alert">{previewError}</p>
        ) : preview && (
          <>
            <div className="admin-day-audit__preview">
              <div className="admin-day-audit__theme-bar">
                <div>
                  <strong className="mono">{preview.date}</strong>
                  {preview.theme_zh ? (
                    <span style={{ marginLeft: 8 }}>
                      当前主题：<strong>{preview.theme_zh}</strong>
                      {preview.theme_en ? ` · ${preview.theme_en}` : ''}
                    </span>
                  ) : (
                    <span className="hint" style={{ marginLeft: 8 }}>该日暂无已生成课程</span>
                  )}
                </div>
                {preview.category_zh && <span className="admin-pill is-neutral">{preview.category_zh}</span>}
              </div>

              <div className="admin-day-audit__tiers">
                {preview.tiers.map((tier) => {
                  const diffInfo = difficultyMeta(tier.difficulty, tier.cefr_level)
                  return (
                    <div key={tier.difficulty} className={`admin-day-audit__tier-card${tier.exists ? '' : ' is-missing'}`}>
                      <div className="row" style={{ justifyContent: 'space-between', gap: 6 }}>
                        <span className={`admin-difficulty-pill is-${diffInfo.tier}`}>{diffInfo.badgeText}</span>
                        <span className="admin-pill is-neutral">
                          {SOURCE_STATUS_LABELS[tier.status] ?? tier.status}
                        </span>
                      </div>
                      <div className="hint" style={{ fontSize: 12, marginTop: 6 }}>
                        {tier.exists ? `${tier.phrase_count} 短语 · ${tier.word_count} 单词` : '该档位尚未生成'}
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>

            {blocked ? (
              <div className="admin-replace-theme__blocked" role="alert">
                <AlertTriangle size={18} aria-hidden />
                <div>
                  <strong>不支持整日替换主题</strong>
                  <p>{preview.blocked_reason || '该日期课程已有学员学习、收藏或测验记录，为保护学习数据不支持整日替换主题'}</p>
                </div>
              </div>
            ) : (
              <>
                <div className="admin-segment admin-segment--compact" role="tablist" aria-label="替换方式">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mode === 'auto'}
                    className={`admin-segment__btn${mode === 'auto' ? ' is-active' : ''}`}
                    disabled={busy}
                    onClick={() => { setMode('auto'); setRunError(null) }}
                  >
                    <Sparkles size={14} aria-hidden />AI 自动换新主题
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mode === 'custom'}
                    className={`admin-segment__btn${mode === 'custom' ? ' is-active' : ''}`}
                    disabled={busy}
                    onClick={() => { setMode('custom'); setRunError(null) }}
                  >
                    自定义指定主题
                  </button>
                </div>

                {mode === 'auto' ? (
                  <div className="admin-replace-theme__form">
                    <label className="admin-field">
                      <span className="admin-field__label">目标大类</span>
                      <select
                        className="admin-input"
                        aria-label="目标大类"
                        disabled={busy}
                        value={autoCategory}
                        onChange={(event) => setAutoCategory(event.target.value)}
                      >
                        <option value="">
                          保持当前大类（{preview.category_zh || '轮转默认'}），AI 自动换新场景
                        </option>
                        {preview.categories.map((cat) => (
                          <option key={cat.key} value={cat.key}>
                            {cat.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <p className="hint" style={{ fontSize: 12 }}>
                      系统会自动排除本日现有主题及历史已用小主题，由模型构思全新的细分场景，并依次生成中级、初级、高级三档内容与新封面。
                    </p>
                  </div>
                ) : (
                  <div className="admin-replace-theme__form">
                    <div className="admin-replace-theme__grid">
                      <label className="admin-field">
                        <span className="admin-field__label">所属大类</span>
                        <select
                          className="admin-input"
                          aria-label="所属大类"
                          disabled={busy}
                          value={customCategory}
                          onChange={(event) => { setCustomCategory(event.target.value); setRunError(null) }}
                        >
                          <option value="">请选择所属大类</option>
                          {preview.categories.map((cat) => (
                            <option key={cat.key} value={cat.key}>
                              {cat.label}
                            </option>
                          ))}
                        </select>
                      </label>

                      <label className="admin-field">
                        <span className="admin-field__label">中文新主题（必填，2-30 字）</span>
                        <input
                          type="text"
                          className="admin-input"
                          aria-label="中文新主题"
                          maxLength={30}
                          disabled={busy}
                          value={customThemeZh}
                          placeholder="如：线上站会同步、咖啡店点单"
                          onChange={(event) => { setCustomThemeZh(event.target.value); setRunError(null) }}
                        />
                      </label>
                    </div>

                    <label className="admin-field">
                      <span className="admin-field__label">英文新主题（选填，留空由 AI 自动拟定）</span>
                      <input
                        type="text"
                        className="admin-input"
                        aria-label="英文新主题"
                        maxLength={80}
                        disabled={busy}
                        value={customThemeEn}
                        placeholder="留空自动生成英文标题（如 Daily Standup）"
                        onChange={(event) => { setCustomThemeEn(event.target.value); setRunError(null) }}
                      />
                    </label>
                  </div>
                )}

                {defaultProvider && (
                  <div className="admin-replace-theme__model-hint">
                    <span>
                      生成模型：
                      <strong>
                        {defaultProvider.provider_name ? `${defaultProvider.provider_name} · ` : ''}
                        <span className="mono">{defaultProvider.model || '未配置'}</span>
                      </strong>
                    </span>
                  </div>
                )}

                {missingKey && (
                  <p className="admin-inline-error" role="alert">
                    内容生成模型尚未配置 API Key，请先在「AI 模型与提示词」完成配置。
                  </p>
                )}
              </>
            )}
          </>
        )}

        {runError && (
          <p className="admin-inline-error" role="alert">{runError}</p>
        )}

        {jobId && (
          <div className="admin-day-audit__progress" role="status" aria-live="polite">
            <div className="admin-day-audit__stepper">
              {REPLACE_STEPS.map((step) => {
                const rank = stepRankForReplaceStage(stage, progress)
                const isDone = rank > step.index
                const isCurrent = rank === step.index
                return (
                  <span
                    key={step.key}
                    className={`admin-day-audit__step${isDone ? ' is-done' : ''}${isCurrent ? ' is-current' : ''}`}
                  >
                    <span className="admin-day-audit__step-dot" aria-hidden>
                      {isDone ? <Check size={11} /> : step.index}
                    </span>
                    {step.label}
                  </span>
                )
              })}
            </div>

            <div className="row" style={{ justifyContent: 'space-between', marginBottom: 4, gap: 8 }}>
              <span className="admin-day-audit__stage-text">
                {stageLabel || `正在生成 ${date} 三档新主题（${runningModel || '模型执行中'}）…`}
              </span>
              <span className="hint mono" style={{ fontSize: 12, whiteSpace: 'nowrap' }}>{progress}% · {elapsed}s</span>
            </div>
            <div className="track" style={{ height: 8 }}>
              <div className="fill" style={{ width: `${Math.max(4, progress)}%`, transition: 'width .4s ease' }} />
            </div>

            <div className="admin-day-audit__live-tiers">
              {ORDERED_TIERS.map((diffKey) => {
                const tp = tierProgress[diffKey]
                const info = difficultyMeta(diffKey)
                const state = tp?.state ?? 'queued'
                const pct = tp?.progress ?? 0
                return (
                  <div key={diffKey} className={`admin-day-audit__live-tier is-${state}`}>
                    <div className="admin-day-audit__live-tier-head">
                      <span className={`admin-difficulty-pill is-${info.tier}`}>{info.label}</span>
                      <span className="mono hint" style={{ fontSize: 11.5 }}>{pct}%</span>
                    </div>
                    <div className="admin-day-audit__live-tier-label">
                      {state === 'done' ? <Check size={12} aria-hidden /> : <Loader2 size={12} className="spin" aria-hidden />}
                      <span>{tp?.label || '等待排期…'}</span>
                    </div>
                    <div className="track" style={{ height: 4 }}>
                      <div className="fill" style={{ width: `${Math.max(4, pct)}%`, transition: 'width .35s ease' }} />
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        )}

        {result && (
          <div className="admin-day-audit__results" role="region" aria-label="替换主题完成结果">
            <div className="admin-replace-theme__diff">
              <div className="admin-replace-theme__diff-title">
                <Check size={16} aria-hidden />
                <strong>三档主题替换已完成，已写入待评审队列</strong>
                <span className="admin-pill is-neutral">{result.category_zh}</span>
              </div>
              <div className="admin-replace-theme__diff-flow">
                <span className="muted">
                  {result.previous_theme_zh || '未设置主题'}
                </span>
                <ArrowRight size={14} aria-hidden />
                <span>
                  <strong>{result.theme_zh}</strong>
                  {result.theme_en ? ` · ${result.theme_en}` : ''}
                </span>
              </div>
              <p className="hint" style={{ fontSize: 12 }}>
                {result.cover_started
                  ? '新主题封面已在后台同步绘制，三档草稿将共享新封面。'
                  : '三档新草稿已写入「待评审」，审阅通过并发布后生效。'}
              </p>
            </div>

            <div className="admin-day-audit__tiers">
              {result.tiers.map((tier) => {
                const info = difficultyMeta(tier.difficulty, tier.cefr_level)
                return (
                  <div key={tier.revision_id} className="admin-day-audit__tier-card">
                    <div className="row" style={{ justifyContent: 'space-between', gap: 6 }}>
                      <span className={`admin-difficulty-pill is-${info.tier}`}>{info.badgeText}</span>
                      <span className="admin-pill is-pending">待评审</span>
                    </div>
                    <div className="hint" style={{ fontSize: 12, marginTop: 6 }}>
                      {tier.phrase_count} 短语 · {tier.word_count} 单词
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        )}

        <div className="row" style={{ justifyContent: 'flex-end', gap: 8, marginTop: 6 }}>
          <button
            type="button"
            className="btn btn-outline"
            disabled={busy}
            onClick={onClose}
          >
            {result ? '关闭' : '取消'}
          </button>
          {result && onOpenReview && (
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => {
                onOpenReview(date)
                onClose()
              }}
            >
              查看新草稿
            </button>
          )}
          {!blocked && (
            <button
              type="button"
              className="btn btn-primary"
              disabled={!preview || !preview.can_replace || missingKey || busy}
              onClick={() => void handleSubmit()}
            >
              {busy ? <Loader2 size={14} className="spin" /> : <Repeat2 size={14} />}
              {busy ? '三档生成中…' : result ? '再次替换主题' : '开始替换主题'}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

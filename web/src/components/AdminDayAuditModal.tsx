import { useEffect, useState } from 'react'
import { Check, Loader2, Sparkles, X } from 'lucide-react'
import { adminApi } from '../lib/adminApi'
import { difficultyMeta } from '../lib/difficulty'
import { toast } from '../lib/toast'
import type {
  AIProviderItem,
  AuditDimensionScores,
  DayAuditJobResult,
  DayAuditPreview,
  DayAuditTierProgress,
  GenJob,
} from '../types/admin'

const AUDIT_STEPS: Array<{ key: string; index: number; label: string }> = [
  { key: 'preparing', index: 1, label: '读取三档与词库' },
  { key: 'thinking', index: 2, label: '并发推理与梯度比对' },
  { key: 'streaming', index: 3, label: '生成评分与精修方案' },
  { key: 'saving', index: 4, label: '校验并合并唯一版本' },
]

function stepRankForStage(stage: string, progress: number): number {
  if (stage === 'done' || progress >= 100) return 5
  if (stage === 'saving' || progress >= 93) return 4
  if (stage === 'streaming' || progress >= 40) return 3
  if (stage === 'thinking' || progress >= 8) return 2
  return 1
}

const AUDIT_DIMENSIONS: Array<{ key: keyof AuditDimensionScores; label: string }> = [
  { key: 'topic_relevance', label: '主题' },
  { key: 'difficulty_fit', label: '难度' },
  { key: 'authenticity', label: '地道' },
  { key: 'quiz_readiness', label: '出题' },
  { key: 'accuracy', label: '严谨' },
]

const SOURCE_STATUS_LABELS: Record<string, string> = {
  pending: '待评审',
  approved: '已评审未发布',
  released: '已发布',
  published: '已公开发布',
  hidden: '已隐藏',
  missing: '未生成',
}

const VERDICT_META: Record<'pass' | 'revised' | 'flag', { label: string; className: string }> = {
  pass: { label: '审核通过', className: 'admin-pill is-published' },
  revised: { label: '已精修替换', className: 'admin-pill is-pending' },
  flag: { label: '预警需重写', className: 'admin-pill is-rejected' },
}

function todayShanghaiDate(): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date())
  } catch {
    return new Date().toISOString().slice(0, 10)
  }
}

export default function AdminDayAuditModal({
  open,
  initialDate,
  onClose,
  onCompleted,
}: {
  open: boolean
  initialDate?: string
  onClose: () => void
  onCompleted?: () => void
}) {
  if (!open) return null
  return (
    <AdminDayAuditModalInner
      key={initialDate ?? 'today'}
      initialDate={initialDate}
      onClose={onClose}
      onCompleted={onCompleted}
    />
  )
}

function AdminDayAuditModalInner({
  initialDate,
  onClose,
  onCompleted,
}: {
  initialDate?: string
  onClose: () => void
  onCompleted?: () => void
}) {
  const [targetDate, setTargetDate] = useState(() => initialDate || todayShanghaiDate())
  const [previewState, setPreviewState] = useState<{
    date: string
    data: DayAuditPreview | null
    error: string | null
  }>({ date: '', data: null, error: null })

  const [providers, setProviders] = useState<AIProviderItem[]>([])
  const [providerId, setProviderId] = useState('')
  const [modelName, setModelName] = useState('')
  const [thinkingChoice, setThinkingChoice] = useState<'' | 'true' | 'false'>('')

  const [jobId, setJobId] = useState<string | null>(null)
  const [progress, setProgress] = useState(0)
  const [stage, setStage] = useState('preparing')
  const [stageLabel, setStageLabel] = useState('')
  const [tierProgress, setTierProgress] = useState<Record<string, DayAuditTierProgress>>({})
  const [elapsed, setElapsed] = useState(0)
  const [runningModel, setRunningModel] = useState('')
  const [runError, setRunError] = useState<string | null>(null)
  const [result, setResult] = useState<DayAuditJobResult | null>(null)

  useEffect(() => {
    let cancelled = false
    void adminApi
      .get<{ items: AIProviderItem[] }>('/admin/ai/providers')
      .then((res) => {
        if (!cancelled) setProviders(res.items.filter((p) => p.enabled))
      })
      .catch(() => {
        if (!cancelled) setProviders([])
      })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (!targetDate) return
    let cancelled = false
    void adminApi
      .get<DayAuditPreview>(`/admin/content/day/${targetDate}/audit-preview`)
      .then((res) => {
        if (!cancelled) setPreviewState({ date: targetDate, data: res, error: null })
      })
      .catch((e) => {
        if (!cancelled) {
          setPreviewState({
            date: targetDate,
            data: null,
            error: e instanceof Error ? e.message : '加载课程概览失败',
          })
        }
      })
    return () => {
      cancelled = true
    }
  }, [targetDate])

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
          const doneResult = job.result as DayAuditJobResult | null
          setResult(doneResult)
          setJobId(null)
          setProgress(100)
          setStage('done')
          toast(`${targetDate} AI 按日审计完成（${doneResult?.auditor_model ?? job.model}）`)
          onCompleted?.()
        } else if (job.status === 'failed') {
          setRunError(job.error || 'AI 审计失败')
          setJobId(null)
        }
      } catch {
        /* 轮询网络抖动忽略，下一次重试 */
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
  }, [jobId, targetDate, onCompleted])

  const previewLoading = Boolean(targetDate) && previewState.date !== targetDate
  const preview = previewState.date === targetDate ? previewState.data : null
  const previewError = previewState.date === targetDate ? previewState.error : null

  const selectedProvider = providerId ? providers.find((p) => p.id === providerId) : undefined
  const selectedProviderModels = selectedProvider?.models ?? []
  const defaultResolved = preview?.resolved_provider
  const canStart = Boolean(
    !jobId
    && !previewLoading
    && preview
    && preview.available_count > 0
    && (providerId || defaultResolved?.api_key_set),
  )

  const startAudit = async () => {
    if (!canStart) return
    setRunError(null)
    setResult(null)
    setProgress(4)
    setStage('preparing')
    setStageLabel('第 1/4 步 · 正在读取三档课程草稿与历史去重词库…')
    setTierProgress({})
    setElapsed(0)
    try {
      const resp = await adminApi.post<{
        job_id: string
        status: string
        model: string
      }>(`/admin/content/day/${targetDate}/ai-audit`, {
        provider_id: providerId || undefined,
        model: modelName.trim() || undefined,
        thinking_enabled: thinkingChoice === '' ? undefined : thinkingChoice === 'true',
      })
      setRunningModel(resp.model || modelName.trim() || defaultResolved?.model || '')
      setJobId(resp.job_id)
    } catch (e) {
      setRunError(e instanceof Error ? e.message : '启动 AI 审计失败')
    }
  }

  return (
    <div
      className="modal-mask admin-day-audit-mask"
      role="dialog"
      aria-modal="true"
      aria-label="AI 按日联合审计"
      onClick={(e) => {
        if (e.target === e.currentTarget && !jobId) onClose()
      }}
    >
      <div className="modal admin-day-audit-modal">
        <div className="admin-section-head" style={{ marginBottom: 14 }}>
          <div>
            <h3 style={{ fontSize: 18, display: 'flex', alignItems: 'center', gap: 6 }}>
              <Sparkles size={17} aria-hidden />
              AI 按日联合审计（三档协同）
            </h3>
            <p className="hint" style={{ fontSize: 12.5 }}>
              联合检查同一天初级 / 中级 / 高级三档内容的主题贴合度、难度梯度、出题规范并自动替换低质条目
            </p>
          </div>
          <button
            type="button"
            className="icon-button"
            aria-label="关闭 AI 按日审计"
            disabled={Boolean(jobId)}
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </div>

        <div className="admin-day-audit__controls">
          <label className="admin-field">
            <span className="admin-field__label">审核日期</span>
            <input
              type="date"
              className="admin-input"
              aria-label="审核日期"
              disabled={Boolean(jobId)}
              value={targetDate}
              onChange={(e) => {
                setTargetDate(e.target.value)
                setResult(null)
                setRunError(null)
              }}
            />
          </label>

          <label className="admin-field">
            <span className="admin-field__label">审核供应商</span>
            <select
              className="admin-input"
              aria-label="审核供应商"
              disabled={Boolean(jobId)}
              value={providerId}
              onChange={(e) => {
                const pid = e.target.value
                setProviderId(pid)
                if (!pid) {
                  setModelName('')
                } else {
                  const prov = providers.find((item) => item.id === pid)
                  setModelName(prov?.default_model || prov?.models[0] || '')
                }
              }}
            >
              <option value="">
                默认审核配置（{defaultResolved?.model
                  ? `${defaultResolved.provider_name} · ${defaultResolved.model}`
                  : '未配置'}）
              </option>
              {providers.map((prov) => (
                <option key={prov.id} value={prov.id}>
                  {prov.name}（{prov.protocol}）
                </option>
              ))}
            </select>
          </label>

          <label className="admin-field">
            <span className="admin-field__label">模型名称（可选覆盖）</span>
            {selectedProviderModels.length > 0 ? (
              <select
                className="admin-input"
                aria-label="模型名称"
                disabled={Boolean(jobId)}
                value={selectedProviderModels.includes(modelName) ? modelName : (selectedProviderModels[0] ?? '')}
                onChange={(e) => setModelName(e.target.value)}
              >
                {selectedProviderModels.map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </select>
            ) : (
              <input
                className="admin-input"
                aria-label="模型名称"
                disabled={Boolean(jobId)}
                value={modelName}
                placeholder={defaultResolved?.model || '跟随所选供应商默认模型'}
                onChange={(e) => setModelName(e.target.value)}
              />
            )}
          </label>

          <label className="admin-field">
            <span className="admin-field__label">思考开关</span>
            <select
              className="admin-input"
              aria-label="审核思考开关"
              disabled={Boolean(jobId)}
              value={thinkingChoice}
              onChange={(e) => setThinkingChoice(e.target.value as '' | 'true' | 'false')}
            >
              <option value="">跟随供应商</option>
              <option value="true">开启思考</option>
              <option value="false">关闭思考（提速）</option>
            </select>
          </label>
        </div>

        {previewLoading ? (
          <div className="admin-list-loading" style={{ minHeight: 72 }}>
            <Loader2 size={16} className="spin" />正在读取 {targetDate} 三档课程状态…
          </div>
        ) : previewError ? (
          <p className="admin-inline-error" role="alert">{previewError}</p>
        ) : preview && (
          <div className="admin-day-audit__preview">
            <div className="admin-day-audit__theme-bar">
              <div>
                <strong className="mono">{preview.date}</strong>
                {preview.theme_zh ? (
                  <span style={{ marginLeft: 8 }}>
                    {preview.theme_zh}
                    {preview.theme_en ? ` · ${preview.theme_en}` : ''}
                  </span>
                ) : (
                  <span className="hint" style={{ marginLeft: 8 }}>该日暂无任何难度课程</span>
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
                    {tier.exists ? (
                      <div className="hint" style={{ fontSize: 12, marginTop: 6 }}>
                        {tier.phrase_count} 短语 · {tier.word_count} 单词
                        {tier.audit
                          ? ` · 已有审计 ${tier.audit.overall_score}${tier.audit.post_revision_score != null ? `→${tier.audit.post_revision_score}` : ''}分`
                          : ' · 尚未审计'}
                      </div>
                    ) : (
                      <div className="hint" style={{ fontSize: 12, marginTop: 6 }}>该档位尚未生成</div>
                    )}
                  </div>
                )
              })}
            </div>

            {(preview.tiers.some((t) => t.source_kind === 'approved_revision')
              || preview.tiers.some((t) => t.source_kind === 'published_content')) && (
              <p className="hint" style={{ fontSize: 12, marginTop: 6 }}>
                提示：待评审或已评审未发布的档位会原位更新为每档唯一版本，不会重复生成同难度记录；已公开发布档位若需替换，则会生成一份待审修订草稿，不直接改动线上课程。
              </p>
            )}
          </div>
        )}

        {!providerId && defaultResolved && !defaultResolved.api_key_set && (
          <p className="admin-inline-error" role="alert">
            当前默认审核模型未配置 API Key，请先在「AI 模型与提示词」配置或上方手动选择已配置供应商。
          </p>
        )}

        {runError && (
          <p className="admin-inline-error" role="alert">{runError}</p>
        )}

        {jobId && (
          <div className="admin-day-audit__progress" role="status" aria-live="polite">
            <div className="admin-day-audit__stepper">
              {AUDIT_STEPS.map((step) => {
                const rank = stepRankForStage(stage, progress)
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

            <div className="row" style={{ justifyContent: 'space-between', marginBottom: 6, gap: 8 }}>
              <span className="admin-day-audit__stage-text">
                {stageLabel || `正在三档并发审计 ${targetDate}（${runningModel || '模型执行中'}）…`}
              </span>
              <span className="hint mono" style={{ fontSize: 12, whiteSpace: 'nowrap' }}>{progress}% · {elapsed}s</span>
            </div>
            <div className="track" style={{ height: 8 }}>
              <div className="fill" style={{ width: `${Math.max(4, progress)}%`, transition: 'width .4s ease' }} />
            </div>

            {(() => {
              const activeTiers = (preview?.tiers ?? []).filter((t) => t.exists)
              const tierKeys = activeTiers.length > 0
                ? activeTiers.map((t) => t.difficulty)
                : (Object.keys(tierProgress) as Array<'beginner' | 'intermediate' | 'advanced'>)
              if (tierKeys.length === 0) return null
              return (
                <div className="admin-day-audit__live-tiers">
                  {tierKeys.map((diffKey) => {
                    const tp = tierProgress[diffKey]
                    const info = difficultyMeta(diffKey)
                    const state = tp?.state ?? 'queued'
                    const pct = tp?.progress ?? 5
                    return (
                      <div key={diffKey} className={`admin-day-audit__live-tier is-${state}`}>
                        <div className="admin-day-audit__live-tier-head">
                          <span className={`admin-difficulty-pill is-${info.tier}`}>{info.label}</span>
                          <span className="mono hint" style={{ fontSize: 11.5 }}>{pct}%</span>
                        </div>
                        <div className="admin-day-audit__live-tier-label">
                          {state === 'done' ? <Check size={12} aria-hidden /> : <Loader2 size={12} className="spin" aria-hidden />}
                          <span>{tp?.label || '等待并发提交…'}</span>
                        </div>
                        <div className="track" style={{ height: 4 }}>
                          <div className="fill" style={{ width: `${Math.max(6, pct)}%`, transition: 'width .35s ease' }} />
                        </div>
                      </div>
                    )
                  })}
                </div>
              )
            })()}
          </div>
        )}

        {result && (
          <div className="admin-day-audit__results">
            <div className="admin-day-audit__result-head">
              <strong>
                审计完成 · {result.auditor_model}（{result.provider_name}）
              </strong>
              <span className="hint" style={{ fontSize: 12 }}>
                共分析 {result.audited_count} 档
                {result.staged_draft_count > 0 ? ` · 新建 ${result.staged_draft_count} 份待审核修订草稿` : ''}
              </span>
            </div>

            {result.items.map((item) => {
              const diffInfo = difficultyMeta(item.difficulty, item.cefr_level)
              const verdictMeta = VERDICT_META[item.verdict] ?? VERDICT_META.pass
              const replacedTotal = item.replaced_phrase_count + item.replaced_word_count
              return (
                <article key={`${item.difficulty}-${item.revision_id ?? 'live'}`} className="admin-review__ai-box">
                  <div className="admin-review__ai-head">
                    <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                      <span className={`admin-difficulty-pill is-${diffInfo.tier}`}>{diffInfo.badgeText}</span>
                      <span className={verdictMeta.className}>{verdictMeta.label}</span>
                      <span className="mono" style={{ fontSize: 12.5, fontWeight: 600 }}>
                        {item.post_revision_score != null
                          ? `${item.overall_score} → ${item.post_revision_score}分`
                          : `${item.overall_score}分`}
                      </span>
                      {replacedTotal > 0 && (
                        <span className="admin-pill is-neutral">替换 {replacedTotal} 条</span>
                      )}
                      {item.staged_new_draft && (
                        <span className="admin-pill is-pending">已生成待审核修订草稿</span>
                      )}
                      {item.reopened_for_review && (
                        <span className="admin-pill is-pending">已原位更新并转回待审批</span>
                      )}
                    </div>
                    <div className="admin-audit-dim-chips">
                      {AUDIT_DIMENSIONS.map(({ key, label }) => (
                        <span key={key} className="admin-audit-dim-chip">
                          {label} <b className="mono">{item.dimension_scores?.[key] ?? 0}</b>
                        </span>
                      ))}
                    </div>
                  </div>
                  <p className="admin-review__ai-summary">{item.summary}</p>
                  {item.cross_tier_note && (
                    <p className="admin-review__ai-note">梯度对照：{item.cross_tier_note}</p>
                  )}
                  {item.replacements_preview.length > 0 && (
                    <div className="admin-review__replace-strip">
                      <span className="admin-review__replace-label">替换明细：</span>
                      <div className="admin-review__replace-chips">
                        {item.replacements_preview.map((rep) => (
                          <span key={`${rep.kind}-${rep.index}`} className="admin-replace-chip">
                            <span className="admin-replace-chip__before">{rep.before}</span>
                            <span aria-hidden>→</span>
                            <b className="admin-replace-chip__after">{rep.after}</b>
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </article>
              )
            })}
          </div>
        )}

        <div className="row" style={{ justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
          <button
            type="button"
            className="btn btn-outline"
            disabled={Boolean(jobId)}
            onClick={onClose}
          >
            {result ? '完成关闭' : '取消'}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!canStart}
            onClick={() => void startAudit()}
          >
            {jobId ? <Loader2 size={14} className="spin" /> : result ? <Check size={14} /> : <Sparkles size={14} />}
            {jobId ? '审计中…' : result ? '重新发起审计' : '开始三档联合 AI 审核'}
          </button>
        </div>
      </div>
    </div>
  )
}

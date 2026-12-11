import { AlertCircle, CheckCircle2, Loader2 } from 'lucide-react'
import type { ReactNode } from 'react'
import { normalizeProgressStepKey, type ProgressStep } from '../lib/aiJobProgress'

export interface AIJobProgressCardProps {
  title?: string
  status: 'running' | 'done' | 'failed'
  progress: number
  stage?: string
  stageLabel?: string | null
  steps?: ProgressStep[]
  providerName?: string | null
  model?: string | null
  elapsedSec?: number
  error?: string | null
  summary?: string | null
  compact?: boolean
  actions?: ReactNode
  className?: string
}

export function AIJobProgressCard({
  title,
  status,
  progress,
  stage,
  stageLabel,
  steps,
  providerName,
  model,
  elapsedSec,
  error,
  summary,
  compact = false,
  actions,
  className = '',
}: AIJobProgressCardProps) {
  const clampedPct = status === 'done'
    ? 100
    : Math.max(0, Math.min(99, Math.round(Number.isFinite(progress) ? progress : 0)))
  const visualWidth = status === 'running' && clampedPct === 0 ? 3 : clampedPct

  const normalizedKey = normalizeProgressStepKey(stage)
  const rawStepIdx = steps ? steps.findIndex((s) => s.key === normalizedKey) : -1
  const currentStepIdx = status === 'done'
    ? (steps ? steps.length : -1)
    : rawStepIdx >= 0
      ? rawStepIdx
      : (status === 'running' && steps?.length ? 0 : -1)

  const defaultStageText = status === 'done'
    ? (summary || '任务已完成')
    : status === 'failed'
      ? '执行失败'
      : 'AI 正在处理中…'
  const stageText = stageLabel || defaultStageText
  const modelText = [providerName, model].filter(Boolean).join(' · ')

  return (
    <div
      className={`admin-job-progress${compact ? ' admin-job-progress--compact' : ''} is-${status}${className ? ` ${className}` : ''}`}
      role={status === 'failed' ? 'alert' : 'status'}
      aria-live="polite"
    >
      <div className="admin-job-progress__head">
        <div className="admin-job-progress__title-row">
          {status === 'running' && <Loader2 size={compact ? 14 : 16} className="spin" aria-hidden />}
          {status === 'done' && <CheckCircle2 size={compact ? 14 : 16} aria-hidden />}
          {status === 'failed' && <AlertCircle size={compact ? 14 : 16} aria-hidden />}
          <span className="admin-job-progress__title">{title || stageText}</span>
        </div>
        <div className="admin-job-progress__meta">
          {modelText && <span className="admin-job-progress__model mono">{modelText}</span>}
          {elapsedSec !== undefined && (
            <span className="admin-job-progress__time mono">已耗时 {elapsedSec}s</span>
          )}
          <span className="admin-job-progress__pct mono">{clampedPct}%</span>
        </div>
      </div>

      {steps && steps.length > 0 && status !== 'failed' && (
        <div className="admin-job-progress__steps" aria-hidden>
          {steps.map((step, idx) => {
            const done = status === 'done' || (currentStepIdx >= 0 && idx < currentStepIdx)
            const active = status === 'running' && idx === currentStepIdx
            return (
              <span
                key={step.key}
                className={`admin-job-progress__step${done ? ' is-done' : ''}${active ? ' is-active' : ''}`}
              >
                <span className="admin-job-progress__step-num">{done ? '✓' : idx + 1}</span>
                <span>{step.label}</span>
              </span>
            )
          })}
        </div>
      )}

      <div
        className="track admin-job-progress__track"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={clampedPct}
        aria-label={title || stageText}
      >
        <div
          className="fill"
          style={{ width: `${visualWidth}%`, transition: 'width .35s ease' }}
        />
      </div>

      {title && (
        <div className="admin-job-progress__stage">
          {stageText}
        </div>
      )}

      {status === 'failed' && error && (
        <div className="admin-job-progress__error">{error}</div>
      )}

      {actions && (
        <div className="admin-job-progress__actions">{actions}</div>
      )}
    </div>
  )
}

export interface AIJobProgressModalProps extends AIJobProgressCardProps {
  open: boolean
  ariaLabel?: string
  onClose?: () => void
}

export function AIJobProgressModal({
  open,
  ariaLabel,
  onClose,
  ...cardProps
}: AIJobProgressModalProps) {
  if (!open) return null
  const canDismiss = cardProps.status !== 'running' && Boolean(onClose)
  return (
    <div
      className="modal-mask"
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel || cardProps.title || 'AI 任务进度'}
      onClick={(e) => {
        if (e.target === e.currentTarget && canDismiss) {
          onClose?.()
        }
      }}
    >
      <div className="modal">
        <div className="modal__body">
          <AIJobProgressCard {...cardProps} />
        </div>
      </div>
    </div>
  )
}

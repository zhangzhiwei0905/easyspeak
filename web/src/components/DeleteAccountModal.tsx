import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AlertTriangle, Check, UserX, X } from 'lucide-react'
import { ACCOUNT_DELETION_COMMENT_MAX, ACCOUNT_DELETION_REASONS } from '../lib/accountDeletion'
import { deleteAccount } from '../lib/auth'

interface DeleteAccountModalProps {
  accountDisplay: string | null
  onClose: () => void
  onDeleted: () => void
}

/** Two-step self-service account deletion modal with optional churn feedback. */
export default function DeleteAccountModal({
  accountDisplay,
  onClose,
  onDeleted,
}: DeleteAccountModalProps) {
  const titleId = useId()
  const dialogRef = useRef<HTMLDivElement>(null)
  const [step, setStep] = useState<'feedback' | 'confirm'>('feedback')
  const [selectedReasons, setSelectedReasons] = useState<string[]>([])
  const [comment, setComment] = useState('')
  const [acknowledged, setAcknowledged] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    dialogRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus()
    return () => {
      if (previous?.isConnected) previous.focus({ preventScroll: true })
    }
  }, [])

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape' && !submitting) onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose, submitting])

  const toggleReason = (key: string) => {
    setSelectedReasons((prev) => (
      prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key]
    ))
  }

  const trimmedComment = comment.trim()
  const hasFeedback = selectedReasons.length > 0 || trimmedComment.length > 0

  const handleSubmit = async () => {
    if (!acknowledged || submitting) return
    setSubmitting(true)
    setError(null)
    try {
      await deleteAccount({
        reasons: selectedReasons,
        comment: trimmedComment || null,
      })
      onDeleted()
    } catch (err) {
      setError(err instanceof Error ? err.message : '注销失败，请稍后重试')
      setSubmitting(false)
    }
  }

  return createPortal(
    <div
      className="sheet-mask update-modal-mask"
      onClick={() => {
        if (!submitting) onClose()
      }}
    >
      <div
        ref={dialogRef}
        className="update-modal delete-account-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(ev) => ev.stopPropagation()}
      >
        <div className="update-modal__head">
          <div className="update-modal__badge-row">
            <span className="update-modal__icon delete-account-modal__icon" aria-hidden>
              <UserX size={18} />
            </span>
            <h2 id={titleId} className="update-modal__title" style={{ fontSize: 18 }}>
              {step === 'feedback' ? '注销账号' : '最后确认注销'}
            </h2>
          </div>
          <button
            type="button"
            className="btn-icon update-modal__close"
            aria-label="关闭"
            disabled={submitting}
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </div>

        <div className="delete-account-modal__body">
          {step === 'feedback' ? (
            <>
              <div className="delete-account-notice" role="note">
                <AlertTriangle size={16} aria-hidden />
                <div>
                  <strong>注销后将永久删除以下数据且无法恢复：</strong>
                  <p>学习进度、复习与记忆记录、每日打卡、收藏夹、口语练习与 AI 对话记录，以及账户剩余对话时长。原手机号或邮箱可重新注册为新账号，已使用的兑换码不可重复核销。</p>
                </div>
              </div>

              <div className="delete-account-section">
                <div className="delete-account-section__label">
                  注销原因 <span>（选填，可多选）</span>
                </div>
                <div className="delete-account-reasons" role="group" aria-label="注销原因（选填）">
                  {ACCOUNT_DELETION_REASONS.map((option) => {
                    const selected = selectedReasons.includes(option.key)
                    return (
                      <button
                        key={option.key}
                        type="button"
                        aria-pressed={selected}
                        className={`delete-account-chip${selected ? ' is-selected' : ''}`}
                        onClick={() => toggleReason(option.key)}
                      >
                        {selected && <Check size={13} aria-hidden />}
                        <span>{option.label}</span>
                      </button>
                    )
                  })}
                </div>
              </div>

              <div className="delete-account-section">
                <label className="delete-account-section__label" htmlFor={`${titleId}-comment`}>
                  补充说明 <span>（选填）</span>
                </label>
                <textarea
                  id={`${titleId}-comment`}
                  className="delete-account-textarea"
                  rows={3}
                  maxLength={ACCOUNT_DELETION_COMMENT_MAX}
                  placeholder="还有什么想告诉我们的吗？（选填）"
                  value={comment}
                  onChange={(ev) => setComment(ev.target.value)}
                />
                <div className="delete-account-charcount">
                  {comment.length} / {ACCOUNT_DELETION_COMMENT_MAX}
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="delete-account-confirm-card">
                <div className="delete-account-confirm-card__row">
                  <span>当前账号</span>
                  <strong>{accountDisplay || '当前登录账号'}</strong>
                </div>
                <div className="delete-account-confirm-card__row">
                  <span>注销反馈</span>
                  <span>
                    {hasFeedback
                      ? (selectedReasons.length > 0
                        ? `已附带 ${selectedReasons.length} 项原因${trimmedComment ? '及补充说明' : ''}，感谢你的意见`
                        : '已附带补充说明，感谢你的意见')
                      : '未填写反馈，可直接注销'}
                  </span>
                </div>
              </div>

              <div className="delete-account-notice" role="alert">
                <AlertTriangle size={16} aria-hidden />
                <div>
                  <strong>此操作不可撤销</strong>
                  <p>确认后将立即清除该账号的全部学习记录与剩余额度，并自动退出登录。</p>
                </div>
              </div>

              <label className="delete-account-check">
                <input
                  type="checkbox"
                  checked={acknowledged}
                  disabled={submitting}
                  onChange={(ev) => {
                    setAcknowledged(ev.target.checked)
                    if (error) setError(null)
                  }}
                />
                <span>我已了解注销后所有学习数据与剩余额度将被永久删除，且无法恢复</span>
              </label>

              {error && (
                <div className="delete-account-error" role="alert">
                  {error}
                </div>
              )}
            </>
          )}
        </div>

        <div className="update-modal__actions delete-account-modal__actions">
          {step === 'feedback' ? (
            <>
              <button type="button" className="btn btn-outline grow" onClick={onClose}>
                暂不注销
              </button>
              <button
                type="button"
                className="btn btn-danger grow"
                onClick={() => {
                  setError(null)
                  setStep('confirm')
                }}
              >
                继续注销
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="btn btn-outline grow"
                disabled={submitting}
                onClick={() => {
                  setError(null)
                  setStep('feedback')
                }}
              >
                返回上一步
              </button>
              <button
                type="button"
                className="btn btn-danger grow"
                disabled={!acknowledged || submitting}
                onClick={() => void handleSubmit()}
              >
                {submitting ? '注销中…' : '确认注销账号'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  )
}

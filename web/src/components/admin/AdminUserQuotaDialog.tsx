import { useEffect, useRef, useState } from 'react'
import { Loader2, X } from 'lucide-react'
import { adminApi } from '../../lib/adminApi'
import { durationText } from '../../lib/format'
import type { AdminQuotaAdjustMode, AdminQuotaAdjustResponse, AdminUser } from '../../types/admin'
import { accountTypeLabel, userIdentity } from './userFormatters'

const MAX_ADMIN_ADJUST_SECONDS = 600_000
const DELTA_MINUTE_PRESETS = [5, 15, 30, 60, -5, -15]
const SET_MINUTE_PRESETS = [0, 15, 30, 60]

export default function AdminUserQuotaDialog({ user, onClose, onSaved }: {
  user: AdminUser
  onClose: () => void
  onSaved: (res: AdminQuotaAdjustResponse) => void
}) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const [mode, setMode] = useState<AdminQuotaAdjustMode>('delta')
  const [minutesInput, setMinutesInput] = useState('15')
  const [note, setNote] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (!dialog.open) dialog.showModal()
    return () => { if (dialog.open) dialog.close() }
  }, [user.user_id])

  const trimmed = minutesInput.trim()
  const validFormat = mode === 'delta' ? /^-?\d+$/.test(trimmed) : /^\d+$/.test(trimmed)
  const parsedMinutes = validFormat ? Number(trimmed) : null
  const deltaSeconds = parsedMinutes === null
    ? null
    : (mode === 'delta' ? parsedMinutes * 60 : parsedMinutes * 60 - user.balance_seconds)
  const targetSeconds = parsedMinutes === null
    ? null
    : (mode === 'delta' ? user.balance_seconds + parsedMinutes * 60 : parsedMinutes * 60)

  let validationError: string | null = null
  if (parsedMinutes === null) {
    validationError = mode === 'delta' ? '请输入整数分钟数（可为负数）' : '请输入非负整数分钟数'
  } else if (targetSeconds !== null && targetSeconds < 0) {
    validationError = '扣减超出当前余额'
  } else if (
    (targetSeconds !== null && targetSeconds > MAX_ADMIN_ADJUST_SECONDS)
    || (deltaSeconds !== null && Math.abs(deltaSeconds) > MAX_ADMIN_ADJUST_SECONDS)
  ) {
    validationError = '超出上限（10000 分钟）'
  } else if (deltaSeconds === 0) {
    validationError = '余额无变化'
  }

  const switchMode = (nextMode: AdminQuotaAdjustMode) => {
    if (nextMode === mode) return
    setMode(nextMode)
    setError(null)
    setMinutesInput(nextMode === 'delta' ? '15' : String(Math.floor(user.balance_seconds / 60)))
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (submitting || validationError !== null || deltaSeconds === null || targetSeconds === null) return
    setSubmitting(true)
    setError(null)
    try {
      const payload = {
        mode,
        seconds: mode === 'delta' ? deltaSeconds : targetSeconds,
        ...(note.trim() ? { note: note.trim() } : {}),
      }
      const res = await adminApi.post<AdminQuotaAdjustResponse>(
        `/admin/users/${encodeURIComponent(user.user_id)}/quota`,
        payload,
      )
      onSaved(res)
    } catch (e) {
      setError(e instanceof Error ? e.message : '调整额度失败')
    } finally {
      setSubmitting(false)
    }
  }

  const presets = mode === 'delta' ? DELTA_MINUTE_PRESETS : SET_MINUTE_PRESETS

  return (
    <dialog
      ref={dialogRef}
      className="admin-review-dialog admin-quota-dialog"
      aria-label="调整 AI 对话额度"
      onCancel={(event) => {
        if (submitting) event.preventDefault()
        else onClose()
      }}
      onClose={(event) => { if (!event.currentTarget.open && !submitting) onClose() }}
      onClick={(event) => { if (event.target === event.currentTarget && !submitting) dialogRef.current?.close() }}
    >
      <div className="admin-section-head">
        <div>
          <h2>调整 AI 对话额度</h2>
          <p className="hint" style={{ fontSize: 12 }}>
            {userIdentity(user)} · {accountTypeLabel(user.account_type)} · {user.openid}
            {user.nickname ? ` · ${user.nickname}` : ''}
          </p>
        </div>
        <button
          type="button"
          className="icon-button"
          aria-label="关闭调额弹窗"
          disabled={submitting}
          onClick={onClose}
        >
          <X size={18} />
        </button>
      </div>

      <form className="admin-quota-form" onSubmit={(e) => void submit(e)}>
        <div className="admin-quota-summary">
          <span>当前余额</span>
          <strong>{durationText(user.balance_seconds)}</strong>
        </div>

        {user.quota_initialized === false && (
          <div className="admin-quota-notice" role="note">
            该用户尚未触发新手 15 分钟懒赠送；直接调整会立即创建额度账户并以此处设定为准（不再重复发放新手 15 分钟）。
          </div>
        )}

        <div className="admin-quota-mode" role="radiogroup" aria-label="调整方式">
          <div className="admin-segment">
            <button
              type="button"
              className={`admin-segment__btn${mode === 'delta' ? ' is-active' : ''}`}
              aria-pressed={mode === 'delta'}
              onClick={() => switchMode('delta')}
            >
              增减时长
            </button>
            <button
              type="button"
              className={`admin-segment__btn${mode === 'set' ? ' is-active' : ''}`}
              aria-pressed={mode === 'set'}
              onClick={() => switchMode('set')}
            >
              直接设为
            </button>
          </div>
        </div>

        <label className="admin-field">
          <span className="admin-field__label">
            {mode === 'delta' ? '调整分钟数（正数增加，负数扣减）' : '目标分钟数'}
          </span>
          <input
            type="number"
            step={1}
            value={minutesInput}
            onChange={(e) => { setMinutesInput(e.target.value); setError(null) }}
          />
        </label>

        <div className="admin-quota-presets" aria-label="快捷分钟数">
          {presets.map((preset) => (
            <button
              key={preset}
              type="button"
              className={`btn btn-outline btn-sm${trimmed === String(preset) ? ' is-selected' : ''}`}
              onClick={() => { setMinutesInput(String(preset)); setError(null) }}
            >
              {mode === 'delta' && preset > 0 ? `+${preset} 分` : `${preset} 分`}
            </button>
          ))}
        </div>

        <div className={`admin-quota-preview${validationError ? ' is-error' : ''}`}>
          {validationError
            ? validationError
            : `调整后余额：${durationText(targetSeconds ?? 0)}`}
        </div>

        <label className="admin-field">
          <span className="admin-field__label">备注（选填）</span>
          <input
            type="text"
            maxLength={200}
            value={note}
            placeholder="选填：如补发新手 15 分钟、线下充值或测试调整"
            onChange={(e) => setNote(e.target.value)}
          />
        </label>

        {error && <div className="admin-quota-error" role="alert">{error}</div>}

        <div className="admin-quota-dialog__foot">
          <button type="button" className="btn btn-outline btn-sm" disabled={submitting} onClick={onClose}>
            取消
          </button>
          <button
            type="submit"
            className="btn btn-primary btn-sm"
            disabled={submitting || validationError !== null}
          >
            {submitting ? <Loader2 size={14} className="spin" /> : null}
            确认调整
          </button>
        </div>
      </form>
    </dialog>
  )
}

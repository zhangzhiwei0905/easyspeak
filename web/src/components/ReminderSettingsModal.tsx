import { useEffect, useId, useRef } from 'react'
import { createPortal } from 'react-dom'
import { Bell, ExternalLink, X } from 'lucide-react'
import { isNativeMobile } from '../lib/mobileUpdater'
import {
  CHECKIN_TIME_PRESETS,
  openSystemNotificationSettings,
  type NotificationPermissionState,
} from '../lib/reminders'
import type { ReminderSettings } from '../types/api'

interface ReminderSettingsModalProps {
  reminder: ReminderSettings
  reminderPerm: NotificationPermissionState
  legacyNative: boolean
  saving: boolean
  testing: boolean
  onChange: (next: ReminderSettings) => void | Promise<void>
  onTest: () => void | Promise<void>
  onClose: () => void
}

/** Modal dialog for configuring daily check-in notifications, times, and test delivery. */
export default function ReminderSettingsModal({
  reminder,
  reminderPerm,
  legacyNative,
  saving,
  testing,
  onChange,
  onTest,
  onClose,
}: ReminderSettingsModalProps) {
  const titleId = useId()
  const dialogRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    dialogRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus()
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      if (previous?.isConnected) previous.focus({ preventScroll: true })
    }
  }, [onClose])

  return createPortal(
    <div className="sheet-mask update-modal-mask" onClick={onClose}>
      <div
        ref={dialogRef}
        className="update-modal reminder-settings-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(ev) => ev.stopPropagation()}
      >
        <div className="update-modal__head">
          <div className="update-modal__badge-row">
            <span className="update-modal__icon" aria-hidden>
              <Bell size={18} />
            </span>
            <h2 id={titleId} className="update-modal__title" style={{ fontSize: 18 }}>
              打卡提醒
            </h2>
          </div>
          <button
            type="button"
            className="btn-icon update-modal__close"
            aria-label="关闭"
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </div>

        {legacyNative && (
          <p className="update-modal__hint">当前版本暂不支持定时提醒，请更新至最新版 App</p>
        )}

        <div className="reminder-modal__master">
          <span className="setting-reminder__label">每日提醒</span>
          <div className="appearance-options" role="radiogroup" aria-label="每日打卡提醒开关">
            <button
              type="button"
              role="radio"
              aria-checked={reminder.reminder_enabled}
              disabled={saving || legacyNative}
              className={`appearance-option${reminder.reminder_enabled ? ' is-active' : ''}`}
              onClick={() => {
                if (!reminder.reminder_enabled) void onChange({ ...reminder, reminder_enabled: true })
              }}
            >
              开启
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={!reminder.reminder_enabled}
              disabled={saving || legacyNative}
              className={`appearance-option${!reminder.reminder_enabled ? ' is-active' : ''}`}
              onClick={() => {
                if (reminder.reminder_enabled) void onChange({ ...reminder, reminder_enabled: false })
              }}
            >
              关闭
            </button>
          </div>
        </div>

        {!legacyNative && reminder.reminder_enabled && (
          <div className="reminder-modal__list">
            <div className="reminder-modal__item">
              <span className="setting-reminder__label">09:00 每日新主题推送</span>
              <button
                type="button"
                role="switch"
                aria-label="09:00 每日新主题推送"
                aria-checked={reminder.morning_reminder_enabled}
                disabled={saving}
                className={`setting-time-chip${reminder.morning_reminder_enabled ? ' is-active' : ''}`}
                onClick={() => void onChange({
                  ...reminder,
                  morning_reminder_enabled: !reminder.morning_reminder_enabled,
                })}
              >
                {reminder.morning_reminder_enabled ? '已开启' : '已关闭'}
              </button>
            </div>

            <div className="reminder-modal__item">
              <span className="setting-reminder__label">每日打卡状态提醒</span>
              <button
                type="button"
                role="switch"
                aria-label="每日打卡状态提醒"
                aria-checked={reminder.evening_nudge_enabled}
                disabled={saving}
                className={`setting-time-chip${reminder.evening_nudge_enabled ? ' is-active' : ''}`}
                onClick={() => void onChange({
                  ...reminder,
                  evening_nudge_enabled: !reminder.evening_nudge_enabled,
                })}
              >
                {reminder.evening_nudge_enabled ? '已开启' : '已关闭'}
              </button>
            </div>

            <div className="reminder-modal__item">
              <span className="setting-reminder__label">打卡后 AI 场景实战提醒</span>
              <button
                type="button"
                role="switch"
                aria-label="打卡后 AI 场景实战提醒"
                aria-checked={reminder.ai_practice_reminder_enabled}
                disabled={saving}
                className={`setting-time-chip${reminder.ai_practice_reminder_enabled ? ' is-active' : ''}`}
                onClick={() => void onChange({
                  ...reminder,
                  ai_practice_reminder_enabled: !reminder.ai_practice_reminder_enabled,
                })}
              >
                {reminder.ai_practice_reminder_enabled ? '已开启' : '已关闭'}
              </button>
            </div>

            {(reminder.evening_nudge_enabled || reminder.ai_practice_reminder_enabled) && (
              <div className="setting-reminder__row">
                <span className="setting-reminder__label">提醒时间（{reminder.evening_nudge_time}）</span>
                <div className="setting-reminder__presets">
                  {CHECKIN_TIME_PRESETS.map((preset) => (
                    <button
                      key={preset.value}
                      type="button"
                      disabled={saving}
                      className={`setting-time-chip${reminder.evening_nudge_time === preset.value ? ' is-active' : ''}`}
                      onClick={() => void onChange({ ...reminder, evening_nudge_time: preset.value })}
                    >
                      {preset.label}
                    </button>
                  ))}
                  <label className="setting-time-custom">
                    <span>自定义</span>
                    <input
                      type="time"
                      aria-label="自定义提醒时间"
                      value={reminder.evening_nudge_time}
                      disabled={saving}
                      onChange={(e) => {
                        if (e.target.value) {
                          void onChange({ ...reminder, evening_nudge_time: e.target.value })
                        }
                      }}
                    />
                  </label>
                </div>
              </div>
            )}

            {reminderPerm === 'denied' && (
              <div className="setting-reminder__warn" role="status">
                <span>系统通知权限未开启</span>
                <button
                  type="button"
                  className="btn btn-outline setting-reminder__sys-btn"
                  onClick={() => void openSystemNotificationSettings()}
                >
                  <ExternalLink size={13} aria-hidden />
                  前往系统通知设置
                </button>
              </div>
            )}

            <div className="setting-reminder__footer">
              <button
                type="button"
                className="btn btn-outline setting-reminder__test"
                disabled={testing}
                onClick={() => void onTest()}
              >
                {testing ? '发送中…' : '发送测试通知'}
              </button>
              {isNativeMobile() && reminderPerm !== 'denied' && (
                <button
                  type="button"
                  className="btn btn-outline setting-reminder__test"
                  onClick={() => void openSystemNotificationSettings()}
                >
                  <ExternalLink size={13} aria-hidden />
                  系统通知设置
                </button>
              )}
            </div>
          </div>
        )}

        <div className="update-modal__actions">
          <button type="button" className="btn btn-primary grow" onClick={onClose}>
            完成
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}

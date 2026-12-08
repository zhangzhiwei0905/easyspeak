import { useEffect, useState } from 'react'
import { Bell, ExternalLink, X } from 'lucide-react'
import {
  CHECKIN_TIME_PRESETS,
  DEFAULT_CHECKIN_REMINDER_TIME,
  DEFAULT_REMINDER_SETTINGS,
  closeNotificationGuide,
  getCachedReminderPlan,
  getNotificationPermissionState,
  isLegacyNativeShell,
  isNotificationGuideOpen,
  markLocalNotificationGuideCompleted,
  normalizeReminderSettings,
  openSystemNotificationSettings,
  requestNotificationPermission,
  saveReminderSettings,
  subscribeNotificationGuide,
  type NotificationPermissionState,
} from '../lib/reminders'
import { toast } from '../lib/toast'
import './CheckInReminderCard.css'

export default function NotificationGuideModal() {
  const [open, setOpen] = useState(() => isNotificationGuideOpen())
  const [enabledChoice, setEnabledChoice] = useState(true)
  const [checkinTime, setCheckinTime] = useState(DEFAULT_CHECKIN_REMINDER_TIME)
  const [perm, setPerm] = useState<NotificationPermissionState>('prompt')
  const [saving, setSaving] = useState(false)

  useEffect(() => subscribeNotificationGuide(() => {
    const nextOpen = isNotificationGuideOpen()
    setOpen(nextOpen)
    if (nextOpen) {
      const current = normalizeReminderSettings(getCachedReminderPlan()?.settings ?? DEFAULT_REMINDER_SETTINGS)
      setEnabledChoice(true)
      setCheckinTime(current.evening_nudge_time || DEFAULT_CHECKIN_REMINDER_TIME)
    }
  }), [])

  useEffect(() => {
    if (!open) return
    let active = true
    const refreshPerm = () => {
      void getNotificationPermissionState().then((next) => {
        if (active) setPerm(next)
      })
    }
    refreshPerm()
    const onVisible = () => {
      if (document.visibilityState === 'visible') refreshPerm()
    }
    window.addEventListener('focus', refreshPerm)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      active = false
      window.removeEventListener('focus', refreshPerm)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [open])

  if (!open) return null

  const legacyNative = isLegacyNativeShell()

  const handleSkip = async () => {
    if (saving) return
    setSaving(true)
    markLocalNotificationGuideCompleted()
    try {
      await saveReminderSettings({
        reminder_enabled: false,
        morning_reminder_enabled: true,
        reminder_time: '09:00',
        evening_nudge_enabled: true,
        evening_nudge_time: checkinTime,
        ai_practice_reminder_enabled: true,
        mark_guide_completed: true,
      })
    } catch {
      /* local flag already persisted so user is not re-prompted */
    } finally {
      setSaving(false)
      closeNotificationGuide()
    }
  }

  const handleSubmit = async () => {
    if (!enabledChoice) {
      await handleSkip()
      return
    }
    if (saving) return
    setSaving(true)
    try {
      let nextPerm = await getNotificationPermissionState()
      if (!legacyNative && nextPerm === 'prompt') {
        nextPerm = await requestNotificationPermission()
      }
      setPerm(nextPerm)

      await saveReminderSettings({
        reminder_enabled: nextPerm !== 'denied',
        morning_reminder_enabled: true,
        reminder_time: '09:00',
        evening_nudge_enabled: true,
        evening_nudge_time: checkinTime,
        ai_practice_reminder_enabled: true,
        mark_guide_completed: true,
      })

      if (nextPerm === 'denied') {
        toast('系统通知权限当前为关闭状态，可点击下方按钮前往系统设置开启')
        return
      }

      toast(`已开启每日通知（09:00 新主题 + ${checkinTime} 打卡提醒）`)
      closeNotificationGuide()
    } catch (err) {
      toast(err instanceof Error ? err.message : '提醒设置保存失败，请稍后重试')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div
      className="notif-guide-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="配置每日学习通知"
    >
      <div className="notif-guide-card anim-in">
        <div className="notif-guide-card__top">
          <span className="notif-guide-card__badge">
            <Bell size={13} aria-hidden />
            每日学习提醒
          </span>
          <button
            type="button"
            className="notif-guide-card__close"
            aria-label="关闭通知引导"
            disabled={saving}
            onClick={() => void handleSkip()}
          >
            <X size={17} />
          </button>
        </div>

        <h2 className="notif-guide-card__title">开启每日学习提醒？</h2>
        <p className="notif-guide-card__desc">
          每天 09:00 固定推送当日新主题，并在你设定的时间提醒打卡或进行 AI 场景实战。
        </p>

        <div className="notif-guide-switch-row">
          <span className="notif-guide-switch-row__label">接收通知提醒</span>
          <div className="appearance-options" role="radiogroup" aria-label="是否接收通知提醒">
            <button
              type="button"
              role="radio"
              aria-checked={enabledChoice}
              disabled={saving || legacyNative}
              className={`appearance-option${enabledChoice ? ' is-active' : ''}`}
              onClick={() => setEnabledChoice(true)}
            >
              开启
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={!enabledChoice}
              disabled={saving}
              className={`appearance-option${!enabledChoice ? ' is-active' : ''}`}
              onClick={() => setEnabledChoice(false)}
            >
              不开启
            </button>
          </div>
        </div>

        {enabledChoice && (
          <div className="notif-guide-time">
            <div className="notif-guide-time__head">
              <strong>通知打卡时间</strong>
              <span>09:00 新主题外，每天在此时间提醒你</span>
            </div>
            <div className="setting-reminder__presets">
              {CHECKIN_TIME_PRESETS.map((preset) => (
                <button
                  key={preset.value}
                  type="button"
                  disabled={saving}
                  className={`setting-time-chip${checkinTime === preset.value ? ' is-active' : ''}`}
                  onClick={() => setCheckinTime(preset.value)}
                >
                  {preset.label}
                </button>
              ))}
              <label className="setting-time-custom">
                <span>自定义</span>
                <input
                  type="time"
                  aria-label="自定义打卡提醒时间"
                  value={checkinTime}
                  disabled={saving}
                  onChange={(e) => {
                    if (e.target.value) setCheckinTime(e.target.value)
                  }}
                />
              </label>
            </div>
          </div>
        )}

        {enabledChoice && perm === 'denied' && (
          <div className="notif-guide-perm-box" role="status">
            <p>当前系统通知权限已关闭，需在手机系统设置中允许 EasySpeak 发送通知。</p>
            <button
              type="button"
              className="btn btn-outline notif-guide-perm-box__btn"
              onClick={() => void openSystemNotificationSettings()}
            >
              <ExternalLink size={14} aria-hidden />
              打开系统通知设置
            </button>
          </div>
        )}

        <div className="notif-guide-actions">
          <button
            type="button"
            className="btn btn-primary notif-guide-actions__primary"
            disabled={saving || (enabledChoice && legacyNative)}
            onClick={() => void handleSubmit()}
          >
            {enabledChoice && <Bell size={15} aria-hidden />}
            {saving
              ? '正在保存…'
              : enabledChoice
                ? '开启通知并保存'
                : '确认不开启'}
          </button>
          {enabledChoice && (
            <button
              type="button"
              className="notif-guide-actions__skip"
              disabled={saving}
              onClick={() => void handleSkip()}
            >
              暂不开启通知
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

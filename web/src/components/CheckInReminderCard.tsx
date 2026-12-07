import { useEffect, useState } from 'react'
import { ArrowRight, Bell, BellRing, Flame, X } from 'lucide-react'
import {
  buildEveningCopy,
  dismissPrePrompt,
  dismissTodayNudge,
  getCachedReminderPlan,
  getNotificationPermissionState,
  isLegacyNativeShell,
  isPrePromptDismissed,
  isTodayNudgeDismissed,
  requestNotificationPermission,
  saveReminderSettings,
  subscribeReminderPlan,
  type NotificationPermissionState,
} from '../lib/reminders'
import { minutesText } from '../lib/quota'
import { toast } from '../lib/toast'
import type { CheckInStatus, ReminderPlanResponse } from '../types/api'
import './CheckInReminderCard.css'

export function ReminderPrePromptCard({
  variant = 'post-checkin',
  previewTheme,
  compact = false,
}: {
  variant?: 'post-checkin' | 'before-release'
  previewTheme?: string | null
  compact?: boolean
}) {
  const [plan, setPlan] = useState<ReminderPlanResponse | null>(() => getCachedReminderPlan())
  const [dismissed, setDismissed] = useState(() => isPrePromptDismissed())
  const [perm, setPerm] = useState<NotificationPermissionState>('prompt')
  const [saving, setSaving] = useState(false)

  useEffect(() => subscribeReminderPlan(() => {
    setPlan(getCachedReminderPlan())
    setDismissed(isPrePromptDismissed())
  }), [])

  useEffect(() => {
    let active = true
    void getNotificationPermissionState().then((state) => {
      if (active) setPerm(state)
    })
    return () => { active = false }
  }, [])

  if (dismissed || plan?.settings.reminder_enabled) return null

  const legacyShell = isLegacyNativeShell()
  const themeLine = previewTheme
    ? `今日新主题：${previewTheme}`
    : '今日新主题已上线，3 分钟打卡领对话时长'

  const enable = async () => {
    if (saving || legacyShell) return
    setSaving(true)
    try {
      const nextPerm = perm === 'granted' ? 'granted' : await requestNotificationPermission()
      setPerm(nextPerm)
      if (nextPerm === 'denied') {
        toast('通知权限已被关闭，可在系统设置中开启后重试')
        return
      }
      await saveReminderSettings({
        reminder_enabled: true,
        reminder_time: '09:00',
        evening_nudge_enabled: true,
        evening_nudge_time: '20:30',
      })
      toast('已开启每天 09:00 打卡提醒')
    } catch {
      toast('提醒设置保存失败，请稍后重试')
    } finally {
      setSaving(false)
    }
  }

  return (
    <section
      className={`reminder-preprompt${compact ? ' is-compact' : ''}`}
      aria-label="开启每日打卡提醒"
    >
      <div className="reminder-preprompt__preview" aria-hidden>
        <img
          src="/icons/app-20261106-192.png"
          alt=""
          width={28}
          height={28}
          className="reminder-preprompt__app-icon"
        />
        <div className="reminder-preprompt__preview-copy">
          <div className="reminder-preprompt__preview-head">
            <strong>EasySpeak</strong>
            <span>09:00</span>
          </div>
          <p>{themeLine}</p>
        </div>
      </div>

      <div className="reminder-preprompt__body">
        <div className="reminder-preprompt__title">
          <BellRing size={16} aria-hidden />
          <strong>
            {variant === 'before-release'
              ? '每天 09:00 上新时喊你来学'
              : '保持连胜节奏，明天 09:00 提醒你'}
          </strong>
        </div>
        <p className="reminder-preprompt__desc">
          {legacyShell
            ? '更新到最新版 App 即可在锁屏收到 09:00 每日打卡提醒。'
            : '每日新内容解锁后第一时间通知，当天打卡后自动静音不打扰。'}
        </p>
        <div className="reminder-preprompt__actions">
          {!legacyShell && (
            <button
              type="button"
              className="btn btn-primary reminder-preprompt__cta"
              disabled={saving}
              onClick={() => void enable()}
            >
              <Bell size={15} aria-hidden />
              {saving ? '开启中…' : '开启 09:00 提醒'}
            </button>
          )}
          <button
            type="button"
            className="reminder-preprompt__dismiss"
            onClick={() => {
              dismissPrePrompt()
              setDismissed(true)
            }}
          >
            暂不需要
          </button>
        </div>
      </div>
    </section>
  )
}

function getBeijingHour(): number {
  return Number(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Shanghai',
      hour: '2-digit',
      hour12: false,
    }).format(new Date()),
  )
}

export function InAppStreakNudge({
  status,
  onStart,
}: {
  status: CheckInStatus
  onStart: () => void
}) {
  const [dismissed, setDismissed] = useState(() => isTodayNudgeDismissed(status.today))
  const [currentHour, setCurrentHour] = useState(() => getBeijingHour())

  useEffect(() => subscribeReminderPlan(() => {
    setDismissed(isTodayNudgeDismissed(status.today))
    setCurrentHour(getBeijingHour())
  }), [status.today])

  if (status.checked_in || dismissed) return null

  // Show after 18:00 for evening streak rescue, or from 09:00 on Web/PWA without native OS scheduling.
  if (currentHour < 9) return null

  const copy = currentHour >= 18
    ? buildEveningCopy(status.streak_day, status.reward_seconds, status.next_reward_seconds)
    : {
        title: `完成今日学习可领 +${minutesText(status.reward_seconds)} 分钟对话`,
        body: status.streak_day > 1
          ? `你已保持第 ${status.streak_day} 天打卡节奏，花 3 分钟继续吧。`
          : '每天 3 分钟掌握一个实用英语场景。',
      }

  return (
    <section className="streak-nudge" aria-label="今日打卡提醒">
      <span className="streak-nudge__icon" aria-hidden>
        <Flame size={19} />
      </span>
      <div className="streak-nudge__copy">
        <strong>{copy.title}</strong>
        <span>{copy.body}</span>
      </div>
      <div className="streak-nudge__actions">
        <button type="button" className="streak-nudge__go" onClick={onStart}>
          去打卡
          <ArrowRight size={13} aria-hidden />
        </button>
        <button
          type="button"
          className="streak-nudge__close"
          aria-label="今日不再提醒"
          onClick={() => {
            dismissTodayNudge(status.today)
            setDismissed(true)
          }}
        >
          <X size={15} aria-hidden />
        </button>
      </div>
    </section>
  )
}

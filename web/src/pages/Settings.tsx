import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  Bell, ChevronRight, Download, ExternalLink, History, LogOut, Mail, MessageSquarePlus, Smartphone, Trash2,
} from 'lucide-react'
import Navbar from '../components/Navbar'
import ReleaseNotesSheet from '../components/ReleaseNotesSheet'
import AppDownloadModal from '../components/AppDownloadModal'
import { Confirm } from '../components/Toast'
import UserFeedbackSheet from '../components/UserFeedbackSheet'
import { isWebAppDownloadVisible } from '../lib/appDownload'
import { toast } from '../lib/toast'
import { api, storage } from '../lib/api'
import { useApi } from '../hooks/useApi'
import { logout, onAuthProfileChange, saveDifficultyPreference, type AuthProfile } from '../lib/auth'
import { DIFFICULTY_OPTIONS, difficultyMeta, type DifficultyTier } from '../lib/difficulty'
import { useFeedbackUnread } from '../lib/feedbackNotifications'
import {
  checkForMobileUpdate,
  isNativeMobile,
  reopenMobileUpdateModal,
  subscribeMobileUpdate,
  type MobileUpdateState,
} from '../lib/mobileUpdater'
import { getThemePreference, setThemePreference, type ThemePreference } from '../lib/theme'
import {
  CHECKIN_TIME_PRESETS,
  DEFAULT_REMINDER_SETTINGS,
  getCachedReminderPlan,
  getNotificationPermissionState,
  isLegacyNativeShell,
  normalizeReminderSettings,
  openSystemNotificationSettings,
  requestNotificationPermission,
  saveReminderSettings,
  sendTestReminder,
  subscribeReminderPlan,
  syncReminderSchedule,
  type NotificationPermissionState,
} from '../lib/reminders'
import { LATEST_CHANGELOG } from '../lib/changelog'
import {
  DEFAULT_CONVERSATION_PREFERENCES,
  getConversationPreferences,
  updateConversationPreferences,
} from '../lib/conversationPreferences'
import type { AppReleaseNotesResponse, ConversationPreferences, CorrectionMode, ReminderSettings } from '../types/api'

const THEME_OPTIONS: Array<{ value: ThemePreference; label: string }> = [
  { value: 'system', label: '跟随系统' },
  { value: 'light', label: '浅色' },
  { value: 'dark', label: '深色' },
]

function maskPhone(phone: string) {
  return phone.length >= 7 ? `${phone.slice(0, 3)}****${phone.slice(-4)}` : phone
}

function maskEmail(email: string) {
  const idx = email.indexOf('@')
  if (idx <= 0) return email
  const local = email.slice(0, idx)
  const domain = email.slice(idx)
  const prefix = local.length > 2 ? local.slice(0, 2) : local.slice(0, 1)
  return `${prefix}***${domain}`
}

export default function Settings() {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const feedbackParam = searchParams.get('feedback')
  const initialFocusId = feedbackParam && /^\d+$/.test(feedbackParam) ? Number(feedbackParam) : null

  const [confirmLogout, setConfirmLogout] = useState(false)
  const [confirmClear, setConfirmClear] = useState(false)
  const [releaseNotesOpen, setReleaseNotesOpen] = useState(false)
  const [downloadOpen, setDownloadOpen] = useState(false)
  const [theme, setTheme] = useState<ThemePreference>(() => getThemePreference())
  const [profile, setProfile] = useState<AuthProfile | null>(null)
  const [savingTier, setSavingTier] = useState(false)
  const [convPrefs, setConvPrefs] = useState<ConversationPreferences>(DEFAULT_CONVERSATION_PREFERENCES)
  const [savingConvPrefs, setSavingConvPrefs] = useState(false)

  const [manualFeedbackOpen, setManualFeedbackOpen] = useState(false)
  const [dismissedQueryOpen, setDismissedQueryOpen] = useState(false)
  const [rewardMinutes, setRewardMinutes] = useState(10)
  const [mobileUpdate, setMobileUpdate] = useState<MobileUpdateState | null>(null)
  const [reminder, setReminder] = useState<ReminderSettings>(() => (
    normalizeReminderSettings(getCachedReminderPlan()?.settings ?? DEFAULT_REMINDER_SETTINGS)
  ))
  const [reminderPerm, setReminderPerm] = useState<NotificationPermissionState>('prompt')
  const [savingReminder, setSavingReminder] = useState(false)
  const [testingReminder, setTestingReminder] = useState(false)

  const { summary: unreadSummary } = useFeedbackUnread()
  const unreadCount = unreadSummary?.unread_count ?? 0
  const { data: releaseNotes, refresh: refreshReleaseNotes } = useApi(
    () => api.get<AppReleaseNotesResponse>('/app/release-notes'),
    [],
  )
  const publishedVersion = releaseNotes?.current_version?.trim() || null
  const displayedVersion = isNativeMobile()
    ? (mobileUpdate?.bundleVersion || mobileUpdate?.nativeVersion || publishedVersion || LATEST_CHANGELOG.version)
    : (publishedVersion || LATEST_CHANGELOG.version)

  useEffect(() => onAuthProfileChange(setProfile), [])
  useEffect(() => subscribeMobileUpdate(setMobileUpdate), [])
  useEffect(() => {
    let active = true
    const refreshPerm = () => {
      void getNotificationPermissionState().then((perm) => {
        if (active) setReminderPerm(perm)
      })
    }
    refreshPerm()
    void getConversationPreferences()
      .then((prefs) => {
        if (active) setConvPrefs(prefs)
      })
      .catch(() => {})
    void syncReminderSchedule().then((plan) => {
      if (active && plan?.settings) setReminder(normalizeReminderSettings(plan.settings))
    })
    const unsubscribePlan = subscribeReminderPlan(() => {
      const latest = getCachedReminderPlan()
      if (active && latest?.settings) setReminder(normalizeReminderSettings(latest.settings))
    })
    const onVisible = () => {
      if (document.visibilityState === 'visible') refreshPerm()
    }
    window.addEventListener('focus', refreshPerm)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      active = false
      unsubscribePlan()
      window.removeEventListener('focus', refreshPerm)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])

  const feedbackOpen = manualFeedbackOpen || (Boolean(feedbackParam) && !dismissedQueryOpen)

  const openFeedback = () => {
    setDismissedQueryOpen(false)
    setManualFeedbackOpen(true)
  }

  const closeFeedback = () => {
    setManualFeedbackOpen(false)
    setDismissedQueryOpen(true)
    if (feedbackParam) {
      const next = new URLSearchParams(searchParams)
      next.delete('feedback')
      setSearchParams(next, { replace: true })
    }
  }

  const changeDifficulty = async (tier: DifficultyTier) => {
    if (savingTier || profile?.difficultyPreference === tier) return
    setSavingTier(true)
    try {
      const res = await saveDifficultyPreference(tier)
      const meta = difficultyMeta(tier)
      toast(
        res.difficulty_effective_date
          ? `已设为${meta.label}（${meta.cefr}），将于 ${res.difficulty_effective_date} 09:00 起生效`
          : `已设为${meta.label}（${meta.cefr}）推送`,
      )
    } catch (err) {
      toast(err instanceof Error ? err.message : '难度保存失败，请重试')
    } finally {
      setSavingTier(false)
    }
  }

  const updateConvPref = async (patch: Partial<ConversationPreferences>) => {
    if (savingConvPrefs) return
    const previous = convPrefs
    const optimistic = { ...convPrefs, ...patch }
    setConvPrefs(optimistic)
    setSavingConvPrefs(true)
    try {
      const saved = await updateConversationPreferences(patch)
      setConvPrefs(saved)
      if (patch.correction_mode) {
        toast(saved.correction_mode === 'coach' ? '已切换为实时教练模式' : '已切换为沉浸畅聊模式')
      } else if (typeof patch.show_translation_toggle === 'boolean') {
        toast(saved.show_translation_toggle ? '已在对话页显示「AI 译文」开关' : '已在对话页隐藏「AI 译文」开关')
      }
    } catch (err) {
      setConvPrefs(previous)
      toast(err instanceof Error ? err.message : '对话偏好保存失败，请重试')
    } finally {
      setSavingConvPrefs(false)
    }
  }

  const clearCache = async () => {
    try {
      if (window.caches) {
        const keys = await caches.keys()
        await Promise.all(keys.map((k) => caches.delete(k)))
      }
      toast('缓存已清理')
    } catch {
      toast('清理失败，请重试')
    }
    setConfirmClear(false)
  }

  const phone = storage.getPhone()
  const storedEmail = storage.getEmail()
  const emailDisplay = profile?.email ?? (storedEmail ? maskEmail(storedEmail) : null)
  const isEmailAccount = profile?.accountType === 'email' || (!phone && Boolean(emailDisplay))
  const currentTier = profile?.difficultyPreference ?? 'intermediate'
  const showMobileUpdateRow = isNativeMobile()
  const showWebDownloadRow = !showMobileUpdateRow && isWebAppDownloadVisible()
  const legacyNative = isLegacyNativeShell()

  const applyReminderChange = async (next: ReminderSettings) => {
    if (savingReminder) return
    setSavingReminder(true)
    try {
      if (next.reminder_enabled && !legacyNative) {
        const perm = reminderPerm === 'granted' ? 'granted' : await requestNotificationPermission()
        setReminderPerm(perm)
        if (perm === 'denied') {
          toast('通知权限已被系统关闭，请在手机设置中允许通知')
          return
        }
      }
      const plan = await saveReminderSettings({ ...next, mark_guide_completed: true })
      const merged = normalizeReminderSettings(plan?.settings ?? next)
      setReminder(merged)
      toast(
        merged.reminder_enabled
          ? `已保存通知偏好${(merged.evening_nudge_enabled || merged.ai_practice_reminder_enabled) ? `，每日 ${merged.evening_nudge_time} 提醒打卡` : ''}`
          : '已关闭每日通知提醒',
      )
    } catch (err) {
      toast(err instanceof Error ? err.message : '提醒设置保存失败，请重试')
    } finally {
      setSavingReminder(false)
    }
  }

  const triggerTestReminder = async () => {
    if (testingReminder) return
    setTestingReminder(true)
    try {
      const outcome = await sendTestReminder()
      const nextPerm = await getNotificationPermissionState()
      setReminderPerm(nextPerm)
      if (outcome === 'pushed') {
        toast('已发送远程测试推送，请留意系统通知栏')
      } else if (outcome === 'scheduled') {
        toast('已安排测试通知，3 秒后将在系统通知栏弹出')
      } else if (outcome === 'shown') {
        toast('已发送浏览器测试通知')
      } else if (outcome === 'denied') {
        toast('通知权限未开启，请在系统设置中允许通知')
      } else if (outcome === 'failed') {
        toast('远程测试推送发送失败，请稍后重试')
      } else {
        toast('当前环境暂不支持原生系统通知，请使用最新版 App')
      }
    } catch {
      toast('测试通知发送失败，请检查系统通知权限')
    } finally {
      setTestingReminder(false)
    }
  }

  const handleMobileUpdateAction = async () => {
    if (mobileUpdate?.status === 'ota_ready' || mobileUpdate?.status === 'native_available') {
      reopenMobileUpdateModal()
      return
    }
    const next = await checkForMobileUpdate({ silent: false, throttled: false })
    if (next.status === 'up_to_date') {
      toast('当前已是最新版本')
    } else if (next.status === 'error' && next.error) {
      toast(next.error)
    }
  }

  return (
    <div className="page page-full">
      <Navbar title="设置" fallback="/profile" />

      <div className="setting-row">
        {isEmailAccount
          ? <Mail size={16} color="var(--color-text-secondary)" />
          : <Smartphone size={16} color="var(--color-text-secondary)" />}
        <span className="grow">账号</span>
        <span className="hint" style={{ fontSize: 13, fontWeight: 400 }}>
          {isEmailAccount ? emailDisplay : phone ? maskPhone(phone) : '未登录账号'}
        </span>
      </div>

      <div className="setting-row setting-row--stack">
        <div className="grow">
          <div>推送难度</div>
          <div className="setting-row__hint">
            {profile?.difficultyEffectiveDate
              ? `已预约切换，将于 ${profile.difficultyEffectiveDate} 09:00 起推送`
              : '修改后次日 09:00 起推送对应难度内容'}
          </div>
        </div>
        <div className="appearance-options" role="radiogroup" aria-label="推送难度">
          {DIFFICULTY_OPTIONS.map((opt) => (
            <button
              key={opt.tier}
              type="button"
              role="radio"
              aria-checked={currentTier === opt.tier}
              disabled={savingTier}
              className={`appearance-option${currentTier === opt.tier ? ' is-active' : ''}`}
              onClick={() => void changeDifficulty(opt.tier)}
            >
              {opt.shortLabel}
            </button>
          ))}
        </div>
      </div>

      <section className="setting-row setting-row--stack" aria-label="AI 对话体验">
        <div className="grow">
          <div>AI 对话纠错方式</div>
          <div className="setting-row__hint">
            {convPrefs.correction_mode === 'coach'
              ? '先自然回应内容，再顺带纠正 1 个关键表达问题'
              : '优先自然顺畅交流，对话过程中不主动打断纠错'}
          </div>
        </div>
        <div className="appearance-options" role="radiogroup" aria-label="AI 对话纠错方式">
          {([
            { value: 'immersive' as CorrectionMode, label: '沉浸畅聊' },
            { value: 'coach' as CorrectionMode, label: '实时教练' },
          ]).map((opt) => (
            <button
              key={opt.value}
              type="button"
              role="radio"
              aria-checked={convPrefs.correction_mode === opt.value}
              disabled={savingConvPrefs}
              className={`appearance-option${convPrefs.correction_mode === opt.value ? ' is-active' : ''}`}
              onClick={() => {
                if (convPrefs.correction_mode !== opt.value) {
                  void updateConvPref({ correction_mode: opt.value })
                }
              }}
            >
              {opt.label}
            </button>
          ))}
        </div>
        <div className="grow" style={{ marginTop: 10 }}>
          <div>对话页显示「AI 译文」开关</div>
          <div className="setting-row__hint">控制实时对话与历史详情右上角是否展示快捷译文开关</div>
        </div>
        <div className="appearance-options" role="radiogroup" aria-label="对话页显示 AI 译文开关">
          <button
            type="button"
            role="radio"
            aria-checked={convPrefs.show_translation_toggle}
            disabled={savingConvPrefs}
            className={`appearance-option${convPrefs.show_translation_toggle ? ' is-active' : ''}`}
            onClick={() => {
              if (!convPrefs.show_translation_toggle) void updateConvPref({ show_translation_toggle: true })
            }}
          >
            显示
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={!convPrefs.show_translation_toggle}
            disabled={savingConvPrefs}
            className={`appearance-option${!convPrefs.show_translation_toggle ? ' is-active' : ''}`}
            onClick={() => {
              if (convPrefs.show_translation_toggle) void updateConvPref({ show_translation_toggle: false })
            }}
          >
            隐藏
          </button>
        </div>
      </section>

      <div className="setting-row setting-row--stack">
        <span className="grow">外观</span>
        <div className="appearance-options" role="radiogroup" aria-label="外观">
          {THEME_OPTIONS.map(({ value, label }) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={theme === value}
              className={`appearance-option${theme === value ? ' is-active' : ''}`}
              onClick={() => {
                setTheme(value)
                setThemePreference(value)
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <section className="setting-row setting-row--stack setting-reminder" aria-label="打卡提醒">
        <div className="setting-reminder__top">
          <div className="setting-reminder__head">
            <Bell size={16} color="var(--color-text-secondary)" aria-hidden />
            <div className="grow">
              <div>打卡提醒</div>
              <div className="setting-row__hint">
                {legacyNative
                  ? '当前客户端版本暂不支持锁屏定时提醒，更新到最新版 App 即可开启'
                  : reminder.reminder_enabled
                    ? [
                        reminder.morning_reminder_enabled ? '09:00 固定推送当日主题' : null,
                        (reminder.evening_nudge_enabled || reminder.ai_practice_reminder_enabled)
                          ? `${reminder.evening_nudge_time} 个性化状态提醒`
                          : null,
                      ].filter(Boolean).join(' · ') || '已开启通知，可在下方勾选具体提醒项'
                    : '09:00 固定推送当日主题，并按你设定的时间推送打卡或 AI 实战提醒'}
              </div>
            </div>
          </div>
          <div className="appearance-options" role="radiogroup" aria-label="每日打卡提醒开关">
            <button
              type="button"
              role="radio"
              aria-checked={reminder.reminder_enabled}
              disabled={savingReminder || legacyNative}
              className={`appearance-option${reminder.reminder_enabled ? ' is-active' : ''}`}
              onClick={() => {
                if (!reminder.reminder_enabled) void applyReminderChange({ ...reminder, reminder_enabled: true })
              }}
            >
              开启
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={!reminder.reminder_enabled}
              disabled={savingReminder || legacyNative}
              className={`appearance-option${!reminder.reminder_enabled ? ' is-active' : ''}`}
              onClick={() => {
                if (reminder.reminder_enabled) void applyReminderChange({ ...reminder, reminder_enabled: false })
              }}
            >
              关闭
            </button>
          </div>
        </div>

        {!legacyNative && reminder.reminder_enabled && (
          <div className="setting-reminder__details">
            <div className="setting-reminder__nudge">
              <div className="grow">
                <div className="setting-reminder__label">09:00 每日新主题推送</div>
                <div className="setting-row__hint">每天 09:00 新内容解锁时固定推送当天主题，所有人内容一致。</div>
              </div>
              <button
                type="button"
                role="switch"
                aria-label="09:00 每日新主题推送"
                aria-checked={reminder.morning_reminder_enabled}
                disabled={savingReminder}
                className={`setting-time-chip${reminder.morning_reminder_enabled ? ' is-active' : ''}`}
                onClick={() => void applyReminderChange({
                  ...reminder,
                  morning_reminder_enabled: !reminder.morning_reminder_enabled,
                })}
              >
                {reminder.morning_reminder_enabled ? '已开启' : '已关闭'}
              </button>
            </div>

            <div className="setting-reminder__nudge">
              <div className="grow">
                <div className="setting-reminder__label">每日打卡状态提醒</div>
                <div className="setting-row__hint">按未打卡、连续打卡或多日未上线自动匹配不同提醒内容。</div>
              </div>
              <button
                type="button"
                role="switch"
                aria-label="每日打卡状态提醒"
                aria-checked={reminder.evening_nudge_enabled}
                disabled={savingReminder}
                className={`setting-time-chip${reminder.evening_nudge_enabled ? ' is-active' : ''}`}
                onClick={() => void applyReminderChange({
                  ...reminder,
                  evening_nudge_enabled: !reminder.evening_nudge_enabled,
                })}
              >
                {reminder.evening_nudge_enabled ? '已开启' : '已关闭'}
              </button>
            </div>

            <div className="setting-reminder__nudge">
              <div className="grow">
                <div className="setting-reminder__label">打卡后 AI 场景实战提醒</div>
                <div className="setting-row__hint">当天完成学习打卡后，提醒你去 AI 场景实战巩固今日新表达。</div>
              </div>
              <button
                type="button"
                role="switch"
                aria-label="打卡后 AI 场景实战提醒"
                aria-checked={reminder.ai_practice_reminder_enabled}
                disabled={savingReminder}
                className={`setting-time-chip${reminder.ai_practice_reminder_enabled ? ' is-active' : ''}`}
                onClick={() => void applyReminderChange({
                  ...reminder,
                  ai_practice_reminder_enabled: !reminder.ai_practice_reminder_enabled,
                })}
              >
                {reminder.ai_practice_reminder_enabled ? '已开启' : '已关闭'}
              </button>
            </div>

            {(reminder.evening_nudge_enabled || reminder.ai_practice_reminder_enabled) && (
              <div className="setting-reminder__row">
                <span className="setting-reminder__label">打卡提醒时间（{reminder.evening_nudge_time}）</span>
                <div className="setting-reminder__presets">
                  {CHECKIN_TIME_PRESETS.map((preset) => (
                    <button
                      key={preset.value}
                      type="button"
                      disabled={savingReminder}
                      className={`setting-time-chip${reminder.evening_nudge_time === preset.value ? ' is-active' : ''}`}
                      onClick={() => void applyReminderChange({ ...reminder, evening_nudge_time: preset.value })}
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
                      disabled={savingReminder}
                      onChange={(e) => {
                        if (e.target.value) {
                          void applyReminderChange({ ...reminder, evening_nudge_time: e.target.value })
                        }
                      }}
                    />
                  </label>
                </div>
              </div>
            )}

            {reminderPerm === 'denied' && (
              <div className="setting-reminder__warn" role="status">
                <span>系统通知权限未开启，请前往系统设置允许 EasySpeak 发送通知。</span>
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
                disabled={testingReminder}
                onClick={() => void triggerTestReminder()}
              >
                {testingReminder ? '发送中…' : '发送测试通知'}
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
      </section>

      <button type="button" className="setting-row" onClick={openFeedback}>
        <MessageSquarePlus size={16} color="var(--color-text-secondary)" />
        <span className="grow">意见反馈</span>
        {unreadCount > 0 ? (
          <span className="feedback-unread-pill">{unreadCount} 条新回复</span>
        ) : (
          <span className="hint" style={{ fontSize: 13, fontWeight: 400 }}>
            采纳送 {rewardMinutes} 分钟对话
          </span>
        )}
        <ChevronRight size={15} color="var(--color-text-hint)" />
      </button>

      <button type="button" className="setting-row" onClick={() => setConfirmClear(true)}>
        <Trash2 size={16} color="var(--color-text-secondary)" />
        <span className="grow">清理缓存</span>
      </button>

      <button type="button" className="setting-row" onClick={() => setConfirmLogout(true)}>
        <LogOut size={16} color="var(--color-error)" />
        <span className="grow" style={{ color: 'var(--color-error)' }}>退出登录</span>
      </button>

      <button
        type="button"
        className="setting-row"
        aria-haspopup="dialog"
        onClick={() => setReleaseNotesOpen(true)}
      >
        <History size={16} color="var(--color-text-secondary)" />
        <span className="grow">当前版本</span>
        <span className="changelog-current-version">v{displayedVersion}</span>
        <ChevronRight size={15} color="var(--color-text-hint)" />
      </button>

      {showMobileUpdateRow && (
        <button
          type="button"
          className="setting-row"
          disabled={mobileUpdate?.status === 'checking' || mobileUpdate?.status === 'downloading'}
          onClick={() => void handleMobileUpdateAction()}
        >
          <Download size={16} color="var(--color-text-secondary)" />
          <span className="grow">
            {mobileUpdate?.status === 'ota_ready' && mobileUpdate.targetVersion
              ? `重启应用以更新到 v${mobileUpdate.targetVersion}`
              : mobileUpdate?.status === 'native_available' && mobileUpdate.targetVersion
                ? `更新客户端 v${mobileUpdate.targetVersion}`
                : mobileUpdate?.status === 'downloading'
                  ? `下载更新中${mobileUpdate.downloadPercent !== null ? ` ${mobileUpdate.downloadPercent}%` : '...'}`
                  : '检查更新'}
          </span>
          <span className="hint" style={{ fontSize: 12.5, fontWeight: 400 }}>
            {mobileUpdate?.status === 'checking'
              ? '检查中…'
              : mobileUpdate?.bundleVersion
                ? `热更新 v${mobileUpdate.bundleVersion}`
                : mobileUpdate?.nativeVersion
                  ? `原生 v${mobileUpdate.nativeVersion} (${mobileUpdate.nativeBuild ?? ''})`
                  : ''}
          </span>
          <ChevronRight size={15} color="var(--color-text-hint)" />
        </button>
      )}

      {showWebDownloadRow && (
        <button
          type="button"
          className="setting-row"
          onClick={() => setDownloadOpen(true)}
        >
          <Download size={16} color="var(--color-text-secondary)" />
          <span className="grow">下载移动端 App</span>
          <span className="hint" style={{ fontSize: 12.5, fontWeight: 400 }}>
            Android / iOS
          </span>
          <ChevronRight size={15} color="var(--color-text-hint)" />
        </button>
      )}

      <div className="version-info" style={{ marginTop: 'auto' }}>
        <b>EasySpeak</b>
        <br />
        Made for English Learners
      </div>

      {feedbackOpen && (
        <UserFeedbackSheet
          initialFocusId={initialFocusId}
          onClose={closeFeedback}
          onRewardMinutesChange={setRewardMinutes}
        />
      )}

      {confirmLogout && (
        <Confirm
          title="退出登录？"
          desc="退出后需重新用手机号或邮箱验证码登录"
          confirmText="退出"
          onConfirm={() => {
            setConfirmLogout(false)
            logout()
            navigate('/', { replace: true })
          }}
          onCancel={() => setConfirmLogout(false)}
        />
      )}

      {confirmClear && (
        <Confirm
          title="清理缓存？"
          desc="将清空静态资源缓存，不影响学习进度和账号登录态"
          confirmText="清理"
          onConfirm={() => void clearCache()}
          onCancel={() => setConfirmClear(false)}
        />
      )}
      {releaseNotesOpen && (
        <ReleaseNotesSheet onClose={() => {
          setReleaseNotesOpen(false)
          refreshReleaseNotes()
        }} />
      )}
      {downloadOpen && <AppDownloadModal onClose={() => setDownloadOpen(false)} />}
    </div>
  )
}

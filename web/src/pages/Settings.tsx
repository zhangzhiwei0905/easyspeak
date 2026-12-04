import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  ChevronRight, Download, History, LogOut, Mail, MessageSquarePlus, Smartphone, Trash2,
} from 'lucide-react'
import Navbar from '../components/Navbar'
import ReleaseNotesSheet from '../components/ReleaseNotesSheet'
import { Confirm } from '../components/Toast'
import UserFeedbackSheet from '../components/UserFeedbackSheet'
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
import { LATEST_CHANGELOG } from '../lib/changelog'
import type { AppReleaseNotesResponse } from '../types/api'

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
  const [theme, setTheme] = useState<ThemePreference>(() => getThemePreference())
  const [profile, setProfile] = useState<AuthProfile | null>(null)
  const [savingTier, setSavingTier] = useState(false)

  const [manualFeedbackOpen, setManualFeedbackOpen] = useState(false)
  const [dismissedQueryOpen, setDismissedQueryOpen] = useState(false)
  const [rewardMinutes, setRewardMinutes] = useState(10)
  const [mobileUpdate, setMobileUpdate] = useState<MobileUpdateState | null>(null)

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
    </div>
  )
}

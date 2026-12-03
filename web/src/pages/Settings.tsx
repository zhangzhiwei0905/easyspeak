import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  ChevronRight, Download, History, Loader2, LogOut, Mail, MessageSquarePlus, Smartphone, Trash2, X,
} from 'lucide-react'
import Navbar from '../components/Navbar'
import { Confirm } from '../components/Toast'
import { toast } from '../lib/toast'
import { api, storage } from '../lib/api'
import { logout, onAuthProfileChange, saveDifficultyPreference, type AuthProfile } from '../lib/auth'
import { DIFFICULTY_OPTIONS, difficultyMeta, type DifficultyTier } from '../lib/difficulty'
import {
  applyReadyOtaUpdate,
  checkForMobileUpdate,
  isNativeMobile,
  startNativeUpdate,
  subscribeMobileUpdate,
  type MobileUpdateState,
} from '../lib/mobileUpdater'
import { getThemePreference, setThemePreference, type ThemePreference } from '../lib/theme'
import { LATEST_CHANGELOG } from '../lib/changelog'
import { formatDateTime } from '../lib/format'
import { minutesText } from '../lib/quota'
import type { FeedbackStatus, UserFeedbackItem, UserFeedbackListResponse } from '../types/api'

const THEME_OPTIONS: Array<{ value: ThemePreference; label: string }> = [
  { value: 'system', label: '跟随系统' },
  { value: 'light', label: '浅色' },
  { value: 'dark', label: '深色' },
]

const FEEDBACK_STATUS_LABELS: Record<FeedbackStatus, string> = {
  pending: '待处理',
  accepted: '已采纳',
  rejected: '未采纳',
}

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
  const [confirmLogout, setConfirmLogout] = useState(false)
  const [confirmClear, setConfirmClear] = useState(false)
  const [theme, setTheme] = useState<ThemePreference>(() => getThemePreference())
  const [profile, setProfile] = useState<AuthProfile | null>(null)
  const [savingTier, setSavingTier] = useState(false)

  const [feedbackOpen, setFeedbackOpen] = useState(false)
  const [feedbackText, setFeedbackText] = useState('')
  const [submittingFeedback, setSubmittingFeedback] = useState(false)
  const [loadingFeedback, setLoadingFeedback] = useState(false)
  const [feedbackList, setFeedbackList] = useState<UserFeedbackItem[]>([])
  const [rewardMinutes, setRewardMinutes] = useState(10)
  const [mobileUpdate, setMobileUpdate] = useState<MobileUpdateState | null>(null)

  const loadMyFeedback = async () => {
    setLoadingFeedback(true)
    try {
      const res = await api.get<UserFeedbackListResponse>('/feedback/mine')
      setFeedbackList(res.items)
      if (res.reward_minutes > 0) setRewardMinutes(res.reward_minutes)
    } catch {
      // 加载记录失败不阻塞表单提交
    } finally {
      setLoadingFeedback(false)
    }
  }

  useEffect(() => onAuthProfileChange(setProfile), [])
  useEffect(() => subscribeMobileUpdate(setMobileUpdate), [])

  useEffect(() => {
    if (feedbackOpen) void loadMyFeedback()
  }, [feedbackOpen])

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

  const submitFeedback = async () => {
    const trimmed = feedbackText.trim()
    if (trimmed.length < 5) {
      toast('请至少输入 5 个字的反馈内容')
      return
    }
    if (trimmed.length > 1000) {
      toast('反馈内容不能超过 1000 字')
      return
    }
    setSubmittingFeedback(true)
    try {
      const created = await api.post<UserFeedbackItem>('/feedback', { content: trimmed })
      setFeedbackText('')
      setFeedbackList((prev) => [created, ...prev])
      toast('反馈已提交，感谢你的建议')
    } catch (err) {
      toast(err instanceof Error ? err.message : '提交失败，请重试')
    } finally {
      setSubmittingFeedback(false)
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
    if (mobileUpdate?.status === 'ota_ready') {
      await applyReadyOtaUpdate()
      return
    }
    if (mobileUpdate?.status === 'native_available') {
      await startNativeUpdate()
      return
    }
    const next = await checkForMobileUpdate({ silent: false, throttled: false })
    if (next.status === 'up_to_date') {
      toast('当前已是最新版本')
    } else if (next.status === 'ota_ready' && next.targetVersion) {
      toast(`新版本 v${next.targetVersion} 已下载，再点一次即可生效`)
    } else if (next.status === 'native_available' && next.targetVersion) {
      toast(`发现新版客户端 v${next.targetVersion}`)
    } else if (next.status === 'error' && next.error) {
      toast(next.error)
    }
  }

  return (
    <div className="page page-full">
      <Navbar title="设置" />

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

      <button type="button" className="setting-row" onClick={() => setFeedbackOpen(true)}>
        <MessageSquarePlus size={16} color="var(--color-text-secondary)" />
        <span className="grow">意见反馈</span>
        <span className="hint" style={{ fontSize: 13, fontWeight: 400 }}>
          采纳送 {rewardMinutes} 分钟对话
        </span>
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

      <div className="setting-row">
        <History size={16} color="var(--color-text-secondary)" />
        <span className="grow">当前版本</span>
        <span className="changelog-current-version">v{LATEST_CHANGELOG.version}</span>
      </div>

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
        <div
          className="sheet-mask"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) setFeedbackOpen(false)
          }}
        >
          <div className="sheet feedback-sheet" role="dialog" aria-modal="true" aria-label="意见反馈">
            <div className="feedback-sheet__head">
              <div>
                <h2>意见反馈</h2>
                <p>欢迎提出使用问题或功能建议，采纳后将赠送 {rewardMinutes} 分钟 AI 对话时长。</p>
              </div>
              <button
                type="button"
                className="icon-button"
                aria-label="关闭"
                onClick={() => setFeedbackOpen(false)}
              >
                <X size={16} />
              </button>
            </div>

            <div className="feedback-sheet__form">
              <textarea
                className="feedback-sheet__textarea"
                rows={4}
                maxLength={1000}
                placeholder="请描述你遇到的问题或改进建议（至少 5 个字）..."
                value={feedbackText}
                onChange={(e) => setFeedbackText(e.target.value)}
              />
              <div className="feedback-sheet__actions">
                <span className="feedback-sheet__count">{feedbackText.trim().length}/1000</span>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={submittingFeedback || feedbackText.trim().length < 5}
                  onClick={() => void submitFeedback()}
                >
                  {submittingFeedback ? <Loader2 size={14} className="spin" /> : '提交反馈'}
                </button>
              </div>
            </div>

            <div className="feedback-sheet__history">
              <div className="feedback-sheet__history-title">我的反馈记录</div>
              {loadingFeedback && feedbackList.length === 0 && (
                <p className="feedback-sheet__empty">加载中...</p>
              )}
              {!loadingFeedback && feedbackList.length === 0 && (
                <p className="feedback-sheet__empty">还没有提交过反馈</p>
              )}
              {feedbackList.length > 0 && (
                <ul className="feedback-sheet__list">
                  {feedbackList.map((item) => (
                    <li key={item.id} className="feedback-sheet__item">
                      <div className="feedback-sheet__item-head">
                        <span className={`feedback-status is-${item.status}`}>
                          {FEEDBACK_STATUS_LABELS[item.status]}
                          {item.status === 'accepted' && item.reward_seconds > 0
                            ? ` · +${minutesText(item.reward_seconds)} 分钟`
                            : ''}
                        </span>
                        <span className="feedback-sheet__time">{formatDateTime(item.created_at)}</span>
                      </div>
                      <p className="feedback-sheet__content">{item.content}</p>
                      {item.admin_note && (
                        <p className="feedback-sheet__reply">回复：{item.admin_note}</p>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}

      {confirmLogout && (
        <Confirm
          title="退出登录？"
          desc="退出后需重新用手机号或邮箱验证码登录"
          confirmText="退出"
          onConfirm={() => {
            setConfirmLogout(false)
            logout()
            navigate('/')
          }}
          onCancel={() => setConfirmLogout(false)}
        />
      )}
      {confirmClear && (
        <Confirm
          title="清理缓存？"
          desc="将清除离线内容缓存，下次打开重新加载"
          confirmText="清理"
          onConfirm={clearCache}
          onCancel={() => setConfirmClear(false)}
        />
      )}
    </div>
  )
}

import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  ChevronRight, History, Loader2, LogOut, Mail, MessageSquarePlus, Smartphone, Trash2, Volume2, X,
} from 'lucide-react'
import Navbar from '../components/Navbar'
import { Confirm } from '../components/Toast'
import { toast } from '../lib/toast'
import { api, storage } from '../lib/api'
import { logout, onAuthProfileChange, saveDifficultyPreference, type AuthProfile } from '../lib/auth'
import {
  getAudioSettings, subscribeAudioSettings, updateAudioSettings, type AudioSettings,
} from '../lib/audioSettings'
import { previewSfxVolume } from '../lib/audio'
import { DIFFICULTY_OPTIONS, difficultyMeta, type DifficultyTier } from '../lib/difficulty'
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
  const [audio, setAudio] = useState<AudioSettings>(() => getAudioSettings())
  const [profile, setProfile] = useState<AuthProfile | null>(null)
  const [savingTier, setSavingTier] = useState(false)

  const [feedbackOpen, setFeedbackOpen] = useState(false)
  const [feedbackText, setFeedbackText] = useState('')
  const [submittingFeedback, setSubmittingFeedback] = useState(false)
  const [loadingFeedback, setLoadingFeedback] = useState(false)
  const [feedbackList, setFeedbackList] = useState<UserFeedbackItem[]>([])
  const [rewardMinutes, setRewardMinutes] = useState(10)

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

  useEffect(() => subscribeAudioSettings(setAudio), [])
  useEffect(() => onAuthProfileChange(setProfile), [])

  useEffect(() => {
    if (feedbackOpen) void loadMyFeedback()
  }, [feedbackOpen])

  const changeDifficulty = async (tier: DifficultyTier) => {
    if (savingTier || profile?.difficultyPreference === tier) return
    setSavingTier(true)
    try {
      await saveDifficultyPreference(tier)
      const meta = difficultyMeta(tier)
      toast(`已切换为${meta.label}（${meta.cefr}）推送`)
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
  const sfxPercent = Math.round(audio.sfxVolume * 100)
  const masterPercent = Math.round(audio.masterVolume * 100)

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
          <div className="setting-audio__hint">每日 09:00 按所选水平推送对应表达</div>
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

      <div className="setting-row setting-row--stack setting-audio">
        <div className="setting-audio__head">
          <Volume2 size={16} color="var(--color-text-secondary)" />
          <span className="grow">声音设置</span>
        </div>

        <div className="setting-audio__row">
          <div className="grow">
            <div>答对 / 答错音效</div>
          </div>
          <button
            type="button"
            role="switch"
            aria-label="答对答错音效"
            aria-checked={audio.sfxEnabled}
            className={`setting-switch${audio.sfxEnabled ? ' is-on' : ''}`}
            onClick={() => updateAudioSettings({ sfxEnabled: !audio.sfxEnabled })}
          >
            <span className="setting-switch__knob" />
          </button>
        </div>

        <div className={`setting-audio__row setting-audio__row--col${!audio.sfxEnabled ? ' is-disabled' : ''}`}>
          <div className="setting-audio__label-row">
            <span>音效音量</span>
            <span className="mono">{sfxPercent}%</span>
            <button
              type="button"
              className="btn btn-outline btn-sm setting-audio__preview"
              disabled={!audio.sfxEnabled || sfxPercent === 0 || masterPercent === 0}
              onClick={() => previewSfxVolume()}
            >
              试听
            </button>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            step={1}
            aria-label="音效音量"
            className="setting-audio__slider"
            disabled={!audio.sfxEnabled}
            value={sfxPercent}
            onChange={(e) => updateAudioSettings({ sfxVolume: Number(e.target.value) / 100 })}
          />
        </div>

        <div className="setting-audio__row setting-audio__row--col">
          <div className="setting-audio__label-row">
            <span>整体音量</span>
            <span className="mono">{masterPercent}%</span>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            step={1}
            aria-label="整体音量"
            className="setting-audio__slider"
            value={masterPercent}
            onChange={(e) => updateAudioSettings({ masterVolume: Number(e.target.value) / 100 })}
          />
        </div>

        <div className="setting-audio__row">
          <div className="grow">
            <div>跟随手机静音键</div>
            <div className="setting-audio__hint">手机静音时，音效和发音均保持静音</div>
          </div>
          <button
            type="button"
            role="switch"
            aria-label="跟随手机静音键"
            aria-checked={audio.followSystemMute}
            className={`setting-switch${audio.followSystemMute ? ' is-on' : ''}`}
            onClick={() => updateAudioSettings({ followSystemMute: !audio.followSystemMute })}
          >
            <span className="setting-switch__knob" />
          </button>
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

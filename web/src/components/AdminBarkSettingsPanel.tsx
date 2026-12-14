import { useState } from 'react'
import { Bell, Check, Loader2, RefreshCw, Send, Trash2 } from 'lucide-react'
import { adminApi } from '../lib/adminApi'
import { useAdminApi } from '../hooks/useAdminApi'
import { ErrorState, LoadingDots } from './States'
import type {
  AdminBarkConfig,
  AdminBarkConfigUpdate,
  AdminBarkTestResult,
} from '../types/admin'

const SOURCE_LABELS: Record<AdminBarkConfig['source'], string> = {
  database: '后台已保存',
  env: '环境变量',
  default: '未配置',
}

export default function AdminBarkSettingsPanel() {
  const { data: config, loading, error, refresh } = useAdminApi<AdminBarkConfig>(
    () => adminApi.get<AdminBarkConfig>('/admin/bark/config'),
    [],
  )
  const [enabledDraft, setEnabledDraft] = useState<boolean | null>(null)
  const [urlDraft, setUrlDraft] = useState<string | null>(null)
  const [clearUrlRequested, setClearUrlRequested] = useState(false)
  const [notifyRegisterDraft, setNotifyRegisterDraft] = useState<boolean | null>(null)
  const [notifyCheckinDraft, setNotifyCheckinDraft] = useState<boolean | null>(null)
  const [groupDraft, setGroupDraft] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [feedback, setFeedback] = useState('')
  const [feedbackKind, setFeedbackKind] = useState<'ok' | 'err'>('ok')

  if (loading && !config) return <LoadingDots />
  if (error || !config) return <ErrorState message={error || 'Bark 通知配置不可用'} onRetry={refresh} />

  const effectiveEnabled = enabledDraft ?? config.enabled
  const effectiveRegister = notifyRegisterDraft ?? config.notify_register
  const effectiveCheckin = notifyCheckinDraft ?? config.notify_checkin
  const effectiveGroup = groupDraft ?? config.group
  const trimmedUrl = (urlDraft ?? '').trim()
  const hasUrlChange = clearUrlRequested || trimmedUrl.length > 0
  const dirty = hasUrlChange
    || effectiveEnabled !== config.enabled
    || effectiveRegister !== config.notify_register
    || effectiveCheckin !== config.notify_checkin
    || effectiveGroup.trim() !== config.group
  const canTest = !testing && !saving && (trimmedUrl.length > 0 || (config.url_set && !clearUrlRequested))

  const resetDrafts = () => {
    setEnabledDraft(null)
    setUrlDraft(null)
    setClearUrlRequested(false)
    setNotifyRegisterDraft(null)
    setNotifyCheckinDraft(null)
    setGroupDraft(null)
  }

  const save = async () => {
    if (saving || !dirty) return
    setSaving(true)
    setFeedback('')
    try {
      const payload: AdminBarkConfigUpdate = {
        enabled: effectiveEnabled,
        notify_register: effectiveRegister,
        notify_checkin: effectiveCheckin,
        group: effectiveGroup.trim(),
      }
      if (trimmedUrl) payload.url = trimmedUrl
      else if (clearUrlRequested) payload.url = ''

      await adminApi.put<AdminBarkConfig>('/admin/bark/config', payload)
      resetDrafts()
      setFeedbackKind('ok')
      setFeedback('已保存 Bark 通知配置')
      refresh()
    } catch (err) {
      setFeedbackKind('err')
      setFeedback(err instanceof Error ? err.message : '保存 Bark 配置失败')
    } finally {
      setSaving(false)
    }
  }

  const sendTest = async () => {
    if (!canTest) return
    setTesting(true)
    setFeedback('')
    try {
      const res = await adminApi.post<AdminBarkTestResult>('/admin/bark/test', {
        url: trimmedUrl || undefined,
        group: effectiveGroup.trim() || undefined,
      })
      if (res.ok) {
        setFeedbackKind('ok')
        setFeedback(`测试推送已发送（${res.latency_ms}ms），请检查设备通知`)
      } else {
        setFeedbackKind('err')
        setFeedback(res.message || '测试推送失败')
      }
    } catch (err) {
      setFeedbackKind('err')
      setFeedback(err instanceof Error ? err.message : '测试推送失败')
    } finally {
      setTesting(false)
    }
  }

  return (
    <section className="admin-panel admin-bark" aria-label="Bark 通知配置">
      <div className="admin-panel__head">
        <div>
          <h2 className="admin-panel__title">Bark 通知</h2>
          <p className="admin-panel__sub">
            新用户注册或完成每日打卡时，通过 Bark 实时推送到你的设备
          </p>
        </div>
        <button
          type="button"
          className="icon-button"
          aria-label="刷新 Bark 配置"
          title="刷新"
          onClick={refresh}
        >
          <RefreshCw size={16} />
        </button>
      </div>

      <div className="admin-voice__current">
        <Bell size={15} aria-hidden />
        <span>当前状态：<strong>{config.enabled ? '已启用' : '未启用'}</strong></span>
        <span className={`admin-pill ${config.enabled ? 'is-published' : 'is-neutral'}`}>
          {SOURCE_LABELS[config.source]}
        </span>
        {config.url_set && config.url_preview && (
          <span className="admin-bark__preview">{config.url_preview}</span>
        )}
      </div>

      <div className="admin-bark__form">
        <div className="admin-bark__switch-row">
          <div>
            <strong>启用 Bark 通知</strong>
            <p className="hint" style={{ margin: '2px 0 0', fontSize: 12 }}>
              开启后，下方已勾选的事件会在事务提交后异步推送到 Bark 设备
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={effectiveEnabled}
            aria-label="启用 Bark 通知"
            disabled={saving}
            className={`admin-ios-switch${effectiveEnabled ? ' is-on' : ''}`}
            onClick={() => {
              setEnabledDraft(!effectiveEnabled)
              setFeedback('')
            }}
          >
            <span className="admin-ios-switch__thumb" />
          </button>
        </div>

        <label className="admin-bark__field">
          <span className="admin-bark__label">Bark 推送地址</span>
          <div className="admin-bark__url-row">
            <input
              type="url"
              className="admin-input"
              aria-label="Bark 推送地址"
              placeholder={
                config.url_set && !clearUrlRequested
                  ? `已保存：${config.url_preview}，留空保持不变`
                  : 'https://api.day.app/你的DeviceKey'
              }
              value={urlDraft ?? ''}
              onChange={(e) => {
                const next = e.target.value
                setUrlDraft(next)
                setClearUrlRequested(false)
                setFeedback('')
                if (!config.url_set && next.trim() && enabledDraft === null) {
                  setEnabledDraft(true)
                }
              }}
            />
            {config.url_set && config.source === 'database' && !clearUrlRequested && (
              <button
                type="button"
                className="btn btn-outline admin-bark__clear-btn"
                disabled={saving}
                onClick={() => {
                  setClearUrlRequested(true)
                  setUrlDraft('')
                  setEnabledDraft(false)
                  setFeedback('')
                }}
              >
                <Trash2 size={14} aria-hidden />
                清除已存地址
              </button>
            )}
          </div>
          <span className="hint" style={{ fontSize: 12 }}>
            {clearUrlRequested
              ? '将在点击「保存配置」后清除后台已存地址（若服务器 .env 配置了 BARK_URL 则回退到环境变量）。'
              : '支持官方 api.day.app 或自建 Bark 服务（末尾若误带「这里改成你自己的推送内容」会自动清理）。'}
          </span>
        </label>

        <label className="admin-bark__field">
          <span className="admin-bark__label">Bark 通知分组</span>
          <input
            type="text"
            className="admin-input"
            aria-label="Bark 通知分组"
            placeholder="EasySpeak"
            maxLength={64}
            value={effectiveGroup}
            onChange={(e) => {
              setGroupDraft(e.target.value)
              setFeedback('')
            }}
          />
        </label>
      </div>

      <div className="admin-bark__events">
        <div className="admin-bark__event-card">
          <div>
            <strong>新用户注册通知</strong>
            <p className="hint" style={{ margin: '4px 0 0', fontSize: 12.5, lineHeight: 1.5 }}>
              手机号 / 邮箱 / 微信 / 访问码新用户建号时推送脱敏账号、终端与累计人数（默认忽略审核测试号）。
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={effectiveRegister}
            aria-label="新用户注册通知"
            disabled={saving}
            className={`admin-ios-switch admin-ios-switch--sm${effectiveRegister ? ' is-on' : ''}`}
            onClick={() => {
              setNotifyRegisterDraft(!effectiveRegister)
              setFeedback('')
            }}
          >
            <span className="admin-ios-switch__thumb" />
          </button>
        </div>

        <div className="admin-bark__event-card">
          <div>
            <strong>每日打卡完成通知</strong>
            <p className="hint" style={{ margin: '4px 0 0', fontSize: 12.5, lineHeight: 1.5 }}>
              用户完成当日学习打卡时推送脱敏账号、学习主题、连续天数与奖励分钟（同日去重，默认忽略审核测试号）。
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={effectiveCheckin}
            aria-label="每日打卡完成通知"
            disabled={saving}
            className={`admin-ios-switch admin-ios-switch--sm${effectiveCheckin ? ' is-on' : ''}`}
            onClick={() => {
              setNotifyCheckinDraft(!effectiveCheckin)
              setFeedback('')
            }}
          >
            <span className="admin-ios-switch__thumb" />
          </button>
        </div>
      </div>

      <div className="admin-voice__footer">
        <button
          type="button"
          className="btn btn-primary"
          disabled={saving || !dirty}
          onClick={() => void save()}
        >
          {saving ? <Loader2 size={15} className="spin" /> : <Check size={15} />}
          {saving ? '保存中…' : '保存配置'}
        </button>
        <button
          type="button"
          className="btn btn-outline"
          disabled={!canTest}
          onClick={() => void sendTest()}
        >
          {testing ? <Loader2 size={15} className="spin" /> : <Send size={15} />}
          {testing ? '发送中…' : '发送测试通知'}
        </button>
        <span className="hint" style={{ fontSize: 12 }}>
          测试推送可直接使用输入框中的新地址，无需先保存。
        </span>
      </div>

      {feedback && (
        <div className={`admin-test-result ${feedbackKind === 'ok' ? 'is-ok' : 'is-bad'}`} role="status">
          {feedback}
        </div>
      )}
    </section>
  )
}

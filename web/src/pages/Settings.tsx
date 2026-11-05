import { useNavigate } from 'react-router-dom'
import { History, LogOut, Smartphone, Trash2 } from 'lucide-react'
import Navbar from '../components/Navbar'
import { Confirm } from '../components/Toast'
import { toast } from '../lib/toast'
import { useState } from 'react'
import { useEffect } from 'react'
import { API_BASE, storage } from '../lib/api'
import { logout } from '../lib/auth'
import { getThemePreference, setThemePreference, type ThemePreference } from '../lib/theme'
import { APP_CHANGELOG } from '../lib/changelog'

const THEME_OPTIONS: Array<{ value: ThemePreference; label: string }> = [
  { value: 'system', label: '跟随系统' },
  { value: 'light', label: '浅色' },
  { value: 'dark', label: '深色' },
]

function maskPhone(phone: string) {
  return phone.length >= 7 ? `${phone.slice(0, 3)}****${phone.slice(-4)}` : phone
}

export default function Settings() {
  const navigate = useNavigate()
  const [confirmLogout, setConfirmLogout] = useState(false)
  const [confirmClear, setConfirmClear] = useState(false)
  const [theme, setTheme] = useState<ThemePreference>(() => getThemePreference())
  const [backendVersion, setBackendVersion] = useState<string | null>(null)

  // 公开端点，明拉 fetch 避免触发 401 拦截器；失败只隐藏后端版本，不影响页面
  useEffect(() => {
    let cancelled = false
    fetch(`${API_BASE}/health`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { version?: string } | null) => {
        if (!cancelled && data?.version) setBackendVersion(data.version)
      })
      .catch(() => { /* 后端不可达时页脚不显示后端版本 */ })
    return () => { cancelled = true }
  }, [])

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

  return (
    <div className="page page-full">
      <Navbar title="设置" />

      <div className="setting-row">
        <Smartphone size={16} color="var(--color-text-secondary)" />
        <span className="grow">账号</span>
        <span className="hint" style={{ fontSize: 13, fontWeight: 400 }}>
          {phone ? maskPhone(phone) : '未登录手机号'}
        </span>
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

      <button className="setting-row" onClick={() => setConfirmClear(true)}>
        <Trash2 size={16} color="var(--color-text-secondary)" />
        <span className="grow">清理缓存</span>
      </button>

      <button className="setting-row" onClick={() => setConfirmLogout(true)}>
        <LogOut size={16} color="var(--color-error)" />
        <span className="grow" style={{ color: 'var(--color-error)' }}>退出登录</span>
      </button>

      <div className="setting-row setting-row--stack changelog-row">
        <div className="row" style={{ gap: 8 }}>
          <History size={16} color="var(--color-text-secondary)" />
          <span className="grow">更新日志</span>
        </div>
        <div className="changelog-list">
          {APP_CHANGELOG.map((entry) => (
            <div className="changelog-item" key={entry.version}>
              <div className="changelog-item__head">
                <span className="changelog-item__ver">v{entry.version}</span>
                <span className="changelog-item__date">{entry.date}</span>
              </div>
              <div className="changelog-item__summary">{entry.summary}</div>
            </div>
          ))}
        </div>
      </div>

      <div className="version-info" style={{ marginTop: 'auto' }}>
        <b>EasySpeak</b> · Web · 构建 {__APP_BUILD__}
        {backendVersion && <> · 后端 v{backendVersion}</>}
        <br />
        Made for English Learners
      </div>

      {confirmLogout && (
        <Confirm
          title="退出登录？"
          desc="退出后需重新用手机号验证码登录"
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

import { useNavigate } from 'react-router-dom'
import { ChevronRight, LogOut, Trash2 } from 'lucide-react'
import Navbar from '../components/Navbar'
import { Confirm, toast } from '../components/Toast'
import { useState } from 'react'
import { storage } from '../lib/api'
import { logout } from '../lib/auth'

export default function Settings() {
  const navigate = useNavigate()
  const [confirmLogout, setConfirmLogout] = useState(false)
  const [confirmClear, setConfirmClear] = useState(false)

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

  const code = storage.getAccessCode()

  return (
    <div className="page page-full">
      <Navbar title="设置" />

      <button className="setting-row" onClick={() => navigate('/profile')}>
        <span className="grow">账号</span>
        <span className="hint" style={{ fontSize: 12, fontWeight: 400 }}>
          {code ? `访问码 ${code.slice(0, 2)}${'•'.repeat(Math.max(0, code.length - 2))}` : '未设置'}
        </span>
        <ChevronRight size={17} className="hint" />
      </button>

      <button className="setting-row" onClick={() => setConfirmClear(true)}>
        <Trash2 size={16} color="var(--color-text-secondary)" />
        <span className="grow">清理缓存</span>
      </button>

      <div className="hint" style={{ fontSize: 11.5, lineHeight: 1.6, padding: '0 4px' }}>
        外观跟随系统深浅色；添加到主屏幕后可全屏使用（Safari 分享 → 添加到主屏幕）。
      </div>

      <button className="setting-row" onClick={() => setConfirmLogout(true)}>
        <LogOut size={16} color="var(--color-error)" />
        <span className="grow" style={{ color: 'var(--color-error)' }}>退出登录</span>
      </button>

      <div className="version-info" style={{ marginTop: 'auto' }}>
        <b>EasySpeak Web</b> v1.0.0 · Natural Organic
        <br />
        Made for English Learners
      </div>

      {confirmLogout && (
        <Confirm
          title="退出登录？"
          desc="需要重新输入访问码进入"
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

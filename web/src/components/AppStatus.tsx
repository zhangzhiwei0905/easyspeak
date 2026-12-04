import { useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { useRegisterSW } from 'virtual:pwa-register/react'
import { Download, WifiOff, X } from 'lucide-react'
import MobileUpdateModal from './MobileUpdateModal'
import {
  applyReadyOtaUpdate,
  dismissMobileUpdate,
  isNativeMobile,
  startNativeUpdate,
  subscribeMobileUpdate,
  type MobileUpdateState,
} from '../lib/mobileUpdater'
import { reportBrowserException } from '../lib/userExceptionReporter'

export default function AppStatus() {
  const { pathname } = useLocation()
  const [online, setOnline] = useState(navigator.onLine)
  const [error, setError] = useState(false)
  const [updating, setUpdating] = useState(false)
  const [applyingOta, setApplyingOta] = useState(false)
  const [mobileUpdate, setMobileUpdate] = useState<MobileUpdateState | null>(null)
  const { needRefresh: [needsUpdate, setNeedsUpdate], updateServiceWorker } = useRegisterSW()
  useEffect(() => {
    const sync = () => setOnline(navigator.onLine)
    window.addEventListener('online', sync)
    window.addEventListener('offline', sync)
    return () => {
      window.removeEventListener('online', sync)
      window.removeEventListener('offline', sync)
    }
  }, [])
  useEffect(() => subscribeMobileUpdate(setMobileUpdate), [])
  const practicing = pathname.startsWith('/learn/') || pathname === '/quiz-play' || pathname.startsWith('/practice') || pathname.startsWith('/conversation')
  if (!online) return <div className="app-notice" role="status"><WifiOff size={18} /><span>{__MOBILE_BUILD__
    ? '当前离线，本机学习草稿仍保留；联网后再加载课程内容'
    : '当前离线，静态缓存与本机学习草稿仍保留；课程内容需联网加载'}</span></div>

  if (isNativeMobile() && mobileUpdate && !mobileUpdate.dismissed && (!practicing || mobileUpdate.mandatory)) {
    if (mobileUpdate.status === 'ota_ready' && mobileUpdate.targetVersion) {
      return (
        <MobileUpdateModal
          kind="ota"
          version={mobileUpdate.targetVersion}
          notes={mobileUpdate.notes}
          mandatory={mobileUpdate.mandatory}
          platform={mobileUpdate.platform}
          busy={applyingOta}
          onConfirm={() => {
            if (applyingOta) return
            setApplyingOta(true)
            void applyReadyOtaUpdate().finally(() => setApplyingOta(false))
          }}
          onDismiss={dismissMobileUpdate}
        />
      )
    }
    if (
      mobileUpdate.targetVersion
      && (mobileUpdate.status === 'native_available' || mobileUpdate.status === 'downloading' || mobileUpdate.status === 'installing')
    ) {
      const downloading = mobileUpdate.status === 'downloading'
      return (
        <MobileUpdateModal
          kind="native"
          version={mobileUpdate.targetVersion}
          notes={mobileUpdate.notes}
          mandatory={mobileUpdate.mandatory}
          platform={mobileUpdate.platform}
          downloading={downloading}
          downloadPercent={mobileUpdate.downloadPercent}
          onConfirm={() => void startNativeUpdate()}
          onDismiss={dismissMobileUpdate}
        />
      )
    }
  }

  if (!needsUpdate || practicing) return null
  return (
    <div className="app-notice" role="status">
      <Download size={18} />
      <span>{error ? '更新失败，请重试' : '有新版本可用'}</span>
      <button className="text-action" disabled={updating} onClick={async () => {
        setUpdating(true)
        try {
          await updateServiceWorker(true)
        } catch {
          setError(true)
          reportBrowserException('browser.pwa.update_failed', { stage: 'service_worker_update' })
        } finally {
          setUpdating(false)
        }
      }}>{updating ? '更新中…' : '更新'}</button>
      <button className="icon-button" aria-label="稍后更新" onClick={() => setNeedsUpdate(false)}><X size={18} /></button>
    </div>
  )
}

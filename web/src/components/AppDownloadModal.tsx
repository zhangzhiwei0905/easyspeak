import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Copy, Download, ExternalLink, Smartphone, X } from 'lucide-react'
import {
  DEFAULT_APP_DOWNLOADS,
  detectWebDeviceOS,
  fetchAppDownloads,
} from '../lib/appDownload'
import { toast } from '../lib/toast'
import type { AppDownloadsResponse } from '../types/api'

async function copyLink(url: string) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(url)
      toast('已复制下载地址')
      return
    }
  } catch {
    /* fallback below */
  }
  const input = document.createElement('input')
  input.value = url
  input.setAttribute('readonly', '')
  input.style.position = 'fixed'
  input.style.opacity = '0'
  document.body.appendChild(input)
  input.select()
  document.execCommand('copy')
  document.body.removeChild(input)
  toast('已复制下载地址')
}

export default function AppDownloadModal({ onClose }: { onClose: () => void }) {
  const titleId = useId()
  const dialogRef = useRef<HTMLDivElement>(null)
  const [downloads, setDownloads] = useState<AppDownloadsResponse>(DEFAULT_APP_DOWNLOADS)
  const deviceOS = detectWebDeviceOS()

  useEffect(() => {
    let active = true
    void fetchAppDownloads().then((res) => {
      if (active) setDownloads(res)
    })
    return () => { active = false }
  }, [])

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    dialogRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus()
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      if (previous?.isConnected) previous.focus({ preventScroll: true })
    }
  }, [onClose])

  const androidCard = (
    <section
      key="android"
      className={`app-download-card${deviceOS === 'android' ? ' is-recommended' : ''}`}
      aria-label="Android 客户端"
    >
      <div className="app-download-card__head">
        <div className="app-download-card__title-row">
          <strong>Android 客户端</strong>
          {downloads.android.latest_version && (
            <span className="app-download-card__ver">v{downloads.android.latest_version}</span>
          )}
        </div>
        {deviceOS === 'android' && (
          <span className="app-download-card__badge">当前设备推荐</span>
        )}
      </div>
      <p className="app-download-card__desc">
        下载签名 APK 安装包，支持打卡提醒、离线草稿与原生语音对话体验。
      </p>
      <div className="app-download-card__actions">
        <a
          className="btn btn-primary"
          href={downloads.android.url}
          download
        >
          <Download size={15} aria-hidden />
          下载 Android APK
        </a>
        <button
          type="button"
          className="btn btn-outline"
          onClick={() => void copyLink(downloads.android.url)}
        >
          <Copy size={14} aria-hidden />
          复制链接
        </button>
      </div>
    </section>
  )

  const iosCard = (
    <section
      key="ios"
      className={`app-download-card${deviceOS === 'ios' ? ' is-recommended' : ''}`}
      aria-label="iOS 客户端"
    >
      <div className="app-download-card__head">
        <div className="app-download-card__title-row">
          <strong>iOS 客户端（TestFlight）</strong>
          {downloads.ios.latest_version && (
            <span className="app-download-card__ver">v{downloads.ios.latest_version}</span>
          )}
        </div>
        {deviceOS === 'ios' && (
          <span className="app-download-card__badge">当前设备推荐</span>
        )}
      </div>
      <p className="app-download-card__desc">
        请先在 App Store 安装 TestFlight，再通过下方邀请链接加入测试安装。
      </p>
      <div className="app-download-card__actions">
        <a
          className="btn btn-primary"
          href={downloads.ios.url}
          target="_blank"
          rel="noopener noreferrer"
        >
          <ExternalLink size={15} aria-hidden />
          打开 TestFlight 邀请
        </a>
        <button
          type="button"
          className="btn btn-outline"
          onClick={() => void copyLink(downloads.ios.url)}
        >
          <Copy size={14} aria-hidden />
          复制链接
        </button>
      </div>
    </section>
  )

  const cards = deviceOS === 'ios' ? [iosCard, androidCard] : [androidCard, iosCard]

  return createPortal(
    <div className="sheet-mask update-modal-mask" onClick={onClose}>
      <div
        ref={dialogRef}
        className="update-modal app-download-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(ev) => ev.stopPropagation()}
      >
        <div className="update-modal__head">
          <div className="update-modal__badge-row">
            <span className="update-modal__icon" aria-hidden>
              <Smartphone size={18} />
            </span>
            <span className="update-modal__kind">移动端 App</span>
          </div>
          <button
            type="button"
            className="btn-icon update-modal__close"
            aria-label="关闭"
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </div>

        <div>
          <h2 id={titleId} className="update-modal__title">在手机上使用 EasySpeak</h2>
          <p className="update-modal__hint" style={{ marginTop: 4 }}>
            支持桌面与手机间同步学习进度、开启每天打卡提醒与移动端语音练习。
          </p>
        </div>

        <div className="app-download-list">
          {cards}
        </div>
      </div>
    </div>,
    document.body,
  )
}

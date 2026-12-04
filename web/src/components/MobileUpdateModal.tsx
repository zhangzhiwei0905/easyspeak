import { useEffect, useId, useRef } from 'react'
import { createPortal } from 'react-dom'
import { Download, Sparkles, X } from 'lucide-react'

function parseReleaseNoteLines(notes: string): string[] {
  return notes
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/^[-•*·]\s+/, '').trim())
    .filter(Boolean)
}

export default function MobileUpdateModal({
  kind,
  version,
  notes,
  mandatory,
  platform = 'web',
  busy = false,
  downloading = false,
  downloadPercent = null,
  preview = false,
  onConfirm,
  onDismiss,
}: {
  kind: 'ota' | 'native'
  version: string
  notes: string
  mandatory: boolean
  platform?: 'ios' | 'android' | 'web'
  busy?: boolean
  downloading?: boolean
  downloadPercent?: number | null
  preview?: boolean
  onConfirm: () => void
  onDismiss: () => void
}) {
  const titleId = useId()
  const dialogRef = useRef<HTMLDivElement>(null)
  const canDismiss = preview || (!mandatory && !downloading)

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    dialogRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus()
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape' && canDismiss) {
        onDismiss()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      if (previous?.isConnected) previous.focus({ preventScroll: true })
    }
  }, [canDismiss, onDismiss])

  const lines = parseReleaseNoteLines(notes)
  const isOta = kind === 'ota'
  const title = isOta ? '发现新版本' : '新版客户端已发布'
  const badgeText = isOta ? '热更新' : '客户端更新'
  const confirmLabel = isOta
    ? (busy ? '正在切换版本…' : '立即重启更新')
    : downloading
      ? `下载中${downloadPercent !== null ? ` ${downloadPercent}%` : '…'}`
      : platform === 'ios'
        ? '前往更新'
        : '下载并安装'

  return createPortal(
    <div
      className="sheet-mask update-modal-mask"
      onClick={() => {
        if (canDismiss) onDismiss()
      }}
    >
      <div
        ref={dialogRef}
        className="update-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(ev) => ev.stopPropagation()}
      >
        <div className="update-modal__head">
          <div className="update-modal__badge-row">
            <span className="update-modal__icon" aria-hidden>
              {isOta ? <Sparkles size={18} /> : <Download size={18} />}
            </span>
            <span className="update-modal__version">v{version}</span>
            <span className="update-modal__kind">{badgeText}</span>
            {preview && <span className="update-modal__preview-tag">预览效果</span>}
          </div>
          {canDismiss && (
            <button
              type="button"
              className="icon-button update-modal__close"
              aria-label={preview ? '关闭预览' : '稍后更新'}
              onClick={onDismiss}
            >
              <X size={18} />
            </button>
          )}
        </div>

        <h2 id={titleId} className="update-modal__title">{title}</h2>

        <div className="update-modal__notes" aria-label="更新内容">
          <div className="update-modal__notes-label">更新内容</div>
          {lines.length > 1 ? (
            <ul className="update-modal__list">
              {lines.map((line, index) => (
                <li key={`${index}-${line}`}>{line}</li>
              ))}
            </ul>
          ) : (
            <p className="update-modal__text">
              {lines[0] || '本次更新包含体验优化与问题修复。'}
            </p>
          )}
        </div>

        {isOta && (
          <p className="update-modal__hint">
            更新包已就绪，重启即可生效；点击「稍后更新」将在下次打开应用时自动生效。
          </p>
        )}

        <div className="update-modal__actions">
          {canDismiss && (
            <button
              type="button"
              className="btn btn-outline grow"
              disabled={busy}
              onClick={onDismiss}
            >
              {preview ? '关闭预览' : '稍后更新'}
            </button>
          )}
          <button
            type="button"
            className="btn btn-primary grow"
            disabled={busy || downloading}
            onClick={preview ? onDismiss : onConfirm}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}

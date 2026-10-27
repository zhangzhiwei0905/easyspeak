import type { ReactNode } from 'react'
import { createRoot } from 'react-dom/client'

let toastRoot: HTMLDivElement | null = null
let hideTimer: number | null = null

export function toast(message: string, duration = 2000) {
  if (!toastRoot) {
    toastRoot = document.createElement('div')
    document.body.appendChild(toastRoot)
  }
  const root = createRoot(toastRoot)
  root.render(<div className="toast">{message}</div>)
  if (hideTimer) window.clearTimeout(hideTimer)
  hideTimer = window.setTimeout(() => {
    root.render(<></>)
  }, duration)
}

/** 确认弹层（替代 wx.showModal） */
export function Confirm({
  title,
  desc,
  confirmText = '确定',
  cancelText = '取消',
  onConfirm,
  onCancel,
}: {
  title: string
  desc?: ReactNode
  confirmText?: string
  cancelText?: string
  onConfirm: () => void
  onCancel: () => void
}) {
  return (
    <div className="sheet-mask" style={{ alignItems: 'center', padding: 24 }} onClick={onCancel}>
      <div
        style={{
          background: 'var(--color-card)',
          borderRadius: 'var(--r-card)',
          padding: 24,
          width: 'min(320px, 100%)',
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ fontSize: 'var(--fs-title)', fontWeight: 600, textAlign: 'center' }}>
          {title}
        </div>
        {desc && (
          <div className="muted" style={{ fontSize: 'var(--fs-caption)', textAlign: 'center' }}>
            {desc}
          </div>
        )}
        <div style={{ display: 'flex', gap: 10, marginTop: 8 }}>
          <button className="btn btn-outline grow" onClick={onCancel}>
            {cancelText}
          </button>
          <button className="btn btn-primary grow" onClick={onConfirm}>
            {confirmText}
          </button>
        </div>
      </div>
    </div>
  )
}

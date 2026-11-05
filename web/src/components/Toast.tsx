import { useEffect, useId, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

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
  const dialog = useRef<HTMLDivElement>(null)
  const titleId = useId()
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    dialog.current?.querySelector<HTMLButtonElement>('button')?.focus()
    return () => { previous?.focus() }
  }, [])
  return createPortal(
    <div className="sheet-mask" style={{ alignItems: 'center', justifyContent: 'center', padding: 24 }} onClick={onCancel}>
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onCancel()
          if (e.key !== 'Tab') return
          const buttons = dialog.current?.querySelectorAll<HTMLButtonElement>('button')
          if (!buttons?.length) return
          if (e.shiftKey && document.activeElement === buttons[0]) { e.preventDefault(); buttons[buttons.length - 1].focus() }
          else if (!e.shiftKey && document.activeElement === buttons[buttons.length - 1]) { e.preventDefault(); buttons[0].focus() }
        }}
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
        <div id={titleId} style={{ fontSize: 'var(--fs-title)', fontWeight: 600, textAlign: 'center' }}>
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
    </div>,
    document.body,
  )
}

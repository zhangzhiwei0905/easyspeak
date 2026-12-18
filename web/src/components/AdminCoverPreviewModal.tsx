import { useEffect, useId, useRef } from 'react'
import { X } from 'lucide-react'
import ThemeCover from './ThemeCover'

export interface CoverPreviewTarget {
  theme: string
  category: string
  imageUrl?: string | null
  title: string
  subtitle?: string
}

function CoverPreviewDialogInner({
  preview,
  onClose,
}: {
  preview: CoverPreviewTarget
  onClose: () => void
}) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const titleId = useId()

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    const returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const overflow = document.body.style.overflow
    if (!dialog.open) dialog.showModal()
    document.body.style.overflow = 'hidden'
    const frame = requestAnimationFrame(() => closeRef.current?.focus())
    return () => {
      cancelAnimationFrame(frame)
      if (dialog.open) dialog.close()
      document.body.style.overflow = overflow
      if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true })
    }
  }, [])

  return (
    <dialog
      ref={dialogRef}
      className="admin-cover-preview"
      aria-labelledby={titleId}
      onClose={(event) => {
        if (!event.currentTarget.open) onClose()
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) dialogRef.current?.close()
      }}
    >
      <div className="admin-cover-preview__content">
        <div className="admin-cover-preview__head">
          <div className="admin-cover-preview__title-wrap">
            <h2 id={titleId}>{preview.title}</h2>
            {preview.subtitle && (
              <span className="admin-pill is-neutral admin-cover-preview__sub">{preview.subtitle}</span>
            )}
          </div>
          <button
            ref={closeRef}
            type="button"
            className="admin-cover-preview__close"
            aria-label="关闭封面预览"
            title="关闭封面预览"
            onClick={() => dialogRef.current?.close()}
          >
            <X size={20} aria-hidden />
          </button>
        </div>
        <ThemeCover
          theme={preview.theme}
          category={preview.category}
          imageUrl={preview.imageUrl}
          alt={preview.title}
          className="admin-cover-preview__img"
        />
      </div>
    </dialog>
  )
}

export default function AdminCoverPreviewModal({
  preview,
  onClose,
}: {
  preview: CoverPreviewTarget | null
  onClose: () => void
}) {
  if (!preview) return null
  return (
    <CoverPreviewDialogInner
      key={`${preview.title}|${preview.category}|${preview.imageUrl ?? ''}`}
      preview={preview}
      onClose={onClose}
    />
  )
}

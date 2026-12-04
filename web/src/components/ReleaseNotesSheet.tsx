import { useEffect, useId, useRef } from 'react'
import { createPortal } from 'react-dom'
import { History, X } from 'lucide-react'
import { useApi } from '../hooks/useApi'
import { api } from '../lib/api'
import { formatDateTime } from '../lib/format'
import { parseReleaseNoteLines } from '../lib/releaseNotes'
import type { AppReleaseNotesResponse } from '../types/api'
import { ErrorState, LoadingDots } from './States'

export default function ReleaseNotesSheet({
  onClose,
}: {
  onClose: () => void
}) {
  const titleId = useId()
  const dialogRef = useRef<HTMLDivElement>(null)
  const { data, loading, error, refresh } = useApi(
    () => api.get<AppReleaseNotesResponse>('/app/release-notes'),
    [],
  )

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    dialogRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus()
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        onClose()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      if (previous?.isConnected) previous.focus({ preventScroll: true })
    }
  }, [onClose])

  const minVersion = data?.min_version || '0.27.7'
  const items = data?.items ?? []

  return createPortal(
    <div className="sheet-mask update-modal-mask" onClick={onClose}>
      <div
        ref={dialogRef}
        className="update-modal release-notes-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(ev) => ev.stopPropagation()}
      >
        <div className="update-modal__head">
          <div className="update-modal__badge-row">
            <span className="update-modal__icon" aria-hidden>
              <History size={18} />
            </span>
            <span className="update-modal__kind">v{minVersion} 起</span>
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

        <div className="release-notes-modal__title-wrap">
          <h2 id={titleId} className="update-modal__title">版本更新记录</h2>
          <p className="update-modal__hint">展示 v{minVersion} 起的热更新日志</p>
        </div>

        <div className="release-notes-modal__body">
          {loading ? (
            <LoadingDots />
          ) : error ? (
            <ErrorState message={error} onRetry={refresh} />
          ) : items.length === 0 ? (
            <div className="release-notes-empty">
              暂未发布 v{minVersion} 及以后的热更新日志
            </div>
          ) : (
            <div className="release-notes-list">
              {items.map((item) => {
                const lines = parseReleaseNoteLines(item.notes)
                return (
                  <article key={item.version} className="release-notes-item">
                    <div className="release-notes-item__head">
                      <div className="update-modal__badge-row">
                        <span className="update-modal__version">v{item.version}</span>
                        {item.mandatory && <span className="update-modal__kind">重要更新</span>}
                      </div>
                      {item.published_at && (
                        <span className="release-notes-item__date">
                          {formatDateTime(item.published_at)}
                        </span>
                      )}
                    </div>
                    {lines.length > 0 ? (
                      <ul className="release-notes-item__list">
                        {lines.map((line, index) => (
                          <li key={`${item.version}-${index}`}>{line}</li>
                        ))}
                      </ul>
                    ) : (
                      <p className="update-modal__text">{item.notes}</p>
                    )}
                  </article>
                )
              })}
            </div>
          )}
        </div>

        <div className="update-modal__actions">
          <button type="button" className="btn btn-primary grow" onClick={onClose}>
            我知道了
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}

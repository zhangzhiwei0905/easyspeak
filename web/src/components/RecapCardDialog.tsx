import { useEffect, useState } from 'react'
import { Capacitor } from '@capacitor/core'
import { Download, Share2, X } from 'lucide-react'
import { renderRecapCard } from '../lib/recapCard/draw'
import type { RenderedRecapCard } from '../lib/recapCard/model'
import { saveRecapCardToAlbum, shareRecapCard } from '../lib/nativeMedia'
import type { ConversationRecapPayload } from '../types/api'
import './RecapCardDialog.css'

interface Props {
  open: boolean
  payload: ConversationRecapPayload | null
  onClose: () => void
}

export default function RecapCardDialog({ open, payload, onClose }: Props) {
  const [rendered, setRendered] = useState<RenderedRecapCard | null>(null)
  const [renderFailedPayload, setRenderFailedPayload] = useState<ConversationRecapPayload | null>(null)
  const [busyAction, setBusyAction] = useState<'save' | 'share' | null>(null)
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null)

  useEffect(() => {
    if (!open || !payload) return
    let cancelled = false
    void renderRecapCard(payload)
      .then((card) => {
        if (cancelled) return
        setRenderFailedPayload(null)
        setRendered(card)
      })
      .catch(() => {
        if (!cancelled) setRenderFailedPayload(payload)
      })
    return () => {
      cancelled = true
    }
  }, [open, payload])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

  if (!open || !payload) return null

  const activeCard = rendered?.payload === payload ? rendered : null
  const renderFailed = renderFailedPayload === payload && !activeCard
  const rendering = !activeCard && !renderFailed
  const saveLabel = Capacitor.isNativePlatform() ? '保存到相册' : '保存图片'

  const handleSave = async () => {
    if (!activeCard || busyAction) return
    setBusyAction('save')
    setFeedback(null)
    try {
      const outcome = await saveRecapCardToAlbum(activeCard)
      setFeedback({ ok: outcome.ok, text: outcome.message })
    } finally {
      setBusyAction(null)
    }
  }

  const handleShare = async () => {
    if (!activeCard || busyAction) return
    setBusyAction('share')
    setFeedback(null)
    try {
      const outcome = await shareRecapCard(activeCard)
      setFeedback({ ok: outcome.ok, text: outcome.message })
    } finally {
      setBusyAction(null)
    }
  }

  return (
    <div
      className="recap-card-dialog__backdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        className="recap-card-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="今日开口复盘卡"
      >
        <div className="recap-card-dialog__head">
          <h2>今日开口复盘卡</h2>
          <button
            type="button"
            className="recap-card-dialog__close"
            aria-label="关闭复盘卡"
            onClick={onClose}
          >
            <X size={18} aria-hidden />
          </button>
        </div>

        <div className="recap-card-dialog__preview">
          {rendering ? (
            <div className="recap-card-dialog__placeholder" role="status">
              正在生成高清复盘卡…
            </div>
          ) : renderFailed ? (
            <div className="recap-card-dialog__placeholder" role="alert">
              复盘卡渲染失败，请关闭后重试
            </div>
          ) : activeCard ? (
            <img
              src={activeCard.dataUrl}
              width={activeCard.width}
              height={activeCard.height}
              alt="EasySpeak 今日英语口语复盘卡"
            />
          ) : null}
        </div>

        {feedback && (
          <p
            className={`recap-card-dialog__feedback${feedback.ok ? ' is-ok' : ' is-error'}`}
            role="status"
          >
            {feedback.text}
          </p>
        )}

        <div className="recap-card-dialog__actions">
          <button
            type="button"
            className="btn btn-primary recap-card-dialog__btn"
            disabled={!activeCard || busyAction !== null}
            onClick={() => void handleSave()}
          >
            <Download size={17} aria-hidden />
            {busyAction === 'save' ? '保存中…' : saveLabel}
          </button>
          <button
            type="button"
            className="btn btn-outline recap-card-dialog__btn"
            disabled={!activeCard || busyAction !== null}
            onClick={() => void handleShare()}
          >
            <Share2 size={17} aria-hidden />
            {busyAction === 'share' ? '准备中…' : '分享'}
          </button>
        </div>
      </div>
    </div>
  )
}

import { useEffect, useRef, useState } from 'react'
import { Award, RefreshCw } from 'lucide-react'
import RecapCardDialog from './RecapCardDialog'
import {
  RECAP_POLL_DELAYS_MS,
  getSessionRecap,
  retrySessionRecap,
} from '../lib/conversationRecap'
import type { ConversationRecapResponse } from '../types/api'
import './ConversationRecapEntry.css'

interface Props {
  sessionId: string | null
  variant: 'post_call' | 'history'
  autoOpenOnReady?: boolean
}

export default function ConversationRecapEntry({
  sessionId,
  variant,
  autoOpenOnReady = false,
}: Props) {
  const [state, setState] = useState<{
    sessionId: string | null
    data: ConversationRecapResponse | null
    pollExhausted: boolean
    requestFailed: boolean
  }>({
    sessionId: null,
    data: null,
    pollExhausted: false,
    requestFailed: false,
  })
  const [reloadTick, setReloadTick] = useState(0)
  const [retrying, setRetrying] = useState(false)
  const [dialogOpen, setDialogOpen] = useState(false)
  const autoOpenedSessionRef = useRef<string | null>(null)

  useEffect(() => {
    if (!sessionId) return
    let cancelled = false
    let timer: number | undefined
    let step = 0

    const poll = () => {
      void getSessionRecap(sessionId)
        .then((res) => {
          if (cancelled) return
          if (res.status === 'pending') {
            const hasMore = step < RECAP_POLL_DELAYS_MS.length
            setState({
              sessionId,
              data: res,
              pollExhausted: !hasMore,
              requestFailed: false,
            })
            if (hasMore) {
              const delay = RECAP_POLL_DELAYS_MS[step++]
              timer = window.setTimeout(poll, delay)
            }
            return
          }
          setState({
            sessionId,
            data: res,
            pollExhausted: false,
            requestFailed: false,
          })
          if (
            res.status === 'ready'
            && res.payload
            && autoOpenOnReady
            && autoOpenedSessionRef.current !== sessionId
          ) {
            autoOpenedSessionRef.current = sessionId
            setDialogOpen(true)
          }
        })
        .catch(() => {
          if (cancelled) return
          setState({
            sessionId,
            data: null,
            pollExhausted: true,
            requestFailed: true,
          })
        })
    }

    poll()
    return () => {
      cancelled = true
      if (timer !== undefined) window.clearTimeout(timer)
    }
  }, [sessionId, autoOpenOnReady, reloadTick])

  if (!sessionId) return null

  const current = state.sessionId === sessionId ? state : null
  const status = current?.data?.status ?? 'pending'
  const payload = current?.data?.payload ?? null
  const retryable = current?.data?.retryable ?? false

  const handleRetry = () => {
    if (retrying) return
    setRetrying(true)
    void retrySessionRecap(sessionId)
      .then((res) => {
        setState({
          sessionId,
          data: res,
          pollExhausted: false,
          requestFailed: false,
        })
        setReloadTick((v) => v + 1)
      })
      .catch(() => {
        setState((prev) => ({
          sessionId,
          data: prev.sessionId === sessionId ? prev.data : null,
          pollExhausted: true,
          requestFailed: true,
        }))
      })
      .finally(() => setRetrying(false))
  }

  return (
    <>
      <section
        className={`conversation-recap-entry conversation-recap-entry--${variant}`}
        aria-label="今日开口复盘卡"
      >
        {status === 'ready' && payload ? (
          <div className="conversation-recap-entry__row">
            <div className="conversation-recap-entry__copy">
              <strong>
                <Award size={15} aria-hidden />
                今日开口复盘卡已生成
              </strong>
              <p>{payload.headline.en}</p>
            </div>
            <button
              type="button"
              className="btn btn-primary conversation-recap-entry__cta"
              onClick={() => setDialogOpen(true)}
            >
              查看今日复盘卡
            </button>
          </div>
        ) : status === 'failed' ? (
          <div className="conversation-recap-entry__row">
            <div className="conversation-recap-entry__copy">
              <strong>复盘整理未完成</strong>
              <p>稍后可在对话历史中再次尝试生成。</p>
            </div>
            {retryable && (
              <button
                type="button"
                className="btn btn-outline conversation-recap-entry__btn"
                disabled={retrying}
                onClick={handleRetry}
              >
                <RefreshCw size={14} aria-hidden />
                {retrying ? '重试中…' : '重试生成'}
              </button>
            )}
          </div>
        ) : status === 'insufficient' ? (
          <p className="conversation-recap-entry__hint">
            本次对话暂无足够开口内容，未生成复盘卡片。
          </p>
        ) : current?.requestFailed ? (
          <div className="conversation-recap-entry__row">
            <p className="conversation-recap-entry__hint">复盘状态同步失败，请稍后重试</p>
            <button
              type="button"
              className="btn btn-outline conversation-recap-entry__btn"
              onClick={() => setReloadTick((v) => v + 1)}
            >
              <RefreshCw size={14} aria-hidden />
              刷新
            </button>
          </div>
        ) : current?.pollExhausted ? (
          <div className="conversation-recap-entry__row">
            <div className="conversation-recap-entry__copy">
              <strong>复盘仍在后台整理中</strong>
              <p>可先离开页面，稍后在对话历史查看。 </p>
            </div>
            <button
              type="button"
              className="btn btn-outline conversation-recap-entry__btn"
              onClick={() => setReloadTick((v) => v + 1)}
            >
              <RefreshCw size={14} aria-hidden />
              刷新
            </button>
          </div>
        ) : (
          <p className="conversation-recap-entry__hint" aria-live="polite">
            正在整理今日复盘…
          </p>
        )}
      </section>

      <RecapCardDialog
        open={dialogOpen && Boolean(payload)}
        payload={payload}
        onClose={() => setDialogOpen(false)}
      />
    </>
  )
}

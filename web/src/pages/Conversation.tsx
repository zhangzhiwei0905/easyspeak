import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, ArrowLeft, ChevronRight, Mic, MicOff, PhoneOff, Radio, RotateCcw, Volume2, Zap } from 'lucide-react'
import { ConversationProvider, useConversation } from '@elevenlabs/react'
import { useNavigate } from 'react-router-dom'
import { ApiError, API_BASE, api, storage } from '../lib/api'
import {
  LOW_QUOTA_SECONDS, MAX_SESSION_SECONDS, MIN_START_SECONDS,
  formatQuotaClock, resolveSessionLimit,
} from '../lib/quota'
import type { ConversationToken, QuotaExhaustedDetail, QuotaMe, SessionEndResult } from '../types/api'
import PageHeader from '../components/PageHeader'
import './Conversation.css'

type TranscriptLine = {
  id: number
  role: 'user' | 'agent'
  text: string
}

function sessionError(message: string, context: unknown) {
  const name = context instanceof Error ? context.name : ''
  if (name === 'NotAllowedError' || /permission denied|permission dismissed|notallowederror/i.test(message)) {
    return '麦克风权限未开启，请在系统设置中允许麦克风权限后重试'
  }
  if (name === 'NotFoundError') return '未找到麦克风，请连接麦克风后重试'
  return '实时对话连接失败，请重试'
}

/** 402 + code=quota_exhausted：额度耗尽（detail 为对象，见 lib/api.ts 的 dict detail 兼容） */
function isQuotaExhausted(error: unknown): error is ApiError {
  if (!(error instanceof ApiError) || error.status !== 402) return false
  const detail = error.detail as Partial<QuotaExhaustedDetail> | undefined
  return detail?.code === 'quota_exhausted'
}

function ConversationSession() {
  const navigate = useNavigate()
  const [transcript, setTranscript] = useState<TranscriptLine[]>([])
  const [error, setError] = useState<string | null>(null)
  const [starting, setStarting] = useState(false)
  const [startedAt, setStartedAt] = useState<number | null>(null)
  const [elapsedSeconds, setElapsedSeconds] = useState(0)
  const [ended, setEnded] = useState(false)
  const [quota, setQuota] = useState<QuotaMe | null>(null)
  const [quotaFailed, setQuotaFailed] = useState(false)
  const [sessionLimit, setSessionLimit] = useState(MAX_SESSION_SECONDS)
  const [quotaExhausted, setQuotaExhausted] = useState(false)
  const [summary, setSummary] = useState<{ consumed: number; balance: number } | null>(null)
  const startAttempt = useRef(0)
  const pendingStart = useRef(false)
  const transcriptRef = useRef<HTMLElement | null>(null)
  const transcriptContentRef = useRef<HTMLDivElement | null>(null)
  // 本次会话的结算上下文：conversation_id 来自 token 响应，页面计时只作上报参考
  const conversationIdRef = useRef<string | null>(null)
  const connectedRef = useRef(false)
  const reportedRef = useRef(false)
  const elapsedRef = useRef(0)

  /** 进入页面拉额度（懒初始化在后端）；失败静默降级为占位卡片，
   * 不阻塞开始按钮——开始对话时 token 端点仍会硬校验。 */
  useEffect(() => {
    let cancelled = false
    api.get<QuotaMe>('/quota/me')
      .then((data) => {
        if (cancelled) return
        setQuota(data)
        setQuotaFailed(false)
      })
      .catch(() => {
        if (!cancelled) setQuotaFailed(true)
      })
    return () => {
      cancelled = true
    }
  }, [])

  /** 会话结束上报（onDisconnect/手动结束走 api.post，pagehide/卸载走 fetch keepalive）。
   * 失败静默——服务端对账脚本兜底结算。 */
  const reportSessionEnd = useCallback((keepalive: boolean) => {
    const conversationId = conversationIdRef.current
    if (!conversationId || !connectedRef.current || reportedRef.current) return
    reportedRef.current = true
    connectedRef.current = false
    const payload = {
      conversation_id: conversationId,
      client_duration_seconds: Math.max(0, Math.round(elapsedRef.current)),
    }
    if (keepalive) {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' }
      const jwt = storage.getToken()
      if (jwt) headers.Authorization = `Bearer ${jwt}`
      void fetch(`${API_BASE}/conversation/session-end`, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        keepalive: true,
      }).catch(() => { /* 静默：对账兜底 */ })
      return
    }
    api.post<SessionEndResult>('/conversation/session-end', payload)
      .then((result) => {
        setSummary({ consumed: result.consumed_seconds, balance: result.balance_seconds })
        setQuota((current) => (current
          ? {
            ...current,
            balance_seconds: result.balance_seconds,
            consumed_seconds: current.consumed_seconds + result.consumed_seconds,
          }
          : current))
      })
      .catch(() => { /* 结算失败不打扰用户，对账兜底 */ })
  }, [])

  const conversation = useConversation({
    onMessage: ({ message, source, event_id }) => {
      if (!message.trim()) return
      setTranscript((current) => {
        const line = { id: event_id, role: source === 'user' ? 'user' as const : 'agent' as const, text: message }
        const existing = current.findIndex((item) => item.id === event_id && item.role === line.role)
        if (existing < 0) return [...current, line]
        return current.map((item, index) => index === existing ? line : item)
      })
    },
    onConnect: () => {
      pendingStart.current = false
      connectedRef.current = true
      elapsedRef.current = 0
      setError(null)
      setStarting(false)
      setStartedAt(Date.now())
    },
    onDisconnect: (details) => {
      pendingStart.current = false
      setStarting(false)
      setStartedAt(null)
      setEnded(true)
      if (details.reason === 'error') setError('实时对话连接中断，请重试')
      reportSessionEnd(false)
    },
    onError: (message, context: unknown) => {
      pendingStart.current = false
      setStarting(false)
      setStartedAt(null)
      setError(sessionError(message, context))
    },
  })

  const { endSession } = conversation
  const isActive = conversation.status === 'connecting' || conversation.status === 'connected'
  useEffect(() => {
    if (conversation.status === 'error') endSession()
  }, [conversation.status, endSession])
  const canStart = !isActive && !starting
  // 额度不足：402 之后，或 /quota/me 已知余额低于开话门槛
  const insufficient = quotaExhausted
    || (quota !== null && quota.balance_seconds < MIN_START_SECONDS)
  const statusLabel = useMemo(() => {
    if (starting || conversation.status === 'connecting') return '正在连接'
    if (insufficient) return '额度不足'
    if (error) return '连接失败'
    if (conversation.status === 'connected' && conversation.isMuted) return '已静音'
    if (conversation.status === 'connected' && conversation.isSpeaking) return 'AI 正在说话'
    if (conversation.status === 'connected') return '请说话'
    return ended ? '本次对话已结束' : '准备开始'
  }, [conversation.isMuted, conversation.isSpeaking, conversation.status, ended, error, insufficient, starting])

  useLayoutEffect(() => {
    const region = transcriptRef.current
    const content = transcriptContentRef.current
    if (!region || !content) return
    const scrollToLatest = () => { region.scrollTop = region.scrollHeight }
    scrollToLatest()
    const observer = new ResizeObserver(scrollToLatest)
    observer.observe(region)
    observer.observe(content)
    return () => observer.disconnect()
  }, [transcript])

  useEffect(() => {
    if (!startedAt || conversation.status !== 'connected') return
    const update = () => {
      const elapsed = Math.floor((Date.now() - startedAt) / 1000)
      elapsedRef.current = elapsed
      setElapsedSeconds(elapsed)
      if (elapsed >= sessionLimit) {
        endSession()
        setError(sessionLimit >= MAX_SESSION_SECONDS
          ? '本次对话已达到 10 分钟上限'
          : '对话额度已用完，本次自动结束')
      }
    }
    update()
    const timer = window.setInterval(update, 1000)
    return () => window.clearInterval(timer)
  }, [conversation.status, endSession, sessionLimit, startedAt])

  useEffect(() => {
    const leave = () => {
      // A token fetch can finish after the SDK provider has already unmounted.
      startAttempt.current++
      pendingStart.current = false
      // 离开页面/卸载：keepalive 尽力上报（未连接时是 no-op）
      reportSessionEnd(true)
      endSession()
    }
    const onPageHide = () => {
      leave()
      setStarting(false)
      setStartedAt(null)
      setEnded(true)
    }
    window.addEventListener('pagehide', onPageHide)
    return () => {
      window.removeEventListener('pagehide', onPageHide)
      leave()
    }
  }, [endSession, reportSessionEnd])

  const startConversation = async () => {
    if (!canStart || pendingStart.current) return
    const attempt = ++startAttempt.current
    pendingStart.current = true
    setStarting(true)
    setEnded(false)
    setError(null)
    setSummary(null)
    setTranscript([])
    setElapsedSeconds(0)
    elapsedRef.current = 0
    try {
      const response = await api.get<ConversationToken>('/conversation/token')
      if (attempt !== startAttempt.current) return
      conversationIdRef.current = typeof response.conversation_id === 'string' ? response.conversation_id : null
      connectedRef.current = false
      reportedRef.current = false
      setSessionLimit(resolveSessionLimit(response.session_limit_seconds, response.balance_seconds))
      conversation.startSession({
        conversationToken: response.token,
        connectionType: 'webrtc',
      })
    } catch (caught) {
      if (attempt !== startAttempt.current) return
      pendingStart.current = false
      setStarting(false)
      if (isQuotaExhausted(caught)) {
        const detail = caught.detail as QuotaExhaustedDetail
        setQuotaExhausted(true)
        if (typeof detail.balance_seconds === 'number') {
          setQuota((current) => (current ? { ...current, balance_seconds: detail.balance_seconds } : current))
        }
        setError(caught.message)
      } else if (caught instanceof ApiError) {
        setError(caught.message)
      } else {
        setError('无法开始实时对话，请重试')
      }
    }
  }

  const endConversation = () => {
    startAttempt.current++
    pendingStart.current = false
    endSession()
    setStarting(false)
    setStartedAt(null)
    setEnded(true)
  }

  const goRecharge = () => navigate('/recharge')

  // 进度条：余额 / 赠送总额；购买后余额可超过赠送额，按满格显示
  const giftSeconds = quota ? Math.max(1, quota.gift_minutes * 60) : 1
  const quotaPercent = quota
    ? Math.min(100, Math.max(0, Math.round((quota.balance_seconds / giftSeconds) * 100)))
    : 0
  const lowQuota = quota !== null && quota.balance_seconds <= LOW_QUOTA_SECONDS

  return (
    <div className="page page-full conversation-page">
      <PageHeader
        title="口语对话"
        subtitle="和 AI 用英语聊几分钟"
        action={
          <button className="icon-button" type="button" aria-label="返回" title="返回" onClick={() => navigate(-1)}>
            <ArrowLeft size={19} aria-hidden />
          </button>
        }
      />

      <section className={`conversation-quota${lowQuota ? ' is-low' : ''}`} aria-label="剩余对话额度">
        <div className="conversation-quota__top">
          <span className="conversation-quota__label"><Zap size={14} aria-hidden />剩余对话额度</span>
          <button className="conversation-quota__detail" type="button" onClick={goRecharge}>
            明细<ChevronRight size={14} aria-hidden />
          </button>
        </div>
        <div className="conversation-quota__value" data-testid="quota-balance">
          {quota ? formatQuotaClock(quota.balance_seconds) : '--:--'}
        </div>
        <div className="conversation-quota__sub">
          {quota
            ? `内测赠送 ${quota.gift_minutes} 分钟 · 已用 ${formatQuotaClock(quota.consumed_seconds)}`
            : quotaFailed ? '额度暂不可用，开始对话时会自动校验' : '正在同步额度…'}
        </div>
        <div
          className="conversation-quota__track"
          role="progressbar"
          aria-label="剩余对话额度进度"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={quotaPercent}
        >
          <div className="conversation-quota__fill" style={{ width: `${quotaPercent}%` }} />
        </div>
      </section>

      <section className={`conversation-card${conversation.status === 'connected' ? ' is-live' : ''}`} aria-label="实时对话">
        <div className="conversation-card__orb" aria-hidden>
          {conversation.status === 'connected' && conversation.isSpeaking ? <Volume2 size={30} /> : <Radio size={30} />}
        </div>
        <span className="conversation-card__status" role="status">{statusLabel}</span>
        {isActive && (
          <span className="conversation-card__timer" aria-label={`已对话 ${formatQuotaClock(elapsedSeconds)}`}>
            {formatQuotaClock(elapsedSeconds)} / {formatQuotaClock(sessionLimit)}
          </span>
        )}
        <p className="conversation-card__hint">
          {conversation.status === 'connected'
            ? conversation.isMuted ? '麦克风已关闭' : conversation.isSpeaking ? '你可以随时插话，AI 会自动停下。' : '轮到你了，直接开口说英语。'
            : '开始后请允许使用麦克风。按实际通话分钟从额度中扣除。'}
        </p>
      </section>

      {(error || (insufficient && !isActive)) && (
        <div className="conversation-error" role="alert">
          <AlertCircle size={17} aria-hidden />
          <span>{error ?? '对话额度不足，充值后即可继续口语对话'}</span>
          {!isActive && (insufficient ? (
            <button type="button" onClick={goRecharge}>去充值<ChevronRight size={14} aria-hidden /></button>
          ) : (
            <button type="button" onClick={startConversation}><RotateCcw size={15} aria-hidden />重试</button>
          ))}
        </div>
      )}

      {summary && !isActive && (
        <p className="conversation-summary" aria-live="polite">
          本次消耗 {formatQuotaClock(summary.consumed)}，剩余额度 {formatQuotaClock(summary.balance)}
        </p>
      )}

      <section
        ref={transcriptRef}
        className="conversation-transcript"
        aria-label="对话记录"
        aria-live="polite"
      >
        <div ref={transcriptContentRef} className="conversation-transcript__lines">
        {transcript.length === 0 ? (
          <div className="conversation-empty">
            <Mic size={22} aria-hidden />
            <p>你的对话会显示在这里</p>
            <span>不用准备话题，先从一句 Hello 开始。</span>
          </div>
        ) : transcript.map((line) => (
          <div key={`${line.role}-${line.id}`} className={`conversation-line conversation-line--${line.role}`}>
            <span className="conversation-line__role">{line.role === 'user' ? '你' : 'AI'}</span>
            <p>{line.text}</p>
          </div>
        ))}
        </div>
      </section>

      <div className="conversation-actions">
        {conversation.status === 'connected' ? (
          <>
            <button className="btn btn-outline conversation-action" type="button" onClick={() => conversation.setMuted(!conversation.isMuted)}>
              {conversation.isMuted ? <MicOff size={18} aria-hidden /> : <Mic size={18} aria-hidden />}
              {conversation.isMuted ? '打开麦克风' : '静音'}
            </button>
            <button className="btn btn-primary conversation-action conversation-action--end" type="button" onClick={endConversation}>
              <PhoneOff size={18} aria-hidden />结束对话
            </button>
          </>
        ) : starting || isActive ? (
          <button className="btn btn-outline conversation-action" type="button" onClick={endConversation}>
            <PhoneOff size={18} aria-hidden />取消连接
          </button>
        ) : (
          <button className="btn btn-primary btn-lg conversation-start" type="button" onClick={startConversation} disabled={!canStart || insufficient}>
            <Mic size={20} aria-hidden />{insufficient ? '额度不足' : starting ? '正在连接…' : '开始对话'}
          </button>
        )}
      </div>

      <p className="conversation-note">对话由 ElevenLabs 提供，记录保留取决于 Agent 设置。</p>
    </div>
  )
}

export default function Conversation() {
  return (
    <ConversationProvider>
      <ConversationSession />
    </ConversationProvider>
  )
}

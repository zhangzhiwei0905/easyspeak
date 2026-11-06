import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, ArrowLeft, Mic, MicOff, PhoneOff, Radio, RotateCcw, Volume2 } from 'lucide-react'
import { ConversationProvider, useConversation } from '@elevenlabs/react'
import { useNavigate } from 'react-router-dom'
import { ApiError, api } from '../lib/api'
import PageHeader from '../components/PageHeader'
import './Conversation.css'

const MAX_SESSION_SECONDS = 10 * 60

type TranscriptLine = {
  id: number
  role: 'user' | 'agent'
  text: string
}

type TokenResponse = {
  token: string
  conversation_id?: string | null
}

function formatElapsed(seconds: number) {
  const minutes = Math.floor(seconds / 60)
  const remainder = seconds % 60
  return `${minutes}:${String(remainder).padStart(2, '0')}`
}

function sessionError(message: string, context: unknown) {
  const name = context instanceof Error ? context.name : ''
  if (name === 'NotAllowedError' || /permission denied|permission dismissed|notallowederror/i.test(message)) {
    return '麦克风权限未开启，请在系统设置中允许麦克风权限后重试'
  }
  if (name === 'NotFoundError') return '未找到麦克风，请连接麦克风后重试'
  return '实时对话连接失败，请重试'
}

function ConversationSession() {
  const navigate = useNavigate()
  const [transcript, setTranscript] = useState<TranscriptLine[]>([])
  const [error, setError] = useState<string | null>(null)
  const [starting, setStarting] = useState(false)
  const [startedAt, setStartedAt] = useState<number | null>(null)
  const [elapsedSeconds, setElapsedSeconds] = useState(0)
  const [ended, setEnded] = useState(false)
  const startAttempt = useRef(0)
  const pendingStart = useRef(false)
  const transcriptRef = useRef<HTMLElement | null>(null)
  const transcriptContentRef = useRef<HTMLDivElement | null>(null)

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
  const statusLabel = useMemo(() => {
    if (starting || conversation.status === 'connecting') return '正在连接'
    if (error) return '连接失败'
    if (conversation.status === 'connected' && conversation.isMuted) return '已静音'
    if (conversation.status === 'connected' && conversation.isSpeaking) return 'AI 正在说话'
    if (conversation.status === 'connected') return '请说话'
    return ended ? '本次对话已结束' : '准备开始'
  }, [conversation.isMuted, conversation.isSpeaking, conversation.status, ended, error, starting])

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
      setElapsedSeconds(elapsed)
      if (elapsed >= MAX_SESSION_SECONDS) {
        endSession()
        setError('本次对话已达到 10 分钟上限')
      }
    }
    update()
    const timer = window.setInterval(update, 1000)
    return () => window.clearInterval(timer)
  }, [conversation.status, endSession, startedAt])

  useEffect(() => {
    const leave = () => {
      // A token fetch can finish after the SDK provider has already unmounted.
      startAttempt.current++
      pendingStart.current = false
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
  }, [endSession])

  const startConversation = async () => {
    if (!canStart || pendingStart.current) return
    const attempt = ++startAttempt.current
    pendingStart.current = true
    setStarting(true)
    setEnded(false)
    setError(null)
    setTranscript([])
    setElapsedSeconds(0)
    try {
      const response = await api.get<TokenResponse>('/conversation/token')
      if (attempt !== startAttempt.current) return
      conversation.startSession({
        conversationToken: response.token,
        connectionType: 'webrtc',
      })
    } catch (caught) {
      if (attempt !== startAttempt.current) return
      pendingStart.current = false
      setStarting(false)
      if (caught instanceof ApiError) setError(caught.message)
      else setError('无法开始实时对话，请重试')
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

      <section className={`conversation-card${conversation.status === 'connected' ? ' is-live' : ''}`} aria-label="实时对话">
        <div className="conversation-card__orb" aria-hidden>
          {conversation.status === 'connected' && conversation.isSpeaking ? <Volume2 size={30} /> : <Radio size={30} />}
        </div>
        <span className="conversation-card__status" role="status">{statusLabel}</span>
        {isActive && (
          <span className="conversation-card__timer" aria-label={`已对话 ${formatElapsed(elapsedSeconds)}`}>
            {formatElapsed(elapsedSeconds)} / 10:00
          </span>
        )}
        <p className="conversation-card__hint">
          {conversation.status === 'connected'
            ? conversation.isMuted ? '麦克风已关闭' : conversation.isSpeaking ? '你可以随时插话，AI 会自动停下。' : '轮到你了，直接开口说英语。'
            : '开始后请允许使用麦克风。'}
        </p>
      </section>

      {error && (
        <div className="conversation-error" role="alert">
          <AlertCircle size={17} aria-hidden />
          <span>{error}</span>
          {!isActive && <button type="button" onClick={startConversation}><RotateCcw size={15} aria-hidden />重试</button>}
        </div>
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
          <button className="btn btn-primary btn-lg conversation-start" type="button" onClick={startConversation} disabled={!canStart}>
            <Mic size={20} aria-hidden />{starting ? '正在连接…' : '开始对话'}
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

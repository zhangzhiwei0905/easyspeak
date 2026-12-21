import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AlertCircle, Clock, Mic, MicOff, PhoneOff, Play, X } from 'lucide-react'
import { ConversationProvider, useConversation } from '../lib/conversation'
import { adminApi, adminStorage } from '../lib/adminApi'
import { conversationProviderNames as names } from '../lib/conversationProviders'
import { formatQuotaClock } from '../lib/quota'
import { restoreAmbientAudioSession } from '../lib/nativeAudio'
import { acquireIOSCaptureAudioSession } from '../lib/audio'
import type { ConversationProviderId, SessionBootstrap } from '../types/api'

const ADMIN_TEST_MAX_SECONDS = 180
const BASE = import.meta.env.VITE_API_BASE || '/api/v1'

type TranscriptLine = {
  id: string | number
  role: 'user' | 'agent'
  text: string
  interrupted?: boolean
}

interface Props {
  provider: ConversationProviderId
  activeProvider: ConversationProviderId
  ready: boolean
  geminiPromptDraft?: string
  onClose: () => void
}

function testError(message: string, context: unknown): string {
  const name = context instanceof Error ? context.name : ''
  if (name === 'NotAllowedError' || /permission denied|permission dismissed|notallowederror/i.test(message)) {
    return '麦克风权限未开启，请在浏览器设置中允许麦克风后重试'
  }
  if (name === 'NotFoundError') return '未找到麦克风，请连接麦克风后重试'
  return message || '测试连接中断，请检查配置、网络或代理'
}

function endTestKeepalive(sessionId: string) {
  const apiKey = adminStorage.get() ?? ''
  if (!apiKey) return
  void fetch(`${BASE}/admin/conversation/test-sessions/${encodeURIComponent(sessionId)}/end`, {
    method: 'POST',
    headers: { 'X-API-Key': apiKey },
    keepalive: true,
  }).catch(() => { /* Best-effort cleanup on leave. */ })
}

function AdminVoiceTestStudioInner({
  provider,
  activeProvider,
  ready,
  geminiPromptDraft,
  onClose,
}: Props) {
  const [transcript, setTranscript] = useState<TranscriptLine[]>([])
  const [starting, setStarting] = useState(false)
  const [stopping, setStopping] = useState(false)
  const [ended, setEnded] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [startedAt, setStartedAt] = useState<number | null>(null)
  const [elapsedSeconds, setElapsedSeconds] = useState(0)
  const [limitSeconds, setLimitSeconds] = useState(ADMIN_TEST_MAX_SECONDS)

  const mountedRef = useRef(true)
  const attemptRef = useRef(0)
  const sessionIdRef = useRef<string | null>(null)
  const transcriptBoxRef = useRef<HTMLDivElement | null>(null)
  const stopRef = useRef<() => void>(() => {})

  const conversation = useConversation({
    onMessage: ({ message, source, event_id }) => {
      if (!mountedRef.current || !message.trim()) return
      setTranscript((current) => {
        const line: TranscriptLine = { id: event_id, role: source === 'user' ? 'user' : 'agent', text: message }
        const existing = current.findIndex((item) => item.id === event_id && item.role === line.role)
        if (existing < 0) return [...current, line]
        return current.map((item, idx) => (idx === existing ? line : item))
      })
    },
    onInterrupted: () => {
      if (!mountedRef.current) return
      setTranscript((current) => {
        const lastAgent = current.map((line) => line.role).lastIndexOf('agent')
        return current.map((line, idx) => (idx === lastAgent ? { ...line, interrupted: true } : line))
      })
    },
    onTranscriptSnapshot: (lines) => {
      if (!mountedRef.current) return
      setTranscript(lines.map((line) => ({ id: line.id, role: line.role, text: line.text })))
    },
    onConnect: () => {
      if (!mountedRef.current) return
      setStarting(false)
      setError(null)
      setStartedAt(Date.now())
    },
    onDisconnect: (details) => {
      if (!mountedRef.current) return
      setStarting(false)
      setStartedAt(null)
      setEnded(true)
      if (details.reason === 'error') setError('测试连接中断，请检查配置、网络或代理')
      stopRef.current()
    },
    onError: (message, context) => {
      if (!mountedRef.current) return
      setStarting(false)
      setStartedAt(null)
      setEnded(true)
      setError(testError(message, context))
      stopRef.current()
    },
  })

  const { endSession, startSession } = conversation
  const closingRef = useRef(false)
  const captureReleaseRef = useRef<(() => void) | null>(null)
  const releaseCaptureSession = useCallback(() => {
    const release = captureReleaseRef.current
    captureReleaseRef.current = null
    if (release) release()
    else restoreAmbientAudioSession()
  }, [])

  const finishTest = useCallback(async () => {
    if (closingRef.current) return
    closingRef.current = true
    attemptRef.current++
    endSession()
    releaseCaptureSession()
    setStarting(false)
    setStartedAt(null)
    setEnded(true)
    const sid = sessionIdRef.current
    sessionIdRef.current = null
    closingRef.current = false
    if (!sid) return
    setStopping(true)
    try {
      await adminApi.post(`/admin/conversation/test-sessions/${encodeURIComponent(sid)}/end`)
    } catch {
      /* Ignore cleanup error; ticket/session expires independently. */
    } finally {
      if (mountedRef.current) setStopping(false)
    }
  }, [endSession, releaseCaptureSession])

  useEffect(() => {
    stopRef.current = () => { void finishTest() }
  }, [finishTest])

  useEffect(() => {
    if (conversation.status === 'error') endSession()
  }, [conversation.status, endSession])

  useEffect(() => {
    if (!startedAt || conversation.status !== 'connected') return
    const update = () => {
      const elapsed = Math.floor((Date.now() - startedAt) / 1000)
      setElapsedSeconds(elapsed)
      if (elapsed >= limitSeconds) {
        stopRef.current()
        setError('试测已达到 3 分钟上限并自动结束')
      }
    }
    update()
    const timer = window.setInterval(update, 1000)
    return () => window.clearInterval(timer)
  }, [conversation.status, limitSeconds, startedAt])

  useLayoutEffect(() => {
    const box = transcriptBoxRef.current
    if (box) box.scrollTop = box.scrollHeight
  }, [transcript])

  useEffect(() => {
    mountedRef.current = true
    const cleanup = () => {
      attemptRef.current++
      const sid = sessionIdRef.current
      sessionIdRef.current = null
      endSession()
      releaseCaptureSession()
      if (sid) endTestKeepalive(sid)
    }
    window.addEventListener('pagehide', cleanup)
    return () => {
      mountedRef.current = false
      window.removeEventListener('pagehide', cleanup)
      cleanup()
    }
  }, [endSession, releaseCaptureSession])

  const startTest = async () => {
    if (!ready || starting || stopping) return
    captureReleaseRef.current ??= acquireIOSCaptureAudioSession()
    const epoch = ++attemptRef.current
    setStarting(true)
    setEnded(false)
    setError(null)
    setTranscript([])
    setElapsedSeconds(0)
    setStartedAt(null)
    sessionIdRef.current = null
    try {
      const payload: { provider: ConversationProviderId; system_prompt?: string } = { provider }
      if ((provider === 'gemini' || provider === 'gemini_duplex') && geminiPromptDraft?.trim()) {
        payload.system_prompt = geminiPromptDraft.trim()
      }
      const bootstrap = await adminApi.post<SessionBootstrap>('/admin/conversation/test-sessions', payload)
      if (!mountedRef.current || epoch !== attemptRef.current) {
        endTestKeepalive(bootstrap.session_id)
        return
      }
      sessionIdRef.current = bootstrap.session_id
      setLimitSeconds(bootstrap.session_limit_seconds || ADMIN_TEST_MAX_SECONDS)
      startSession(bootstrap)
    } catch (caught) {
      releaseCaptureSession()
      if (!mountedRef.current || epoch !== attemptRef.current) return
      setStarting(false)
      setError(caught instanceof Error ? caught.message : '无法发起试测，请稍后重试')
    }
  }

  const isActive = starting || conversation.status === 'connecting' || conversation.status === 'connected'
  const isConnected = conversation.status === 'connected'
  const statusLabel = stopping
    ? '正在结束试测…'
    : isConnected
      ? conversation.isMuted ? '已静音' : conversation.isSpeaking ? 'AI 正在说话' : '请说话'
      : isActive
        ? '正在连接'
        : ended
          ? '试测已结束'
          : '准备就绪'

  return (
    <section className="admin-voice-test" aria-label={`在线试测 ${names[provider]}`}>
      <div className="admin-voice-test__head">
        <div>
          <h3 className="admin-voice-test__title">在线试测：{names[provider]}</h3>
          <p className="admin-voice-test__banner">
            管理员隔离试测 · 不影响线上用户（线上当前仍为 {names[activeProvider]}）· 不扣用户额度 · 单次上限 3 分钟
          </p>
        </div>
        <button
          type="button"
          className="icon-button"
          aria-label="收起试测"
          title="收起试测"
          onClick={() => {
            void finishTest().finally(onClose)
          }}
        >
          <X size={16} />
        </button>
      </div>

      <div className="admin-voice-test__status-row">
        <span className={`admin-pill ${isConnected ? 'is-published' : 'is-neutral'}`} role="status">
          {statusLabel}
        </span>
        {(isConnected || (ended && elapsedSeconds > 0)) && (
          <span className="admin-voice-test__clock">
            <Clock size={14} aria-hidden />
            {formatQuotaClock(elapsedSeconds)} / {formatQuotaClock(limitSeconds)}
          </span>
        )}
      </div>

      {error && (
        <div className="admin-test-result is-bad" role="alert">
          <AlertCircle size={15} aria-hidden />
          <span>{error}</span>
        </div>
      )}

      <div ref={transcriptBoxRef} className="admin-voice-test__transcript" aria-label="试测对话记录">
        {transcript.length === 0 ? (
          <p className="hint" style={{ margin: 0, fontSize: 13 }}>
            {isActive ? '等待双方语音转写…' : '点击“开始试聊”，用当前设备麦克风与扬声器实测该供应商。'}
          </p>
        ) : (
          transcript.map((line) => (
            <div key={`${line.role}-${line.id}`} className={`admin-voice-test__line is-${line.role}`}>
              <strong>{line.role === 'user' ? '你' : 'AI'}</strong>
              <span>
                {line.text}
                {line.interrupted && <small>（已打断）</small>}
              </span>
            </div>
          ))
        )}
      </div>

      <div className="admin-voice-test__actions">
        {!isActive ? (
          <button
            type="button"
            className="btn btn-primary"
            data-voice-capture-start="true"
            disabled={!ready || stopping}
            onClick={() => void startTest()}
          >
            <Play size={15} aria-hidden />
            {ended ? '重新试聊' : '开始试聊'}
          </button>
        ) : (
          <>
            {isConnected && (
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => conversation.setMuted(!conversation.isMuted)}
              >
                {conversation.isMuted ? <MicOff size={15} aria-hidden /> : <Mic size={15} aria-hidden />}
                {conversation.isMuted ? '打开麦克风' : '静音'}
              </button>
            )}
            <button
              type="button"
              className="btn btn-outline"
              disabled={stopping}
              onClick={() => void finishTest()}
            >
              <PhoneOff size={15} aria-hidden />
              {stopping ? '正在结束…' : isConnected ? '结束试聊' : '取消连接'}
            </button>
          </>
        )}
      </div>
    </section>
  )
}

export default function AdminVoiceTestStudio(props: Props) {
  return (
    <ConversationProvider key={props.provider}>
      <AdminVoiceTestStudioInner key={props.provider} {...props} />
    </ConversationProvider>
  )
}

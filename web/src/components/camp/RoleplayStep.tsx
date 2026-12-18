import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowRight, CheckCircle2, Circle, Keyboard, Mic, RotateCcw, Send, Square, Volume2 } from 'lucide-react'
import { useSpeakingRecorder, type SpeakingRecording } from '../../hooks/useSpeakingRecorder'
import {
  campApi,
  getApiErrorCode,
  getApiErrorMessage,
  prepareCampAudio,
  speakCampText,
} from '../../lib/camp'
import { toast } from '../../lib/toast'
import type {
  CampRoleplayFinishResponse,
  CampRoleplayStartResponse,
} from '../../types/api'

interface ChatBubble {
  id: string
  role: 'ai' | 'user'
  text: string
  burst?: boolean
  status?: 'sending' | 'failed'
}

const NON_RETRYABLE_AUDIO_CODES = new Set([
  'empty_transcript',
  'unsupported_language',
  'transcript_too_long',
  'audio_too_short',
  'audio_too_large',
  'audio_unsupported',
])

export default function RoleplayStep({
  slug = 'travel',
  day,
  immersiveMode = false,
  onDone,
}: {
  slug?: string
  day: number
  immersiveMode?: boolean
  onDone: () => void
}) {
  const [session, setSession] = useState<CampRoleplayStartResponse | null>(null)
  const [log, setLog] = useState<ChatBubble[]>([])
  const [tasks, setTasks] = useState<Record<string, boolean>>({})
  const [userTurns, setUserTurns] = useState(0)
  const [ended, setEnded] = useState(false)
  const [finishResult, setFinishResult] = useState<CampRoleplayFinishResponse | null>(null)
  const [textMode, setTextMode] = useState(false)
  const [textInput, setTextInput] = useState('')
  const [pendingRetry, setPendingRetry] = useState<{
    bubbleId: string
    text?: string
    recording?: SpeakingRecording
  } | null>(null)
  const [loadingStart, setLoadingStart] = useState(true)
  const [sending, setSending] = useState(false)
  const [pendingVoice, setPendingVoice] = useState(false)
  const [finishing, setFinishing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const bubbleSeqRef = useRef(0)
  const chatEndRef = useRef<HTMLDivElement | null>(null)

  const nextBubbleId = useCallback(() => {
    bubbleSeqRef.current += 1
    return `msg-${bubbleSeqRef.current}`
  }, [])

  useEffect(() => {
    chatEndRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' })
  }, [log, sending])

  const startNewSession = useCallback(async () => {
    setLoadingStart(true)
    setError(null)
    setFinishResult(null)
    setEnded(false)
    setPendingRetry(null)
    setPendingVoice(false)
    setUserTurns(0)
    try {
      const started = await campApi.roleplayStart(day, slug)
      setSession(started)
      const initTasks: Record<string, boolean> = {}
      started.tasks.forEach((t) => {
        initTasks[t.id] = false
      })
      setTasks(initTasks)
      setLog([{ id: nextBubbleId(), role: 'ai', text: started.opening }])
      speakCampText(started.opening)
    } catch (caught) {
      setError(getApiErrorMessage(caught, '暂时无法开启角色扮演，请重试'))
    } finally {
      setLoadingStart(false)
    }
  }, [day, nextBubbleId, slug])

  useEffect(() => {
    void startNewSession()
  }, [startNewSession])

  const finishSession = useCallback(async (sid: string) => {
    setFinishing(true)
    setError(null)
    try {
      const res = await campApi.roleplayFinish(sid, slug)
      setFinishResult(res)
    } catch (caught) {
      setError(getApiErrorMessage(caught, '生成角色扮演点评失败，请重试'))
    } finally {
      setFinishing(false)
    }
  }, [slug])

  const sendTurn = useCallback(async (payload: {
    text?: string
    recording?: SpeakingRecording
    retryBubbleId?: string
  }) => {
    if (!session || sending || ended) return
    const cleanText = payload.text?.trim()
    if (!cleanText && !payload.recording) return

    prepareCampAudio()

    const isRetry = Boolean(payload.retryBubbleId)
    const userBubbleId = payload.retryBubbleId || nextBubbleId()
    const isVoice = Boolean(payload.recording && !cleanText)

    if (isRetry) {
      setLog((prev) => prev.map((m) => (m.id === userBubbleId ? { ...m, status: 'sending' } : m)))
    } else {
      if (cleanText) setTextInput('')
      setLog((prev) => [
        ...prev.filter((m) => m.status !== 'failed'),
        {
          id: userBubbleId,
          role: 'user',
          text: cleanText || '🎙️ 语音消息（识别中…）',
          status: 'sending',
        },
      ])
    }

    setSending(true)
    setPendingVoice(isVoice)
    setError(null)
    setPendingRetry(null)

    try {
      const res = await campApi.roleplayTurn(
        session.session_id,
        cleanText ? { text: cleanText } : { recording: payload.recording },
        slug,
      )
      const aiBubbleId = nextBubbleId()
      setLog((prev) => [
        ...prev.map((m) => (m.id === userBubbleId ? { ...m, text: res.transcript || m.text, status: undefined } : m)),
        { id: aiBubbleId, role: 'ai', text: res.reply, burst: res.complication_fired },
      ])
      setTasks(res.tasks)
      setUserTurns(res.user_turns)
      if (res.complication_fired) {
        toast(`⚡ 突发状况：${res.complication_label || '请注意应对'}`)
      }
      speakCampText(res.reply)
      if (res.ended) {
        setEnded(true)
        await finishSession(session.session_id)
      }
    } catch (caught) {
      const code = getApiErrorCode(caught)
      if (code === 'speaking_unavailable') {
        setLog((prev) => prev.filter((m) => m.id !== userBubbleId))
        setTextMode(true)
        setPendingRetry(null)
        toast('语音识别未配置，已自动切换为打字模式')
      } else if (isVoice && code && NON_RETRYABLE_AUDIO_CODES.has(code)) {
        setLog((prev) => prev.filter((m) => m.id !== userBubbleId))
        setPendingRetry(null)
        setError(getApiErrorMessage(caught, '没有听清，请再试一次或切换打字'))
      } else {
        setLog((prev) => prev.map((m) => (m.id === userBubbleId ? { ...m, status: 'failed' } : m)))
        setPendingRetry({ bubbleId: userBubbleId, text: cleanText, recording: payload.recording })
        setError(getApiErrorMessage(caught, 'AI 暂时没有回应，请重试'))
      }
    } finally {
      setSending(false)
      setPendingVoice(false)
    }
  }, [ended, finishSession, nextBubbleId, sending, session])

  const recorder = useSpeakingRecorder({
    onComplete: (rec) => {
      void sendTurn({ recording: rec })
    },
    maxDurationMs: 30_000,
  })

  if (loadingStart) {
    return <div className="camp-card">正在准备{immersiveMode ? '结营全程模拟' : '场景角色扮演'}…</div>
  }

  if (!session) {
    return (
      <div className="camp-card">
        <div className="camp-tip-box camp-tip-box--warn">{error || '无法连接角色扮演'}</div>
        <button
          type="button"
          className="camp-btn camp-btn--primary"
          style={{ marginTop: 12 }}
          onClick={() => void startNewSession()}
        >
          重试开始
        </button>
      </div>
    )
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div className="camp-card--flat">
        <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
          <strong style={{ fontSize: 13 }}>🎯 任务清单（全部达成即通关）</strong>
          <span className="hint" style={{ fontSize: 11 }}>
            {immersiveMode ? '沉浸模式 · 6 站串联' : `第 ${userTurns}/${session.max_user_turns} 轮`}
          </span>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
          {session.tasks.map((t) => {
            const ok = Boolean(tasks[t.id])
            return (
              <div
                key={t.id}
                className="row"
                style={{
                  gap: 6,
                  fontSize: 12,
                  color: ok ? 'var(--color-success)' : 'var(--color-text-secondary)',
                  fontWeight: ok ? 700 : 500,
                }}
              >
                {ok ? <CheckCircle2 size={14} /> : <Circle size={14} />}
                <span>{t.label_zh}</span>
              </div>
            )
          })}
        </div>
        {session.lifesaver_hint && (
          <div className="hint" style={{ fontSize: 11, marginTop: 8 }}>
            💡 {session.lifesaver_hint}
          </div>
        )}
      </div>

      <div className="camp-chat-log" aria-live="polite">
        {log.map((msg) => (
          <div
            key={msg.id}
            className={`camp-bubble ${msg.role === 'ai' ? 'camp-bubble--ai' : 'camp-bubble--me'}${msg.burst ? ' is-burst' : ''}${msg.status ? ` is-${msg.status}` : ''}`}
          >
            <div>{msg.text}</div>
            {msg.status === 'failed' && (
              <div className="camp-bubble__status">发送失败，可点击下方重试</div>
            )}
            {msg.role === 'ai' && (
              <button
                type="button"
                className="text-action"
                style={{ fontSize: 11, marginTop: 4 }}
                aria-label="重播这句话"
                onClick={() => speakCampText(msg.text)}
              >
                <Volume2 size={12} /> 重播
              </button>
            )}
          </div>
        ))}
        {sending && (
          <div className="camp-bubble camp-bubble--ai is-typing">
            {pendingVoice ? '正在识别语音并等待对方回复…' : '对方正在回复…'}
          </div>
        )}
        <div ref={chatEndRef} />
      </div>

      {(error || recorder.error) && (
        <div className="camp-tip-box camp-tip-box--warn" role="alert">
          <div>{error || recorder.error}</div>
          {pendingRetry && (
            <button
              type="button"
              className="camp-btn camp-btn--ghost"
              style={{ marginTop: 8, padding: '6px 12px', fontSize: 12 }}
              disabled={sending}
              onClick={() => void sendTurn({
                text: pendingRetry.text,
                recording: pendingRetry.recording,
                retryBubbleId: pendingRetry.bubbleId,
              })}
            >
              <RotateCcw size={13} /> 重试这一轮
            </button>
          )}
        </div>
      )}

      {finishResult ? (
        <div className="camp-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
            <strong style={{ fontSize: 16 }}>
              {finishResult.passed ? '🎉 对话通关！任务全部达成' : '任务未全部完成'}
            </strong>
            <strong style={{ fontSize: 24, color: 'var(--color-primary)' }}>{finishResult.score}</strong>
          </div>
          {finishResult.corrections.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {finishResult.corrections.map((c, idx) => (
                <div key={idx} className="camp-tip-box camp-tip-box--reply" style={{ fontSize: 12 }}>
                  <div>原句：<span style={{ textDecoration: 'line-through' }}>{c.said}</span> → <strong>{c.better}</strong></div>
                  <div className="hint">{c.why_zh}</div>
                </div>
              ))}
            </div>
          )}
          <div style={{ fontSize: 12, color: 'var(--color-success)', fontWeight: 600 }}>
            💡 {finishResult.rescue_zh}
          </div>
          {finishResult.passed ? (
            <button
              type="button"
              className="camp-btn camp-btn--primary camp-btn--block"
              onClick={onDone}
            >
              继续下一步 <ArrowRight size={15} />
            </button>
          ) : (
            <button
              type="button"
              className="camp-btn camp-btn--primary camp-btn--block"
              onClick={() => void startNewSession()}
            >
              <RotateCcw size={15} /> 任务未全部完成，再来一次
            </button>
          )}
        </div>
      ) : ended ? (
        <div className="camp-card">
          {finishing ? '正在生成本场点评…' : (
            <button
              type="button"
              className="camp-btn camp-btn--primary camp-btn--block"
              onClick={() => void finishSession(session.session_id)}
            >
              生成本场点评
            </button>
          )}
        </div>
      ) : (
        <div className="camp-card--flat">
          <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
            <span className="hint" style={{ fontSize: 12 }}>
              {textMode ? '⌨️ 打字模式' : '🎙️ 语音模式'}
            </span>
            <div className="row" style={{ gap: 10 }}>
              <button
                type="button"
                className="text-action"
                style={{ fontSize: 12 }}
                onClick={() => setTextMode((v) => !v)}
              >
                <Keyboard size={13} />
                {textMode ? '切回语音' : '切换打字'}
              </button>
              {userTurns >= 1 && (
                <button
                  type="button"
                  className="text-action"
                  style={{ fontSize: 12 }}
                  disabled={sending || finishing}
                  onClick={() => {
                    setEnded(true)
                    void finishSession(session.session_id)
                  }}
                >
                  结束对话
                </button>
              )}
            </div>
          </div>

          {textMode ? (
            <div className="row" style={{ gap: 8 }}>
              <input
                type="text"
                value={textInput}
                placeholder="输入你要回复的英文..."
                aria-label="角色扮演回复输入"
                style={{
                  flex: 1,
                  padding: '9px 12px',
                  borderRadius: 8,
                  border: '1.5px solid var(--color-border-strong)',
                  background: 'var(--color-bg)',
                }}
                onChange={(e) => setTextInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !sending && textInput.trim()) {
                    void sendTurn({ text: textInput.trim() })
                  }
                }}
              />
              <button
                type="button"
                className="camp-btn camp-btn--primary"
                disabled={!textInput.trim() || sending}
                onClick={() => void sendTurn({ text: textInput.trim() })}
              >
                <Send size={15} />
              </button>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}>
              <button
                type="button"
                className={`camp-round-btn${recorder.state === 'recording' ? ' is-recording' : ''}`}
                aria-label={recorder.state === 'recording' ? '发送语音' : '按住或点击说话'}
                disabled={sending || recorder.state === 'stopping' || recorder.state === 'requesting'}
                onClick={() => {
                  if (recorder.state === 'recording') recorder.stop()
                  else void recorder.start()
                }}
              >
                {recorder.state === 'recording' ? <Square size={22} /> : <Mic size={24} />}
              </button>
              <span className="hint" style={{ fontSize: 11 }}>
                {recorder.state === 'recording'
                  ? `录音中 ${(recorder.elapsedMs / 1000).toFixed(1)}s · 点击发送`
                  : '点击说话，系统自动转写并让 AI 回复'}
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

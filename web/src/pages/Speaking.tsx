import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { safeBack } from '../lib/navigation'
import {
  ArrowRight, CheckCircle2, ChevronDown, ChevronUp, Keyboard, LoaderCircle, Mic,
  LockKeyhole, Pause, Play, RotateCcw, Send, Square, Volume2, X,
} from 'lucide-react'
import { ApiError, api } from '../lib/api'
import { acquirePlaybackAudioSession, notifyPlaybackAttemptForHints } from '../lib/audio'
import { useApi } from '../hooks/useApi'
import { useSpeakingRecorder, type SpeakingRecording } from '../hooks/useSpeakingRecorder'
import type {
  SpeakingAttemptResult, SpeakingDimensionScores, SpeakingFeedback,
  SpeakingCategoryList, SpeakingCategorySummary, SpeakingSession, SpeakingSummary,
} from '../types/api'
import { EmptyState, ErrorState, LoadingDots } from '../components/States'
import AIStageProgress, {
  SPEAKING_ATTEMPT_STAGES,
  SPEAKING_SUMMARY_STAGES,
  SPEAKING_TEXT_ATTEMPT_STAGES,
} from '../components/AIStageProgress'
import PageHeader from '../components/PageHeader'
import PracticeTabs from '../components/PracticeTabs'
import Navbar from '../components/Navbar'
import SentenceFavoriteStar from '../components/SentenceFavoriteStar'
import './Speaking.css'

const DIMENSIONS: { key: keyof SpeakingDimensionScores; label: string; max: number }[] = [
  { key: 'semantic_accuracy', label: '语义准确', max: 30 },
  { key: 'grammar', label: '语法', max: 25 },
  { key: 'expression_flow', label: '表达流畅度（文字）', max: 20 },
  { key: 'naturalness', label: '自然地道', max: 15 },
  { key: 'context_fit', label: '场景得体', max: 10 },
]

function difficultyLabel(value: string) {
  if (value === 'basic') return '基础'
  if (value === 'intermediate') return '进阶'
  if (value === 'advanced') return '挑战'
  if (value === 'mixed') return '混合难度'
  return value
}

function registerLabel(value: string) {
  if (value === 'casual') return '轻松口语'
  if (value === 'neutral') return '日常口语'
  if (value === 'polite') return '礼貌表达'
  if (value === 'formal') return '正式表达'
  return value
}

function categoryStatusLabel(status: SpeakingCategorySummary['status']) {
  if (status === 'preparing') return '题库准备中'
  if (status === 'service_unavailable') return '服务暂不可用'
  return '可练习'
}

function createSpeakingAttemptId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16)
    const v = c === 'x' ? r : (r & 0x3) | 0x8
    return v.toString(16)
  })
}

function errorMessage(caught: unknown, fallback: string) {
  return caught instanceof ApiError ? caught.message : fallback
}

function scoreTone(score: number) {
  if (score >= 90) return 'excellent'
  if (score >= 75) return 'good'
  if (score >= 60) return 'improving'
  return 'retry'
}

function ScoreDimensions({ scores }: { scores: SpeakingDimensionScores }) {
  return (
    <dl className="speaking-dimensions">
      {DIMENSIONS.map(({ key, label, max }) => (
        <div className="speaking-dimension" key={key}>
          <dt>{label}</dt>
          <dd>{scores[key]}<span>/{max}</span></dd>
          <div className="speaking-dimension__track" aria-hidden="true">
            <i style={{ width: `${Math.min(100, (scores[key] / max) * 100)}%` }} />
          </div>
        </div>
      ))}
    </dl>
  )
}

function Diagnoses({ feedback, promptZh }: { feedback: SpeakingFeedback; promptZh?: string | null }) {
  const [expanded, setExpanded] = useState<number | null>(0)
  if (feedback.diagnoses.length === 0) {
    return <p className="speaking-feedback__clear">这句没有需要修改的主要问题。</p>
  }
  return (
    <div className="speaking-diagnoses">
      {feedback.diagnoses.map((diagnosis, index) => {
        const open = expanded === index
        return (
          <article className="speaking-diagnosis" key={`${diagnosis.original}-${index}`}>
            <button
              type="button"
              className="speaking-diagnosis__head"
              aria-expanded={open}
              onClick={() => setExpanded((current) => current === index ? null : index)}
            >
              <span className="speaking-diagnosis__index">{String(index + 1).padStart(2, '0')}</span>
              <span className="speaking-diagnosis__main">
                <span className="speaking-diagnosis__original" lang="en">{diagnosis.original}</span>
                <span className="speaking-diagnosis__problem">{diagnosis.problem_zh}</span>
              </span>
              {open ? <ChevronUp size={18} aria-hidden /> : <ChevronDown size={18} aria-hidden />}
            </button>
            {open && diagnosis.contrast && (
              <div className="speaking-contrast">
                <div className="speaking-contrast__pair">
                  <span><small>你的选择</small><b lang="en">{diagnosis.contrast.user_option}</b></span>
                  <span><small>更合适</small><b lang="en">{diagnosis.contrast.correct_option}</b></span>
                </div>
                <p>{diagnosis.contrast.difference_zh}</p>
                <div className="speaking-contrast__examples">
                  <p>
                    <span>正确例句</span>
                    <span className="speaking-contrast__example-row">
                      <b lang="en">{diagnosis.contrast.correct_example}</b>
                      <SentenceFavoriteStar
                        text={diagnosis.contrast.correct_example}
                        translation={promptZh}
                        note={diagnosis.contrast.difference_zh}
                        sourceType="speaking"
                        sourceLabel="口语翻译 · 辨析例句"
                        size={13}
                      />
                    </span>
                  </p>
                  <p><span>你的用法可用时</span><b lang="en">{diagnosis.contrast.user_example}</b></p>
                </div>
              </div>
            )}
          </article>
        )
      })}
    </div>
  )
}

type SpeakingPlaybackPhase = 'idle' | 'loading' | 'playing' | 'paused'

function PlaybackButton({
  label,
  phase,
  onClick,
}: {
  label: string
  phase: SpeakingPlaybackPhase
  onClick: () => void
}) {
  const isLoading = phase === 'loading'
  const isPlaying = phase === 'playing'
  const isPaused = phase === 'paused'
  const ariaLabel = isLoading
    ? `取消合成${label}`
    : isPlaying
      ? `暂停${label}`
      : isPaused
        ? `继续播放${label}`
        : `播放${label}`
  const text = isLoading ? '合成中…' : isPlaying ? '暂停' : isPaused ? '继续' : label
  return (
    <button
      type="button"
      className={`speaking-play${phase !== 'idle' ? ` is-${phase}` : ''}${isPlaying ? ' is-playing' : ''}`}
      aria-label={ariaLabel}
      title={ariaLabel}
      onClick={onClick}
    >
      {isLoading ? (
        <LoaderCircle size={17} className="speaking-spin" />
      ) : isPlaying ? (
        <Pause size={17} />
      ) : (
        <Play size={17} />
      )}
      <span>{text}</span>
    </button>
  )
}

function FeedbackPanel({
  attempt,
  playingKey,
  playbackPhase,
  onPlay,
  promptZh,
  categoryTitle,
}: {
  attempt: SpeakingAttemptResult
  playingKey: string | null
  playbackPhase: SpeakingPlaybackPhase
  onPlay: (variant: 'corrected' | 'natural' | 'alternative', index?: number) => void
  promptZh?: string | null
  categoryTitle?: string | null
}) {
  const feedback = attempt.feedback
  return (
    <section className="speaking-feedback" aria-label="本句评价">
      <header className="speaking-feedback__score">
        <div className={`speaking-score speaking-score--${scoreTone(feedback.score)}`}>
          <strong>{feedback.score}</strong><span>/100</span>
        </div>
        <div className="speaking-feedback__summary">
          <span className="speaking-feedback__eyebrow">本句反馈</span>
          <p>{feedback.overall_comment_zh}</p>
        </div>
      </header>

      <div className="speaking-transcript">
        <div className="speaking-transcript__head">
          <span>你的表达</span>
          {attempt.input_mode && (
            <span className="speaking-transcript__mode">
              {attempt.input_mode === 'text' ? '文字输入' : '语音转写'}
            </span>
          )}
        </div>
        <p lang="en">{attempt.transcript}</p>
      </div>

      <ScoreDimensions scores={feedback.dimension_scores} />

      <div className="speaking-copy-block speaking-copy-block--primary">
        <div className="speaking-copy-block__head">
          <span>最小修改</span>
          <div className="speaking-copy-block__actions">
            <SentenceFavoriteStar
              text={feedback.corrected_translation}
              translation={promptZh}
              note={attempt.transcript ? `原表达：${attempt.transcript}` : feedback.overall_comment_zh}
              sourceType="speaking"
              sourceLabel="口语翻译 · 最小修改"
              size={13}
            />
            <PlaybackButton
              label="最小修改"
              phase={playingKey === 'corrected' ? playbackPhase : 'idle'}
              onClick={() => onPlay('corrected')}
            />
          </div>
        </div>
        <p lang="en">{feedback.corrected_translation}</p>
      </div>

      <div className="speaking-copy-block">
        <div className="speaking-copy-block__head">
          <span>最自然表达</span>
          <div className="speaking-copy-block__actions">
            <SentenceFavoriteStar
              text={feedback.most_natural_version}
              translation={promptZh}
              note={feedback.overall_comment_zh}
              sourceType="speaking"
              sourceLabel="口语翻译 · 地道表达"
              size={13}
            />
            <PlaybackButton
              label="最自然表达"
              phase={playingKey === 'natural' ? playbackPhase : 'idle'}
              onClick={() => onPlay('natural')}
            />
          </div>
        </div>
        <p lang="en">{feedback.most_natural_version}</p>
      </div>

      {feedback.alternative_versions.map((version, index) => (
        <div className="speaking-copy-block" key={version}>
          <div className="speaking-copy-block__head">
            <span>替代表达 {index + 1}</span>
            <div className="speaking-copy-block__actions">
              <SentenceFavoriteStar
                text={version}
                translation={promptZh}
                note={categoryTitle ?? feedback.overall_comment_zh}
                sourceType="speaking"
                sourceLabel="口语翻译 · 替代表达"
                size={13}
              />
              <PlaybackButton
                label={`替代表达 ${index + 1}`}
                phase={playingKey === `alternative-${index}` ? playbackPhase : 'idle'}
                onClick={() => onPlay('alternative', index)}
              />
            </div>
          </div>
          <p lang="en">{version}</p>
        </div>
      ))}

      <div className="speaking-feedback__section">
        <h3>关键问题</h3>
        <Diagnoses feedback={feedback} promptZh={promptZh} />
      </div>

      <div className="speaking-retry-focus">
        <span>下一遍只注意</span>
        <p>{feedback.retry_focus}</p>
      </div>

      <footer className="speaking-model">
        <Volume2 size={14} aria-hidden />
        <span>评价模型：{attempt.evaluator.is_deepseek ? 'DeepSeek' : attempt.evaluator.model || '未记录'}</span>
      </footer>
    </section>
  )
}

function SummaryPanel({
  summary,
  categoryTitle,
  summaryStatus,
  model,
  retrying,
  onRetry,
  onPractice,
  onBack,
  canPractice,
}: {
  summary: SpeakingSummary
  categoryTitle: string
  summaryStatus: 'pending' | 'ready' | 'failed' | null
  model?: string | null
  retrying: boolean
  onRetry: () => void
  onPractice: () => void
  onBack: () => void
  canPractice: boolean
}) {
  return (
    <main className="speaking-summary">
      <header className="speaking-summary__hero">
        <div>
          <span className="speaking-kicker">本轮完成</span>
          <h1>{categoryTitle}</h1>
          <p>{summary.strengths[0]}</p>
        </div>
        <div className={`speaking-summary__score speaking-score--${scoreTone(summary.score)}`}>
          <strong>{summary.score}</strong><span>本轮均分</span>
        </div>
      </header>

      <section className="speaking-summary__band" aria-labelledby="speaking-dimensions-title">
        <div className="speaking-section-heading">
          <h2 id="speaking-dimensions-title">十句整体表现</h2>
          <span>按每句最佳成绩计算</span>
        </div>
        <ScoreDimensions scores={summary.dimension_scores} />
      </section>

      <div className="speaking-summary__columns">
        <section>
          <div className="speaking-section-heading"><h2>做得好的地方</h2></div>
          <ul className="speaking-summary__list speaking-summary__list--good">
            {summary.strengths.map((item) => (
              <li key={item}><CheckCircle2 size={17} aria-hidden />{item}</li>
            ))}
          </ul>
        </section>
        <section>
          <div className="speaking-section-heading"><h2>重复出现的问题</h2></div>
          {summary.recurring_problems.length ? (
            <ul className="speaking-summary__list">
              {summary.recurring_problems.map((item) => <li key={item}>{item}</li>)}
            </ul>
          ) : <p className="speaking-summary__empty">这一轮没有明显的重复问题。</p>}
        </section>
      </div>

      <section className="speaking-summary__band">
        <div className="speaking-section-heading">
          <h2>建议再练</h2>
          <span>{summary.recap_prompts.length} 句</span>
        </div>
        <ol className="speaking-recap">
          {summary.recap_prompts.map((prompt) => (
            <li key={prompt.sequence}>
              <span>{String(prompt.sequence).padStart(2, '0')}</span>
              <p>{prompt.chinese_text}</p>
              <b>{prompt.score} 分</b>
            </li>
          ))}
        </ol>
      </section>

      {summaryStatus === 'failed' && (
        <div className="speaking-summary__retry" role="status">
          {retrying ? (
            <AIStageProgress
              compact
              title="AI 正在重新生成复盘讲解"
              estimateText="约 6–15 秒"
              stages={SPEAKING_SUMMARY_STAGES}
            />
          ) : (
            <>
              <span>复盘讲解暂未生成，分数和重练建议仍然有效。</span>
              <button type="button" className="btn btn-outline btn-sm" onClick={onRetry} disabled={retrying}>
                <RotateCcw size={15} />
                重试讲解
              </button>
            </>
          )}
        </div>
      )}

      <footer className="speaking-summary__actions">
        <div className="speaking-summary__action-buttons">
          {canPractice && (
            <button type="button" className="btn btn-primary" onClick={onPractice}>
              <RotateCcw size={17} aria-hidden />继续练本类 10 句
              <ArrowRight size={17} aria-hidden />
            </button>
          )}
          <button type="button" className="btn btn-outline" onClick={onBack}>
            返回主题列表
          </button>
        </div>
        <span>评价模型：{summaryStatus === 'ready' && model ? (model.toLowerCase().includes('deepseek') ? 'DeepSeek' : model) : '未记录'}</span>
      </footer>
    </main>
  )
}

export function SpeakingSessionPage() {
  const { sessionId = '' } = useParams()
  const navigate = useNavigate()
  const location = useLocation()
  const sessionState = useApi<SpeakingSession>(
    () => api.get<SpeakingSession>(`/speaking/sessions/${sessionId}`),
    [sessionId],
  )
  const [session, setSession] = useState<SpeakingSession | null>(null)
  const [attempt, setAttempt] = useState<SpeakingAttemptResult | null>(null)
  const [inputMode, setInputMode] = useState<'voice' | 'text'>('voice')
  const [textInput, setTextInput] = useState('')
  const [pendingRecording, setPendingRecording] = useState<SpeakingRecording | null>(null)
  const [pendingTextAttempt, setPendingTextAttempt] = useState<{ text: string; clientAttemptId: string } | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [submittingMode, setSubmittingMode] = useState<'voice' | 'text' | null>(null)
  const [submitStartedAtMs, setSubmitStartedAtMs] = useState<number | undefined>(undefined)
  const [advancing, setAdvancing] = useState(false)
  const [advancingStartedAtMs, setAdvancingStartedAtMs] = useState<number | undefined>(undefined)
  const [retryingSummary, setRetryingSummary] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [playingKey, setPlayingKey] = useState<string | null>(null)
  const [playbackPhase, setPlaybackPhase] = useState<SpeakingPlaybackPhase>('idle')
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const objectUrlRef = useRef<string | null>(null)
  const playbackLeaseRef = useRef<(() => void) | null>(null)
  const textInputRef = useRef<HTMLTextAreaElement | null>(null)

  const releasePlaybackLease = useCallback(() => {
    const release = playbackLeaseRef.current
    playbackLeaseRef.current = null
    release?.()
  }, [])

  const stopPlayback = useCallback(() => {
    audioRef.current?.pause()
    if (audioRef.current) audioRef.current.currentTime = 0
    if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current)
    objectUrlRef.current = null
    releasePlaybackLease()
    setPlayingKey(null)
    setPlaybackPhase('idle')
  }, [releasePlaybackLease])

  const submitRecording = useCallback(async (recording: NonNullable<typeof pendingRecording>) => {
    if (!session?.prompt || submitting) return
    setPendingRecording(recording)
    setPendingTextAttempt(null)
    setSubmitStartedAtMs(Date.now())
    setSubmitting(true)
    setSubmittingMode('voice')
    setError(null)
    setNotice(null)
    const form = new FormData()
    form.append('prompt_id', String(session.prompt.prompt_id))
    form.append('client_attempt_id', recording.clientAttemptId)
    form.append('duration_ms', String(recording.durationMs))
    const extension = recording.mimeType.includes('mp4') ? 'm4a'
      : recording.mimeType.includes('ogg') ? 'ogg'
        : recording.mimeType.includes('mpeg') ? 'mp3' : 'webm'
    form.append('audio', recording.blob, `speech.${extension}`)
    try {
      const result = await api.postForm<SpeakingAttemptResult>(
        `/speaking/sessions/${session.session_id}/attempts`,
        form,
      )
      setAttempt(result)
      setPendingRecording(null)
    } catch (caught) {
      const retryable = !(caught instanceof ApiError)
        || caught.status === 0
        || caught.status >= 500
        || caught.status === 429
        || caught.status === 408
        || caught.status === 409
      if (!retryable) setPendingRecording(null)
      setError(errorMessage(caught, '评价生成失败，请重试'))
    } finally {
      setSubmitting(false)
      setSubmittingMode(null)
      setSubmitStartedAtMs(undefined)
    }
  }, [session, submitting])

  const submitText = useCallback(async (retryPayload?: { text: string; clientAttemptId: string }) => {
    const trimmed = (retryPayload?.text ?? textInput).trim()
    if (!trimmed || !session?.prompt || submitting || advancing) return
    stopPlayback()
    const payload = {
      text: trimmed,
      clientAttemptId: retryPayload?.clientAttemptId ?? createSpeakingAttemptId(),
    }
    setPendingTextAttempt(payload)
    setPendingRecording(null)
    setSubmitStartedAtMs(Date.now())
    setSubmitting(true)
    setSubmittingMode('text')
    setError(null)
    setNotice(null)
    const form = new FormData()
    form.append('prompt_id', String(session.prompt.prompt_id))
    form.append('client_attempt_id', payload.clientAttemptId)
    form.append('text', trimmed)
    try {
      const result = await api.postForm<SpeakingAttemptResult>(
        `/speaking/sessions/${session.session_id}/attempts`,
        form,
      )
      setAttempt(result)
      setPendingTextAttempt(null)
    } catch (caught) {
      const retryable = !(caught instanceof ApiError)
        || caught.status === 0
        || caught.status >= 500
        || caught.status === 429
        || caught.status === 408
        || caught.status === 409
      if (!retryable) setPendingTextAttempt(null)
      setError(errorMessage(caught, '评价生成失败，请重试'))
    } finally {
      setSubmitting(false)
      setSubmittingMode(null)
      setSubmitStartedAtMs(undefined)
    }
  }, [advancing, session, stopPlayback, submitting, textInput])

  const recorder = useSpeakingRecorder({
    instant: true,
    keepWarm: true,
    onComplete: (recording) => { void submitRecording(recording) },
  })
  const releaseWarmRecorder = recorder.releaseWarm

  useEffect(() => {
    if (session?.status === 'completed' && session.summary) {
      releaseWarmRecorder()
    }
  }, [releaseWarmRecorder, session?.status, session?.summary])

  useEffect(() => {
    if (!sessionState.data) return
    // The authenticated fetch owns the initial session snapshot.
    // oxlint-disable-next-line react/set-state-in-effect
    setSession(sessionState.data)
    // oxlint-disable-next-line react/set-state-in-effect
    setAttempt(sessionState.data.attempt)
  }, [sessionState.data])

  useEffect(() => () => {
    releasePlaybackLease()
    if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current)
  }, [releasePlaybackLease])

  const beginRecording = async () => {
    stopPlayback()
    setError(null)
    setNotice(null)
    setAttempt(null)
    await recorder.start()
  }

  const switchInputMode = (nextMode: 'voice' | 'text') => {
    if (nextMode === inputMode || submitting || advancing || recorder.state === 'requesting' || recorder.state === 'stopping') return
    stopPlayback()
    setError(null)
    setNotice(null)
    if (nextMode === 'text') {
      recorder.cancel()
      releaseWarmRecorder()
      setPendingRecording(null)
      setInputMode('text')
      requestAnimationFrame(() => textInputRef.current?.focus())
    } else {
      setInputMode('voice')
    }
  }

  const reRecord = () => {
    stopPlayback()
    if (inputMode === 'voice') recorder.cancel()
    setAttempt(null)
    setPendingRecording(null)
    setPendingTextAttempt(null)
    setError(null)
    setNotice(null)
    if (inputMode === 'text') {
      requestAnimationFrame(() => textInputRef.current?.focus())
    }
  }

  const next = async () => {
    if (!session || !attempt || advancing) return
    stopPlayback()
    setAdvancingStartedAtMs(Date.now())
    setAdvancing(true)
    setError(null)
    try {
      const nextSession = await api.post<SpeakingSession>(`/speaking/sessions/${session.session_id}/advance`)
      setSession(nextSession)
      setAttempt(nextSession.attempt)
      setTextInput('')
      setPendingRecording(null)
      setPendingTextAttempt(null)
      setNotice(null)
    } catch (caught) {
      setError(errorMessage(caught, '暂时无法进入下一句，请重试'))
    } finally {
      setAdvancing(false)
      setAdvancingStartedAtMs(undefined)
    }
  }

  const play = async (variant: 'corrected' | 'natural' | 'alternative', alternativeIndex?: number) => {
    if (!attempt) return
    const key = variant === 'alternative' ? `alternative-${alternativeIndex ?? 0}` : variant
    const audioEl = audioRef.current
    if (playingKey === key) {
      if (playbackPhase === 'loading') {
        stopPlayback()
        return
      }
      if (playbackPhase === 'playing' && audioEl) {
        audioEl.pause()
        setPlaybackPhase('paused')
        return
      }
      if (playbackPhase === 'paused' && audioEl) {
        try {
          await audioEl.play()
          setPlaybackPhase('playing')
        } catch {
          stopPlayback()
          setNotice('示范音暂时无法继续播放，请重试')
        }
        return
      }
    }
    const lease = acquirePlaybackAudioSession()
    stopPlayback()
    playbackLeaseRef.current = lease.release
    setPlayingKey(key)
    setPlaybackPhase('loading')
    setNotice(null)
    try {
      const [blob, readyInfo] = await Promise.all([
        api.postAudio(`/speaking/attempts/${attempt.attempt_id}/playback`, {
          variant,
          ...(variant === 'alternative' ? { alternative_index: alternativeIndex ?? 0 } : {}),
        }),
        lease.ready,
      ])
      if (playbackLeaseRef.current !== lease.release) {
        lease.release()
        return
      }
      notifyPlaybackAttemptForHints(`speaking:${attempt.attempt_id}:${key}`, {
        userInitiated: true,
        mediaMuted: readyInfo.mediaMuted,
      })
      const url = URL.createObjectURL(blob)
      objectUrlRef.current = url
      const audio = audioRef.current
      if (!audio) throw new Error('audio element unavailable')
      audio.src = url
      await audio.play()
      if (playbackLeaseRef.current === lease.release) {
        setPlaybackPhase('playing')
      }
    } catch (caught) {
      if (playbackLeaseRef.current === lease.release) {
        stopPlayback()
      } else {
        lease.release()
      }
      setNotice(errorMessage(caught, '示范音暂时无法播放，请重试'))
    }
  }

  const retrySummary = async () => {
    if (!session || retryingSummary) return
    setRetryingSummary(true)
    setError(null)
    try {
      const updated = await api.post<SpeakingSession>(`/speaking/sessions/${session.session_id}/summary/retry`)
      setSession(updated)
    } catch (caught) {
      setError(errorMessage(caught, '复盘讲解生成失败，请重试'))
    } finally {
      setRetryingSummary(false)
    }
  }

  const practiceAgain = async () => {
    if (!session || !session.category?.key) return
    setError(null)
    try {
      const nextSession = await api.post<SpeakingSession>('/speaking/sessions', {
        category_key: session.category.key,
      })
      navigate(`/practice/speaking/${nextSession.session_id}`, { replace: true })
    } catch (caught) {
      setError(errorMessage(caught, '暂时无法开始新一轮，请重试'))
    }
  }

  if (sessionState.loading && !session) return <div className="page speaking-page"><LoadingDots /></div>
  if (sessionState.error && sessionState.error !== '__AUTH__' && !session) {
    return (
      <div className="page speaking-page">
        <Navbar title="口语翻译" onBack={() => safeBack(navigate, location, '/practice/speaking')} />
        <ErrorState message={sessionState.error} onRetry={sessionState.refresh} />
      </div>
    )
  }
  if (!session) return null
  const categoryTitle = session.category?.title || session.scene.title
  const canPracticeAgain = Boolean(
    session.category?.key && session.category.key !== 'hotel-check-in',
  )

  if (session.status === 'completed' && session.summary) {
    return (
      <div className="page speaking-page speaking-page--summary">
        <Navbar title="本轮复盘" onBack={() => safeBack(navigate, location, '/practice/speaking')} />
        {error && <p className="speaking-alert" role="alert">{error}</p>}
        <SummaryPanel
          summary={session.summary}
          categoryTitle={categoryTitle}
          summaryStatus={session.summary_status}
          model={session.summary_model}
          retrying={retryingSummary}
          onRetry={() => void retrySummary()}
          onPractice={() => void practiceAgain()}
          onBack={() => safeBack(navigate, location, '/practice/speaking')}
          canPractice={canPracticeAgain}
        />
      </div>
    )
  }

  const prompt = session.prompt
  if (!prompt) return null
  const isRecording = recorder.state === 'recording'
  const isRequesting = recorder.state === 'requesting'
  const isStopping = recorder.state === 'stopping'
  const progress = Math.max(0, Math.min(100, (session.current_sequence / session.total_sequences) * 100))
  const visibleError = error || recorder.error

  return (
    <div className="page speaking-page speaking-page--session">
      <Navbar title={categoryTitle} onBack={() => safeBack(navigate, location, '/practice/speaking')} />
      <header className="speaking-progress">
        <div>
          <span>第 {session.current_sequence} 句</span>
          <span>共 {session.total_sequences} 句</span>
        </div>
        <div className="speaking-progress__track" role="progressbar" aria-label="练习进度" aria-valuemin={1} aria-valuemax={10} aria-valuenow={session.current_sequence}>
          <i style={{ width: `${progress}%` }} />
        </div>
      </header>

      <div className="speaking-workbench">
        <section className="speaking-prompt" aria-label="本句中文">
          <div className="speaking-prompt__meta">
            {(prompt.subscene_tags || []).map((tag) => <span key={tag}>{tag}</span>)}
            <span>{registerLabel(prompt.register || session.scene.register)}</span>
            <span>{difficultyLabel(prompt.difficulty || session.scene.difficulty)}</span>
          </div>
          <blockquote>{prompt.chinese_text}</blockquote>
          <div className="speaking-prompt__intent">
            <span>这一句要完成</span>
            <p>{prompt.communicative_intent}</p>
          </div>

          <div className="speaking-capture">
            <div className="speaking-input-mode" role="tablist" aria-label="作答方式">
              <button
                type="button"
                role="tab"
                aria-selected={inputMode === 'voice'}
                className={`speaking-input-mode__btn${inputMode === 'voice' ? ' is-active' : ''}`}
                disabled={submitting || advancing || isRequesting || isStopping}
                onClick={() => switchInputMode('voice')}
              >
                <Mic size={14} aria-hidden />
                <span>语音作答</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={inputMode === 'text'}
                className={`speaking-input-mode__btn${inputMode === 'text' ? ' is-active' : ''}`}
                disabled={submitting || advancing || isRequesting || isStopping}
                onClick={() => switchInputMode('text')}
              >
                <Keyboard size={14} aria-hidden />
                <span>文字输入</span>
              </button>
            </div>

            {inputMode === 'voice' ? (
              <div className={`speaking-recorder is-${recorder.state}`}>
                <button
                  type="button"
                  className="speaking-recorder__button"
                  data-voice-capture-start="true"
                  aria-label={isRecording ? '停止录音' : isStopping ? '正在整理录音' : isRequesting ? '正在准备麦克风' : '开始录音'}
                  title={isRecording ? '停止录音' : isStopping ? '正在整理录音' : isRequesting ? '正在准备麦克风' : '开始录音'}
                  disabled={submitting || advancing || isRequesting || isStopping}
                  onClick={() => {
                    if (isRecording) recorder.stop()
                    else void beginRecording()
                  }}
                >
                  {isRequesting || isStopping || submitting ? (
                    <LoaderCircle size={34} className="speaking-spin" aria-hidden />
                  ) : isRecording ? (
                    <Square size={28} fill="currentColor" aria-hidden />
                  ) : (
                    <Mic size={34} aria-hidden />
                  )}
                </button>
                <div className="speaking-recorder__status" role="status">
                  {submitting ? (
                    <><strong>AI 正在转写并评价</strong><span>详见右侧分析进度</span></>
                  ) : isStopping ? (
                    <><strong>正在整理录音</strong><span>即将开始转写与打分</span></>
                  ) : isRequesting ? (
                    <>
                      <strong>正在开启麦克风</strong>
                      <span>{recorder.slowPermissionHint ? '请允许麦克风权限，授权后将立即开始' : '首次开启后本轮保持热复用'}</span>
                    </>
                  ) : isRecording ? (
                    <>
                      <div className="speaking-recorder__timer">
                        <strong>{Math.floor(recorder.elapsedMs / 1000)}.{Math.floor(recorder.elapsedMs % 1000 / 100)} 秒</strong>
                        <span className="speaking-mic-meter" aria-hidden="true">
                          {[0.2, 0.42, 0.65, 0.88].map((threshold, idx) => (
                            <i
                              key={idx}
                              className={recorder.level >= threshold ? 'is-active' : undefined}
                            />
                          ))}
                        </span>
                      </div>
                      <span>最长 30 秒，说完点击方框结束</span>
                    </>
                  ) : (
                    <><strong>录下这句英文</strong><span>点击麦克风即点即录</span></>
                  )}
                </div>
                {isRecording && (
                  <button
                    type="button"
                    className="speaking-recorder__cancel"
                    aria-label="取消录音"
                    onClick={() => recorder.cancel()}
                  >
                    <X size={14} aria-hidden />
                    <span>取消</span>
                  </button>
                )}
              </div>
            ) : (
              <div className="speaking-text-composer">
                <textarea
                  ref={textInputRef}
                  className="speaking-text-composer__input"
                  aria-label="输入英文翻译"
                  lang="en"
                  rows={3}
                  maxLength={2000}
                  spellCheck={false}
                  disabled={submitting || advancing}
                  value={textInput}
                  placeholder="输入这句中文的英文翻译…（Ctrl/⌘ + Enter 提交）"
                  onChange={(e) => {
                    setTextInput(e.target.value)
                    setPendingTextAttempt(null)
                    setError(null)
                  }}
                  onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !e.nativeEvent.isComposing) {
                      e.preventDefault()
                      void submitText()
                    }
                  }}
                />
                <div className="speaking-text-composer__foot">
                  <span className="speaking-text-composer__count num">{textInput.length}/2000</span>
                  <div className="speaking-text-composer__actions">
                    {textInput && (
                      <button
                        type="button"
                        className="speaking-text-composer__clear"
                        disabled={submitting || advancing}
                        onClick={() => {
                          setTextInput('')
                          setPendingTextAttempt(null)
                          setError(null)
                          textInputRef.current?.focus()
                        }}
                      >
                        清空
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={!textInput.trim() || submitting || advancing}
                      onClick={() => void submitText()}
                    >
                      {submitting && submittingMode === 'text' ? (
                        <LoaderCircle size={15} className="speaking-spin" aria-hidden />
                      ) : (
                        <Send size={14} aria-hidden />
                      )}
                      <span>{submitting && submittingMode === 'text' ? '评价中…' : '提交评价'}</span>
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>

          {visibleError && (
            <div className="speaking-alert" role="alert">
              <span>{visibleError}</span>
              {(pendingRecording || pendingTextAttempt) && (
                <button
                  type="button"
                  onClick={() => {
                    if (pendingRecording) void submitRecording(pendingRecording)
                    else if (pendingTextAttempt) void submitText(pendingTextAttempt)
                  }}
                  disabled={submitting}
                >
                  <RotateCcw size={15} />重试评价
                </button>
              )}
            </div>
          )}
          {notice && <p className="speaking-notice" role="status">{notice}</p>}
        </section>

        <section className="speaking-result" aria-live="polite">
          {attempt ? (
            <FeedbackPanel
              attempt={attempt}
              playingKey={playingKey}
              playbackPhase={playbackPhase}
              onPlay={(variant, index) => void play(variant, index)}
              promptZh={prompt.chinese_text}
              categoryTitle={categoryTitle}
            />
          ) : isStopping || submitting ? (
            <div className="speaking-result__progress">
              {submittingMode === 'text' ? (
                <AIStageProgress
                  title="AI 正在评价你的英文"
                  estimateText="约 3–8 秒"
                  stages={SPEAKING_TEXT_ATTEMPT_STAGES}
                  startedAtMs={submitStartedAtMs}
                />
              ) : (
                <AIStageProgress
                  title="AI 正在转写并评价"
                  estimateText="约 4–10 秒"
                  stages={SPEAKING_ATTEMPT_STAGES}
                  startedAtMs={submitStartedAtMs}
                  forcedStageKey={isStopping ? 'prepare' : null}
                />
              )}
            </div>
          ) : (
            <div className="speaking-result__empty">
              <span>EN</span>
              <h2>{inputMode === 'text' ? '输入英文翻译' : '说出英文翻译'}</h2>
              <p>
                {inputMode === 'text'
                  ? '提交文字后，这里会显示得分、纠错和更自然的说法。'
                  : '停止录音后，这里会显示转写、得分和更自然的说法。'}
              </p>
            </div>
          )}
        </section>
      </div>

      {advancing && session.current_sequence === 10 && (
        <div className="speaking-summary-progress">
          <AIStageProgress
            title="AI 正在生成本轮 10 句复盘"
            estimateText="约 6–15 秒"
            stages={SPEAKING_SUMMARY_STAGES}
            startedAtMs={advancingStartedAtMs}
          />
        </div>
      )}

      <footer className="speaking-actions">
        <button type="button" className="btn btn-outline" onClick={reRecord} disabled={submitting || isRecording || advancing || !attempt}>
          <RotateCcw size={16} aria-hidden />{inputMode === 'text' ? '重新输入' : '重录当前句'}
        </button>
        <button type="button" className="btn btn-primary" onClick={() => void next()} disabled={!attempt || submitting || advancing}>
          {advancing ? <LoaderCircle size={17} className="speaking-spin" /> : null}
          {session.current_sequence === 10
            ? (advancing ? '正在生成复盘…' : '查看复盘')
            : '下一句'}
          {!advancing && <ArrowRight size={17} aria-hidden />}
        </button>
      </footer>

      <audio
        ref={audioRef}
        onEnded={() => {
          releasePlaybackLease()
          setPlayingKey(null)
          setPlaybackPhase('idle')
          if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current)
          objectUrlRef.current = null
        }}
        onError={() => {
          stopPlayback()
          setNotice('示范音播放失败，请重试')
        }}
      />
    </div>
  )
}

function CategoryRow({
  category,
  index,
  starting,
  onStart,
}: {
  category: SpeakingCategorySummary
  index: number
  starting: boolean
  onStart: () => void
}) {
  const available = category.status === 'available'
  return (
    <li className={`speaking-scene-row${available ? '' : ' is-unavailable'}`}>
      <div className="speaking-scene-row__index">{String(index).padStart(2, '0')}</div>
      <div className="speaking-scene-row__main">
        <div className="speaking-scene-row__title">
          <h2>{category.title}</h2>
          <span className={`speaking-category-state is-${category.status}`}>
            {categoryStatusLabel(category.status)}
          </span>
        </div>
        <p>{category.description}</p>
        <div className="speaking-scene-row__meta">
          <span>已练 {category.progress.practiced_count} / 题库 {category.published_count}</span>
          <span>新题剩余 {category.progress.new_count}</span>
          <span>满 {category.required_count} 句开放</span>
        </div>
      </div>
      {available ? (
        <button type="button" className="speaking-scene-row__start" onClick={onStart} disabled={starting}>
          {starting ? <LoaderCircle size={18} className="speaking-spin" /> : <ArrowRight size={19} />}
          <span>{starting ? '正在准备' : '开始'}</span>
        </button>
      ) : (
        <span className="speaking-scene-row__locked">
          <LockKeyhole size={17} aria-hidden />
          <span>{category.status === 'preparing' ? '准备中' : '暂不可用'}</span>
        </span>
      )}
    </li>
  )
}

export default function Speaking() {
  const navigate = useNavigate()
  const categories = useApi<SpeakingCategoryList>(
    () => api.get<SpeakingCategoryList>('/speaking/categories'),
    [],
  )
  const [startingKey, setStartingKey] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const start = async (category: SpeakingCategorySummary) => {
    if (startingKey !== null || !category.available) return
    setStartingKey(category.key)
    setError(null)
    try {
      const session = await api.post<SpeakingSession>('/speaking/sessions', {
        category_key: category.key,
      })
      navigate(`/practice/speaking/${session.session_id}`)
    } catch (caught) {
      setError(errorMessage(caught, '暂时无法开始练习，请重试'))
    } finally {
      setStartingKey(null)
    }
  }

  return (
    <div className="page speaking-page speaking-hub">
      <PageHeader title="练习" subtitle="把中文放进真实场景，再用英文说回来。" />
      <PracticeTabs />
      <header className="speaking-hub__intro">
        <div>
          <span className="speaking-kicker">DAILY TRANSLATION</span>
          <h2>口语翻译</h2>
          <p>选一个主题，把日常中文用语音或文字译成英文。每句提交后立即纠错，一轮 10 句。</p>
        </div>
        <div className="speaking-hub__stat"><strong>10</strong><span>句 / 轮</span></div>
      </header>

      {categories.loading && <LoadingDots />}
      {categories.error && categories.error !== '__AUTH__' && (
        <ErrorState message={categories.error} onRetry={categories.refresh} />
      )}
      {error && <p className="speaking-alert" role="alert">{error}</p>}
      {categories.data && categories.data.categories.length === 0 && (
        <EmptyState title="主题正在准备中" desc="稍后再来看看。" />
      )}
      {categories.data && categories.data.categories.length > 0 && (
        <ul className="speaking-scenes">
          {categories.data.categories.map((category, index) => (
            <CategoryRow
              key={category.key}
              category={category}
              index={index + 1}
              starting={startingKey === category.key}
              onStart={() => void start(category)}
            />
          ))}
        </ul>
      )}
    </div>
  )
}


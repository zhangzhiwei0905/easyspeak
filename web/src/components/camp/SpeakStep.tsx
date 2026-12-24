import { useCallback, useState } from 'react'
import { ArrowRight, Keyboard, Lightbulb, RotateCcw } from 'lucide-react'
import { useSpeakingRecorder, type SpeakingRecording } from '../../hooks/useSpeakingRecorder'
import {
  campApi,
  createClientAttemptId,
  getApiErrorCode,
  getApiErrorMessage,
  prefetchCampText,
  prepareCampAudio,
  stopCampAudio,
} from '../../lib/camp'
import SentenceFavoriteStar from '../SentenceFavoriteStar'
import SpeakButton from '../SpeakButton'
import type { CampAttemptRecord, CampSpeakingItem, SpeakingFeedback } from '../../types/api'
import CampAIProgress, { CAMP_SPEAK_TEXT_STAGES, CAMP_SPEAK_VOICE_STAGES } from './CampAIProgress'
import CampVoiceRecorder from './CampVoiceRecorder'

const HINT_PENALTY_LABELS = ['-5 分', '-10 分', '-20 分']

function isSpeakingFeedback(fb: unknown): fb is SpeakingFeedback {
  return Boolean(fb && typeof fb === 'object' && 'corrected_translation' in fb)
}

export default function SpeakStep({
  slug = 'travel',
  day,
  stepName,
  items,
  initialAttempts,
  onDone,
}: {
  slug?: string
  day: number
  stepName: 'speak' | 'baseline_speak'
  items: CampSpeakingItem[]
  initialAttempts: Record<string, CampAttemptRecord>
  onDone: () => void
}) {
  const firstUnanswered = items.findIndex((item) => !initialAttempts[`${stepName}:${item.id}`])
  const [idx, setIdx] = useState(firstUnanswered >= 0 ? firstUnanswered : 0)
  const [results, setResults] = useState<Record<string, CampAttemptRecord>>(initialAttempts)
  const [hintLevel, setHintLevel] = useState(0)
  const [textMode, setTextMode] = useState(false)
  const [textInput, setTextInput] = useState('')
  const [pendingRecording, setPendingRecording] = useState<SpeakingRecording | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [submittingMode, setSubmittingMode] = useState<'voice' | 'text' | 'skip' | null>(null)
  const [pipelineStartedAt, setPipelineStartedAt] = useState<number | null>(null)
  const [completingStep, setCompletingStep] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const item = items[idx]
  const currentResult = item ? results[`${stepName}:${item.id}`] : undefined

  const submitAttempt = useCallback(async (opts: {
    recording?: SpeakingRecording
    text?: string
    skipped?: boolean
    attemptId?: string
  }) => {
    if (!item || submitting) return
    setSubmitting(true)
    const mode = opts.skipped ? 'skip' : opts.recording ? 'voice' : 'text'
    setSubmittingMode(mode)
    if (mode !== 'skip') {
      setPipelineStartedAt((prev) => (mode === 'voice' && prev ? prev : Date.now()))
    }
    setError(null)
    setNotice(null)
    const attemptId = opts.attemptId ?? opts.recording?.clientAttemptId ?? createClientAttemptId()
    try {
      const res = await campApi.submitSpeak({
        slug,
        day,
        step: stepName,
        itemId: item.id,
        clientAttemptId: attemptId,
        hintLevel,
        skipped: opts.skipped,
        text: opts.text,
        recording: opts.recording,
      })
      const fb = isSpeakingFeedback(res.feedback) ? res.feedback : null
      setResults((prev) => ({
        ...prev,
        [`${stepName}:${item.id}`]: {
          item_id: res.item_id,
          step: res.step,
          correct: res.score >= 60,
          score: res.score,
          hint_level: res.hint_level,
          skipped: res.skipped,
          transcript: res.transcript,
          input_mode: res.input_mode,
          feedback: fb,
        },
      }))
      const naturalExpr = fb?.most_natural_version || fb?.corrected_translation || ''
      if (naturalExpr) prefetchCampText(naturalExpr, 'dynamic')
      setPendingRecording(null)
    } catch (caught) {
      const code = getApiErrorCode(caught)
      if (code === 'speaking_unavailable') {
        setTextMode(true)
        setPendingRecording(null)
        setNotice('当前环境未配置语音识别，已为你切换到打字模式')
      } else {
        if (opts.recording) setPendingRecording(opts.recording)
        setError(getApiErrorMessage(caught, '评分失败，请重试'))
      }
    } finally {
      setSubmitting(false)
      setSubmittingMode(null)
      setPipelineStartedAt(null)
    }
  }, [day, hintLevel, item, slug, stepName, submitting])

  const recorder = useSpeakingRecorder({
    onComplete: (rec) => {
      void submitAttempt({ recording: rec })
    },
    maxDurationMs: 30_000,
    instant: true,
    keepWarm: true,
  })

  if (!item) return null

  const hints = item.hints ?? []
  const kindLabel = item.scene_zh
    ? `基线测评 · ${item.scene_zh}`
    : item.kind === 'variant'
      ? '变体题 · 换个槽位'
      : item.kind === 'yesterday'
        ? '复习巩固'
        : '今日核心'

  const finishOrNext = async () => {
    setError(null)
    if (idx + 1 < items.length) {
      setIdx(idx + 1)
      setHintLevel(0)
      setTextInput('')
      setPendingRecording(null)
      setNotice(null)
      return
    }
    recorder.cancel()
    recorder.releaseWarm()
    prepareCampAudio()
    setCompletingStep(true)
    try {
      await campApi.submitStep(day, stepName, {}, slug)
      onDone()
    } catch (caught) {
      setError(getApiErrorMessage(caught, '还有题目未完成，请检查后重试'))
    } finally {
      setCompletingStep(false)
    }
  }

  const isVoiceStopping = recorder.state === 'stopping'
  const showAIProgress = isVoiceStopping || (submitting && submittingMode !== 'skip')
  const isVoiceAnalysis = isVoiceStopping || submittingMode === 'voice'

  return (
    <div>
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
        <span className="hint" style={{ fontSize: 12 }}>
          看中文情境说英文 · {idx + 1}/{items.length}
        </span>
        {!currentResult && (
          <button
            type="button"
            className="text-action"
            style={{ fontSize: 12 }}
            onClick={() => {
              const next = !textMode
              if (next) {
                recorder.cancel()
                recorder.releaseWarm()
              }
              setTextMode(next)
            }}
          >
            <Keyboard size={13} />
            {textMode ? '切回录音' : '切换打字模式'}
          </button>
        )}
      </div>

      <div className="camp-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div className="camp-eyebrow">{kindLabel}</div>
        <div style={{ fontSize: 18, fontWeight: 800, lineHeight: 1.4 }}>{item.zh_prompt}</div>
        <div className="hint" style={{ fontSize: 12 }}>沟通意图：{item.intent}</div>

        {hints.length > 0 && hintLevel > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 4 }}>
            {hints.slice(0, hintLevel).map((h, i) => (
              <div
                key={i}
                style={{
                  background: 'var(--tint-warning)',
                  borderRadius: 6,
                  padding: '6px 10px',
                  fontSize: 13,
                  fontWeight: 600,
                }}
              >
                {h}
              </div>
            ))}
          </div>
        )}

        {!currentResult && hints.length > 0 && hintLevel < hints.length && (
          <button
            type="button"
            className="text-action"
            style={{ alignSelf: 'flex-start', fontSize: 12 }}
            onClick={() => setHintLevel((lv) => Math.min(hints.length, lv + 1))}
          >
            <Lightbulb size={13} />
            卡住了？看提示（{HINT_PENALTY_LABELS[hintLevel] ?? '-20 分'}）
          </button>
        )}

        {currentResult && (
          <div
            style={{
              marginTop: 6,
              padding: 12,
              borderRadius: 8,
              background: currentResult.skipped ? 'var(--color-card)' : 'var(--tint-success)',
              border: '1px solid var(--color-border)',
            }}
          >
            <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
              <span className="hint" style={{ fontSize: 12 }}>
                {currentResult.skipped ? '已跳过此题' : '你的表达'}
              </span>
              <strong style={{ fontSize: 22, color: currentResult.skipped ? 'var(--color-text-hint)' : 'var(--color-success)' }}>
                {currentResult.score ?? 0}
              </strong>
            </div>
            {!currentResult.skipped && currentResult.transcript && (
              <div style={{ fontWeight: 700, fontSize: 14, marginTop: 4 }}>{currentResult.transcript}</div>
            )}
            {isSpeakingFeedback(currentResult.feedback) && (
              <div style={{ marginTop: 8, fontSize: 13, display: 'flex', flexDirection: 'column', gap: 4 }}>
                <div className="row" style={{ gap: 10, alignItems: 'center' }}>
                  <span style={{ flex: 1, minWidth: 0 }}>地道说法：<strong>{currentResult.feedback.most_natural_version || currentResult.feedback.corrected_translation}</strong></span>
                  <div className="row" style={{ gap: 10, flex: 'none' }}>
                    <SentenceFavoriteStar
                      text={currentResult.feedback.most_natural_version || currentResult.feedback.corrected_translation || ''}
                      translation={item.zh_prompt}
                      note={currentResult.feedback.overall_comment_zh}
                      sourceType="camp_ai"
                      sourceLabel="打卡营 · AI示范"
                      size={13}
                    />
                    <SpeakButton
                      text={currentResult.feedback.most_natural_version || currentResult.feedback.corrected_translation || ''}
                      size={14}
                      tier="dynamic"
                      ariaLabel="听地道示范"
                    />
                  </div>
                </div>
                <div className="hint">{currentResult.feedback.overall_comment_zh}</div>
              </div>
            )}
          </div>
        )}
      </div>

      {notice && (
        <div className="camp-tip-box camp-tip-box--reply" style={{ marginTop: 10 }}>
          {notice}
        </div>
      )}
      {(error || recorder.error) && (
        <div className="camp-tip-box camp-tip-box--warn" role="alert" style={{ marginTop: 10 }}>
          <div>{error || recorder.error}</div>
          {pendingRecording && (
            <button
              type="button"
              className="camp-btn camp-btn--ghost"
              style={{ marginTop: 8, padding: '6px 12px', fontSize: 12 }}
              onClick={() => void submitAttempt({ recording: pendingRecording })}
            >
              <RotateCcw size={13} /> 重新评分
            </button>
          )}
        </div>
      )}

      {!currentResult ? (
        <div style={{ marginTop: 16 }}>
          {textMode ? (
            <div className="camp-card--flat" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <textarea
                rows={3}
                value={textInput}
                placeholder="输入你的英文表达..."
                aria-label="输入英文表达"
                style={{
                  width: '100%',
                  padding: 10,
                  borderRadius: 6,
                  border: '1.5px solid var(--color-border-strong)',
                  background: 'var(--color-bg)',
                }}
                onChange={(e) => setTextInput(e.target.value)}
              />
              <div className="row" style={{ gap: 8 }}>
                <button
                  type="button"
                  className="camp-btn camp-btn--primary"
                  style={{ flex: 1 }}
                  disabled={!textInput.trim() || submitting}
                  onClick={() => void submitAttempt({ text: textInput.trim() })}
                >
                  {submitting ? '评分中…' : '提交打分'}
                </button>
                <button
                  type="button"
                  className="camp-btn camp-btn--ghost"
                  disabled={submitting}
                  onClick={() => void submitAttempt({ skipped: true })}
                >
                  跳过
                </button>
              </div>
              {showAIProgress && !isVoiceAnalysis && (
                <CampAIProgress
                  title="AI 正在评分与点评"
                  estimateText="预计约 3–7 秒"
                  stages={CAMP_SPEAK_TEXT_STAGES}
                  startedAtMs={pipelineStartedAt ?? undefined}
                />
              )}
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
              {showAIProgress ? (
                <div style={{ width: '100%' }}>
                  <CampAIProgress
                    title="AI 正在分析你的英文"
                    estimateText="预计约 5–10 秒"
                    stages={CAMP_SPEAK_VOICE_STAGES}
                    forcedStageKey={isVoiceStopping ? 'prepare' : null}
                    startedAtMs={pipelineStartedAt ?? undefined}
                  />
                </div>
              ) : (
                <CampVoiceRecorder
                  state={recorder.state}
                  elapsedMs={recorder.elapsedMs}
                  level={recorder.level}
                  slowPermissionHint={recorder.slowPermissionHint}
                  disabled={submitting}
                  idleLabel="开始录音"
                  idleHint="点击麦克风开始录音"
                  recordingActionLabel="结束录音"
                  recordingHint="点击结束"
                  onStart={() => {
                    stopCampAudio()
                    setPipelineStartedAt(null)
                    void recorder.start()
                  }}
                  onStop={() => {
                    setPipelineStartedAt(Date.now())
                    recorder.stop()
                  }}
                  onCancel={() => {
                    setPipelineStartedAt(null)
                    recorder.cancel()
                  }}
                />
              )}
              <button
                type="button"
                className="text-action"
                style={{ fontSize: 12 }}
                disabled={showAIProgress || submitting || recorder.state === 'recording' || recorder.state === 'requesting'}
                onClick={() => void submitAttempt({ skipped: true })}
              >
                跳过此题
              </button>
            </div>
          )}
        </div>
      ) : (
        <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
          {!currentResult.skipped && (
            <button
              type="button"
              className="camp-btn camp-btn--ghost"
              onClick={() => {
                setResults((prev) => {
                  const copy = { ...prev }
                  delete copy[`${stepName}:${item.id}`]
                  return copy
                })
                setError(null)
              }}
            >
              重练这句
            </button>
          )}
          <button
            type="button"
            className="camp-btn camp-btn--primary"
            style={{ flex: 1 }}
            disabled={completingStep}
            onClick={() => void finishOrNext()}
          >
            {idx + 1 < items.length ? '下一题' : completingStep ? '提交中…' : '完成口语练习'}
            <ArrowRight size={15} />
          </button>
        </div>
      )}
    </div>
  )
}

import { useCallback, useEffect, useState } from 'react'
import { ArrowRight, Check, Copy, Keyboard, RotateCcw, Sparkles } from 'lucide-react'
import { useSpeakingRecorder, type SpeakingRecording } from '../../hooks/useSpeakingRecorder'
import { playSfx } from '../../lib/audio'
import {
  campApi,
  createClientAttemptId,
  getApiErrorCode,
  getApiErrorMessage,
  invalidateCampMe,
  prefetchCampText,
  prepareCampAudio,
  speakCampText,
  stopCampAudio,
  trackCamp,
} from '../../lib/camp'
import { toast } from '../../lib/toast'
import Confetti from '../Confetti'
import SentenceFavoriteStar from '../SentenceFavoriteStar'
import SpeakButton from '../SpeakButton'
import type {
  CampCheckinFeedback,
  CampCheckinResponse,
  CampDaySummary,
  CampExpressionItem,
} from '../../types/api'
import CampAIProgress, { CAMP_CHECKIN_TEXT_STAGES, CAMP_CHECKIN_VOICE_STAGES } from './CampAIProgress'
import CampVoiceRecorder from './CampVoiceRecorder'

const DEST_ZH: Record<string, string> = {
  London: '伦敦',
  Tokyo: '东京',
  Paris: '巴黎',
  'New York': '纽约',
  Sydney: '悉尼',
  undecided: '还没确定',
}

const STEP_SCORE_LABELS: Record<string, string> = {
  review: '复习',
  listen: '听力',
  speak: '造句',
  roleplay: '对话',
  checkin: '打卡',
}

function stripSlotBrackets(text: string): string {
  return text.replace(/\[\[/g, '').replace(/\]\]/g, '')
}

function isCheckinFeedback(fb: unknown): fb is CampCheckinFeedback {
  return Boolean(
    fb
    && typeof fb === 'object'
    && ('corrected_expression' in fb || 'model_expression' in fb),
  )
}

export default function CheckinStep({
  slug = 'travel',
  day,
  dayTitle,
  dayIcon,
  canDo = '',
  expressions = [],
  destination,
  destinationLabel,
  campTitle = '出国旅行 7 天打卡营',
  eyebrowEn = 'TRAVEL CAMP',
  contextLabel = '目的地',
  promptZh,
  suggested,
  onDone,
}: {
  slug?: string
  day: number
  dayTitle: string
  dayIcon: string
  canDo?: string
  expressions?: CampExpressionItem[]
  destination: string | null
  destinationLabel?: string
  campTitle?: string
  eyebrowEn?: string
  contextLabel?: string
  promptZh: string
  suggested: string[]
  onDone: (res: CampCheckinResponse) => void
}) {
  const [textMode, setTextMode] = useState(false)
  const [textInput, setTextInput] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [submittingMode, setSubmittingMode] = useState<'voice' | 'text' | null>(null)
  const [pipelineStartedAt, setPipelineStartedAt] = useState<number | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [pendingRecording, setPendingRecording] = useState<SpeakingRecording | null>(null)
  const [evalResult, setEvalResult] = useState<{
    score: number
    transcript: string
    feedback: CampCheckinFeedback | null
  } | null>(null)
  const [result, setResult] = useState<CampCheckinResponse | null>(null)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submitVoiceOrText = useCallback(async (opts: { recording?: SpeakingRecording; text?: string }) => {
    if (submitting) return
    prepareCampAudio()
    const mode = opts.recording ? 'voice' : 'text'
    setSubmitting(true)
    setSubmittingMode(mode)
    setPipelineStartedAt((prev) => (mode === 'voice' && prev ? prev : Date.now()))
    setError(null)
    try {
      const speakRes = await campApi.submitSpeak({
        slug,
        day,
        step: 'checkin',
        itemId: 'checkin',
        clientAttemptId: opts.recording?.clientAttemptId ?? createClientAttemptId(),
        text: opts.text,
        recording: opts.recording,
      })
      setPendingRecording(null)
      const fb = isCheckinFeedback(speakRes.feedback) ? speakRes.feedback : null
      setEvalResult({
        score: speakRes.score,
        transcript: speakRes.transcript,
        feedback: fb,
      })
      if (fb?.model_expression) {
        speakCampText(fb.model_expression, false, { tier: 'dynamic' })
      }
      if (fb?.corrected_expression && fb.corrected_expression !== fb.model_expression) {
        prefetchCampText(fb.corrected_expression, 'dynamic')
      }
    } catch (caught) {
      const code = getApiErrorCode(caught)
      if (code === 'speaking_unavailable') {
        setTextMode(true)
        setPendingRecording(null)
        toast('语音识别未配置，已切到打字打卡')
      } else {
        if (opts.recording && code !== 'too_short' && code !== 'empty_transcript' && code !== 'unsupported_language') {
          setPendingRecording(opts.recording)
        } else {
          setPendingRecording(null)
        }
        setError(getApiErrorMessage(caught, 'AI 评分失败，请重试'))
      }
    } finally {
      setSubmitting(false)
      setSubmittingMode(null)
      setPipelineStartedAt(null)
    }
  }, [day, slug, submitting])

  const confirmCheckin = useCallback(async () => {
    if (confirming) return
    prepareCampAudio()
    setConfirming(true)
    setError(null)
    try {
      const chk = await campApi.checkinDay(day, slug)
      invalidateCampMe()
      void playSfx('completion')
      setResult(chk)
      toast(`Day ${day} 打卡成功！`)
    } catch (caught) {
      setError(getApiErrorMessage(caught, '生成打卡结果失败，请重试'))
    } finally {
      setConfirming(false)
    }
  }, [confirming, day, slug])

  const submitFinalDay7 = async () => {
    if (submitting) return
    prepareCampAudio()
    setSubmitting(true)
    setError(null)
    try {
      const chk = await campApi.checkinDay(7, slug)
      invalidateCampMe()
      void playSfx('completion')
      setResult(chk)
      toast('恭喜完成 7 天训练营！')
    } catch (caught) {
      setError(getApiErrorMessage(caught, '生成结营成绩单失败，请重试'))
    } finally {
      setSubmitting(false)
    }
  }

  const recorder = useSpeakingRecorder({
    onComplete: (rec) => {
      void submitVoiceOrText({ recording: rec })
    },
    maxDurationMs: 45_000,
    instant: true,
    keepWarm: true,
  })

  const { releaseWarm } = recorder
  useEffect(() => {
    if (evalResult) releaseWarm()
  }, [evalResult, releaseWarm])

  const cityLabel = destinationLabel || (destination ? (DEST_ZH[destination] || destination) : '默认')

  const copyCardText = async () => {
    const shareText = `我在 EasySpeak 完成了${campTitle} Day ${day}「${dayTitle}」（${contextLabel}：${cityLabel}）！得分 ${result?.score ?? ''}。`
    try {
      await navigator.clipboard.writeText(shareText)
      setCopied(true)
      trackCamp('camp_card_shared', { camp: slug, day })
      toast('已复制打卡文案，可以发到社群晒卡')
    } catch {
      toast('请手动截屏保存打卡卡片')
    }
  }

  if (result) {
    const finalTranscript = result.checkin_transcript ?? evalResult?.transcript ?? ''
    const finalFeedback = result.checkin_feedback ?? evalResult?.feedback ?? null
    const summary: CampDaySummary | null = result.day_summary ?? (
      day >= 1 && day <= 6 && (canDo || expressions.length > 0)
        ? {
            day,
            title: dayTitle,
            subtitle: '',
            can_do: canDo,
            expressions_count: expressions.length,
            core_expressions: expressions.map((e) => ({
              id: e.id,
              en: stripSlotBrackets(e.en),
              zh: stripSlotBrackets(e.zh),
            })),
            step_scores: {},
            completed_days: day,
            total_days: 7,
          }
        : null
    )
    const stepScoreEntries = summary
      ? Object.entries(summary.step_scores).filter(([k]) => Boolean(STEP_SCORE_LABELS[k]))
      : []

    return (
      <div className="camp-checkin-celebrate">
        <Confetti count={44} />
        <div className="camp-checkin-badge">
          <Sparkles size={16} aria-hidden />
          <span>🎉 Day {day} 打卡成功</span>
        </div>

        <div className="camp-share-card is-celebrating">
          <div className="camp-share-card__banner">
            <div style={{ fontSize: 11, letterSpacing: '0.12em', opacity: 0.85 }}>EASYSPEAK · {eyebrowEn}</div>
            <div style={{ fontSize: 22, fontWeight: 800, marginTop: 4 }}>
              Day {day} / 7 {dayIcon} {dayTitle}
            </div>
            <div style={{ fontSize: 12, opacity: 0.9, marginTop: 2 }}>{contextLabel}：{cityLabel}</div>
          </div>
          <div className="camp-share-card__body">
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <span className="hint">今日综合得分</span>
              <strong style={{ fontSize: 18, color: 'var(--color-primary)' }}>{result.score} 分</strong>
            </div>
            {finalTranscript && (
              <div style={{ paddingTop: 8, borderTop: '1px dashed var(--color-border)' }}>
                <div className="hint" style={{ fontSize: 11, marginBottom: 2 }}>你的打卡表达</div>
                <div style={{ fontStyle: 'italic' }}>“{finalTranscript}”</div>
              </div>
            )}
            {finalFeedback?.corrected_expression && (
              <div className="camp-tip-box camp-tip-box--reply" style={{ marginTop: 4 }}>
                <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                  <span className="hint" style={{ fontSize: 11 }}>修正地道表述</span>
                  <div className="row" style={{ gap: 10 }}>
                    <SentenceFavoriteStar
                      text={finalFeedback.model_expression || finalFeedback.corrected_expression}
                      translation={promptZh}
                      note={finalFeedback.comment_zh || (finalTranscript ? `原句：${finalTranscript}` : null)}
                      sourceType="camp_ai"
                      sourceLabel="打卡营 · 地道示范"
                      size={13}
                    />
                    <SpeakButton
                      text={finalFeedback.model_expression || finalFeedback.corrected_expression}
                      size={14}
                      tier="dynamic"
                      ariaLabel="播放修正表述"
                    />
                  </div>
                </div>
                <div style={{ fontWeight: 700, marginTop: 2 }}>
                  {finalFeedback.model_expression || finalFeedback.corrected_expression}
                </div>
              </div>
            )}
          </div>
        </div>

        {summary && (
          <section className="camp-card camp-summary-card" aria-label="今日内容总结">
            <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
              <strong style={{ fontSize: 15 }}>📋 今日内容总结</strong>
              <span className="camp-eyebrow">已完成 {summary.completed_days}/{summary.total_days} 课</span>
            </div>
            {summary.can_do && (
              <div style={{ fontSize: 13, lineHeight: 1.55 }}>
                <span className="hint">今日掌握能力：</span>
                <strong>{summary.can_do}</strong>
              </div>
            )}
            {stepScoreEntries.length > 0 && (
              <div className="camp-summary-scores">
                {stepScoreEntries.map(([key, val]) => (
                  <span key={key} className="camp-chip">
                    {STEP_SCORE_LABELS[key]} {val}分
                  </span>
                ))}
              </div>
            )}
            {summary.core_expressions.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 2 }}>
                <div className="hint" style={{ fontSize: 12 }}>
                  本课 {summary.core_expressions.length} 句核心表达（已收录至随身句卡）
                </div>
                {summary.core_expressions.map((expr) => (
                  <div key={expr.id} className="camp-summary-expr">
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ fontSize: 13, fontWeight: 700 }}>{expr.en}</div>
                      <div className="hint" style={{ fontSize: 12 }}>{expr.zh}</div>
                    </div>
                    <div className="row" style={{ gap: 10, flex: 'none' }}>
                      <SentenceFavoriteStar
                        text={expr.en}
                        translation={expr.zh}
                        sourceType="camp_expression"
                        sourceLabel="打卡营 · 核心表达"
                        size={13}
                      />
                      <SpeakButton text={expr.en} size={14} ariaLabel={`播放 ${expr.en}`} />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {(result.reward_seconds ?? 0) > 0 && (
          <div className="camp-card" style={{ background: 'var(--tint-success)' }}>
            <strong>🎁 完课奖励已到账！</strong>
            <div style={{ fontSize: 13, marginTop: 4 }}>
              已获赠 {Math.round((result.reward_seconds ?? 0) / 60)} 分钟 AI 对话额度。
            </div>
          </div>
        )}

        <button type="button" className="camp-btn camp-btn--ghost camp-btn--block" onClick={() => void copyCardText()}>
          {copied ? <Check size={15} /> : <Copy size={15} />}
          {copied ? '已复制打卡文案' : '复制打卡文案发社群'}
        </button>
        <button type="button" className="camp-btn camp-btn--primary camp-btn--block" onClick={() => onDone(result)}>
          {day === 7 ? '查看结营成绩单' : '完成，回到营地'} <ArrowRight size={15} />
        </button>
      </div>
    )
  }

  if (day === 7) {
    return (
      <div className="camp-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div className="camp-eyebrow">结营最后一步</div>
        <div style={{ fontSize: 17, fontWeight: 800 }}>{promptZh}</div>
        {error && <div className="camp-tip-box camp-tip-box--warn">{error}</div>}
        <button
          type="button"
          className="camp-btn camp-btn--primary camp-btn--block"
          disabled={submitting}
          onClick={() => void submitFinalDay7()}
        >
          {submitting ? '生成中…' : '生成结营成绩单'} <ArrowRight size={15} />
        </button>
      </div>
    )
  }

  if (evalResult) {
    const fb = evalResult.feedback
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div className="camp-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
            <span className="camp-eyebrow">AI 打卡评分</span>
            <strong style={{ fontSize: 28, color: 'var(--color-primary)' }}>{evalResult.score} 分</strong>
          </div>

          <div>
            <div className="hint" style={{ fontSize: 12, marginBottom: 4 }}>你刚刚说的是</div>
            <div style={{ fontSize: 15, fontWeight: 700, lineHeight: 1.45 }}>{evalResult.transcript}</div>
          </div>

          {fb?.corrected_expression && (
            <div className="camp-tip-box camp-tip-box--reply">
              <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                <strong style={{ fontSize: 12 }}>✏️ 语法与搭配修正</strong>
                <div className="row" style={{ gap: 10 }}>
                  <SentenceFavoriteStar
                    text={fb.corrected_expression}
                    translation={promptZh}
                    note={evalResult.transcript ? `原句：${evalResult.transcript}` : fb.comment_zh}
                    sourceType="camp_ai"
                    sourceLabel="打卡营 · AI修正"
                    size={13}
                  />
                  <SpeakButton
                    text={fb.corrected_expression}
                    size={14}
                    tier="dynamic"
                    ariaLabel="播放修正表达"
                  />
                </div>
              </div>
              <div style={{ fontSize: 14, fontWeight: 700, marginTop: 4 }}>{fb.corrected_expression}</div>
            </div>
          )}

          {fb?.model_expression && (
            <div className="camp-tip-box" style={{ background: 'var(--tint-success)' }}>
              <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                <strong style={{ fontSize: 12 }}>🌟 更地道示范表述（推荐跟读）</strong>
                <div className="row" style={{ gap: 10 }}>
                  <SentenceFavoriteStar
                    text={fb.model_expression}
                    translation={promptZh}
                    note={fb.comment_zh || (evalResult.transcript ? `原句：${evalResult.transcript}` : null)}
                    sourceType="camp_ai"
                    sourceLabel="打卡营 · 地道示范"
                    size={13}
                  />
                  <SpeakButton
                    text={fb.model_expression}
                    size={14}
                    tier="dynamic"
                    ariaLabel="播放地道示范"
                  />
                </div>
              </div>
              <div style={{ fontSize: 14, fontWeight: 800, marginTop: 4 }}>{fb.model_expression}</div>
            </div>
          )}

          {fb?.comment_zh && (
            <div style={{ fontSize: 13, lineHeight: 1.55 }}>
              <strong>AI 点评：</strong>{fb.comment_zh}
            </div>
          )}

          {fb?.highlights_zh && fb.highlights_zh.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {fb.highlights_zh.map((h, i) => (
                <span key={i} className="camp-chip">{h}</span>
              ))}
            </div>
          )}
        </div>

        {error && (
          <div className="camp-tip-box camp-tip-box--warn" role="alert">
            {error}
          </div>
        )}

        <button
          type="button"
          className="camp-btn camp-btn--primary camp-btn--block"
          disabled={confirming}
          onClick={() => void confirmCheckin()}
        >
          {confirming ? '正在生成打卡结果…' : '生成今日打卡结果'} <ArrowRight size={15} />
        </button>
        <button
          type="button"
          className="camp-btn camp-btn--ghost camp-btn--block"
          disabled={confirming}
          onClick={() => {
            setEvalResult(null)
            setError(null)
          }}
        >
          <RotateCcw size={14} /> 重新说一遍
        </button>
      </div>
    )
  }

  const isVoiceStopping = recorder.state === 'stopping'
  const showAIProgress = isVoiceStopping || submitting
  const isVoiceAnalysis = isVoiceStopping || submittingMode === 'voice'

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div className="camp-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
          <span className="camp-eyebrow">实战输出打卡</span>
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
            {textMode ? '切回录音' : '切换打字打卡'}
          </button>
        </div>
        <div style={{ fontSize: 16, fontWeight: 800, lineHeight: 1.45 }}>{promptZh}</div>
        {suggested.length > 0 && (
          <div className="hint" style={{ fontSize: 12 }}>
            参考关键词：{suggested.join(' · ')}
          </div>
        )}
      </div>

      {(error || recorder.error) && (
        <div className="camp-tip-box camp-tip-box--warn" role="alert">
          <div>{error || recorder.error}</div>
          {pendingRecording && (
            <button
              type="button"
              className="camp-btn camp-btn--ghost"
              style={{ marginTop: 8, padding: '6px 12px', fontSize: 12 }}
              disabled={submitting}
              onClick={() => void submitVoiceOrText({ recording: pendingRecording })}
            >
              <RotateCcw size={13} /> 重新评分
            </button>
          )}
        </div>
      )}

      {textMode ? (
        <div className="camp-card--flat" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <textarea
            rows={3}
            value={textInput}
            placeholder="用今天的表达说/写一句完整的英文..."
            aria-label="打卡输出文本"
            style={{
              width: '100%',
              padding: 10,
              borderRadius: 6,
              border: '1.5px solid var(--color-border-strong)',
              background: 'var(--color-bg)',
            }}
            onChange={(e) => setTextInput(e.target.value)}
          />
          <button
            type="button"
            className="camp-btn camp-btn--primary camp-btn--block"
            disabled={!textInput.trim() || submitting}
            onClick={() => void submitVoiceOrText({ text: textInput.trim() })}
          >
            {submitting ? 'AI 评分中…' : '提交并由 AI 评分'}
          </button>
          {showAIProgress && !isVoiceAnalysis && (
            <CampAIProgress
              title="AI 正在评分并生成示范"
              estimateText="预计约 3–8 秒"
              stages={CAMP_CHECKIN_TEXT_STAGES}
              startedAtMs={pipelineStartedAt ?? undefined}
            />
          )}
        </div>
      ) : showAIProgress ? (
        <div style={{ paddingTop: 6 }}>
          <CampAIProgress
            title="AI 正在分析打卡语音"
            estimateText="预计约 5–12 秒"
            stages={CAMP_CHECKIN_VOICE_STAGES}
            forcedStageKey={isVoiceStopping ? 'prepare' : null}
            startedAtMs={pipelineStartedAt ?? undefined}
          />
        </div>
      ) : (
        <div style={{ paddingTop: 12 }}>
          <CampVoiceRecorder
            variant="pink"
            state={recorder.state}
            elapsedMs={recorder.elapsedMs}
            level={recorder.level}
            slowPermissionHint={recorder.slowPermissionHint}
            disabled={submitting}
            idleLabel="开始打卡录音"
            idleHint="点击录音，说一句完整的英文，由 AI 评分并给出地道示范"
            recordingActionLabel="结束并提交评分"
            recordingHint="点击提交 AI 评分"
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
        </div>
      )}
    </div>
  )
}

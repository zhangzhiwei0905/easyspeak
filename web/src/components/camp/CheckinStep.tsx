import { useCallback, useState } from 'react'
import { ArrowRight, Check, Copy, Keyboard, Mic, Square } from 'lucide-react'
import { useSpeakingRecorder, type SpeakingRecording } from '../../hooks/useSpeakingRecorder'
import {
  campApi,
  createClientAttemptId,
  getApiErrorCode,
  getApiErrorMessage,
  invalidateCampMe,
  trackCamp,
} from '../../lib/camp'
import { toast } from '../../lib/toast'
import type { CampCheckinResponse } from '../../types/api'

const DEST_ZH: Record<string, string> = {
  London: '伦敦',
  Tokyo: '东京',
  Paris: '巴黎',
  'New York': '纽约',
  Sydney: '悉尼',
  undecided: '还没确定',
}

export default function CheckinStep({
  day,
  dayTitle,
  dayIcon,
  destination,
  promptZh,
  suggested,
  onDone,
}: {
  day: number
  dayTitle: string
  dayIcon: string
  destination: string | null
  promptZh: string
  suggested: string[]
  onDone: (res: CampCheckinResponse) => void
}) {
  const [textMode, setTextMode] = useState(false)
  const [textInput, setTextInput] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [result, setResult] = useState<CampCheckinResponse | null>(null)
  const [transcript, setTranscript] = useState('')
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submitVoiceOrText = useCallback(async (opts: { recording?: SpeakingRecording; text?: string }) => {
    if (submitting) return
    setSubmitting(true)
    setError(null)
    try {
      const speakRes = await campApi.submitSpeak({
        day,
        step: 'checkin',
        itemId: 'checkin',
        clientAttemptId: opts.recording?.clientAttemptId ?? createClientAttemptId(),
        text: opts.text,
        recording: opts.recording,
      })
      setTranscript(speakRes.transcript)
      const chk = await campApi.checkinDay(day)
      invalidateCampMe()
      setResult(chk)
      toast(`Day ${day} 打卡成功！`)
    } catch (caught) {
      const code = getApiErrorCode(caught)
      if (code === 'speaking_unavailable') {
        setTextMode(true)
        toast('语音识别未配置，已切到打字打卡')
      } else {
        setError(getApiErrorMessage(caught, '打卡失败，请重试'))
      }
    } finally {
      setSubmitting(false)
    }
  }, [day, submitting])

  const submitFinalDay7 = async () => {
    if (submitting) return
    setSubmitting(true)
    setError(null)
    try {
      const chk = await campApi.checkinDay(7)
      invalidateCampMe()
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
  })

  const cityLabel = destination ? (DEST_ZH[destination] || destination) : '伦敦'

  const copyCardText = async () => {
    const shareText = `我在 EasySpeak 完成了出国旅行 7 天打卡营 Day ${day}「${dayTitle}」（目的地：${cityLabel}）！得分 ${result?.score ?? ''}。`
    try {
      await navigator.clipboard.writeText(shareText)
      setCopied(true)
      trackCamp('camp_card_shared', { day })
      toast('已复制打卡文案，可以发到社群晒卡')
    } catch {
      toast('请手动截屏保存打卡卡片')
    }
  }

  if (result) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ textAlign: 'center', fontWeight: 800, color: 'var(--color-success)' }}>
          🎉 Day {day} 打卡成功
        </div>
        <div className="camp-share-card">
          <div className="camp-share-card__banner">
            <div style={{ fontSize: 11, letterSpacing: '0.12em', opacity: 0.85 }}>EASYSPEAK · TRAVEL CAMP</div>
            <div style={{ fontSize: 22, fontWeight: 800, marginTop: 4 }}>
              Day {day} / 7 {dayIcon} {dayTitle}
            </div>
            <div style={{ fontSize: 12, opacity: 0.9, marginTop: 2 }}>目的地：{cityLabel}</div>
          </div>
          <div className="camp-share-card__body">
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <span className="hint">今日综合得分</span>
              <strong>{result.score} 分</strong>
            </div>
            {transcript && (
              <div style={{ paddingTop: 8, borderTop: '1px dashed var(--color-border)', fontStyle: 'italic' }}>
                “{transcript}”
              </div>
            )}
          </div>
        </div>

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

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div className="camp-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
          <span className="camp-eyebrow">30–45 秒语音打卡</span>
          <button
            type="button"
            className="text-action"
            style={{ fontSize: 12 }}
            onClick={() => setTextMode((v) => !v)}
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
          {error || recorder.error}
        </div>
      )}

      {textMode ? (
        <div className="camp-card--flat" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <textarea
            rows={3}
            value={textInput}
            placeholder="用今天的表达写一段话完成场景任务..."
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
            {submitting ? '打卡中…' : '提交打卡并生成卡片'}
          </button>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8, paddingTop: 12 }}>
          <button
            type="button"
            className={`camp-round-btn camp-round-btn--pink${recorder.state === 'recording' ? ' is-recording' : ''}`}
            aria-label={recorder.state === 'recording' ? '结束并打卡' : '开始打卡录音'}
            disabled={submitting || recorder.state === 'stopping' || recorder.state === 'requesting'}
            onClick={() => {
              if (recorder.state === 'recording') recorder.stop()
              else void recorder.start()
            }}
          >
            {recorder.state === 'recording' ? <Square size={24} /> : <Mic size={26} />}
          </button>
          <span className="hint" style={{ fontSize: 12 }}>
            {submitting
              ? '正在生成打卡卡片…'
              : recorder.state === 'recording'
                ? `录音中 ${(recorder.elapsedMs / 1000).toFixed(1)}s（至少 5 秒）· 点击提交`
                : '点击录音（至少 5 秒），完成后生成打卡卡片'}
          </span>
        </div>
      )}
    </div>
  )
}

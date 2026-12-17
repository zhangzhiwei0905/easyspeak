import { useState } from 'react'
import { ArrowRight, Play, Turtle } from 'lucide-react'
import { sfxCorrect, sfxWrong } from '../../lib/audio'
import { campApi, getApiErrorMessage, speakCampText } from '../../lib/camp'
import type { CampListeningItem } from '../../types/api'

export default function ListeningStep({
  day,
  stepName,
  items,
  onDone,
}: {
  day: number
  stepName: 'listen' | 'baseline_listen'
  items: CampListeningItem[]
  onDone: () => void
}) {
  const [idx, setIdx] = useState(0)
  const [picked, setPicked] = useState<number | null>(null)
  const [slowCount, setSlowCount] = useState(0)
  const [answers, setAnswers] = useState<Array<{ item_id: string; correct: boolean; replays: number }>>([])
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const q = items[idx]
  if (!q) return null

  const choose = (optIdx: number) => {
    if (picked !== null) return
    setPicked(optIdx)
    const ok = optIdx === q.answer
    if (ok) sfxCorrect()
    else sfxWrong()
    setAnswers((prev) => [...prev, { item_id: q.id, correct: ok, replays: slowCount }])
  }

  const next = async () => {
    if (picked === null || submitting) return
    setError(null)
    if (idx + 1 < items.length) {
      setIdx(idx + 1)
      setPicked(null)
      setSlowCount(0)
      return
    }
    setSubmitting(true)
    try {
      await campApi.submitStep(day, stepName, { items: answers })
      onDone()
    } catch (caught) {
      setError(getApiErrorMessage(caught, '保存听力结果失败，请重试'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div>
      <div className="hint" style={{ fontSize: 12, marginBottom: 8 }}>
        听对方回复选下一步 · {idx + 1}/{items.length}
      </div>
      <div className="camp-card" style={{ textAlign: 'center' }}>
        <div className="camp-eyebrow">对方说</div>
        <div style={{ fontWeight: 700, fontSize: 16, marginTop: 6 }}>{q.question_zh}</div>
        <div style={{ display: 'flex', justifyContent: 'center', gap: 16, marginTop: 16 }}>
          <button
            type="button"
            className="camp-round-btn"
            aria-label="正常速度播放"
            onClick={() => speakCampText(q.audio_en, false)}
          >
            <Play size={26} />
          </button>
          <button
            type="button"
            className="camp-round-btn camp-round-btn--white"
            aria-label="慢速重播"
            onClick={() => {
              setSlowCount((c) => c + 1)
              speakCampText(q.audio_en, true)
            }}
          >
            <Turtle size={24} />
          </button>
        </div>
        <div className="hint" style={{ fontSize: 11, marginTop: 8 }}>
          {slowCount > 0 ? `已慢速重播 ${slowCount} 次（每次 -2 分）` : '左侧正常语速 · 右侧慢速重播'}
        </div>
        {picked !== null && (
          <div className="camp-tip-box camp-tip-box--reply" style={{ marginTop: 12, textAlign: 'left' }}>
            <div style={{ fontWeight: 700, fontSize: 13 }}>“{q.audio_en}”</div>
            <div className="hint" style={{ fontSize: 12, marginTop: 4 }}>{q.explain_zh}</div>
          </div>
        )}
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 14 }}>
        {q.options_zh.map((opt, optIdx) => {
          let cls = 'camp-opt-btn'
          if (picked !== null) {
            if (optIdx === q.answer) cls += ' is-correct'
            else if (optIdx === picked) cls += ' is-wrong'
          }
          return (
            <button
              key={optIdx}
              type="button"
              className={cls}
              disabled={picked !== null}
              onClick={() => choose(optIdx)}
            >
              {opt}
            </button>
          )
        })}
      </div>

      {error && (
        <div className="camp-tip-box camp-tip-box--warn" role="alert" style={{ marginTop: 10 }}>
          {error}
        </div>
      )}

      {picked !== null && (
        <button
          type="button"
          className="camp-btn camp-btn--primary camp-btn--block"
          style={{ marginTop: 14 }}
          disabled={submitting}
          onClick={() => void next()}
        >
          {idx + 1 < items.length ? '下一题' : '继续下一步'}
          <ArrowRight size={15} />
        </button>
      )}
    </div>
  )
}

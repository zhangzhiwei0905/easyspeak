import { useState } from 'react'
import { campApi, getApiErrorMessage, prepareCampAudio, speakCampText } from '../../lib/camp'
import SentenceFavoriteStar from '../SentenceFavoriteStar'
import SpeakButton from '../SpeakButton'
import type { CampReviewItem } from '../../types/api'

export default function ReviewStep({
  slug = 'travel',
  day,
  stepName,
  items,
  onDone,
}: {
  slug?: string
  day: number
  stepName: 'review' | 'weak_review'
  items: CampReviewItem[]
  onDone: () => void
}) {
  const [idx, setIdx] = useState(0)
  const [revealed, setRevealed] = useState(false)
  const [grades, setGrades] = useState<Array<{ item_id: string; self_grade: 'forgot' | 'fuzzy' | 'known' }>>([])
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (!items.length) {
    return (
      <div className="camp-card">
        <div style={{ fontWeight: 700 }}>暂无复习条目</div>
        <button
          type="button"
          className="camp-btn camp-btn--primary camp-btn--block"
          style={{ marginTop: 14 }}
          onClick={() => {
            prepareCampAudio()
            onDone()
          }}
        >
          进入下一步
        </button>
      </div>
    )
  }

  const item = items[idx]

  const pickGrade = async (grade: 'forgot' | 'fuzzy' | 'known') => {
    if (submitting) return
    prepareCampAudio()
    const nextGrades = [...grades, { item_id: item.id, self_grade: grade }]
    setError(null)
    if (idx + 1 < items.length) {
      setGrades(nextGrades)
      setIdx(idx + 1)
      setRevealed(false)
      return
    }
    setSubmitting(true)
    try {
      await campApi.submitStep(day, stepName, { items: nextGrades }, slug)
      onDone()
    } catch (caught) {
      setError(getApiErrorMessage(caught, '保存复习记录失败，请重试'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div>
      <div className="hint" style={{ fontSize: 12, marginBottom: 8 }}>
        先在心里说出来，再翻看答案 · {idx + 1}/{items.length}
      </div>
      <div className="camp-card" style={{ minHeight: 220, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div className="camp-eyebrow">主动回忆</div>
        <div style={{ fontSize: 18, fontWeight: 800 }}>{item.zh}</div>
        {item.hint_zh && <div className="hint" style={{ fontSize: 13 }}>场景：{item.hint_zh}</div>}

        {revealed ? (
          <div style={{ marginTop: 'auto', paddingTop: 12, borderTop: '1px dashed var(--color-border)' }}>
            <div className="row" style={{ gap: 10, alignItems: 'center' }}>
              <strong style={{ fontSize: 16, flex: 1, minWidth: 0 }}>{item.en}</strong>
              <div className="row" style={{ gap: 10, flex: 'none' }}>
                <SentenceFavoriteStar
                  text={item.en}
                  translation={item.zh}
                  note={item.hint_zh}
                  sourceType="camp_expression"
                  sourceLabel="打卡营 · 核心表达"
                  size={14}
                />
                <SpeakButton text={item.en} size={16} ariaLabel="播放发音" />
              </div>
            </div>
          </div>
        ) : (
          <button
            type="button"
            className="camp-btn camp-btn--ghost camp-btn--block"
            style={{ marginTop: 'auto' }}
            onClick={() => {
              setRevealed(true)
              speakCampText(item.en)
            }}
          >
            想好了，翻看答案
          </button>
        )}
      </div>

      {revealed && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8, marginTop: 14 }}>
          <button
            type="button"
            className="camp-btn camp-btn--ghost"
            style={{ background: 'var(--tint-error)' }}
            disabled={submitting}
            onClick={() => void pickGrade('forgot')}
          >
            忘了
          </button>
          <button
            type="button"
            className="camp-btn camp-btn--ghost"
            style={{ background: 'var(--tint-warning)' }}
            disabled={submitting}
            onClick={() => void pickGrade('fuzzy')}
          >
            模糊
          </button>
          <button
            type="button"
            className="camp-btn camp-btn--ghost"
            style={{ background: 'var(--tint-success)' }}
            disabled={submitting}
            onClick={() => void pickGrade('known')}
          >
            记得
          </button>
        </div>
      )}
      {revealed && (
        <p className="hint" style={{ fontSize: 11, textAlign: 'center', marginTop: 8 }}>
          「忘了 / 模糊」会自动进入错题，在明日复习与 Day7 再巩固
        </p>
      )}
      {error && (
        <div className="camp-tip-box camp-tip-box--warn" role="alert" style={{ marginTop: 10 }}>
          {error}
        </div>
      )}
    </div>
  )
}

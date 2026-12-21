import { useEffect, useId, useRef, useState } from 'react'
import { Check, X } from 'lucide-react'
import type { LearnQuiz } from '../types/api'
import type { LearnWeakItem } from '../lib/learnDebrief'
import { stopAudio } from '../lib/audio'
import DoubleClickLookupText from './DoubleClickLookupText'
import { isFinePointer } from '../lib/lookupSelection'

type DrillableWeakItem = LearnWeakItem & { drillQuiz: LearnQuiz }

export default function LearnWeakDrillModal({
  items,
  onClose,
  onComplete,
}: {
  items: LearnWeakItem[]
  onClose: () => void
  onComplete: (correctCount: number, totalCount: number) => void
}) {
  const drillable = items.filter((w): w is DrillableWeakItem => Boolean(w.drillQuiz && w.drillQuiz.options.length > 0))
  const dialogRef = useRef<HTMLDialogElement>(null)
  const id = useId()

  const [index, setIndex] = useState(0)
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [submitted, setSubmitted] = useState(false)
  const [correctCount, setCorrectCount] = useState(0)

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    const returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const overflow = document.body.style.overflow
    if (!dialog.open) dialog.showModal()
    document.body.style.overflow = 'hidden'
    return () => {
      stopAudio()
      if (dialog.open) dialog.close()
      document.body.style.overflow = overflow
      if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true })
    }
  }, [])

  const current = drillable[index]
  if (!current) return null

  const quiz = current.drillQuiz
  const isCorrect = submitted && selectedKey === quiz.answer
  const isLast = index + 1 >= drillable.length
  const correctOpt = quiz.options.find((opt) => opt.key === quiz.answer)

  const handleSubmit = (keyOverride?: string) => {
    const key = keyOverride ?? selectedKey
    if (!key || submitted) return
    setSelectedKey(key)
    setSubmitted(true)
    if (key === quiz.answer) {
      setCorrectCount((prev) => prev + 1)
    }
  }

  const handleNext = () => {
    stopAudio()
    if (!isLast) {
      setIndex((prev) => prev + 1)
      setSelectedKey(null)
      setSubmitted(false)
      return
    }
    onComplete(correctCount, drillable.length)
  }

  return (
    <dialog
      ref={dialogRef}
      className="learn-drill-dialog"
      aria-labelledby={`${id}-title`}
      onClose={(event) => {
        if (!event.currentTarget.open) onClose()
      }}
      onClick={(event) => {
        if (event.target === dialogRef.current) {
          dialogRef.current?.close()
        }
      }}
    >
      <div className="learn-drill-dialog__panel">
        <div className="learn-drill-dialog__head">
          <span className="learn-drill-tag">
            趁热微巩固 · 第 {index + 1}/{drillable.length} 项
          </span>
          <div className="learn-drill-dialog__head-right">
            <span className="learn-weak-tag">{current.issueTag}</span>
            <button
              type="button"
              className="learn-drill-close"
              aria-label="关闭趁热巩固"
              onClick={() => dialogRef.current?.close()}
            >
              <X size={18} aria-hidden />
            </button>
          </div>
        </div>

        <h3 id={`${id}-title`} className="learn-drill-dialog__prompt">
          <DoubleClickLookupText text={quiz.question} />
        </h3>

        <div className="learn-drill-options">
          {quiz.options.map((opt) => {
            const isSel = selectedKey === opt.key
            const isAns = submitted && opt.key === quiz.answer
            const isBad = submitted && isSel && opt.key !== quiz.answer
            const optClass = `opt${isSel && !submitted ? ' is-selected' : ''}${isAns ? ' is-correct' : ''}${isBad ? ' is-wrong' : ''}`
            if (submitted) {
              return (
                <div key={opt.key} className={`${optClass} is-submitted`}>
                  <span className="opt__key">{opt.key}</span>
                  <span className="opt__text"><DoubleClickLookupText text={opt.text} /></span>
                </div>
              )
            }
            return (
              <button
                key={opt.key}
                type="button"
                className={optClass}
                onClick={() => setSelectedKey(opt.key)}
                onDoubleClick={() => {
                  if (!isFinePointer() || submitted) return
                  setSelectedKey(opt.key)
                  handleSubmit(opt.key)
                }}
              >
                <span className="opt__key">{opt.key}</span>
                <span className="opt__text">{opt.text}</span>
              </button>
            )
          })}
        </div>

        {submitted ? (
          <div className="learn-drill-submitted">
            <div className={`learn-drill-feedback ${isCorrect ? 'is-ok' : 'is-bad'}`}>
              <strong>
                {isCorrect
                  ? <><Check size={15} aria-hidden /> 答对了！记住了这个用法</>
                  : <><X size={15} aria-hidden /> 正确答案：<DoubleClickLookupText text={correctOpt ? correctOpt.text : quiz.answer} /></>}
              </strong>
              {current.meaning && <div>核心释义：{current.meaning}</div>}
              {current.tip && <div><DoubleClickLookupText text={current.tip} /></div>}
            </div>
            <button type="button" className="btn btn-primary btn-block" onClick={handleNext}>
              {isLast ? '完成本轮巩固' : '下一题'}
            </button>
          </div>
        ) : (
          <div className="learn-drill-footer">
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => dialogRef.current?.close()}
            >
              稍后再练
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!selectedKey}
              onClick={() => handleSubmit()}
            >
              确认答案
            </button>
          </div>
        )}
      </div>
    </dialog>
  )
}

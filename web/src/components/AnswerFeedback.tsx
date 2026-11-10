import { useEffect, useRef, type ReactNode } from 'react'
import { Check, X } from 'lucide-react'

export default function AnswerFeedback({
  correct,
  title,
  children,
}: {
  correct: boolean
  title: string
  children?: ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const feedback = ref.current
      if (!feedback) return
      const rect = feedback.getBoundingClientRect()
      const actionBar = document.querySelector('.focus-actions')?.getBoundingClientRect()
      const visibleBottom = Math.min(window.innerHeight, actionBar?.top ?? window.innerHeight)
      const hiddenBelow = rect.bottom - visibleBottom + 12
      if (hiddenBelow > 0) window.scrollBy({ top: hiddenBelow, behavior: 'smooth' })
      else if (rect.top < 12) window.scrollBy({ top: rect.top - 12, behavior: 'smooth' })
    })
    return () => cancelAnimationFrame(frame)
  }, [])

  return (
    <div
      ref={ref}
      className={`feedback ${correct ? 'feedback--ok' : 'feedback--bad'}`}
      role="status"
      aria-live="polite"
      aria-atomic="true"
    >
      <span className="feedback__ic" aria-hidden>
        {correct ? <Check size={14} /> : <X size={14} />}
      </span>
      <div>
        <div className="feedback__text">{title}</div>
        {children}
      </div>
    </div>
  )
}

import { useEffect, useMemo, useRef, useState } from 'react'
import type { TranslationEntry } from '../lib/conversationTranslations'

export interface LiveTranslationTextProps {
  entry?: TranslationEntry
  lineFinal: boolean
  liveStreamingEligible: boolean
  onRetry: () => void
}

export function computeTypewriterIntervalMs(backlogChars: number): number {
  if (backlogChars <= 8) return 28
  if (backlogChars <= 20) return 20
  if (backlogChars <= 40) return 13
  return Math.max(4, Math.floor(380 / backlogChars))
}

function commonCodePointPrefix(a: string, b: string): string {
  const charsA = Array.from(a)
  const charsB = Array.from(b)
  const limit = Math.min(charsA.length, charsB.length)
  let index = 0
  while (index < limit && charsA[index] === charsB[index]) {
    index += 1
  }
  return index > 0 ? charsA.slice(0, index).join('') : ''
}

function isReducedMotionPreferred(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

export default function LiveTranslationText({
  entry,
  lineFinal,
  liveStreamingEligible,
  onRetry,
}: LiveTranslationTextProps) {
  const targetText = entry?.translation ?? ''
  const reducedMotion = isReducedMotionPreferred()
  const hiddenTab = typeof document !== 'undefined' && document.visibilityState === 'hidden'
  const instantReveal = reducedMotion || hiddenTab

  const [displayedText, setDisplayedText] = useState<string>(() => (
    instantReveal ? targetText : ''
  ))
  const wasTypingRef = useRef(false)
  const lastTickRef = useRef(0)
  const accumulatedRef = useRef(0)

  const safeDisplayed = useMemo(() => {
    if (!targetText) return ''
    if (instantReveal) return targetText
    if (targetText.startsWith(displayedText)) return displayedText
    return commonCodePointPrefix(displayedText, targetText)
  }, [displayedText, instantReveal, targetText])

  const isTyping = safeDisplayed.length < targetText.length

  useEffect(() => {
    if (entry?.status === 'too_long' || entry?.status === 'failed') {
      wasTypingRef.current = false
      accumulatedRef.current = 0
      return
    }
    if (!targetText || instantReveal) {
      wasTypingRef.current = false
      accumulatedRef.current = 0
      return
    }
    const shownChars = Array.from(safeDisplayed)
    const targetChars = Array.from(targetText)
    const backlog = targetChars.length - shownChars.length
    if (backlog <= 0) {
      wasTypingRef.current = false
      accumulatedRef.current = 0
      return
    }
    if (!wasTypingRef.current) {
      wasTypingRef.current = true
      lastTickRef.current = Date.now()
      accumulatedRef.current = 0
    }
    let cancelled = false
    let timerId: number | null = null
    const schedule = () => {
      timerId = window.setTimeout(() => {
        if (cancelled) return
        const now = Date.now()
        const dt = Math.max(16, now - lastTickRef.current)
        lastTickRef.current = now
        accumulatedRef.current += dt
        const intervalMs = computeTypewriterIntervalMs(backlog)
        if (accumulatedRef.current >= intervalMs) {
          const step = Math.min(backlog, Math.max(1, Math.floor(accumulatedRef.current / intervalMs)))
          accumulatedRef.current %= intervalMs
          setDisplayedText(targetChars.slice(0, shownChars.length + step).join(''))
        } else {
          schedule()
        }
      }, 16)
    }
    schedule()
    return () => {
      cancelled = true
      if (timerId !== null) window.clearTimeout(timerId)
    }
  }, [entry?.status, instantReveal, safeDisplayed, targetText])

  if (entry?.status === 'too_long') {
    return <span className="is-muted">内容较长，暂不翻译</span>
  }
  if (entry?.status === 'failed') {
    return (
      <span className="is-error">
        {entry.error || '翻译失败'}
        <button type="button" onClick={onRetry}>重试</button>
      </span>
    )
  }

  if (targetText) {
    const showCursor = entry?.status === 'streaming' || isTyping
    if (showCursor) {
      return (
        <span className="conversation-tr-streaming">
          {safeDisplayed}
          <span className="conversation-tr-cursor" aria-hidden="true" />
        </span>
      )
    }
    return <span>{safeDisplayed}</span>
  }

  if (!lineFinal && liveStreamingEligible) {
    return (
      <span className="conversation-tr-streaming is-waiting">
        <span className="conversation-tr-cursor" aria-hidden="true" />
      </span>
    )
  }

  return (
    <span className="conversation-tr-loading">
      <span className="conversation-tr-shimmer" aria-hidden="true" />
      <span className="is-muted">翻译中…</span>
    </span>
  )
}

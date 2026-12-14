import { useEffect, useRef } from 'react'
import { playAnswerAudio, prefetchTts, stopAudio } from '../lib/audio'

/** One feedback sequence and at most one queued Continue per question. */
export function useAnswerAudio(key: string, text = '') {
  const sequence = useRef<{ controller: AbortController; done: Promise<void> } | null>(null)
  const advancing = useRef(false)

  useEffect(() => {
    if (text) prefetchTts(text)
  }, [text])

  useEffect(() => {
    sequence.current = null
    advancing.current = false
    return () => {
      const current = sequence.current
      sequence.current = null
      advancing.current = false
      current?.controller.abort()
      stopAudio()
    }
  }, [key])

  const start = (correct: boolean | null, target = text) => {
    if (sequence.current) return false
    const controller = new AbortController()
    // Media is best effort; an unexpected rejection must not block Continue.
    const done = playAnswerAudio(correct, target, controller.signal).catch(() => undefined)
    sequence.current = { controller, done }
    return true
  }

  const advance = async (action: () => void | Promise<void>) => {
    if (advancing.current) return
    advancing.current = true
    try {
      const current = sequence.current
      if (current) {
        sequence.current = null
        current.controller.abort()
        stopAudio()
      }
      await action()
    } finally {
      advancing.current = false
    }
  }

  const cancel = () => {
    const current = sequence.current
    sequence.current = null
    advancing.current = false
    current?.controller.abort()
    stopAudio()
  }

  return { start, advance, cancel }
}

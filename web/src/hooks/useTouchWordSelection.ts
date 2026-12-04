import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type RefObject, type TouchEvent as ReactTouchEvent } from 'react'
import {
  buildTokenRange,
  isCoarsePointer,
  lookupQueryFromRange,
  type LookupRange,
  type LookupToken,
} from '../lib/lookupSelection'

const LONG_PRESS_MS = 240
const MOVE_CANCEL_PX = 10

function findTokenIndexFromPoint(container: HTMLElement, x: number, y: number): number | null {
  const hit = document.elementFromPoint(x, y)
  if (!(hit instanceof Element)) return null
  const wordEl = hit.closest('[data-lookup-idx]')
  if (!wordEl || !container.contains(wordEl)) return null
  const raw = wordEl.getAttribute('data-lookup-idx')
  if (raw === null) return null
  const idx = Number.parseInt(raw, 10)
  return Number.isFinite(idx) ? idx : null
}

function measureRangeRect(container: HTMLElement, startIndex: number, endIndex: number): DOMRect | null {
  const startEl = container.querySelector<HTMLElement>(`[data-lookup-idx="${startIndex}"]`)
  const endEl = container.querySelector<HTMLElement>(`[data-lookup-idx="${endIndex}"]`)
  if (!startEl) return null
  const r1 = startEl.getBoundingClientRect()
  if (!endEl || endEl === startEl) return r1
  const r2 = endEl.getBoundingClientRect()
  const left = Math.min(r1.left, r2.left)
  const top = Math.min(r1.top, r2.top)
  const right = Math.max(r1.right, r2.right)
  const bottom = Math.max(r1.bottom, r2.bottom)
  return new DOMRect(left, top, right - left, bottom - top)
}

export function useTouchWordSelection({
  containerRef,
  text,
  tokens,
  onSelect,
}: {
  containerRef: RefObject<HTMLElement | null>
  text: string
  tokens: LookupToken[]
  onSelect: (query: string, rect: DOMRect, range: LookupRange) => void
}) {
  const [selectedRange, setSelectedRange] = useState<{ startIndex: number; endIndex: number } | null>(null)
  const suppressNextClickRef = useRef(false)
  const gestureRef = useRef<{
    anchorIndex: number
    startX: number
    startY: number
    active: boolean
    range: LookupRange
    timer?: number
  } | null>(null)

  const onSelectRef = useRef(onSelect)
  const tokensRef = useRef(tokens)
  const textRef = useRef(text)

  useEffect(() => {
    onSelectRef.current = onSelect
    tokensRef.current = tokens
    textRef.current = text
  }, [onSelect, tokens, text])

  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    const onTouchMove = (ev: TouchEvent) => {
      const gesture = gestureRef.current
      if (!gesture || ev.touches.length !== 1) return
      const touch = ev.touches[0]
      if (!gesture.active) {
        if (Math.hypot(touch.clientX - gesture.startX, touch.clientY - gesture.startY) > MOVE_CANCEL_PX) {
          window.clearTimeout(gesture.timer)
          gestureRef.current = null
        }
        return
      }
      ev.preventDefault()
      const hitIdx = findTokenIndexFromPoint(container, touch.clientX, touch.clientY)
      if (hitIdx === null) return
      const next = buildTokenRange(textRef.current, tokensRef.current, gesture.anchorIndex, hitIdx)
      if (!next) return
      if (next.startIndex !== gesture.range.startIndex || next.endIndex !== gesture.range.endIndex) {
        gesture.range = next
        setSelectedRange({ startIndex: next.startIndex, endIndex: next.endIndex })
      }
    }

    container.addEventListener('touchmove', onTouchMove, { passive: false })
    return () => {
      container.removeEventListener('touchmove', onTouchMove)
      if (gestureRef.current?.timer !== undefined) {
        window.clearTimeout(gestureRef.current.timer)
      }
      gestureRef.current = null
    }
  }, [containerRef])

  const onTouchStart = (ev: ReactTouchEvent<HTMLElement>) => {
    if (!isCoarsePointer() || ev.touches.length !== 1) return
    const touch = ev.touches[0]
    if (touch.clientX < 20) return
    const target = ev.target instanceof Element ? ev.target.closest('[data-lookup-idx]') : null
    if (!target) return
    const rawIdx = target.getAttribute('data-lookup-idx')
    const anchorIndex = rawIdx !== null ? Number.parseInt(rawIdx, 10) : Number.NaN
    if (!Number.isFinite(anchorIndex)) return

    const initialRange: LookupRange = {
      sourceText: textRef.current,
      tokens: tokensRef.current,
      startIndex: anchorIndex,
      endIndex: anchorIndex,
    }
    if (gestureRef.current?.timer !== undefined) {
      window.clearTimeout(gestureRef.current.timer)
    }
    const gesture: NonNullable<typeof gestureRef.current> = {
      anchorIndex,
      startX: touch.clientX,
      startY: touch.clientY,
      active: false,
      range: initialRange,
    }
    gesture.timer = window.setTimeout(() => {
      if (gestureRef.current !== gesture) return
      gesture.active = true
      suppressNextClickRef.current = true
      setSelectedRange({ startIndex: anchorIndex, endIndex: anchorIndex })
      window.getSelection()?.removeAllRanges()
    }, LONG_PRESS_MS)
    gestureRef.current = gesture
  }

  const finishTouch = () => {
    const gesture = gestureRef.current
    if (!gesture) return
    if (gesture.timer !== undefined) {
      window.clearTimeout(gesture.timer)
    }
    gestureRef.current = null
    if (!gesture.active) return

    setSelectedRange(null)
    const container = containerRef.current
    const rect = container
      ? measureRangeRect(container, gesture.range.startIndex, gesture.range.endIndex)
      : null
    if (rect) {
      onSelectRef.current(lookupQueryFromRange(gesture.range), rect, gesture.range)
    }
    window.setTimeout(() => {
      suppressNextClickRef.current = false
    }, 320)
  }

  const onTouchCancel = () => {
    const gesture = gestureRef.current
    if (gesture?.timer !== undefined) {
      window.clearTimeout(gesture.timer)
    }
    gestureRef.current = null
    suppressNextClickRef.current = false
    setSelectedRange(null)
  }

  const onContextMenu = (ev: ReactMouseEvent<HTMLElement>) => {
    if (isCoarsePointer()) {
      ev.preventDefault()
    }
  }

  return {
    selectedRange,
    suppressNextClickRef,
    handlers: {
      onTouchStart,
      onTouchEnd: finishTouch,
      onTouchCancel,
      onContextMenu,
    },
  }
}

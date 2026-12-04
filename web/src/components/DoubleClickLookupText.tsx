import { useEffect, useRef, useState, type MouseEvent } from 'react'
import DictPopup from './DictPopup'
import SelectionLookupBubble from './SelectionLookupBubble'
import {
  lookupQueryFromRange,
  normalizeLookupQuery,
  resolveSelectionRange,
  type LookupRange,
} from '../lib/lookupSelection'

interface LookupTarget {
  word: string
  x: number
  y: number
  context?: LookupRange
}

/**
 * Plain learning text with desktop double-click (including hyphenated snapping),
 * desktop drag-selection multi-word lookup, and mobile touch selection lookup.
 */
export default function DoubleClickLookupText({
  text,
  className,
}: {
  text: string
  className?: string
}) {
  const ref = useRef<HTMLSpanElement>(null)
  const [lookup, setLookup] = useState<LookupTarget | null>(null)
  const [bubble, setBubble] = useState<LookupTarget | null>(null)

  useEffect(() => {
    if (typeof window === 'undefined' || window.matchMedia('(pointer: fine)').matches) return
    let timer: number | undefined
    const onSelectionChange = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        const container = ref.current
        if (!container) return
        const resolved = resolveSelectionRange(container, text, window.getSelection())
        if (!resolved) {
          setBubble(null)
          return
        }
        const { range, rect } = resolved
        setBubble({
          word: lookupQueryFromRange(range),
          x: rect.left + rect.width / 2,
          y: rect.bottom,
          context: range,
        })
      }, 140)
    }
    document.addEventListener('selectionchange', onSelectionChange)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('selectionchange', onSelectionChange)
    }
  }, [text])

  const openFromDoubleClick = (event: MouseEvent<HTMLSpanElement>) => {
    if (!window.matchMedia('(pointer: fine)').matches) return
    const container = ref.current
    const selection = window.getSelection()
    const resolved = container ? resolveSelectionRange(container, text, selection) : null
    const word = resolved ? lookupQueryFromRange(resolved.range) : normalizeLookupQuery(selection?.toString() ?? '')
    if (!word) return
    const range = selection && selection.rangeCount > 0 ? selection.getRangeAt(0) : null
    const rect = resolved?.rect ?? range?.getBoundingClientRect()
    const fallback = event.currentTarget.getBoundingClientRect()
    setBubble(null)
    setLookup({
      word,
      x: rect?.width ? rect.left + rect.width / 2 : fallback.left + fallback.width / 2,
      y: rect?.height ? rect.bottom : fallback.bottom,
      context: resolved?.range,
    })
    selection?.removeAllRanges()
  }

  const checkDesktopDragSelection = (event: MouseEvent<HTMLSpanElement>) => {
    if (!window.matchMedia('(pointer: fine)').matches) return
    if (event.detail >= 2) return
    const container = ref.current
    if (!container) return
    const resolved = resolveSelectionRange(container, text, window.getSelection())
    if (!resolved || resolved.range.endIndex === resolved.range.startIndex) {
      setBubble(null)
      return
    }
    const { range, rect } = resolved
    setBubble({
      word: lookupQueryFromRange(range),
      x: rect.left + rect.width / 2,
      y: rect.bottom,
      context: range,
    })
  }

  return (
    <>
      <span
        ref={ref}
        className={`double-click-lookup${className ? ` ${className}` : ''}`}
        tabIndex={-1}
        onDoubleClick={openFromDoubleClick}
        onMouseUp={checkDesktopDragSelection}
      >
        {text}
      </span>
      {bubble && (
        <SelectionLookupBubble
          query={bubble.word}
          x={bubble.x}
          y={bubble.y}
          onLookup={() => {
            setLookup(bubble)
            setBubble(null)
            window.getSelection()?.removeAllRanges()
          }}
          onDismiss={() => setBubble(null)}
        />
      )}
      {lookup && (
        <DictPopup
          key={lookup.word}
          word={lookup.word}
          x={lookup.x}
          y={lookup.y}
          context={lookup.context}
          onClose={() => {
            setLookup(null)
            ref.current?.focus({ preventScroll: true })
          }}
        />
      )}
    </>
  )
}

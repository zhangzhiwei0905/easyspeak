import { Fragment, useMemo, useRef, useState, type MouseEvent } from 'react'
import DictPopup from './DictPopup'
import SelectionLookupBubble from './SelectionLookupBubble'
import { useTouchWordSelection } from '../hooks/useTouchWordSelection'
import {
  isCoarsePointer,
  lookupQueryFromRange,
  normalizeLookupQuery,
  resolveSelectionRange,
  tokenizeLookupText,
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
  const coarse = isCoarsePointer()
  const tokens = useMemo(() => (coarse ? tokenizeLookupText(text) : []), [coarse, text])

  const { selectedRange, suppressNextClickRef, handlers: touchHandlers } = useTouchWordSelection({
    containerRef: ref,
    text,
    tokens,
    onSelect: (query, rect, range) => {
      setBubble(null)
      setLookup({
        word: query,
        x: rect.left + rect.width / 2,
        y: rect.bottom,
        context: range,
      })
    },
  })

  const openFromDoubleClick = (event: MouseEvent<HTMLSpanElement>) => {
    if (coarse || !window.matchMedia('(pointer: fine)').matches) return
    const container = ref.current
    const selection = window.getSelection()
    const resolved = container ? resolveSelectionRange(container, text, selection) : null
    const word = resolved ? lookupQueryFromRange(resolved.range) : normalizeLookupQuery(selection?.toString() ?? '')
    if (!word) return
    event.stopPropagation()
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
    if (coarse || !window.matchMedia('(pointer: fine)').matches) return
    if (event.detail >= 2) return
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
  }

  const segments: Array<{ key: string; raw: string; tokenIndex?: number; normalized?: string }> = []
  if (coarse) {
    let cursor = 0
    tokens.forEach((tok) => {
      if (tok.start > cursor) {
        segments.push({ key: `gap-${cursor}`, raw: text.slice(cursor, tok.start) })
      }
      segments.push({
        key: `tok-${tok.index}`,
        raw: tok.text,
        tokenIndex: tok.index,
        normalized: tok.normalized,
      })
      cursor = tok.end
    })
    if (cursor < text.length) {
      segments.push({ key: `tail-${cursor}`, raw: text.slice(cursor) })
    }
  }

  if (!/[A-Za-z]/.test(text)) {
    return className ? <span className={className}>{text}</span> : <>{text}</>
  }

  const portalContainer = ref.current?.closest('dialog') ?? null

  return (
    <>
      <span
        ref={ref}
        className={`double-click-lookup${coarse ? ' lookup-touch-surface' : ''}${className ? ` ${className}` : ''}`}
        tabIndex={-1}
        onDoubleClick={openFromDoubleClick}
        onMouseUp={checkDesktopDragSelection}
        {...touchHandlers}
      >
        {coarse ? segments.map((seg) =>
          seg.tokenIndex !== undefined && seg.normalized ? (
            <span
              key={seg.key}
              role="button"
              tabIndex={0}
              data-lookup-idx={seg.tokenIndex}
              className={`double-click-lookup__word${selectedRange && seg.tokenIndex >= selectedRange.startIndex && seg.tokenIndex <= selectedRange.endIndex ? ' is-selecting-word' : ''}`}
              onClick={(event) => {
                if (suppressNextClickRef.current) {
                  suppressNextClickRef.current = false
                  return
                }
                event.stopPropagation()
                const rect = event.currentTarget.getBoundingClientRect()
                setBubble(null)
                setLookup({
                  word: seg.normalized!,
                  x: rect.left + rect.width / 2,
                  y: rect.bottom,
                  context: {
                    sourceText: text,
                    tokens,
                    startIndex: seg.tokenIndex!,
                    endIndex: seg.tokenIndex!,
                  },
                })
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault()
                  event.stopPropagation()
                  const rect = event.currentTarget.getBoundingClientRect()
                  setLookup({
                    word: seg.normalized!,
                    x: rect.left + rect.width / 2,
                    y: rect.bottom,
                    context: {
                      sourceText: text,
                      tokens,
                      startIndex: seg.tokenIndex!,
                      endIndex: seg.tokenIndex!,
                    },
                  })
                }
              }}
            >
              {seg.raw}
            </span>
          ) : (
            <Fragment key={seg.key}>{seg.raw}</Fragment>
          ),
        ) : text}
      </span>
      {bubble && (
        <SelectionLookupBubble
          query={bubble.word}
          x={bubble.x}
          y={bubble.y}
          portalContainer={portalContainer}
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
          portalContainer={portalContainer}
          onClose={() => {
            setLookup(null)
            ref.current?.focus({ preventScroll: true })
          }}
        />
      )}
    </>
  )
}

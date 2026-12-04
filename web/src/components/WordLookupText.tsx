import { Fragment, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import SelectionLookupBubble from './SelectionLookupBubble'
import { useTouchWordSelection } from '../hooks/useTouchWordSelection'
import {
  isCoarsePointer,
  lookupQueryFromRange,
  resolveSelectionRange,
  tokenizeLookupText,
  type LookupRange,
} from '../lib/lookupSelection'

export type WordLookupHandler = (
  word: string,
  anchor: MouseEvent<HTMLButtonElement> | DOMRect,
  context?: LookupRange,
) => void

export default function WordLookupText({
  text,
  onLookup,
  className,
}: {
  text: string
  onLookup: WordLookupHandler
  className?: string
}) {
  const ref = useRef<HTMLSpanElement>(null)
  const desktopSuppressClickRef = useRef(false)
  const [bubble, setBubble] = useState<{
    query: string
    rect: DOMRect
    range: LookupRange
  } | null>(null)

  const tokens = useMemo(() => tokenizeLookupText(text), [text])
  const { selectedRange, suppressNextClickRef, handlers: touchHandlers } = useTouchWordSelection({
    containerRef: ref,
    text,
    tokens,
    onSelect: (query, rect, range) => {
      setBubble(null)
      onLookup(query, rect, range)
    },
  })

  useEffect(() => {
    if (typeof window === 'undefined' || isCoarsePointer() || window.matchMedia('(pointer: fine)').matches) return
    let timer: number | undefined
    const onSelectionChange = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        const container = ref.current
        if (!container) return
        const resolved = resolveSelectionRange(container, text, window.getSelection())
        if (!resolved || resolved.range.endIndex === resolved.range.startIndex) {
          setBubble(null)
          return
        }
        setBubble({
          query: lookupQueryFromRange(resolved.range),
          rect: resolved.rect,
          range: resolved.range,
        })
      }, 140)
    }
    document.addEventListener('selectionchange', onSelectionChange)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('selectionchange', onSelectionChange)
    }
  }, [text])

  const handleDesktopMouseUp = () => {
    if (isCoarsePointer() || !window.matchMedia('(pointer: fine)').matches) return
    const container = ref.current
    if (!container) return
    const resolved = resolveSelectionRange(container, text, window.getSelection())
    if (!resolved || resolved.range.endIndex === resolved.range.startIndex) {
      setBubble(null)
      return
    }
    desktopSuppressClickRef.current = true
    window.setTimeout(() => {
      desktopSuppressClickRef.current = false
    }, 0)
    setBubble({
      query: lookupQueryFromRange(resolved.range),
      rect: resolved.rect,
      range: resolved.range,
    })
  }

  const segments: Array<{ key: string; raw: string; tokenIndex?: number; normalized?: string }> = []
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

  return (
    <>
      <span
        ref={ref}
        className={`lookup-touch-surface${className ? ` ${className}` : ''}`}
        onMouseUp={handleDesktopMouseUp}
        {...touchHandlers}
      >
        {segments.map((seg) =>
          seg.tokenIndex !== undefined && seg.normalized ? (
            <button
              key={seg.key}
              type="button"
              data-lookup-idx={seg.tokenIndex}
              className={`word-lookup${selectedRange && seg.tokenIndex >= selectedRange.startIndex && seg.tokenIndex <= selectedRange.endIndex ? ' is-selecting-word' : ''}`}
              onClick={(event) => {
                if (suppressNextClickRef.current || desktopSuppressClickRef.current) {
                  suppressNextClickRef.current = false
                  desktopSuppressClickRef.current = false
                  return
                }
                setBubble(null)
                onLookup(seg.normalized!, event, {
                  sourceText: text,
                  tokens,
                  startIndex: seg.tokenIndex!,
                  endIndex: seg.tokenIndex!,
                })
              }}
            >
              {seg.raw}
            </button>
          ) : (
            <Fragment key={seg.key}>{seg.raw}</Fragment>
          ),
        )}
      </span>
      {bubble && (
        <SelectionLookupBubble
          query={bubble.query}
          x={bubble.rect.left + bubble.rect.width / 2}
          y={bubble.rect.bottom}
          onLookup={() => {
            onLookup(bubble.query, bubble.rect, bubble.range)
            setBubble(null)
            window.getSelection()?.removeAllRanges()
          }}
          onDismiss={() => setBubble(null)}
        />
      )}
    </>
  )
}

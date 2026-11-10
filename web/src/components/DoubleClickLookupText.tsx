import { useRef, useState, type MouseEvent } from 'react'
import DictPopup from './DictPopup'

const WORD_RE = /^[A-Za-z][A-Za-z'’-]{0,31}$/

function normalizedLookupWord(value: string): string | null {
  const word = value.trim()
  if (!WORD_RE.test(word)) return null
  return word.toLowerCase().replace(/’/g, "'")
}

/** Plain learning text with desktop double-click dictionary lookup. */
export default function DoubleClickLookupText({
  text,
  className,
}: {
  text: string
  className?: string
}) {
  const ref = useRef<HTMLSpanElement>(null)
  const [lookup, setLookup] = useState<{ word: string; x: number; y: number } | null>(null)

  const openLookup = (event: MouseEvent<HTMLSpanElement>) => {
    if (!window.matchMedia('(pointer: fine)').matches) return
    const selection = window.getSelection()
    const word = normalizedLookupWord(selection?.toString() ?? '')
    if (!word) return
    const range = selection && selection.rangeCount > 0 ? selection.getRangeAt(0) : null
    const rect = range?.getBoundingClientRect()
    const fallback = event.currentTarget.getBoundingClientRect()
    setLookup({
      word,
      x: rect?.width ? rect.left + rect.width / 2 : fallback.left + fallback.width / 2,
      y: rect?.height ? rect.bottom : fallback.bottom,
    })
    selection?.removeAllRanges()
  }

  return (
    <>
      <span
        ref={ref}
        className={`double-click-lookup${className ? ` ${className}` : ''}`}
        tabIndex={-1}
        onDoubleClick={openLookup}
      >
        {text}
      </span>
      {lookup && (
        <DictPopup
          key={lookup.word}
          word={lookup.word}
          x={lookup.x}
          y={lookup.y}
          onClose={() => {
            setLookup(null)
            ref.current?.focus({ preventScroll: true })
          }}
        />
      )}
    </>
  )
}

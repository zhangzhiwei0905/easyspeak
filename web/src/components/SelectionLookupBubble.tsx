import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Search } from 'lucide-react'
import { isCoarsePointer } from '../lib/lookupSelection'

/** Floating "查释义" bubble anchored below a text selection (Desktop & Mobile). */
export default function SelectionLookupBubble({
  query,
  x,
  y,
  portalContainer,
  onLookup,
  onDismiss,
}: {
  query: string
  x: number
  y: number
  portalContainer?: HTMLElement | null
  onLookup: () => void
  onDismiss: () => void
}) {
  const ref = useRef<HTMLButtonElement>(null)
  const mobile = isCoarsePointer()
  const [pos, setPos] = useState({ left: x, top: y })

  useLayoutEffect(() => {
    if (mobile) return
    const el = ref.current
    if (!el) return
    const w = el.offsetWidth
    const h = el.offsetHeight
    const left = Math.min(Math.max(8, x - w / 2), Math.max(8, window.innerWidth - w - 8))
    // Prefer below selection so native iOS/Android callout above selection stays unobstructed.
    const top = y + h + 12 > window.innerHeight ? Math.max(8, y - h - 14) : y + 10
    setPos({ left, top })
  }, [mobile, x, y, query])

  useEffect(() => {
    const onDown = (ev: MouseEvent | TouchEvent) => {
      if (ref.current && ev.target instanceof Node && !ref.current.contains(ev.target)) {
        onDismiss()
      }
    }
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') onDismiss()
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('touchstart', onDown, { passive: true })
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('touchstart', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [onDismiss])

  return createPortal(
    <button
      ref={ref}
      type="button"
      className={`dict-selection-bubble${mobile ? ' dict-selection-bubble--mobile' : ''}`}
      aria-label={`查询释义 ${query}`}
      style={mobile ? undefined : { left: pos.left, top: pos.top }}
      onMouseDown={(ev) => ev.preventDefault()}
      onClick={onLookup}
    >
      <Search size={13} aria-hidden />
      <span>查释义 · {query}</span>
    </button>,
    portalContainer ?? document.body,
  )
}

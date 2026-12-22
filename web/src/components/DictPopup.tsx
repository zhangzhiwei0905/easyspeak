/** 单词/短语查词弹层：含音标、释义、发音、左右扩词微调与收藏。 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowLeft, ArrowRight, RotateCcw, Star, X } from 'lucide-react'
import SpeakButton from './SpeakButton'
import { useDictFavorite } from '../hooks/useFavorite'
import { lookupWord } from '../lib/dict'
import {
  canExpandRangeLeft,
  canExpandRangeRight,
  lookupQueryFromRange,
  type LookupRange,
} from '../lib/lookupSelection'
import { ApiError } from '../lib/api'
import type { DictLookup } from '../types/api'

type Phase = 'loading' | 'ok' | 'notfound' | 'error'

export default function DictPopup({
  word,
  x,
  y,
  context,
  portalContainer,
  onClose,
}: {
  word: string
  x: number
  y: number
  context?: LookupRange
  portalContainer?: HTMLElement | null
  onClose: () => void
}) {
  const [activeRange, setActiveRange] = useState<LookupRange | null>(() => context ?? null)
  const [phase, setPhase] = useState<Phase>('loading')
  const [entry, setEntry] = useState<DictLookup | null>(null)
  const [message, setMessage] = useState('')
  const [pos, setPos] = useState({ left: x, top: y })
  const ref = useRef<HTMLDivElement>(null)

  const activeWord = activeRange ? lookupQueryFromRange(activeRange) : word
  const { favorited, toggle } = useDictFavorite(activeWord)

  useEffect(() => {
    let cancelled = false
    lookupWord(activeWord)
      .then((d) => {
        if (cancelled) return
        setEntry(d)
        setPhase('ok')
      })
      .catch((e: unknown) => {
        if (cancelled) return
        setMessage(e instanceof Error ? e.message : '查询失败，请重试')
        setPhase(e instanceof ApiError && e.status === 404 ? 'notfound' : 'error')
      })
    return () => {
      cancelled = true
    }
  }, [activeWord])

  // 点击弹层外 / Esc 关闭
  useEffect(() => {
    const onDown = (ev: MouseEvent | TouchEvent) => {
      if (ref.current && ev.target instanceof Node && !ref.current.contains(ev.target)) onClose()
    }
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') onClose()
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('touchstart', onDown, { passive: true })
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('touchstart', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [onClose])

  // 边界钳制：优先出现在点击点下方，放不下时翻到上方
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const w = el.offsetWidth
    const h = el.offsetHeight
    const rootStyle = getComputedStyle(document.documentElement)
    const parseInset = (prop: string) => {
      const val = rootStyle.getPropertyValue(prop).trim()
      const num = Number.parseFloat(val)
      return Number.isFinite(num) && val.endsWith('px') ? num : 0
    }
    const minTop = Math.max(8, parseInset('--sat'))
    const minBottom = Math.max(8, parseInset('--sab'))
    const left = Math.min(Math.max(8, x - w / 2), Math.max(8, window.innerWidth - w - 8))
    const rawTop = y + h + 14 > window.innerHeight - minBottom ? y - h - 14 : y + 14
    const maxTop = Math.max(minTop, window.innerHeight - minBottom - h)
    const top = Math.min(Math.max(minTop, rawTop), maxTop)
    setPos({ left, top })
  }, [x, y, phase, activeWord])

  const leftNeighbor = activeRange ? canExpandRangeLeft(activeRange) : null
  const rightNeighbor = activeRange ? canExpandRangeRight(activeRange) : null
  const isModified = Boolean(
    context
    && activeRange
    && (activeRange.startIndex !== context.startIndex || activeRange.endIndex !== context.endIndex),
  )

  const updateRange = (next: LookupRange) => {
    setPhase('loading')
    setEntry(null)
    setMessage('')
    setActiveRange(next)
  }

  return createPortal(
    <div
      ref={ref}
      className="dict-pop"
      role="dialog"
      aria-label={`词典 ${activeWord}`}
      style={{ left: pos.left, top: pos.top }}
    >
      <div className="dict-pop__head">
        <span className="dict-pop__word serif">{activeWord}</span>
        {entry?.phonetic && <span className="dict-pop__phon">{entry.phonetic}</span>}
        <span className="grow" />
        <SpeakButton text={activeWord} size={15} />
        <button className="icon-button dict-pop__close" aria-label="关闭词典" onClick={onClose}>
          <X size={15} />
        </button>
      </div>
      {(leftNeighbor || rightNeighbor || isModified) && activeRange && (
        <div className="dict-pop__expand" role="group" aria-label="划词扩展短语">
          {leftNeighbor && (
            <button
              type="button"
              className="dict-pop__expand-btn"
              aria-label={`向左扩展 ${leftNeighbor.text}`}
              onClick={() => updateRange({ ...activeRange, startIndex: activeRange.startIndex - 1 })}
            >
              <ArrowLeft size={11} aria-hidden />
              <span>+ {leftNeighbor.text}</span>
            </button>
          )}
          {rightNeighbor && (
            <button
              type="button"
              className="dict-pop__expand-btn"
              aria-label={`向右扩展 ${rightNeighbor.text}`}
              onClick={() => updateRange({ ...activeRange, endIndex: activeRange.endIndex + 1 })}
            >
              <span>+ {rightNeighbor.text}</span>
              <ArrowRight size={11} aria-hidden />
            </button>
          )}
          {isModified && context && (
            <button
              type="button"
              className="dict-pop__expand-reset"
              aria-label="还原初始查词"
              onClick={() => updateRange(context)}
            >
              <RotateCcw size={11} aria-hidden />
              <span>还原</span>
            </button>
          )}
        </div>
      )}
      {phase === 'loading' && <div className="dict-pop__body muted">查询中…</div>}
      {phase === 'notfound' && (
        <div className="dict-pop__body muted">
          {activeWord.includes(' ') ? '词典未收录这个短语' : '词典未收录这个单词'}
        </div>
      )}
      {phase === 'error' && (
        <div className="dict-pop__body" role="alert">
          {message}
        </div>
      )}
      {phase === 'ok' && entry && (
        <>
          <ul className="dict-pop__list">
            {entry.translation.slice(0, 6).map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          <button
            className={`btn ${favorited ? 'btn-outline' : 'btn-primary'} dict-pop__fav`}
            aria-pressed={favorited}
            onClick={toggle}
          >
            <Star size={13} fill={favorited ? 'currentColor' : 'none'} />
            {favorited ? '已在生词本' : '加入生词本'}
          </button>
        </>
      )}
    </div>,
    portalContainer ?? document.body,
  )
}

/** 单词查词弹层：含音标、释义、发音与收藏。 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Star, X } from 'lucide-react'
import SpeakButton from './SpeakButton'
import { useDictFavorite } from '../hooks/useFavorite'
import { lookupWord } from '../lib/dict'
import { ApiError } from '../lib/api'
import type { DictLookup } from '../types/api'

type Phase = 'loading' | 'ok' | 'notfound' | 'error'

export default function DictPopup({
  word,
  x,
  y,
  onClose,
}: {
  word: string
  x: number
  y: number
  onClose: () => void
}) {
  const [phase, setPhase] = useState<Phase>('loading')
  const [entry, setEntry] = useState<DictLookup | null>(null)
  const [message, setMessage] = useState('')
  const [pos, setPos] = useState({ left: x, top: y })
  const ref = useRef<HTMLDivElement>(null)
  const { favorited, toggle } = useDictFavorite(word)

  useEffect(() => {
    let cancelled = false
    lookupWord(word)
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
  }, [word])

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
    const left = Math.min(Math.max(8, x - w / 2), Math.max(8, window.innerWidth - w - 8))
    const top = y + h + 14 > window.innerHeight ? Math.max(8, y - h - 14) : y + 14
    setPos({ left, top })
  }, [x, y, phase])

  return createPortal(
    <div
      ref={ref}
      className="dict-pop"
      role="dialog"
      aria-label={`词典 ${word}`}
      style={{ left: pos.left, top: pos.top }}
    >
      <div className="dict-pop__head">
        <span className="dict-pop__word serif">{word}</span>
        {entry?.phonetic && <span className="dict-pop__phon">{entry.phonetic}</span>}
        <span className="grow" />
        <SpeakButton text={word} size={15} />
        <button className="icon-button dict-pop__close" aria-label="关闭词典" onClick={onClose}>
          <X size={15} />
        </button>
      </div>
      {phase === 'loading' && <div className="dict-pop__body muted">查询中…</div>}
      {phase === 'notfound' && <div className="dict-pop__body muted">词典未收录这个单词</div>}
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
    document.body,
  )
}

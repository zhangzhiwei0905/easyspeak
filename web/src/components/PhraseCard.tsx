import { useRef, useState, type MouseEvent } from 'react'
import { ChevronDown } from 'lucide-react'
import type { PhraseOut } from '../types/api'
import SpeakButton from './SpeakButton'
import FavoriteStar from './FavoriteStar'
import DictPopup from './DictPopup'
import WordLookupText from './WordLookupText'

export default function PhraseCard({
  phrase,
  defaultExpanded = false,
  onTap,
}: {
  phrase: PhraseOut
  defaultExpanded?: boolean
  onTap?: () => void
}) {
  const [expanded, setExpanded] = useState(defaultExpanded)
  const [dictQuery, setDictQuery] = useState<{ word: string; x: number; y: number } | null>(null)
  const lookupTrigger = useRef<HTMLButtonElement | null>(null)
  const openLookup = (word: string, event: MouseEvent<HTMLButtonElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    lookupTrigger.current = event.currentTarget
    setDictQuery({ word, x: rect.left + rect.width / 2, y: rect.bottom })
  }
  const toggleExpanded = () => {
    setDictQuery(null)
    setExpanded((value) => !value)
  }
  // 剧集出处（如《老友记》·Joey）用主题色徽章；场景编写用灰色
  const isFromShow = phrase.source && !phrase.source.includes('场景编写')
  return (
    <article className="phrase-card anim-in">
      <div className="phrase-card__top">
        {expanded
          ? <div className="phrase-card__en"><WordLookupText text={phrase.phrase} onLookup={openLookup} /></div>
          : <button className="phrase-card__en" aria-expanded={false} onClick={() => (onTap ? onTap() : toggleExpanded())}>{phrase.phrase}</button>}
        <span className="row" style={{ gap: 2, flex: 'none' }}>
          <FavoriteStar itemType="phrase" itemId={phrase.id} />
          <SpeakButton text={phrase.phrase} />
        </span>
      </div>
      {phrase.meaning && <div className="phrase-card__zh">{phrase.meaning}</div>}
      {phrase.explanation && (
        <div className="phrase-card__explain">
          {expanded ? <WordLookupText text={phrase.explanation} onLookup={openLookup} /> : phrase.explanation}
        </div>
      )}
      <div className="phrase-card__foot">
        {phrase.source && (
          <span className={`src-badge${isFromShow ? ' src-badge--show' : ''}`}>
            {phrase.source}
          </span>
        )}
        <button className="phrase-card__toggle text-action" aria-expanded={expanded} onClick={toggleExpanded}>
          {expanded ? '收起' : '展开'} <ChevronDown size={16} style={{ transform: expanded ? 'rotate(180deg)' : undefined }} />
        </button>
      </div>
      {expanded && phrase.examples.length > 0 && (
        <div className="phrase-card__ex">
          {phrase.examples.map((ex, i) => (
            <div key={i} className="phrase-card__ex-item">
              <WordLookupText text={ex.en} className="phrase-card__ex-en" onLookup={openLookup} />
              <div className="muted">{ex.cn}</div>
              <SpeakButton text={ex.en} source="fish" />
            </div>
          ))}
        </div>
      )}
      {dictQuery && (
        <DictPopup
          key={dictQuery.word}
          word={dictQuery.word}
          x={dictQuery.x}
          y={dictQuery.y}
          onClose={() => {
            setDictQuery(null)
            lookupTrigger.current?.focus({ preventScroll: true })
          }}
        />
      )}
    </article>
  )
}

import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import type { PhraseOut } from '../types/api'
import SpeakButton from './SpeakButton'
import FavoriteStar from './FavoriteStar'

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
  // 剧集出处（如《老友记》·Joey）用主题色徽章；场景编写用灰色
  const isFromShow = phrase.source && !phrase.source.includes('场景编写')
  return (
    <article className="phrase-card anim-in">
      <div className="phrase-card__top">
        <button className="phrase-card__en" aria-expanded={expanded} onClick={() => (onTap ? onTap() : setExpanded((v) => !v))}>{phrase.phrase}</button>
        <span className="row" style={{ gap: 2, flex: 'none' }}>
          <FavoriteStar itemType="phrase" itemId={phrase.id} />
          <SpeakButton text={phrase.phrase} />
        </span>
      </div>
      {phrase.meaning && <div className="phrase-card__zh">{phrase.meaning}</div>}
      {phrase.explanation && (
        <div className="phrase-card__explain">{phrase.explanation}</div>
      )}
      <div className="phrase-card__foot">
        {phrase.source && (
          <span className={`src-badge${isFromShow ? ' src-badge--show' : ''}`}>
            {phrase.source}
          </span>
        )}
        {phrase.examples.length > 0 && (
          <button className="phrase-card__toggle text-action" aria-expanded={expanded} onClick={() => setExpanded((v) => !v)}>
            例句 <ChevronDown size={16} style={{ transform: expanded ? 'rotate(180deg)' : undefined }} />
          </button>
        )}
      </div>
      {expanded && phrase.examples.length > 0 && (
        <div className="phrase-card__ex">
          {phrase.examples.map((ex, i) => (
            <div key={i} className="phrase-card__ex-item">
              <div className="phrase-card__ex-en">{ex.en}</div>
              <div className="muted">{ex.cn}</div>
              <SpeakButton text={ex.en} />
            </div>
          ))}
        </div>
      )}
    </article>
  )
}

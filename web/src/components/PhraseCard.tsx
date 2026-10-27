import { useState } from 'react'
import type { PhraseOut } from '../types/api'
import SpeakButton from './SpeakButton'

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
    <div
      className="phrase-card anim-in"
      onClick={() => (onTap ? onTap() : setExpanded((v) => !v))}
    >
      <div className="phrase-card__top">
        <span className="phrase-card__en">{phrase.phrase}</span>
        <SpeakButton text={phrase.phrase} />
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
          <span className="phrase-card__toggle hint">
            例句 {expanded ? '▴' : '▾'}
          </span>
        )}
      </div>
      {expanded && phrase.examples.length > 0 && (
        <div className="phrase-card__ex">
          {phrase.examples.map((ex, i) => (
            <div key={i} className="phrase-card__ex-item">
              <div className="phrase-card__ex-en">{ex.en}</div>
              <div className="muted">{ex.cn}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

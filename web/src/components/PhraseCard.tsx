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
  return (
    <div
      className="phrase-card anim-in"
      onClick={() => (onTap ? onTap() : setExpanded((v) => !v))}
    >
      <div className="phrase-card__top">
        <span className="phrase-card__en">{phrase.phrase}</span>
        <SpeakButton text={phrase.phrase} />
      </div>
      <div className="phrase-card__zh">
        {phrase.meaning || phrase.explanation}
        {phrase.examples.length > 0 && !expanded ? '　▸ 例句' : ''}
      </div>
      {expanded && phrase.examples.length > 0 && (
        <div className="phrase-card__ex">
          {phrase.examples.map((ex, i) => (
            <div key={i} className="phrase-card__ex-item">
              <div className="phrase-card__ex-en">
                {ex.en}
                {i === 0 && phrase.source ? (
                  <span className="hint" style={{ marginLeft: 8, fontSize: 11 }}>
                    {phrase.source}
                  </span>
                ) : null}
              </div>
              <div className="muted">{ex.cn}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

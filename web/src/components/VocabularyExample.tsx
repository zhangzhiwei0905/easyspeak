import type { MouseEvent, ReactNode } from 'react'
import SpeakButton from './SpeakButton'
import WordLookupText from './WordLookupText'

/** Shared example treatment for expanded phrases and words. */
export default function VocabularyExample({
  en,
  cn,
  onLookup,
  pronunciation,
  showLabel = true,
}: {
  en: string
  cn?: string | null
  onLookup?: (word: string, event: MouseEvent<HTMLButtonElement>) => void
  pronunciation?: ReactNode
  showLabel?: boolean
}) {
  return (
    <div className="vocab-example">
      {showLabel && <span className="vocab-detail__label">例句</span>}
      <div className="vocab-example__bar">
        {onLookup
          ? <WordLookupText text={en} className="vocab-example__en" onLookup={onLookup} />
          : <div className="vocab-example__en">{en}</div>}
        {pronunciation ?? <SpeakButton text={en} source="fish" size={14} />}
      </div>
      {cn && <div className="vocab-example__cn">{cn}</div>}
    </div>
  )
}

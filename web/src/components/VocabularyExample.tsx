import type { ReactNode } from 'react'
import SentenceFavoriteStar from './SentenceFavoriteStar'
import SpeakButton from './SpeakButton'
import WordLookupText, { type WordLookupHandler } from './WordLookupText'

/** Shared example treatment for expanded phrases and words. */
export default function VocabularyExample({
  en,
  cn,
  onLookup,
  pronunciation,
  showLabel = true,
  note,
  sourceType = 'learn_example',
  sourceLabel = '学习例句',
  favoritable = true,
}: {
  en: string
  cn?: string | null
  onLookup?: WordLookupHandler
  pronunciation?: ReactNode
  showLabel?: boolean
  note?: string | null
  sourceType?: string
  sourceLabel?: string | null
  favoritable?: boolean
}) {
  return (
    <div className="vocab-example">
      {showLabel && <span className="vocab-detail__label">例句</span>}
      <div className="vocab-example__bar">
        {onLookup
          ? <WordLookupText text={en} className="vocab-example__en" onLookup={onLookup} />
          : <div className="vocab-example__en">{en}</div>}
        <div className="vocab-example__actions">
          {favoritable && (
            <SentenceFavoriteStar
              text={en}
              translation={cn}
              note={note}
              sourceType={sourceType}
              sourceLabel={sourceLabel}
              size={13}
            />
          )}
          {pronunciation ?? <SpeakButton text={en} source="fish" size={14} />}
        </div>
      </div>
      {cn && <div className="vocab-example__cn">{cn}</div>}
    </div>
  )
}

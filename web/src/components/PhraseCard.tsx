import { useRef, useState } from 'react'
import type { PhraseOut } from '../types/api'
import SpeakButton from './SpeakButton'
import FavoriteStar from './FavoriteStar'
import DictPopup from './DictPopup'
import WordLookupText, { type WordLookupHandler } from './WordLookupText'
import VocabularyExample from './VocabularyExample'
import VocabularyCard from './VocabularyCard'
import type { LookupRange } from '../lib/lookupSelection'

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
  const [dictQuery, setDictQuery] = useState<{ word: string; x: number; y: number; context?: LookupRange } | null>(null)
  const lookupTrigger = useRef<HTMLButtonElement | null>(null)
  const openLookup: WordLookupHandler = (word, anchor, context) => {
    const isMouseEvent = 'currentTarget' in anchor
    const rect = isMouseEvent ? anchor.currentTarget.getBoundingClientRect() : anchor
    lookupTrigger.current = isMouseEvent ? anchor.currentTarget : null
    setDictQuery({ word, x: rect.left + rect.width / 2, y: rect.bottom, context })
  }
  const toggleExpanded = () => {
    setDictQuery(null)
    setExpanded((value) => !value)
  }
  // 剧集出处（如《老友记》·Joey）用主题色徽章；场景编写用灰色
  const isFromShow = phrase.source && !phrase.source.includes('场景编写')
  return (
    <>
      <VocabularyCard kind="phrase"
        title={expanded
          ? <div className="phrase-card__en"><WordLookupText text={phrase.phrase} onLookup={openLookup} /></div>
          : <button className="phrase-card__en" aria-expanded={false} onClick={() => (onTap ? onTap() : toggleExpanded())}>{phrase.phrase}</button>}
        actions={<>
          <FavoriteStar itemType="phrase" itemId={phrase.id} />
          <SpeakButton text={phrase.phrase} />
        </>}
        meaning={phrase.meaning}
        usage={phrase.explanation && (expanded
          ? <WordLookupText text={phrase.explanation} onLookup={openLookup} />
          : phrase.explanation)}
        expanded={expanded}
        onToggle={toggleExpanded}
        examples={phrase.examples.length > 0 ? phrase.examples.map((ex, i) => (
          <VocabularyExample
            key={i}
            en={ex.en}
            cn={ex.cn}
            onLookup={openLookup}
            showLabel={false}
            sourceType="learn_example"
            sourceLabel="短语例句"
            note={phrase.phrase}
          />
        )) : null}
        source={phrase.source && (
          <span className={`src-badge${isFromShow ? ' src-badge--show' : ''}`}>
            {phrase.source}
          </span>
        )}
      />
      {dictQuery && (
        <DictPopup
          key={dictQuery.word}
          word={dictQuery.word}
          x={dictQuery.x}
          y={dictQuery.y}
          context={dictQuery.context}
          onClose={() => {
            setDictQuery(null)
            lookupTrigger.current?.focus({ preventScroll: true })
          }}
        />
      )}
    </>
  )
}

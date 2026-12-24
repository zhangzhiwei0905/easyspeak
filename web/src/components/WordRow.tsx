import { useRef, useState } from 'react'
import type { WordOut } from '../types/api'
import SpeakButton from './SpeakButton'
import FavoriteStar from './FavoriteStar'
import DictFavoriteStar from './DictFavoriteStar'
import DictPopup from './DictPopup'
import VocabularyExample from './VocabularyExample'
import VocabularyCard from './VocabularyCard'
import type { WordLookupHandler } from './WordLookupText'
import type { LookupRange } from '../lib/lookupSelection'

export default function WordRow({
  word,
  defaultExpanded = false,
  onTap,
}: {
  word: WordOut
  defaultExpanded?: boolean
  onTap?: () => void
}) {
  const [expanded, setExpanded] = useState(defaultExpanded)
  const [dictQuery, setDictQuery] = useState<{ word: string; x: number; y: number; context?: LookupRange } | null>(null)
  const lookupTrigger = useRef<HTMLButtonElement | null>(null)
  const openLookup: WordLookupHandler = (query, anchor, context) => {
    const isMouseEvent = 'currentTarget' in anchor
    const rect = isMouseEvent ? anchor.currentTarget.getBoundingClientRect() : anchor
    lookupTrigger.current = isMouseEvent ? anchor.currentTarget : null
    setDictQuery({ word: query, x: rect.left + rect.width / 2, y: rect.bottom, context })
  }
  const examples = [
    ...(word.example ? [{ en: word.example, cn: word.example_cn }] : []),
    ...word.context_meanings.flatMap(context => context.example ? [{ en: context.example, cn: null }] : []),
  ].filter((example, index, all) => all.findIndex(item => item.en === example.en) === index)
  const toggleExpanded = () => {
    setDictQuery(null)
    setExpanded(value => !value)
  }
  return (
    <>
      <VocabularyCard kind="word"
        title={<button className="word-row__en" aria-expanded={expanded}
          onClick={() => (onTap ? onTap() : toggleExpanded())}>{word.word}</button>}
        actions={<>
          {word.source === 'dict'
            ? <DictFavoriteStar word={word.word} size={14} />
            : <FavoriteStar itemType="word" itemId={word.id} word={word.word} size={14} />}
          <SpeakButton text={word.word} size={14} />
        </>}
        metadata={(word.phonetic || word.part_of_speech) && <div className="word-row__phon">
          {word.part_of_speech && <span className="word-row__pos">{word.part_of_speech}</span>}
          {word.phonetic && <>
            <span>{word.phonetic}</span>
            <span className="word-row__accents">
              <span className="row" style={{ gap: 6 }}>英 <SpeakButton text={word.word} accent={1} size={13} /></span>
              <span className="row" style={{ gap: 6 }}>美 <SpeakButton text={word.word} accent={2} size={13} /></span>
            </span>
          </>}
        </div>}
        meaning={word.meaning}
        usage={(word.usage_note || word.context_meanings.length > 0) && <>
          {word.usage_note && <p>{word.usage_note}</p>}
          {word.context_meanings.map((context, i) => <p key={i}>
            <span className="vocabulary-card__context">{context.context}</span>：{context.meaning}
          </p>)}
        </>}
        expanded={expanded}
        onToggle={toggleExpanded}
        toggleLabel={`${expanded ? '收起' : '展开'} ${word.word}`}
        examples={examples.length > 0 ? examples.map((example, i) => (
          <VocabularyExample
            key={i}
            en={example.en}
            cn={example.cn}
            onLookup={openLookup}
            showLabel={false}
            sourceType="learn_example"
            sourceLabel="单词例句"
            note={word.word}
          />
        )) : null}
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

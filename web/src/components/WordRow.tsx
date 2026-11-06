import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import type { WordOut } from '../types/api'
import SpeakButton from './SpeakButton'
import FavoriteStar from './FavoriteStar'
import DictFavoriteStar from './DictFavoriteStar'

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
  return (
    <article className="word-row">
      <div className="word-row__main">
        <button className="word-row__en" aria-expanded={expanded} onClick={() => (onTap ? onTap() : setExpanded((v) => !v))}>{word.word}</button>
        {word.part_of_speech && <span className="word-row__pos">{word.part_of_speech}</span>}
        {word.source === 'dict'
          ? <DictFavoriteStar word={word.word} size={14} />
          : <FavoriteStar itemType="word" itemId={word.id} word={word.word} size={14} />}
        <span style={{ marginLeft: 2 }}>
          <SpeakButton text={word.word} size={14} />
        </span>
        <span className="word-row__zh">{word.meaning}</span>
        <button className="icon-button" aria-label={`${expanded ? '收起' : '展开'} ${word.word}`} aria-expanded={expanded}
          onClick={() => (onTap ? onTap() : setExpanded((v) => !v))}>
          <ChevronDown size={18} style={{ transform: expanded ? 'rotate(180deg)' : undefined }} />
        </button>
      </div>
      {expanded && (
        <div className="word-row__detail" onClick={(e) => e.stopPropagation()}>
          {word.phonetic && (
            <div className="word-row__phon">
              <span>{word.phonetic}</span>
              <span className="row" style={{ gap: 6 }}>
                英 <SpeakButton text={word.word} accent={1} size={13} />
              </span>
              <span className="row" style={{ gap: 6 }}>
                美 <SpeakButton text={word.word} accent={2} size={13} />
              </span>
            </div>
          )}
          {word.example && (
            <div>
              <div className="word-row__label">例句</div>
              <div className="word-row__val serif">{word.example}</div>
              {word.example_cn && <div className="word-row__val muted">{word.example_cn}</div>}
              <SpeakButton text={word.example} source="fish" />
            </div>
          )}
          {word.usage_note && (
            <div>
              <div className="word-row__label">用法</div>
              <div className="word-row__val">{word.usage_note}</div>
            </div>
          )}
          {word.context_meanings.length > 0 && (
            <div>
              <div className="word-row__label">语境</div>
              {word.context_meanings.map((c, i) => (
                <div key={i} className="word-row__val">
                  <b style={{ fontWeight: 600 }}>{c.context}</b>：{c.meaning}
                  {c.example ? <span className="hint">（{c.example}）</span> : null}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </article>
  )
}

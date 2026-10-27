import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import type { WordOut } from '../types/api'
import SpeakButton from './SpeakButton'

export default function WordRow({ word }: { word: WordOut }) {
  const [expanded, setExpanded] = useState(false)
  return (
    <div className="word-row" onClick={() => setExpanded((v) => !v)}>
      <div className="word-row__main">
        <span className="word-row__en">{word.word}</span>
        {word.part_of_speech && <span className="word-row__pos">{word.part_of_speech}</span>}
        <span style={{ marginLeft: 6 }}>
          <SpeakButton text={word.word} size={14} />
        </span>
        <span className="word-row__zh">{word.meaning}</span>
        <ChevronDown
          size={14}
          className="hint"
          style={{
            marginLeft: 8,
            flex: 'none',
            transform: expanded ? 'rotate(180deg)' : 'none',
            transition: 'transform 0.2s ease',
          }}
        />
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
    </div>
  )
}

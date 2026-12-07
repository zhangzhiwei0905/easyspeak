import { useMemo, useState } from 'react'
import { Check, ChevronDown, Target } from 'lucide-react'
import { matchHitPhrases } from '../lib/scenarioMatch'
import type { ConversationScenarioPreview } from '../types/api'

interface Props {
  scenario: ConversationScenarioPreview
  transcript: Array<{ role: string; text: string }>
}

export default function ScenarioPhraseBar({ scenario, transcript }: Props) {
  const [expanded, setExpanded] = useState(false)
  const phrases = useMemo(() => scenario.target_phrases.slice(0, 5), [scenario.target_phrases])
  const hitSet = useMemo(() => matchHitPhrases(transcript, phrases), [transcript, phrases])
  const hitCount = hitSet.size

  if (!phrases.length) return null

  return (
    <section className="scenario-bar" aria-label="目标表达进度">
      <button
        type="button"
        className="scenario-bar__toggle"
        aria-expanded={expanded}
        onClick={() => setExpanded((open) => !open)}
      >
        <span className="scenario-bar__title">
          <Target size={14} aria-hidden />
          <span>{scenario.theme_zh}</span>
        </span>
        <span className="scenario-bar__count">
          目标表达 {hitCount}/{phrases.length}
        </span>
        <ChevronDown size={15} className={expanded ? 'is-rotated' : ''} aria-hidden />
      </button>

      {expanded && (
        <div className="scenario-bar__list">
          {phrases.map((item) => {
            const hit = hitSet.has(item.phrase.trim())
            return (
              <div
                key={item.phrase}
                className={`scenario-bar__pill${hit ? ' is-hit' : ''}`}
              >
                {hit && <Check size={13} strokeWidth={2.8} aria-hidden />}
                <span>{item.phrase}</span>
                {item.meaning && <small>{item.meaning}</small>}
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}

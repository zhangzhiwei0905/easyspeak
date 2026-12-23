import { useEffect, useRef, useState } from 'react'
import { Calendar, Check, ChevronDown, Loader2, Pause, Sparkles, Volume2, X } from 'lucide-react'
import { useTtsState } from '../hooks/useTtsState'
import { difficultyMeta } from '../lib/difficulty'
import { speak, stopAudio } from '../lib/audio'
import type { ConversationScenarioPreview } from '../types/api'

function ScenarioPhraseChip({ phrase, meaning }: { phrase: string; meaning?: string }) {
  const { loading, playing } = useTtsState(phrase)
  return (
    <button
      type="button"
      className={`scenario-phrase-chip${loading ? ' is-loading' : ''}${playing ? ' is-playing' : ''}`}
      aria-pressed={playing}
      aria-busy={loading}
      onClick={() => {
        if (playing || loading) stopAudio()
        else speak(phrase, 2, 'fish')
      }}
      title={meaning || phrase}
    >
      {loading
        ? <Loader2 size={13} className="speak-btn__spin" aria-hidden />
        : playing
          ? <Pause size={13} aria-hidden />
          : <Volume2 size={13} aria-hidden />}
      <span className="scenario-phrase-chip__en">{phrase}</span>
      {meaning && (
        <span className="scenario-phrase-chip__cn">{meaning}</span>
      )}
    </button>
  )
}

interface Props {
  scenario: ConversationScenarioPreview
  recentScenarios: ConversationScenarioPreview[]
  onSelectScenario: (scenario: ConversationScenarioPreview) => void
  disabled?: boolean
}

export default function ScenarioBriefingCard({
  scenario,
  recentScenarios,
  onSelectScenario,
  disabled = false,
}: Props) {
  const [pickerOpen, setPickerOpen] = useState(false)
  const pickerAnchorRef = useRef<HTMLDivElement>(null)
  const levelMeta = difficultyMeta(scenario.learner_difficulty, scenario.learner_cefr)
  const canSwitch = recentScenarios.length > 1 && !disabled

  useEffect(() => {
    if (!pickerOpen) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPickerOpen(false)
    }
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null
      if (pickerAnchorRef.current && target && !pickerAnchorRef.current.contains(target)) {
        setPickerOpen(false)
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    document.addEventListener('pointerdown', handlePointerDown)
    return () => {
      document.removeEventListener('keydown', handleKeyDown)
      document.removeEventListener('pointerdown', handlePointerDown)
    }
  }, [pickerOpen])

  return (
    <section className="scenario-briefing" aria-label="今日场景实战">
      <div className="scenario-briefing__top" ref={pickerAnchorRef}>
        <div className="scenario-briefing__badges">
          <span className="scenario-briefing__badge">
            <Sparkles size={13} aria-hidden />
            场景实战
          </span>
          <span className={levelMeta.pillClass}>
            按{levelMeta.label} {scenario.learner_cefr} 适配
          </span>
        </div>
        {canSwitch && (
          <button
            type="button"
            className={`scenario-briefing__switch${pickerOpen ? ' is-open' : ''}`}
            aria-expanded={pickerOpen}
            onClick={() => setPickerOpen((open) => !open)}
          >
            <Calendar size={13} aria-hidden />
            <span>切换主题</span>
            <ChevronDown size={14} className={pickerOpen ? 'is-rotated' : ''} aria-hidden />
          </button>
        )}

        {pickerOpen && canSwitch && (
          <div className="scenario-picker" role="region" aria-label="选择历史学习主题">
            <div className="scenario-picker__head">
              <span>选择最近主题</span>
              <button
                type="button"
                className="scenario-picker__close"
                aria-label="关闭主题列表"
                onClick={() => setPickerOpen(false)}
              >
                <X size={15} aria-hidden />
              </button>
            </div>
            <div className="scenario-picker__list">
              {recentScenarios.map((item) => {
                const active = item.content_id === scenario.content_id
                return (
                  <button
                    key={item.content_id}
                    type="button"
                    className={`scenario-picker__item${active ? ' is-active' : ''}`}
                    onClick={() => {
                      onSelectScenario(item)
                      setPickerOpen(false)
                    }}
                  >
                    <div className="scenario-picker__item-main">
                      <strong>{item.theme_zh}</strong>
                      <span>{item.theme_en}</span>
                    </div>
                    <span className="scenario-picker__item-meta">
                      {active && <Check size={14} className="scenario-picker__check" aria-hidden />}
                      <span className="scenario-picker__item-date">{item.date}</span>
                    </span>
                  </button>
                )
              })}
            </div>
          </div>
        )}
      </div>

      <div className="scenario-briefing__title-row">
        <div>
          <h2 className="scenario-briefing__zh">{scenario.theme_zh}</h2>
          <p className="scenario-briefing__en">{scenario.theme_en}</p>
        </div>
        <span className="scenario-briefing__date">{scenario.date}</span>
      </div>

      {scenario.introduction && (
        <p className="scenario-briefing__intro">{scenario.introduction}</p>
      )}

      {scenario.target_phrases.length > 0 && (
        <div className="scenario-briefing__phrases">
          <div className="scenario-briefing__phrases-head">
            <span>本场试着用出这些表达</span>
            <span className="scenario-briefing__hint">轻触试听发音</span>
          </div>
          <div className="scenario-briefing__chips">
            {scenario.target_phrases.slice(0, 5).map((item) => (
              <ScenarioPhraseChip key={item.phrase} phrase={item.phrase} meaning={item.meaning} />
            ))}
          </div>
        </div>
      )}
    </section>
  )
}

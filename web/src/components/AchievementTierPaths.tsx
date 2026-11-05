import { useId, useState } from 'react'
import { Check, ChevronRight, LockKeyhole } from 'lucide-react'
import type { Achievement } from '../types/api'
import { achievementTier, tierFamilies, type AchievementVisualMode } from '../lib/achievementTiers'
import { TierBadge } from './AchievementTierVisuals'
import './AchievementTierPaths.css'

export default function AchievementTierPaths({
  achievements,
  mode,
  onPreview,
}: {
  achievements: Achievement[]
  mode: AchievementVisualMode
  onPreview: (achievement: Achievement) => void
}) {
  const id = useId()
  const [category, setCategory] = useState('streak')
  const families = tierFamilies(achievements)
  const family = families.find((entry) => entry.category === category) ?? families[0]
  if (!family) return null
  const next = family.items.find((entry) => !entry.unlocked)

  return (
    <section className="achievement-tier-path" aria-labelledby={`${id}-title`}>
      <header className="achievement-tier-path__heading">
        <div>
          <h3 id={`${id}-title`}>成长收藏</h3>
          <p>已收藏 {family.items.filter((entry) => entry.unlocked).length} / {family.items.length} 枚</p>
        </div>
        <label className="achievement-tier-path__selector">
          <span className="sr-only">成就系列</span>
          <select aria-label="成就系列" value={family.category} onChange={(event) => setCategory(event.target.value)}>
            {families.map((entry) => <option key={entry.category} value={entry.category}>{entry.name}</option>)}
          </select>
        </label>
      </header>
      <ol className="achievement-tier-path__steps" data-count={family.items.length}>
        {family.items.map((achievement) => {
          const tier = achievementTier(achievement)
          if (!tier) return null
          const isNext = next?.id === achievement.id
          const stepId = `${id}-${achievement.id}`
          return (
            <li key={achievement.id} data-earned={achievement.unlocked} data-next={isNext}>
              <button
                type="button"
                className="achievement-tier-path__step"
                aria-label={`预览${family.name}第 ${tier.level} 枚`}
                aria-describedby={`${stepId}-stage ${stepId}-target ${stepId}-state`}
                onClick={() => onPreview(achievement)}
              >
                <TierBadge category={achievement.category} tier={tier} mode={mode} className="achievement-tier-path__badge" />
                <span id={`${stepId}-stage`} className="achievement-tier-path__stage">{tier.stageName}</span>
                <strong id={`${stepId}-target`}>{tier.target.toLocaleString('zh-CN')}<small>{tier.suffix}</small></strong>
                <span id={`${stepId}-state`} className="achievement-tier-path__state">
                  {achievement.unlocked
                    ? <><Check size={13} aria-hidden />已收藏</>
                    : isNext ? <><ChevronRight size={13} aria-hidden />下一枚</> : <><LockKeyhole size={12} aria-hidden />待点亮</>}
                </span>
              </button>
            </li>
          )
        })}
      </ol>
    </section>
  )
}

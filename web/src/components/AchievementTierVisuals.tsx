import {
  ACHIEVEMENT_BADGE_IMAGES,
  type AchievementTier,
  type AchievementVisualMode,
} from '../lib/achievementTiers'
import './AchievementTierVisuals.css'

export function TierBadge({
  category,
  tier,
  mode,
  locked = false,
  className = '',
}: {
  category: string
  tier?: AchievementTier
  mode: AchievementVisualMode
  locked?: boolean
  className?: string
}) {
  const level = tier?.level ?? 0
  const baseImage = Object.hasOwn(ACHIEVEMENT_BADGE_IMAGES, category)
    ? ACHIEVEMENT_BADGE_IMAGES[category]
    : ACHIEVEMENT_BADGE_IMAGES.learning
  const image = mode === 'collection' && tier ? tier.image : baseImage
  const threshold = tier ? `${tier.target}${tier.suffix}` : ''
  const label = tier
    ? `${tier.stageName} · ${threshold}`
    : '成就徽章'

  return (
    <span
      className={`achievement-badge achievement-tier-badge${locked ? ' achievement-tier-badge--locked' : ''}${className ? ` ${className}` : ''}`}
      role="img"
      aria-label={label}
      title={label}
      data-mode={mode}
      data-level={level}
      data-category={category}
    >
      <span className="achievement-tier-badge__art" aria-hidden>
        <img src={image} alt="" width={160} height={160} decoding="async" />
      </span>
    </span>
  )
}

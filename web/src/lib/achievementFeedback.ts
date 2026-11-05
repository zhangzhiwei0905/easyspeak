import type { Achievement, AchievementFeedback } from '../types/api'

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readAward(value: unknown): Achievement | null {
  if (!record(value) || value.unlocked !== true
    || typeof value.id !== 'string' || !value.id
    || typeof value.name !== 'string' || !value.name
    || typeof value.category !== 'string'
    || typeof value.desc !== 'string') return null
  return {
    id: value.id,
    name: value.name,
    category: value.category,
    category_zh: typeof value.category_zh === 'string' ? value.category_zh : '',
    desc: value.desc,
    icon: typeof value.icon === 'string' ? value.icon : '',
    unlocked: true,
    unlocked_at: typeof value.unlocked_at === 'string' ? value.unlocked_at : null,
    progress: typeof value.progress === 'number' && Number.isFinite(value.progress) && value.progress >= 0 ? value.progress : undefined,
    target: typeof value.target === 'number' && Number.isFinite(value.target) && value.target > 0 ? value.target : undefined,
    suffix: typeof value.suffix === 'string' ? value.suffix : '',
  }
}

/** Optional additive response field: old servers and malformed data stay quiet. */
export function readAchievementFeedback(response: unknown): AchievementFeedback | undefined {
  if (!record(response) || !record(response.achievement_feedback)) return undefined
  const feedback = response.achievement_feedback
  if (!Array.isArray(feedback.newly_unlocked)
    || typeof feedback.daily_completed !== 'boolean'
    || typeof feedback.active_streak_days !== 'number'
    || !Number.isInteger(feedback.active_streak_days)
    || feedback.active_streak_days < 0) return undefined
  const awards = feedback.newly_unlocked.map(readAward).filter((value) => value !== null)
  return {
    newly_unlocked: [...new Map(awards.map((award) => [award.id, award])).values()],
    daily_completed: feedback.daily_completed,
    active_streak_days: feedback.active_streak_days,
  }
}

export function mergeAchievementFeedback(
  previous: AchievementFeedback | undefined,
  next: AchievementFeedback | undefined,
): AchievementFeedback | undefined {
  if (!next) return previous
  return {
    newly_unlocked: [...new Map([
      ...(previous?.newly_unlocked ?? []), ...next.newly_unlocked,
    ].map((award) => [award.id, award])).values()],
    daily_completed: (previous?.daily_completed ?? false) || next.daily_completed,
    active_streak_days: next.active_streak_days,
  }
}

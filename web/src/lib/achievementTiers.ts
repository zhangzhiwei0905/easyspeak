import type { Achievement } from '../types/api'

export type AchievementVisualMode = 'classic' | 'collection'

export interface AchievementTier {
  level: 1 | 2 | 3 | 4
  stageName: string
  target: number
  suffix: string
  image: string
}

const ART_ROOT = '/achievements/banana3-20261209'

export const ACHIEVEMENT_BADGE_IMAGES: Record<string, string> = {
  learning: `${ART_ROOT}/learning-1.webp`,
  streak: `${ART_ROOT}/streak-3.webp`,
  word: `${ART_ROOT}/word-10.webp`,
  phrase: `${ART_ROOT}/phrase-10.webp`,
  quiz: `${ART_ROOT}/quiz-20.webp`,
  quiz_accuracy: `${ART_ROOT}/quiz-accuracy.webp`,
  comeback: `${ART_ROOT}/comeback.webp`,
  ultimate: `${ART_ROOT}/ultimate.webp`,
}

interface TierFamily {
  category: string
  name: string
  stages: readonly Pick<AchievementTier, 'level' | 'stageName' | 'target' | 'image'>[]
  suffix: string
}

const FAMILIES: TierFamily[] = [
  {
    category: 'streak', name: '连续学习', suffix: '天',
    stages: [
      { level: 1, target: 3, stageName: '小小火光', image: `${ART_ROOT}/streak-3.webp` },
      { level: 2, target: 7, stageName: '温暖一周', image: `${ART_ROOT}/streak-7.webp` },
      { level: 3, target: 14, stageName: '日日有光', image: `${ART_ROOT}/streak-14.webp` },
      { level: 4, target: 30, stageName: '一月长明', image: `${ART_ROOT}/streak-30.webp` },
    ],
  },
  {
    category: 'learning', name: '累计学习', suffix: '次',
    stages: [
      { level: 1, target: 1, stageName: '翻开第一页', image: `${ART_ROOT}/learning-1.webp` },
      { level: 2, target: 10, stageName: '渐入佳境', image: `${ART_ROOT}/learning-10.webp` },
      { level: 3, target: 30, stageName: '知识成林', image: `${ART_ROOT}/learning-30.webp` },
    ],
  },
  {
    category: 'word', name: '单词掌握', suffix: '词',
    stages: [
      { level: 1, target: 10, stageName: '拾起新词', image: `${ART_ROOT}/word-10.webp` },
      { level: 2, target: 50, stageName: '词语渐丰', image: `${ART_ROOT}/word-50.webp` },
      { level: 3, target: 100, stageName: '百词成诗', image: `${ART_ROOT}/word-100.webp` },
    ],
  },
  {
    category: 'phrase', name: '短语表达', suffix: '条',
    stages: [
      { level: 1, target: 10, stageName: '一句心意', image: `${ART_ROOT}/phrase-10.webp` },
      { level: 2, target: 30, stageName: '聊得自然', image: `${ART_ROOT}/phrase-30.webp` },
      { level: 3, target: 50, stageName: '言语生花', image: `${ART_ROOT}/phrase-50.webp` },
    ],
  },
  {
    category: 'quiz', name: '答题练习', suffix: '题',
    stages: [
      { level: 1, target: 20, stageName: '初有把握', image: `${ART_ROOT}/quiz-20.webp` },
      { level: 2, target: 100, stageName: '心中有数', image: `${ART_ROOT}/quiz-100.webp` },
      { level: 3, target: 500, stageName: '稳稳向前', image: `${ART_ROOT}/quiz-500.webp` },
    ],
  },
]

function familyTier(family: TierFamily, target: number, suffix: string): AchievementTier | undefined {
  const stage = family.stages.find((item) => item.target === target)
  return stage
    ? { ...stage, suffix }
    : undefined
}

export function validTarget(target: number | undefined): target is number {
  return typeof target === 'number' && Number.isFinite(target) && target > 0
}

/** 归一化成就进度：无有效目标/进度时返回 null（与后端口径一致） */
export function achievementProgress(achievement: Achievement) {
  const { progress, target } = achievement
  if (!validTarget(target) || typeof progress !== 'number' || !Number.isFinite(progress) || progress < 0) {
    return null
  }
  return {
    value: Math.min(progress, target),
    target,
    percent: Math.min(100, (progress / target) * 100),
  }
}

/**
 * 成就展示序：已解锁的永远排在前面（预览位优先露出已点亮的徽章），
 * 各自内部再按进度比例贴近程度排。稳定排序保住同百分比时的接口原序。
 */
export function orderAchievements(achievements: Achievement[]) {
  return achievements.toSorted((a, b) =>
    Number(b.unlocked) - Number(a.unlocked)
    || (achievementProgress(b)?.percent ?? -1) - (achievementProgress(a)?.percent ?? -1))
}

export function achievementTier(achievement: Achievement): AchievementTier | undefined {
  const { category, id, target, suffix } = achievement
  if (id === 'quiz_accuracy' || typeof target !== 'number' || !Number.isFinite(target)) return undefined
  const family = FAMILIES.find((item) => item.category === category)
  return family
    ? familyTier(family, target, typeof suffix === 'string' ? suffix : family.suffix)
    : undefined
}

export function tierFamilies(achievements: Achievement[]): Array<{
  category: string
  name: string
  items: Achievement[]
}> {
  return FAMILIES.map(({ category, name }) => ({
    category,
    name,
    items: achievements
      .filter((item) => item.category === category && achievementTier(item) !== undefined)
      .toSorted((a, b) => (a.target ?? 0) - (b.target ?? 0)),
  })).filter((family) => family.items.length >= 2)
}

export function liveStreakTier(streak: number | null): AchievementTier | undefined {
  if (typeof streak !== 'number' || !Number.isFinite(streak) || streak <= 0) return undefined
  const family = FAMILIES.find((item) => item.category === 'streak')!
  const stage = family.stages.findLast((item) => item.target <= streak)
  return stage === undefined ? undefined : familyTier(family, stage.target, family.suffix)
}

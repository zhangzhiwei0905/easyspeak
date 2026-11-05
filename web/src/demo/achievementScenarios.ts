import type { Achievement } from '../types/api'

export type ScenarioKey = 'first' | 'day6' | 'week' | 'fortnight' | 'month' | 'comeback'

interface Scenario {
  label: string
  streak: number
  todayActive: boolean
  totalDays: number
  learns: number
  words: number
  phrases: number
  quizzes: number
  title: string
  message: string
}

export const scenarios: Record<ScenarioKey, Scenario> = {
  first: {
    label: '第一次学习', streak: 0, todayActive: false, totalDays: 0,
    learns: 0, words: 0, phrases: 0, quizzes: 0,
    title: '从今天的一小步开始',
    message: '不必一次学很多。今天，完成一轮就很好。',
  },
  day6: {
    label: '第 6 天', streak: 6, todayActive: false, totalDays: 6,
    learns: 6, words: 18, phrases: 12, quizzes: 16,
    title: '再来一次，就是一整周',
    message: '你已经连续回来 6 天。今天的小坚持，离下一枚收藏章更近一点。',
  },
  week: {
    label: '满一周', streak: 7, todayActive: true, totalDays: 7,
    learns: 7, words: 24, phrases: 16, quizzes: 21,
    title: '一整周，你都在',
    message: '不是一次学得很多，而是每天都为自己留了一点时间。',
  },
  fortnight: {
    label: '满 14 天', streak: 14, todayActive: true, totalDays: 14,
    learns: 20, words: 58, phrases: 34, quizzes: 110,
    title: '两周的坚持，有了新的样子',
    message: '从小小的开始，到连续两周，每一天都值得被记住。',
  },
  month: {
    label: '满 30 天', streak: 30, todayActive: true, totalDays: 30,
    learns: 35, words: 108, phrases: 55, quizzes: 510,
    title: '这一整个月，都有你的足迹',
    message: '三十天的小事，汇成了一件属于自己的大事。',
  },
  comeback: {
    label: '久别归来', streak: 0, todayActive: false, totalDays: 12,
    learns: 12, words: 38, phrases: 26, quizzes: 36,
    title: '之前的努力，一点都没少',
    message: '休息几天也没关系。已收集的成就还在，今天从一次练习重新开始。',
  },
}

export function scenarioAchievements(key: ScenarioKey, completed: boolean): Achievement[] {
  const base = scenarios[key]
  const newlyActive = completed && !base.todayActive
  const streak = base.streak + Number(newlyActive)
  const learns = base.learns + Number(newlyActive)
  // Past streak awards stay collected in the proposed rules, even after a gap.
  const longestStreak = key === 'comeback' ? 7 : streak
  const badge = (
    id: string, name: string, desc: string, category: string,
    value: number, target: number, suffix: string, unlocked = value >= target,
  ): Achievement => ({
    id, name, desc, category, category_zh: category, icon: '', unlocked,
    unlocked_at: unlocked ? '2026-11-02T09:00:00+08:00' : null,
    progress: Math.min(value, target), target, suffix,
  })
  return [
    badge('first_learn', '故事开始了', '完成第一次学习', 'learning', learns, 1, '次'),
    badge('streak_3', '三天的小约定', '连续学习 3 天', 'streak', streak, 3, '天', longestStreak >= 3),
    badge('streak_7', '一周的自己', '连续学习 7 天', 'streak', streak, 7, '天', longestStreak >= 7),
    badge('streak_14', '渐渐成了习惯', '连续学习 14 天', 'streak', streak, 14, '天'),
    badge('streak_30', '每天都算数', '连续学习 30 天', 'streak', streak, 30, '天'),
    badge('learn_10', '一点点的积累', '累计完成 10 次学习', 'learning', learns, 10, '次'),
    badge('learn_30', '慢慢走了很远', '累计完成 30 次学习', 'learning', learns, 30, '次'),
    badge('word_10', '认得你们了', '掌握 10 个单词', 'word', base.words, 10, '词'),
    badge('word_50', '口袋里的词库', '掌握 50 个单词', 'word', base.words, 50, '词'),
    badge('word_100', '百词的底气', '掌握 100 个单词', 'word', base.words, 100, '词'),
    badge('phrase_10', '表达多一点', '掌握 10 条短语', 'phrase', base.phrases, 10, '条'),
    badge('phrase_30', '心里有句话', '掌握 30 条短语', 'phrase', base.phrases, 30, '条'),
    badge('phrase_50', '表达更从容', '掌握 50 条短语', 'phrase', base.phrases, 50, '条'),
    badge('quiz_20', '试试就会了', '累计答题 20 道', 'quiz', base.quizzes, 20, '题'),
    badge('quiz_100', '越来越笃定', '累计答题 100 道', 'quiz', base.quizzes, 100, '题'),
    badge('quiz_500', '认真过五百次', '累计答题 500 道', 'quiz', base.quizzes, 500, '题'),
    badge('comeback_first', '欢迎回来', '休息后，重新完成一次学习', 'comeback', Number(key === 'comeback' && completed), 1, '次'),
  ]
}

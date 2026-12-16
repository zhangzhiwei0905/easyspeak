import type { Attempt } from './learningPersistence'
import type { LearnItem, LearnQuiz } from '../types/api'

export interface LearnWeakItem {
  item: LearnItem
  text: string
  meaning: string
  issueTag: string
  tip: string | null
  exampleEn: string | null
  exampleCn: string | null
  drillQuiz: LearnQuiz | null
}

function cleanText(value?: string | null): string | null {
  const trimmed = value?.trim()
  return trimmed ? trimmed : null
}

export function buildLearnWeakItems(
  items: LearnItem[],
  attemptState: Record<number, Attempt>,
  masteryResults: Record<number, number>,
): LearnWeakItem[] {
  const weakItems: LearnWeakItem[] = []

  for (const item of items) {
    const mastery = masteryResults[item.id]
    if (mastery === 5) continue

    const attempt = attemptState[item.id]
    const lowMastery = typeof mastery === 'number' && mastery <= 1
    const stageFailed = Boolean(attempt?.enteredRetry)
      || Boolean(attempt && (!attempt.stage2First || !attempt.stage3First))

    if (!lowMastery && !stageFailed) continue

    let issueTag = '测验卡壳'
    if (lowMastery) {
      if (item.stage4_quiz?.word_tiles?.length) {
        issueTag = item.type === 'phrase' ? '词序生疏' : '拼写卡壳'
      } else {
        issueTag = '回忆卡壳'
      }
    } else if (!attempt?.stage2First && !attempt?.stage3First) {
      issueTag = '理解与运用'
    } else if (!attempt?.stage2First) {
      issueTag = '释义易混'
    } else if (!attempt?.stage3First) {
      issueTag = '语境误选'
    }

    const meaning = item.meaning?.trim() || ''
    const rawTip = item.type === 'phrase'
      ? cleanText(item.explanation) ?? cleanText(item.stage3_quiz?.hint) ?? cleanText(item.stage2_quiz?.hint)
      : cleanText(item.usage_note) ?? cleanText(item.stage3_quiz?.hint) ?? cleanText(item.stage2_quiz?.hint)
    const tip = rawTip && rawTip !== meaning ? rawTip : null

    const exampleEn = item.type === 'phrase'
      ? cleanText(item.example_en)
      : cleanText(item.example)
    const exampleCn = item.type === 'phrase'
      ? cleanText(item.example_cn)
      : cleanText(item.example_cn)

    let drillQuiz: LearnQuiz | null = null
    if (!attempt?.stage2First && item.stage2_quiz?.options?.length) {
      drillQuiz = item.stage2_quiz
    } else if (item.stage3_quiz?.options?.length) {
      drillQuiz = item.stage3_quiz
    } else if (item.stage2_quiz?.options?.length) {
      drillQuiz = item.stage2_quiz
    }

    weakItems.push({
      item,
      text: item.type === 'phrase' ? item.phrase : item.word,
      meaning,
      issueTag,
      tip,
      exampleEn,
      exampleCn,
      drillQuiz,
    })
  }

  return weakItems
}

import type { QuizQuestion, ReviewItem } from '../types/api'
import { shuffle } from './format'

export interface ReviewQueueEntry {
  item: ReviewItem
  quiz: QuizQuestion
  itemOrder: number
  totalItems: number
  stageIndex: number
  stageTotal: number
}

interface ItemBucket {
  key: string
  entries: ReviewQueueEntry[]
  cursor: number
  lastPlacedAt: number
}

/**
 * 跨词条交错编排复习题目：
 * - 同一词条内部保持原有题型顺序（由浅入深）；
 * - 全局打乱词条顺序，并在尽量满足“同词条不连续”的前提下优先调度剩余题数多且间隔最远的词条；
 * - 每个词条仍须完成全部题型后才会触发 /review/complete 进入下一复习区间。
 */
export function buildInterleavedReviewQueue(items: ReviewItem[]): ReviewQueueEntry[] {
  const orderedItems = shuffle(items)
  const buckets: ItemBucket[] = orderedItems
    .filter((item) => item.review_quizzes.length > 0)
    .map((item, itemOrder) => ({
      key: `${item.item_type}:${item.id}`,
      cursor: 0,
      lastPlacedAt: -1_000_000,
      entries: item.review_quizzes.map((quiz, stageIndex) => ({
        item,
        quiz,
        itemOrder,
        totalItems: orderedItems.length,
        stageIndex,
        stageTotal: item.review_quizzes.length,
      })),
    }))

  const totalQuestions = buckets.reduce((sum, bucket) => sum + bucket.entries.length, 0)
  const queue: ReviewQueueEntry[] = []
  let lastKey: string | null = null

  for (let pos = 0; pos < totalQuestions; pos++) {
    const active = buckets.filter((bucket) => bucket.cursor < bucket.entries.length)
    const nonConsecutive = active.filter((bucket) => bucket.key !== lastKey)
    const candidates = nonConsecutive.length > 0 ? nonConsecutive : active

    const maxRemaining = Math.max(...candidates.map((bucket) => bucket.entries.length - bucket.cursor))
    const topByRemaining = candidates.filter((bucket) => bucket.entries.length - bucket.cursor === maxRemaining)

    let chosen = topByRemaining[0]
    let bestSpacing = pos - chosen.lastPlacedAt
    for (let i = 1; i < topByRemaining.length; i++) {
      const candidate = topByRemaining[i]
      const spacing = pos - candidate.lastPlacedAt
      if (spacing > bestSpacing) {
        bestSpacing = spacing
        chosen = candidate
      }
    }

    queue.push(chosen.entries[chosen.cursor])
    chosen.cursor += 1
    chosen.lastPlacedAt = pos
    lastKey = chosen.key
  }

  return queue
}

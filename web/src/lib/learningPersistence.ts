import type { LearnItem, LearnSessionResponse } from '../types/api'

export type LearnType = 'phrase' | 'word'
export type LearnPhase = 'exposure' | 'quiz' | 'recall' | 'report'
export interface QuizEntry { item: LearnItem; stage: 2 | 3 }
export interface Attempt {
  stage2Passed: boolean
  stage3Passed: boolean
  stage2First: boolean
  stage3First: boolean
  enteredRetry: boolean
}
export interface LearnDraft {
  savedAt: number
  phase: LearnPhase
  exposureIndex: number
  quizQueue: QuizEntry[]
  quizIndex: number
  retryQueue: QuizEntry[]
  attemptState: Record<number, Attempt>
  recallOrder: number[]
  recallIndex: number
  masteryResults: Record<number, number>
  startTime: number
}
export interface SavedLearningResult {
  session?: LearnSessionResponse
  progress: {
    content_id: number
    learn_type: string
    items: { item_id: number; item_type: string; mastery: number }[]
  }
  report: {
    content_id: number
    learn_type: string
    total_items: number
    first_pass_correct: number
    retry_correct: number
    duration_seconds: number
    mastery_distribution: { forgot: number; fuzzy: number; remembered: number; solid: number }
  }
  progressSaved: boolean
  reportSaved: boolean
  masteryResults: Record<number, number>
  attemptState: Record<number, Attempt>
}

export const draftKey = (contentId: string | number, type: string) =>
  `easyspeak_learn_draft:${contentId}:${type}`
export const resultKey = (contentId: string | number, type: string) =>
  `easyspeak_learn_result:${contentId}:${type}`

export function readDraft(contentId: string | number, type: string): LearnDraft | null {
  try {
    const draft = JSON.parse(localStorage.getItem(draftKey(contentId, type)) ?? 'null') as LearnDraft | null
    if (!draft || !Number.isFinite(draft.savedAt) || !Number.isFinite(draft.startTime)
      || draft.savedAt < Date.now() - 24 * 3600 * 1000 || draft.phase === 'report') return null
    if (!['exposure', 'quiz', 'recall'].includes(draft.phase)
      || !Array.isArray(draft.quizQueue) || !Array.isArray(draft.recallOrder)
      || !Array.isArray(draft.retryQueue) || !draft.attemptState || !draft.masteryResults
      || !Number.isInteger(draft.exposureIndex) || !Number.isInteger(draft.quizIndex)
      || !Number.isInteger(draft.recallIndex)
      || draft.exposureIndex < 0 || draft.quizIndex < 0 || draft.recallIndex < 0
      || !draft.recallOrder.every((id) => Number.isInteger(id))
      || ![...draft.quizQueue, ...draft.retryQueue].every((entry) =>
        entry?.item && Number.isInteger(entry.item.id) && (entry.stage === 2 || entry.stage === 3))
      || !Object.values(draft.masteryResults).every((mastery) => Number.isInteger(mastery) && mastery >= 0 && mastery <= 4)) return null
    return draft
  } catch {
    return null
  }
}

export function readLearningResult(contentId: string | number, type: string): SavedLearningResult | null {
  try {
    const result = JSON.parse(localStorage.getItem(resultKey(contentId, type)) ?? 'null') as SavedLearningResult | null
    return result?.progress && result.report && result.masteryResults && result.attemptState ? result : null
  } catch {
    return null
  }
}

export function persistLearningResult(result: SavedLearningResult) {
  try {
    localStorage.setItem(resultKey(result.report.content_id, result.report.learn_type), JSON.stringify(result))
    return true
  } catch {
    return false
  }
}

/** Endpoints are not transactional: acknowledge each response before advancing. */
export async function submitLearningResult(
  result: SavedLearningResult,
  post: (path: string, body: unknown) => Promise<unknown>,
  persist: (value: SavedLearningResult) => unknown = persistLearningResult,
) {
  if (!result.progressSaved) {
    await post('/learn/progress', result.progress)
    result.progressSaved = true
    persist(result)
  }
  if (!result.reportSaved) {
    await post('/learn/report', result.report)
    result.reportSaved = true
    persist(result)
  }
}

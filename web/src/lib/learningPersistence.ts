import type {
  AchievementFeedback, CheckInFeedback, LearnItem, LearnSessionResponse, MemorySubmission,
} from '../types/api'
import { API_BASE, api, storage } from './api'
import { activityStorageKey } from './activityStorage'
import { mergeAchievementFeedback, readAchievementFeedback } from './achievementFeedback'
import type { MemoryActivityDraft } from './memoryActivity'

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
  ownerScope?: string
  version?: 2
  session?: LearnSessionResponse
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
  knownIds?: number[]
  memoryDraft?: MemoryActivityDraft
  startTime: number
}
export interface SavedLearningResult {
  ownerScope?: string
  session?: LearnSessionResponse
  progress: {
    memory?: MemorySubmission
    content_id: number
    learn_type: string
    items: { item_id: number; item_type: string; mastery: number; known?: boolean }[]
  }
  report: {
    memory?: MemorySubmission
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
  dailyCompleted?: boolean
  checkIn?: CheckInFeedback | null
  achievementFeedback?: AchievementFeedback
  masteryResults: Record<number, number>
  attemptState: Record<number, Attempt>
}

export const learningOwnerScope = () => activityStorageKey('learn-owner')
export const draftKey = (contentId: string | number, type: string) =>
  activityStorageKey(`learn-draft:${contentId}:${type}`)
export const resultKey = (contentId: string | number, type: string) =>
  activityStorageKey(`learn-result:${contentId}:${type}`)

/** Unassigned old records remain untouched; owner-bound v2 records are never adopted. */
function readOwnedRecord(key: string, legacyKey: string) {
  const raw = localStorage.getItem(key)
  if (raw !== null) {
    const record = JSON.parse(raw)
    return record?.ownerScope === learningOwnerScope() ? record : null
  }
  const legacy = JSON.parse(localStorage.getItem(legacyKey) ?? 'null')
  if (legacy?.ownerScope || legacy?.version === 2 || legacy?.session?.memory_activity
    || legacy?.progress?.memory || legacy?.report?.memory) return null
  return legacy
}

export function isValidLearnDraft(raw: unknown): raw is LearnDraft {
  const draft = raw as LearnDraft | null
  if (!draft || typeof draft !== 'object' || !Number.isFinite(draft.savedAt) || !Number.isFinite(draft.startTime)
    || draft.phase === 'report') return false
  return Boolean(
    ['exposure', 'quiz', 'recall'].includes(draft.phase)
    && Array.isArray(draft.quizQueue) && Array.isArray(draft.recallOrder)
    && Array.isArray(draft.retryQueue) && draft.attemptState && draft.masteryResults
    && Number.isInteger(draft.exposureIndex) && Number.isInteger(draft.quizIndex)
    && Number.isInteger(draft.recallIndex)
    && draft.exposureIndex >= 0 && draft.quizIndex >= 0 && draft.recallIndex >= 0
    && draft.recallOrder.every((id) => Number.isInteger(id))
    && [...draft.quizQueue, ...draft.retryQueue].every((entry) =>
      entry?.item && Number.isInteger(entry.item.id) && (entry.stage === 2 || entry.stage === 3))
    && Object.values(draft.masteryResults).every((mastery) => Number.isInteger(mastery) && mastery >= 0 && mastery <= 5)
    && (draft.knownIds === undefined || (Array.isArray(draft.knownIds) && draft.knownIds.every((id) => Number.isInteger(id)))),
  )
}

export function readDraft(contentId: string | number, type: string): LearnDraft | null {
  try {
    const draft = readOwnedRecord(draftKey(contentId, type), `easyspeak_learn_draft:${contentId}:${type}`)
    return isValidLearnDraft(draft) ? draft : null
  } catch {
    return null
  }
}

export async function fetchServerLearnDraft(
  contentId: string | number,
  type: LearnType,
): Promise<{ draft: LearnDraft | null; alreadyCompleted: boolean }> {
  try {
    const res = await api.get<{
      draft?: unknown
      saved_at_ms?: number | null
      already_completed?: boolean
    }>(`/learn/draft?content_id=${encodeURIComponent(String(contentId))}&learn_type=${encodeURIComponent(type)}`)
    return {
      draft: isValidLearnDraft(res?.draft) ? res.draft : null,
      alreadyCompleted: Boolean(res?.already_completed),
    }
  } catch {
    return { draft: null, alreadyCompleted: false }
  }
}

export async function saveServerLearnDraft(
  contentId: string | number,
  type: LearnType,
  draft: LearnDraft,
  options: { keepalive?: boolean } = {},
): Promise<boolean> {
  const numericId = Number(contentId)
  if (!Number.isFinite(numericId) || draft.phase === 'report') return true
  const payload = {
    content_id: numericId,
    learn_type: type,
    phase: draft.phase,
    saved_at_ms: draft.savedAt,
    draft,
  }
  if (options.keepalive) {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    const jwt = storage.getToken()
    if (jwt) headers.Authorization = `Bearer ${jwt}`
    try {
      const resp = await fetch(`${API_BASE}/learn/draft`, {
        method: 'PUT',
        headers,
        body: JSON.stringify(payload),
        keepalive: true,
      })
      return resp.ok
    } catch {
      return false
    }
  }
  try {
    await api.put('/learn/draft', payload)
    return true
  } catch {
    return false
  }
}

export async function deleteServerLearnDraft(
  contentId: string | number,
  type: LearnType,
): Promise<void> {
  await api.del(`/learn/draft?content_id=${encodeURIComponent(String(contentId))}&learn_type=${encodeURIComponent(type)}`).catch(() => {})
}

export function readLearningResult(contentId: string | number, type: string): SavedLearningResult | null {
  try {
    const result = readOwnedRecord(resultKey(contentId, type), `easyspeak_learn_result:${contentId}:${type}`) as SavedLearningResult | null
    return result?.progress && result.report && result.masteryResults && result.attemptState ? result : null
  } catch {
    return null
  }
}

/* ===== 「开始学习」入口：按实时进度决定进短语还是单词 ===== */

export interface LearnEntry {
  type: 'phrase' | 'word'
  /** 有未完草稿 → 按钮文案「继续上次学习」 */
  resumable: boolean
  /** 有未保存完的学习结果 → 按钮文案「保存学习结果」 */
  pendingSave: boolean
  phraseDone: boolean
  wordDone: boolean
  /** 短语与单词都完成（服务器进度为空时按本地记录判断） */
  allDone: boolean
}

/** 首页与详情页共用的入口判断：
 * 1) 有未保存完的学习结果 → 回到那个类型补存；有未完草稿且该类型未完成 → 续学；
 * 2) 短语已完成（服务器进度或本地已保存记录任一为准）→ 进单词。
 * 已完成类型残留的草稿（如报告页「再学一遍」后中途退出）视为过期：
 * 否则「继续上次学习」会把用户拉回去重学已完成的短语。 */
export function resolveLearnEntry(
  contentId: string | number,
  phraseCount: number,
  progress: {
    phrases_learned?: number
    phrases_total?: number
    words_learned?: number
    words_total?: number
    active_draft_type?: 'phrase' | 'word' | null
    active_draft_updated_at?: number | null
  } | null | undefined,
): LearnEntry {
  const savedDone = (type: 'phrase' | 'word') => {
    const result = readLearningResult(contentId, type)
    return !!result && result.progressSaved && result.reportSaved
  }
  const phraseDone = (progress ? progress.phrases_total! > 0 && progress.phrases_learned! >= progress.phrases_total! : false) || savedDone('phrase')
  const wordDone = (progress ? progress.words_total! > 0 && progress.words_learned! >= progress.words_total! : false) || savedDone('word')
  const allDone = progress
    ? (progress.phrases_total === 0 || phraseDone) && (progress.words_total === 0 || wordDone)
    : phraseDone && wordDone
  const active = (['phrase', 'word'] as const)
    .map((type) => {
      const done = type === 'phrase' ? phraseDone : wordDone
      const draft = readDraft(contentId, type)
      const hasServerDraft = !done && progress?.active_draft_type === type
      const serverTs = hasServerDraft ? (progress?.active_draft_updated_at ?? Date.now()) : 0
      const draftSavedAt = Math.max(draft?.savedAt ?? 0, serverTs)
      return {
        type,
        done,
        draft,
        hasServerDraft,
        draftSavedAt,
        result: readLearningResult(contentId, type),
      }
    })
    .filter(({ done, draft, hasServerDraft, result }) =>
      (result && (!result.progressSaved || !result.reportSaved))
      || (!done && (draft || hasServerDraft)))
    .sort((a, b) => {
      const aScore = a.result && (!a.result.progressSaved || !a.result.reportSaved) ? Infinity : a.draftSavedAt
      const bScore = b.result && (!b.result.progressSaved || !b.result.reportSaved) ? Infinity : b.draftSavedAt
      return bScore - aScore
    })
  const recent = active[0]
  return {
    type: recent?.type ?? (!phraseDone && phraseCount > 0 ? 'phrase' : 'word'),
    resumable: Boolean(recent && (recent.draft || recent.hasServerDraft)),
    pendingSave: !!recent?.result && (!recent.result.progressSaved || !recent.result.reportSaved),
    phraseDone,
    wordDone,
    allDone,
  }
}

export function preserveLearningData(key: string) {
  const raw = localStorage.getItem(key)
  if (raw !== null) localStorage.setItem(`${key}:archive:${Date.now()}`, raw)
}

export function persistLearningResult(result: SavedLearningResult) {
  try {
    const previous = readLearningResult(result.report.content_id, result.report.learn_type)
    if (previous && previous.session?.session_id !== result.session?.session_id) {
      preserveLearningData(resultKey(result.report.content_id, result.report.learn_type))
    }
    localStorage.setItem(resultKey(result.report.content_id, result.report.learn_type), JSON.stringify({ ...result, ownerScope: learningOwnerScope() }))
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
    const response = await post('/learn/progress', result.progress)
    result.achievementFeedback = mergeAchievementFeedback(result.achievementFeedback, readAchievementFeedback(response))
    result.progressSaved = true
    if (persist(result) === false) throw new Error('无法保存进度确认，请重试')
  }
  if (!result.reportSaved) {
    const response = await post('/learn/report', result.report)
    result.achievementFeedback = mergeAchievementFeedback(result.achievementFeedback, readAchievementFeedback(response))
    const dailyCompleted = typeof response === 'object' && response !== null
      ? (response as { daily_completed?: unknown }).daily_completed : undefined
    result.dailyCompleted = typeof dailyCompleted === 'boolean' ? dailyCompleted : undefined
    const checkIn = typeof response === 'object' && response !== null
      ? (response as { check_in?: unknown }).check_in : undefined
    result.checkIn = checkIn && typeof checkIn === 'object' ? checkIn as CheckInFeedback : null
    result.reportSaved = true
    if (persist(result) === false) throw new Error('无法保存报告确认，请重试')
  }
}

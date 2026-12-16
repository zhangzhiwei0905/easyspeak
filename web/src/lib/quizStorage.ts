import { activityStorageKey } from './activityStorage'

export const RANDOM_QUIZ_COUNTS = [10, 20, 50] as const
export type RandomQuizCount = (typeof RANDOM_QUIZ_COUNTS)[number]

export function parseQuizCount(raw: string | null): RandomQuizCount {
  const value = Number(raw)
  return (RANDOM_QUIZ_COUNTS as readonly number[]).includes(value)
    ? (value as RandomQuizCount)
    : 10
}

function readJsonSafe(key: string): Record<string, unknown> | null {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null
  } catch {
    return null
  }
}

function collectActivityIdsFromKey(key: string, target: Set<string>) {
  const parsed = readJsonSafe(key)
  if (!parsed) return
  if (typeof parsed.activity_id === 'string' && parsed.activity_id) {
    target.add(parsed.activity_id)
  }
  const questions = parsed.questions
  if (Array.isArray(questions) && questions.length > 0) {
    const first = questions[0] as { memory_activity?: { activity_id?: unknown } } | null
    const activityId = first?.memory_activity?.activity_id
    if (typeof activityId === 'string' && activityId) {
      target.add(activityId)
    }
  }
}

/** 清除单个测验草稿及其关联的请求身份与本地活动记录，退出后不再续答。 */
export function clearQuizDraft(draftName: string, activityId?: string) {
  try {
    const draftKey = activityStorageKey(draftName)
    const requestKey = activityStorageKey(`request:${draftName}`)
    const ids = new Set<string>()
    if (activityId) ids.add(activityId)
    collectActivityIdsFromKey(draftKey, ids)
    collectActivityIdsFromKey(requestKey, ids)

    localStorage.removeItem(draftKey)
    localStorage.removeItem(requestKey)
    localStorage.removeItem(activityStorageKey(`${draftName}:unreconciled-final`))
    ids.forEach((id) => {
      localStorage.removeItem(activityStorageKey(`memory:${id}`))
    })
  } catch {
    /* ignore storage errors */
  }
}

/** 清除当前账号作用域下所有未完成的测验草稿，保证每次进入都是全新一组。 */
export function clearAllQuizDrafts() {
  try {
    const scopePrefix = activityStorageKey('')
    const quizPrefix = `${scopePrefix}quiz:`
    const requestPrefix = `${scopePrefix}request:quiz:`
    const keysToRemove: string[] = []
    const activityIds = new Set<string>()

    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (!key) continue
      if (key.includes(':archive:')) continue
      if (key.startsWith(quizPrefix) || key.startsWith(requestPrefix)) {
        keysToRemove.push(key)
        collectActivityIdsFromKey(key, activityIds)
      }
    }

    keysToRemove.forEach((key) => localStorage.removeItem(key))
    activityIds.forEach((id) => {
      localStorage.removeItem(activityStorageKey(`memory:${id}`))
    })
  } catch {
    /* ignore storage errors */
  }
}

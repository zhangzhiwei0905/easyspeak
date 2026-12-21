import type { MemoryActivityContext, MemoryAnswer, MemorySubmission, MemoryResult } from '../types/api'
import { activityStorageKey } from './activityStorage'
export { activityStorageKey } from './activityStorage'

type TypedItem = { item_type: 'word' | 'phrase'; item_id: number; check_ids: string[] }
export interface MemoryActivityDraft {
  version: 2
  context: MemoryActivityContext
  items: TypedItem[]
  firstAnswers: Record<string, MemoryAnswer>
  assistedChecks?: Record<string, boolean>
  knownItems?: Record<string, boolean>
  checkpoints: Record<string, MemorySubmission>
  receipts: Record<string, number>
  final?: MemorySubmission
  finalItems?: Record<string, MemorySubmission>
}
const itemKey = (item: { item_type: string; item_id: number }) => `${item.item_type}:${item.item_id}`

export function readActivityValue<T>(name: string): T | null {
  try { return JSON.parse(localStorage.getItem(activityStorageKey(name)) ?? 'null') as T | null } catch { return null }
}
export function persistActivityValue(name: string, value: unknown) {
  localStorage.setItem(activityStorageKey(name), JSON.stringify(value))
}
export function activityRequest(name: string, body: Record<string, unknown>) {
  const existing = readActivityValue<Record<string, unknown>>(`request:${name}`)
  if (existing) return existing
  const request = { ...body, activity_id: crypto.randomUUID(), memory_version: 2 }
  persistActivityValue(`request:${name}`, request) // Stable identity precedes the first network request.
  return request
}
export function archiveActivity(name: string) {
  const key = activityStorageKey(name)
  const raw = localStorage.getItem(key)
  if (raw !== null) {
    localStorage.setItem(`${key}:archive:${Date.now()}`, raw)
    localStorage.removeItem(key)
  }
}
export function beginMemoryActivity(context: MemoryActivityContext | undefined, items: TypedItem[]) {
  if (!context) return undefined // Disabled policy/old server keeps its legacy contract.
  const name = `memory:${context.activity_id}`
  const existing = readActivityValue<MemoryActivityDraft>(name)
  if (existing) return existing
  const draft: MemoryActivityDraft = { version: 2, context, items, firstAnswers: {}, checkpoints: {}, receipts: {} }
  persistActivityValue(name, draft)
  return draft
}
export function hydrateMemoryActivity(
  draft: MemoryActivityDraft | undefined,
  requestName: string,
  body: Record<string, unknown>,
): MemoryActivityDraft | undefined {
  if (!draft?.context?.activity_id) return undefined
  persistActivityValue(`memory:${draft.context.activity_id}`, draft)
  persistActivityValue(`request:${requestName}`, {
    ...body,
    activity_id: draft.context.activity_id,
    memory_version: 2,
  })
  return draft
}
const persistMemory = (draft: MemoryActivityDraft) => persistActivityValue(`memory:${draft.context.activity_id}`, draft)

export function markMemoryAssisted(draft: MemoryActivityDraft | undefined, checkId: string) {
  if (!draft) return
  draft.assistedChecks = { ...draft.assistedChecks, [checkId]: true }
  persistMemory(draft)
}

export function markMemoryKnown(draft: MemoryActivityDraft | undefined, itemType: 'word' | 'phrase', itemId: number) {
  if (!draft || draft.final) return
  draft.knownItems = { ...draft.knownItems, [`${itemType}:${itemId}`]: true }
  persistMemory(draft)
}

export function unmarkMemoryKnown(draft: MemoryActivityDraft | undefined, itemType: 'word' | 'phrase', itemId: number) {
  if (!draft || draft.final || !draft.knownItems) return
  const next = { ...draft.knownItems }
  delete next[`${itemType}:${itemId}`]
  draft.knownItems = next
  persistMemory(draft)
}

/** First responses are immutable, including assisted/skipped answers; ordinary listening is not assistance. */
export function recordMemoryAnswer(draft: MemoryActivityDraft | undefined, answer: MemoryAnswer, failed: boolean) {
  if (!draft) return
  if (draft.final) throw new Error('活动已封存，请重试保存结果')
  if (draft.firstAnswers[answer.check_id]) return
  answer = { ...answer, revealed: answer.revealed || !!draft.assistedChecks?.[answer.check_id] }
  draft.firstAnswers[answer.check_id] = answer
  const item = draft.items.find((item) => item.check_ids.includes(answer.check_id))
  if (!item) throw new Error('题目不属于当前活动，请刷新')
  const key = itemKey(item)
  if ((failed || answer.revealed || answer.skipped) && !draft.checkpoints[key]) {
    draft.checkpoints[key] = { ...draft.context, items: [{ item_type: item.item_type, item_id: item.item_id,
      answers: item.check_ids.flatMap((id) => draft.firstAnswers[id] ? [draft.firstAnswers[id]] : []) }] }
  }
  persistMemory(draft) // The full exact checkpoint exists durably before any POST.
}
const flushing = new Map<string, Promise<void>>()
export async function flushMemoryCheckpoints(draft: MemoryActivityDraft | undefined,
  post: (path: string, body: unknown) => Promise<unknown>) {
  if (!draft) return
  const id = draft.context.activity_id
  const pending = flushing.get(id)
  if (pending) { await pending; return flushMemoryCheckpoints(draft, post) }
  const run = async () => {
    for (;;) {
      const entry = Object.entries(draft.checkpoints).find(([key]) => !draft.receipts[key])
      if (!entry) break
      const [key, envelope] = entry
      persistMemory(draft)
      const result = await post('/memory/checkpoint', envelope) as { memory_results: MemoryResult[] }
      const receipt = result.memory_results?.[0]?.receipt_id
      if (!receipt) throw new Error('服务器未确认检查结果，请重试')
      draft.receipts[key] = receipt
      persistMemory(draft)
    }
  }
  const promise = run()
  flushing.set(id, promise)
  try { await promise } finally { if (flushing.get(id) === promise) flushing.delete(id) }
}

export async function sealMemoryItem(draft: MemoryActivityDraft | undefined, itemType: 'word' | 'phrase', itemId: number,
  post: (path: string, body: unknown) => Promise<unknown>) {
  if (!draft) return undefined
  await flushMemoryCheckpoints(draft, post)
  const key = `${itemType}:${itemId}`
  draft.finalItems ??= {}
  if (!draft.finalItems[key]) {
    const item = draft.items.find((item) => itemKey(item) === key)
    if (!item) throw new Error('未找到当前复习项')
    const answers = item.check_ids.map((id) => {
      if (!draft.firstAnswers[id]) throw new Error('首次检查尚未完成，草稿已保留')
      return draft.firstAnswers[id]
    })
    const receipt = draft.receipts[key]
    draft.finalItems[key] = { ...draft.context, items: [{ item_type: itemType, item_id: itemId,
      ...(receipt ? { receipt_id: receipt, completion_answers: answers } : { answers }) }] }
  }
  persistMemory(draft)
  return draft.finalItems[key]
}

export function sealMemoryReviewMastered30d(
  draft: MemoryActivityDraft | undefined,
  itemType: 'word' | 'phrase',
  itemId: number,
): MemorySubmission | undefined {
  if (!draft) return undefined
  return {
    ...draft.context,
    items: [{ item_type: itemType, item_id: itemId, mastered_30d: true, answers: [] }],
  }
}

/** Await uncertain early receipts, then seal a single final envelope for every refresh/offline retry. */
export async function sealMemoryActivity(draft: MemoryActivityDraft | undefined,
  post: (path: string, body: unknown) => Promise<unknown>, allowSkips = false) {
  if (!draft) return undefined
  await flushMemoryCheckpoints(draft, post)
  if (!draft.final) {
    const items = draft.items.map((item) => {
      const key = itemKey(item)
      const receipt = draft.receipts[key]
      if (draft.knownItems?.[key]) {
        const recorded = item.check_ids.flatMap((id) => draft.firstAnswers[id] ? [draft.firstAnswers[id]] : [])
        return {
          item_type: item.item_type,
          item_id: item.item_id,
          known: true,
          ...(receipt ? { receipt_id: receipt, completion_answers: recorded } : { answers: recorded }),
        }
      }
      const answers = item.check_ids.map((id) => {
        const answer = draft.firstAnswers[id]
        if (answer) return answer
        if (!allowSkips) throw new Error('还有首次检查尚未完成，草稿已保留')
        return { check_id: id, skipped: true } satisfies MemoryAnswer
      })
      return { item_type: item.item_type, item_id: item.item_id,
        ...(receipt ? { receipt_id: receipt, completion_answers: answers } : { answers }) }
    })
    draft.final = { ...draft.context, items }
  }
  persistMemory(draft)
  return draft.final
}

/** 生词本客户端状态：模块级缓存 + 订阅，星标在所有卡片间即时同步 */
import { api } from './api'

export type FavType = 'phrase' | 'word'

interface FavState {
  phrases: Set<number>
  words: Set<number>
  /** 双击查词加入的生词，按小写词形存储（无稳定数字 id，与内容词可能撞号） */
  dictWords: Set<string>
  wordForms: Set<string>
  hasWordForms: boolean
  loaded: boolean
}

let state: FavState = { phrases: new Set(), words: new Set(), dictWords: new Set(), wordForms: new Set(), hasWordForms: false, loaded: false }
const listeners = new Set<() => void>()
let loadPromise: Promise<void> | null = null

function emit() {
  listeners.forEach((fn) => fn())
}

export function subscribeFavorites(fn: () => void): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

/** App 启动后调用一次；失败静默，下次进入生词本相关页面会重试 */
export async function ensureFavoritesLoaded(): Promise<void> {
  if (state.loaded) return
  if (!loadPromise) {
    loadPromise = api
      .get<{ phrases: number[]; words: number[]; dict_words?: string[]; word_forms?: string[] }>('/favorites/ids')
      .then((d) => {
        state = {
          phrases: new Set(d.phrases),
          words: new Set(d.words),
          dictWords: new Set((d.dict_words ?? []).map((w) => w.toLowerCase())),
          wordForms: new Set((d.word_forms ?? []).map(normalizeWord)),
          hasWordForms: Array.isArray(d.word_forms),
          loaded: true,
        }
        emit()
      })
      .catch(() => {
        loadPromise = null
      })
  }
  await loadPromise
}

const normalizeWord = (word: string) => word.trim().replace(/\s+/g, ' ').toLowerCase().replaceAll('’', "'")
const knownWords = new Map<number, string>()
const pending = new Map<string, Promise<boolean>>()

export function isFavorited(type: FavType, id: number, word?: string): boolean {
  if (type === 'word' && word) {
    const key = normalizeWord(word)
    knownWords.set(id, key)
    return state.wordForms.has(key) || state.dictWords.has(key) || (!state.hasWordForms && state.words.has(id))
  }
  return (type === 'phrase' ? state.phrases : state.words).has(id)
}

export function isDictFavorited(word: string): boolean {
  const key = normalizeWord(word)
  return state.wordForms.has(key) || state.dictWords.has(key)
    || (!state.hasWordForms && [...knownWords].some(([id, value]) => value === key && state.words.has(id)))
}

export function favoritesLoaded(): boolean {
  return state.loaded
}

/** 乐观切换；失败回滚并返回原状态 */
export async function toggleFavorite(type: FavType, id: number, word?: string): Promise<boolean> {
  const operationKey = type === 'word' && word ? `word:${normalizeWord(word)}` : `${type}:${id}`
  const existing = pending.get(operationKey)
  if (existing) return existing
  const operation = mutateFavorite(type, id, word)
  pending.set(operationKey, operation)
  try { return await operation } finally { pending.delete(operationKey) }
}

async function mutateFavorite(type: FavType, id: number, word?: string): Promise<boolean> {
  const set = type === 'phrase' ? state.phrases : state.words
  const next = !isFavorited(type, id, word)
  const wasSaved = set.has(id)
  const restoreWord = word ? captureWord(normalizeWord(word)) : null
  if (next) set.add(id)
  else set.delete(id)
  if (type === 'word' && word) patchWord(normalizeWord(word), next)
  emit()
  try {
    if (next) await api.post(`/favorites?item_type=${type}&item_id=${id}`)
    else await api.del(`/favorites/${type}/${id}`)
    return next
  } catch {
    if (wasSaved) set.add(id)
    else set.delete(id)
    restoreWord?.()
    emit()
    throw new Error('收藏操作失败，请重试')
  }
}

function patchWord(key: string, next: boolean) {
  if (next) state.wordForms.add(key)
  else {
    state.wordForms.delete(key)
    state.dictWords.delete(key)
    for (const [id, word] of knownWords) if (word === key) state.words.delete(id)
  }
}

function captureWord(key: string) {
  const form = state.wordForms.has(key)
  const dict = state.dictWords.has(key)
  const ids = [...knownWords].filter(([id, word]) => word === key && state.words.has(id)).map(([id]) => id)
  return () => {
    patchWord(key, false)
    if (form) state.wordForms.add(key)
    if (dict) state.dictWords.add(key)
    ids.forEach((id) => state.words.add(id))
  }
}

/** Dictionary and course words share normalized spelling, never numeric IDs. */
export async function toggleDictFavorite(word: string): Promise<boolean> {
  const operationKey = `word:${normalizeWord(word)}`
  const existing = pending.get(operationKey)
  if (existing) return existing
  const operation = mutateDictFavorite(word)
  pending.set(operationKey, operation)
  try { return await operation } finally { pending.delete(operationKey) }
}

async function mutateDictFavorite(word: string): Promise<boolean> {
  const key = normalizeWord(word)
  const next = !isDictFavorited(key)
  const restore = captureWord(key)
  patchWord(key, next)
  if (next) state.dictWords.add(key)
  else state.dictWords.delete(key)
  emit()
  try {
    if (next) await api.post(`/favorites/dict?word=${encodeURIComponent(key)}`)
    else await api.del(`/favorites/dict/${encodeURIComponent(key)}`)
    return next
  } catch {
    restore()
    emit()
    throw new Error('收藏操作失败，请重试')
  }
}

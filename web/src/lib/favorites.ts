/** 生词本客户端状态：模块级缓存 + 订阅，星标在所有卡片间即时同步 */
import { api } from './api'

export type FavType = 'phrase' | 'word'

interface FavState {
  phrases: Set<number>
  words: Set<number>
  /** 双击查词加入的生词，按小写词形存储（无稳定数字 id，与内容词可能撞号） */
  dictWords: Set<string>
  loaded: boolean
}

let state: FavState = { phrases: new Set(), words: new Set(), dictWords: new Set(), loaded: false }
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
      .get<{ phrases: number[]; words: number[]; dict_words?: string[] }>('/favorites/ids')
      .then((d) => {
        state = {
          phrases: new Set(d.phrases),
          words: new Set(d.words),
          dictWords: new Set((d.dict_words ?? []).map((w) => w.toLowerCase())),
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

export function isFavorited(type: FavType, id: number): boolean {
  return (type === 'phrase' ? state.phrases : state.words).has(id)
}

export function isDictFavorited(word: string): boolean {
  return state.dictWords.has(word.trim().toLowerCase())
}

export function favoritesLoaded(): boolean {
  return state.loaded
}

/** 乐观切换；失败回滚并返回原状态 */
export async function toggleFavorite(type: FavType, id: number): Promise<boolean> {
  const set = type === 'phrase' ? state.phrases : state.words
  const next = !set.has(id)
  if (next) set.add(id)
  else set.delete(id)
  emit()
  try {
    if (next) await api.post(`/favorites?item_type=${type}&item_id=${id}`)
    else await api.del(`/favorites/${type}/${id}`)
    return next
  } catch {
    if (next) set.delete(id)
    else set.add(id)
    emit()
    throw new Error('收藏操作失败，请重试')
  }
}

/** 查词生词切换：按单词文本，与内容词互不影响 */
export async function toggleDictFavorite(word: string): Promise<boolean> {
  const key = word.trim().toLowerCase()
  const next = !state.dictWords.has(key)
  if (next) state.dictWords.add(key)
  else state.dictWords.delete(key)
  emit()
  try {
    if (next) await api.post(`/favorites/dict?word=${encodeURIComponent(key)}`)
    else await api.del(`/favorites/dict/${encodeURIComponent(key)}`)
    return next
  } catch {
    if (next) state.dictWords.delete(key)
    else state.dictWords.add(key)
    emit()
    throw new Error('收藏操作失败，请重试')
  }
}

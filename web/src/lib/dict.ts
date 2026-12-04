/** 双击查词：走后端有道代理，404 统一转成「未收录」文案 */
import { api, ApiError } from './api'
import type { DictLookup } from '../types/api'

export async function lookupWord(word: string): Promise<DictLookup> {
  try {
    return await api.get<DictLookup>(`/dict/lookup?word=${encodeURIComponent(word)}`)
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) {
      throw new ApiError(404, word.includes(' ') ? '词典未收录这个短语' : '词典未收录这个单词')
    }
    throw e
  }
}

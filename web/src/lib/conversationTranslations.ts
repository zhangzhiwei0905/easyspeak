import { ApiError, api } from './api'
import type { ConversationTranslationItem, ConversationTranslationsResponse } from '../types/api'

export type TranslationEntry = {
  status: 'loading' | 'streaming' | 'ready' | 'failed' | 'too_long'
  translation?: string
  error?: string
}

export interface TranslationSourceItem {
  message_id: string
  sequence?: number
  text: string
}

const MAX_BATCH_ITEMS = 8
const MAX_LOCAL_CHARS = 1200

export async function fetchSessionTranslations(
  sessionId: string,
  items: TranslationSourceItem[],
): Promise<ConversationTranslationItem[]> {
  if (!items.length) return []
  const output: ConversationTranslationItem[] = []
  for (let offset = 0; offset < items.length; offset += MAX_BATCH_ITEMS) {
    const slice = items.slice(offset, offset + MAX_BATCH_ITEMS)
    const sendable: TranslationSourceItem[] = []
    for (const item of slice) {
      const normalized = item.text.trim().replace(/\s+/g, ' ')
      if (!normalized) continue
      if (normalized.length > MAX_LOCAL_CHARS) {
        output.push({ message_id: item.message_id, status: 'too_long' })
      } else {
        sendable.push({ message_id: item.message_id, sequence: item.sequence, text: item.text })
      }
    }
    if (!sendable.length) continue
    try {
      const res = await api.post<ConversationTranslationsResponse>(
        `/conversation/sessions/${encodeURIComponent(sessionId)}/translations`,
        {
          target_lang: 'zh-CN',
          items: sendable,
        },
      )
      if (Array.isArray(res.items)) {
        const rateLimited = res.error_code === 'rate_limited'
        output.push(
          ...res.items.map((item) => (
            rateLimited && item.status === 'failed'
              ? { ...item, error: '请求过快，请稍后重试' }
              : item
          )),
        )
      }
    } catch (err) {
      const rateLimitedError = err instanceof ApiError && err.status === 429
        ? '请求过快，请稍后重试'
        : undefined
      for (const item of sendable) {
        output.push({
          message_id: item.message_id,
          status: 'failed',
          ...(rateLimitedError ? { error: rateLimitedError } : {}),
        })
      }
    }
  }
  return output
}

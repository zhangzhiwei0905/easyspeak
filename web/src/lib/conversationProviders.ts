import { ApiError, api, getAuthSessionRevision } from './api'
import type { ConversationProviderChoices, ConversationProviderId } from '../types/api'

export const conversationProviderNames: Record<ConversationProviderId, string> = {
  elevenlabs: 'ElevenLabs',
  qwen: 'Qwen',
  fish_audio: 'Fish Audio',
  gemini: 'Gemini Live 1',
  gemini_duplex: 'Gemini Live Duplex 1（全双工）',
}

let cachedRevision = -1
let cachedResult: ConversationProviderChoices | null | undefined
let inflight: Promise<ConversationProviderChoices | null> | null = null

/** Only a missing endpoint permits the old default-only behavior. */
export async function readConversationProviders(
  options: { useCache?: boolean } = {},
): Promise<ConversationProviderChoices | null> {
  const rev = getAuthSessionRevision()
  if (rev !== cachedRevision) {
    cachedRevision = rev
    cachedResult = undefined
    inflight = null
  }
  if (options.useCache && cachedResult !== undefined) return cachedResult
  if (options.useCache && inflight) return inflight

  const request = api
    .get<ConversationProviderChoices>('/conversation/providers')
    .then((result) => {
      if (!Array.isArray(result.providers)) throw new Error('无效的语音供应商配置')
      if (rev === cachedRevision) cachedResult = result
      return result
    })
    .catch((error) => {
      if (error instanceof ApiError && error.status === 404) {
        if (rev === cachedRevision) cachedResult = null
        return null
      }
      throw error
    })
    .finally(() => {
      if (rev === cachedRevision && inflight === request) inflight = null
    })

  if (options.useCache) inflight = request
  return request
}

export async function conversationHistoryView() {
  return (await readConversationProviders({ useCache: true }))?.history_view === 'unified'
    ? 'view=unified'
    : ''
}

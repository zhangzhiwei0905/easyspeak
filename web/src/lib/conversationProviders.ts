import { ApiError, api } from './api'
import type { ConversationProviderChoices, ConversationProviderId } from '../types/api'

export const conversationProviderNames: Record<ConversationProviderId, string> = {
  elevenlabs: 'ElevenLabs', qwen: 'Qwen', fish_audio: 'Fish Audio',
}

/** Only a missing endpoint permits the old default-only behavior. */
export async function readConversationProviders(): Promise<ConversationProviderChoices | null> {
  try {
    const result = await api.get<ConversationProviderChoices>('/conversation/providers')
    if (!Array.isArray(result.providers)) throw new Error('无效的语音供应商配置')
    return result
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null
    throw error
  }
}

export async function conversationHistoryView() {
  return (await readConversationProviders())?.history_view === 'unified' ? 'view=unified' : ''
}

import { api } from './api'
import type { ConversationPreferences } from '../types/api'

export const DEFAULT_CONVERSATION_PREFERENCES: ConversationPreferences = {
  correction_mode: 'immersive',
  show_translation_toggle: true,
  translation_enabled: false,
}

export function normalizeConversationPreferences(
  raw?: Partial<ConversationPreferences> | null,
): ConversationPreferences {
  return {
    correction_mode: raw?.correction_mode === 'coach' ? 'coach' : 'immersive',
    show_translation_toggle: raw?.show_translation_toggle !== false,
    translation_enabled: Boolean(raw?.translation_enabled),
  }
}

export async function getConversationPreferences(): Promise<ConversationPreferences> {
  const res = await api.get<ConversationPreferences>('/conversation/preferences')
  return normalizeConversationPreferences(res)
}

export async function updateConversationPreferences(
  patch: Partial<ConversationPreferences>,
): Promise<ConversationPreferences> {
  const res = await api.put<ConversationPreferences>('/conversation/preferences', patch)
  return normalizeConversationPreferences(res)
}

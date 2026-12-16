import { api } from './api'
import type { ConversationRecapResponse } from '../types/api'

export const RECAP_POLL_DELAYS_MS = [1000, 2000, 4000]

export async function getSessionRecap(sessionId: string): Promise<ConversationRecapResponse> {
  return api.get<ConversationRecapResponse>(`/conversation/sessions/${encodeURIComponent(sessionId)}/recap`)
}

export async function retrySessionRecap(sessionId: string): Promise<ConversationRecapResponse> {
  return api.post<ConversationRecapResponse>(`/conversation/sessions/${encodeURIComponent(sessionId)}/recap/retry`)
}

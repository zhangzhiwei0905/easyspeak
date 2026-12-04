import { useSyncExternalStore } from 'react'
import { api, getAuthSessionRevision } from './api'
import type { FeedbackUnreadSummary } from '../types/api'

interface FeedbackNotificationSnapshot {
  summary: FeedbackUnreadSummary | null
  dismissedAt: string | null
}

const EMPTY_SUMMARY: FeedbackUnreadSummary = {
  unread_count: 0,
  unread_threads: 0,
  latest_feedback_id: null,
  latest_status: null,
  latest_reward_seconds: 0,
  latest_preview: null,
  latest_at: null,
}

let state: FeedbackNotificationSnapshot = {
  summary: null,
  dismissedAt: null,
}
let lastSessionRev = -1
let lastFetchAt = 0
let inflight: Promise<FeedbackUnreadSummary | null> | null = null
const listeners = new Set<() => void>()

function emit() {
  for (const fn of listeners) fn()
}

function resetIfSessionChanged() {
  const rev = getAuthSessionRevision()
  if (rev !== lastSessionRev) {
    lastSessionRev = rev
    lastFetchAt = 0
    inflight = null
    state = { summary: null, dismissedAt: null }
  }
}

export async function refreshFeedbackUnread(force = false): Promise<FeedbackUnreadSummary | null> {
  resetIfSessionChanged()
  const now = Date.now()
  if (!force && inflight) return inflight
  if (!force && now - lastFetchAt < 30_000 && state.summary) {
    return state.summary
  }

  const reqRev = getAuthSessionRevision()
  lastFetchAt = now
  inflight = api
    .get<FeedbackUnreadSummary>('/feedback/unread')
    .then((summary) => {
      if (reqRev !== getAuthSessionRevision()) return null
      state = {
        summary,
        dismissedAt: summary.unread_count > 0 ? state.dismissedAt : null,
      }
      emit()
      return summary
    })
    .catch(() => null)
    .finally(() => {
      if (reqRev === getAuthSessionRevision()) inflight = null
    })
  return inflight
}

export function dismissFeedbackBanner() {
  const latestAt = state.summary?.latest_at ?? '__dismissed__'
  state = { ...state, dismissedAt: latestAt }
  emit()
}

export function applyFeedbackUnreadCount(unreadCount: number) {
  resetIfSessionChanged()
  const prev = state.summary ?? EMPTY_SUMMARY
  state = {
    summary: {
      ...prev,
      unread_count: Math.max(0, unreadCount),
      unread_threads: unreadCount > 0 ? Math.max(1, prev.unread_threads) : 0,
    },
    dismissedAt: unreadCount === 0 ? null : state.dismissedAt,
  }
  emit()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function getSnapshot(): FeedbackNotificationSnapshot {
  return state
}

export function useFeedbackUnread() {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

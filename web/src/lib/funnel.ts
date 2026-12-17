import { API_BASE, storage } from './api'

export type FunnelEventName =
  | 'onboarding_viewed'
  | 'onboarding_completed'
  | 'home_viewed'
  | 'lesson_started'
  | 'phase_entered'
  | 'lesson_backgrounded'
  | 'lesson_exited'
  | 'lesson_completed'
  | 'trial_offered'
  | 'trial_started'
  | 'trial_skipped'
  | 'trial_completed'
  | 'camp_ad_viewed'
  | 'camp_ad_clicked'
  | 'camp_ad_dismissed'
  | 'camp_landing_viewed'
  | 'camp_enroll_clicked'
  | 'camp_redeem_submitted'
  | 'camp_onboarding_step'
  | 'camp_day_opened'
  | 'camp_step_entered'
  | 'camp_step_completed'
  | 'camp_lesson_exited'
  | 'camp_card_shared'
  | 'camp_phrasebook_viewed'
  | 'camp_report_viewed'

export type FunnelLearnType = 'phrase' | 'word' | 'trial'
export type FunnelPhase = 'exposure' | 'quiz' | 'recall' | 'report'

export interface FunnelEventFields {
  attempt_key?: string
  content_id?: number
  learn_type?: FunnelLearnType
  phase?: FunnelPhase
  item_index?: number
  item_total?: number
  metadata?: Record<string, boolean | number | string>
}

interface QueuedFunnelEvent extends FunnelEventFields {
  event_id: string
  event: FunnelEventName
  occurred_at_ms: number
  attempts?: number
}

const QUEUE_KEY = 'easyspeak_funnel_queue_v1'
const HOME_KEY_PREFIX = 'easyspeak_funnel_home:'
const FLUSH_MS = 5_000
const MAX_QUEUE = 100
const MAX_BATCH = 20
const MAX_ATTEMPTS = 3

let queue: QueuedFunnelEvent[] = []
let queueLoaded = false
let timer: ReturnType<typeof setTimeout> | null = null
let flushing = false
let listenersInstalled = false

function newEventId(): string {
  try {
    if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  } catch {
    // Fallback below.
  }
  const bytes = new Uint8Array(16)
  if (typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes)
  } else {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256)
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, (v) => v.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

function loadQueue() {
  if (queueLoaded || typeof localStorage === 'undefined') return
  queueLoaded = true
  try {
    const raw = localStorage.getItem(QUEUE_KEY)
    if (!raw) return
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return
    queue = parsed
      .filter((item): item is QueuedFunnelEvent =>
        Boolean(item && typeof item === 'object' && typeof item.event_id === 'string' && typeof item.event === 'string'),
      )
      .slice(-MAX_QUEUE)
  } catch {
    queue = []
  }
}

function saveQueue() {
  if (typeof localStorage === 'undefined') return
  try {
    if (!queue.length) localStorage.removeItem(QUEUE_KEY)
    else localStorage.setItem(QUEUE_KEY, JSON.stringify(queue.slice(-MAX_QUEUE)))
  } catch {
    /* ignore storage quota errors */
  }
}

function scheduleFlush() {
  if (timer) return
  timer = setTimeout(() => {
    timer = null
    void flushFunnel()
  }, FLUSH_MS)
}

export function trackFunnel(event: FunnelEventName, fields: FunnelEventFields = {}): boolean {
  if (typeof window === 'undefined') return false
  try {
    loadQueue()
    if (!storage.getToken()) return false
    if (queue.length >= MAX_QUEUE) queue.shift()
    queue.push({
      event_id: newEventId(),
      event,
      occurred_at_ms: Date.now(),
      ...fields,
      attempts: 0,
    })
    saveQueue()
    if (typeof navigator === 'undefined' || navigator.onLine !== false) {
      scheduleFlush()
    }
    return true
  } catch {
    return false
  }
}

export function trackHomeViewedOnce(businessDate: string): boolean {
  if (!businessDate || typeof localStorage === 'undefined') return false
  try {
    const key = `${HOME_KEY_PREFIX}${businessDate}`
    if (localStorage.getItem(key)) return false
    if (!trackFunnel('home_viewed')) return false
    localStorage.setItem(key, '1')
    return true
  } catch {
    return false
  }
}

export async function flushFunnel(options: { keepalive?: boolean } = {}): Promise<void> {
  loadQueue()
  if (flushing || !queue.length) return
  let batch: QueuedFunnelEvent[] = []
  try {
    const token = storage.getToken()
    if (!token) {
      queue = []
      saveQueue()
      return
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return
    flushing = true
    batch = queue.slice(0, MAX_BATCH)
    queue = queue.slice(batch.length)
    saveQueue()
    const eventsPayload = batch.map((item) => ({
      event_id: item.event_id,
      event: item.event,
      occurred_at_ms: item.occurred_at_ms,
      ...(item.attempt_key ? { attempt_key: item.attempt_key } : {}),
      ...(item.content_id !== undefined ? { content_id: item.content_id } : {}),
      ...(item.learn_type ? { learn_type: item.learn_type } : {}),
      ...(item.phase ? { phase: item.phase } : {}),
      ...(item.item_index !== undefined ? { item_index: item.item_index } : {}),
      ...(item.item_total !== undefined ? { item_total: item.item_total } : {}),
      ...(item.metadata ? { metadata: item.metadata } : {}),
    }))
    const resp = await fetch(`${API_BASE}/learn/funnel-events`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ events: eventsPayload }),
      keepalive: options.keepalive ?? true,
    })
    if (!resp.ok) {
      if (resp.status >= 400 && resp.status < 500) return
      const retryable = batch
        .map((item) => ({ ...item, attempts: (item.attempts ?? 0) + 1 }))
        .filter((item) => item.attempts < MAX_ATTEMPTS)
      if (retryable.length) {
        queue = [...retryable, ...queue].slice(-MAX_QUEUE)
        saveQueue()
      }
    }
  } catch {
    if (batch.length) {
      const retryable = batch
        .map((item) => ({ ...item, attempts: (item.attempts ?? 0) + 1 }))
        .filter((item) => item.attempts < MAX_ATTEMPTS)
      if (retryable.length) {
        queue = [...retryable, ...queue].slice(-MAX_QUEUE)
        saveQueue()
      }
    }
  } finally {
    flushing = false
    if (queue.length && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
      scheduleFlush()
    }
  }
}

export function installFunnelListeners(): void {
  if (listenersInstalled || typeof window === 'undefined') return
  listenersInstalled = true
  loadQueue()
  if (queue.length && storage.getToken() && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
    scheduleFlush()
  }
  const flushNow = () => { void flushFunnel({ keepalive: true }) }
  window.addEventListener('online', flushNow)
  window.addEventListener('pagehide', flushNow)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushNow()
  })
}

export function resetFunnelForTests(): void {
  queue = []
  queueLoaded = true
  flushing = false
  if (timer) clearTimeout(timer)
  timer = null
  if (typeof localStorage !== 'undefined') {
    try { localStorage.removeItem(QUEUE_KEY) } catch { /* ignore */ }
  }
}

export function queuedFunnelCountForTests(): number {
  return queue.length
}

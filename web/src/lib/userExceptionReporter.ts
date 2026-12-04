/** Fixed-code, privacy-bounded browser exception reporting. */

import { API_BASE, storage } from './api'

export type BrowserExceptionCode =
  | 'browser.microphone.permission_denied'
  | 'browser.microphone.not_found'
  | 'browser.microphone.unavailable'
  | 'browser.audio.context_failed'
  | 'browser.audio.worklet_failed'
  | 'browser.audio.playback_blocked'
  | 'browser.audio.playback_failed'
  | 'browser.audio.prefetch_failed'
  | 'browser.websocket.connect_failed'
  | 'browser.websocket.runtime_error'
  | 'browser.qwen.input_overload'
  | 'browser.qwen.output_overload'
  | 'browser.qwen.invalid_message'
  | 'browser.gemini.input_overload'
  | 'browser.gemini.output_overload'
  | 'browser.gemini.invalid_message'
  | 'browser.elevenlabs.sdk_error'
  | 'browser.fish_audio.sdk_error'
  | 'browser.page.unhandled_exception'
  | 'browser.page.unhandled_rejection'
  | 'browser.pwa.update_failed'

type DetailValue = string | number | boolean
export interface BrowserExceptionFrame {
  file: string
  line?: number
  column?: number
}
export type BrowserExceptionDetails = Partial<Record<
  'phase' | 'provider' | 'provider_model' | 'provider_region' | 'stage' |
  'audio_kind' | 'api_status' | 'websocket_state' | 'response_count' |
  'usage_complete' | 'platform' | 'trigger' | 'source_kind',
  DetailValue
>> & {
  error_name?: string
  frames?: BrowserExceptionFrame[]
}

interface QueuedEvent {
  event_id: string
  code: BrowserExceptionCode
  page: string
  error_name?: string
  frames?: BrowserExceptionFrame[]
  details: Record<string, DetailValue>
}

const DEDUPE_MS = 60_000
const PAGE_EVENT_WINDOW_MS = 60_000
const PAGE_EVENT_LIMIT = 10
const FLUSH_MS = 5_000
const MAX_QUEUE = 50
const MAX_BATCH = 20
const DETAIL_KEYS = new Set([
  'phase', 'provider', 'provider_model', 'provider_region', 'stage',
  'audio_kind', 'api_status', 'websocket_state', 'response_count',
  'usage_complete', 'platform', 'trigger', 'source_kind',
])

const dedupe = new Map<string, number>()
const pageEvents: number[] = []
let queue: QueuedEvent[] = []
let timer: ReturnType<typeof setTimeout> | null = null
let flushing = false
let globalHandlersInstalled = false

function cleanPage(value: string): string {
  const path = (value || '/').split('?', 1)[0].split('#', 1)[0]
  return path.slice(0, 240) || '/'
}

function newEventId(): string {
  try {
    if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  } catch {
    // Fall through to the RFC 4122-compatible fallback below.
  }
  const bytes = new Uint8Array(16)
  if (typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes)
  } else {
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = Math.floor(Math.random() * 256)
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join('')
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join('-')
}

function sameOriginFrame(value: string): BrowserExceptionFrame | null {
  const match = value.match(/(?:https?:\/\/[^\s)]+|\/[^\s)]+):(\d+):(\d+)/)
  if (!match) return null
  const location = match[0].slice(0, match[0].length - `:${match[1]}:${match[2]}`.length)
  try {
    const parsed = new URL(location, window.location.origin)
    if (parsed.origin !== window.location.origin) return null
    return {
      file: cleanPage(parsed.pathname),
      line: Number(match[1]),
      column: Number(match[2]),
    }
  } catch {
    return null
  }
}

export function exceptionFrames(error: unknown): BrowserExceptionFrame[] {
  if (!(error instanceof Error) || !error.stack) return []
  const frames: BrowserExceptionFrame[] = []
  for (const line of error.stack.split('\n').slice(1)) {
    const frame = sameOriginFrame(line)
    if (frame) frames.push(frame)
    if (frames.length >= 8) break
  }
  return frames
}

function errorName(error: unknown): string | undefined {
  if (error instanceof Error && error.name) return error.name.slice(0, 80)
  return undefined
}

function cleanDetails(details?: BrowserExceptionDetails): Record<string, DetailValue> {
  const clean: Record<string, DetailValue> = {}
  for (const [key, value] of Object.entries(details ?? {})) {
    if (!DETAIL_KEYS.has(key)) continue
    if (typeof value === 'string') clean[key] = value.replace(/[\r\n]+/g, ' ').trim().slice(0, 160)
    else if (typeof value === 'number' || typeof value === 'boolean') clean[key] = value
  }
  return clean
}

function withinPageBudget(code: BrowserExceptionCode, now: number): boolean {
  if (!code.startsWith('browser.page.')) return true
  while (pageEvents.length && now - pageEvents[0] >= PAGE_EVENT_WINDOW_MS) pageEvents.shift()
  if (pageEvents.length >= PAGE_EVENT_LIMIT) return false
  pageEvents.push(now)
  return true
}

function scheduleFlush() {
  if (timer) return
  timer = setTimeout(() => {
    timer = null
    void flushUserExceptionReporter()
  }, FLUSH_MS)
}

/** Report one fixed event. Never call this from a reporter-fetch failure path. */
export function reportBrowserException(
  code: BrowserExceptionCode,
  details?: BrowserExceptionDetails,
): boolean {
  if (typeof window === 'undefined') return false
  try {
    if (!storage.getToken() || navigator.onLine === false) return false
    const now = Date.now()
    const page = cleanPage(window.location.pathname)
    const dedupeKey = `${code}:${page}`
    if (now - (dedupe.get(dedupeKey) ?? 0) < DEDUPE_MS) return false
    if (!withinPageBudget(code, now)) return false

    dedupe.set(dedupeKey, now)
    if (queue.length >= MAX_QUEUE) queue.shift()
    queue.push({
      event_id: newEventId(),
      code,
      page,
      error_name: details?.error_name?.slice(0, 80),
      frames: details?.frames?.slice(0, 8),
      details: cleanDetails(details),
    })
    scheduleFlush()
    return true
  } catch {
    return false
  }
}

/** Send one bounded batch. HTTP/network failure is deliberately swallowed. */
export async function flushUserExceptionReporter(): Promise<void> {
  if (flushing || !queue.length) return
  try {
    const token = storage.getToken()
    if (!token || navigator.onLine === false) {
      queue = []
      return
    }
    flushing = true
    const batch = queue.slice(0, MAX_BATCH)
    queue = queue.slice(batch.length)
    await fetch(`${API_BASE}/user-exceptions/client`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ events: batch }),
      keepalive: true,
    })
  } catch {
    // A failed report must never become a second report.
    if (!flushing) queue = []
  } finally {
    flushing = false
    if (queue.length) scheduleFlush()
  }
}

export function installGlobalExceptionHandlers(): void {
  if (globalHandlersInstalled || typeof window === 'undefined') return
  globalHandlersInstalled = true
  window.addEventListener('error', (event) => {
    let fallbackFrames: BrowserExceptionFrame[] = []
    if (!(event.error instanceof Error) && event.filename) {
      try {
        fallbackFrames = [{ file: cleanPage(new URL(event.filename, window.location.origin).pathname) }]
      } catch {
        fallbackFrames = []
      }
    }
    reportBrowserException('browser.page.unhandled_exception', {
      error_name: event.error instanceof Error ? event.error.name : undefined,
      frames: event.error instanceof Error
        ? exceptionFrames(event.error)
        : fallbackFrames,
    })
  })
  window.addEventListener('unhandledrejection', (event) => {
    reportBrowserException('browser.page.unhandled_rejection', {
      error_name: errorName(event.reason),
      frames: exceptionFrames(event.reason),
    })
  })
  const flushOnExit = () => { void flushUserExceptionReporter() }
  window.addEventListener('pagehide', flushOnExit)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushOnExit()
  })
}

export function resetUserExceptionReporterForTests(): void {
  queue = []
  dedupe.clear()
  pageEvents.length = 0
  flushing = false
  if (timer) clearTimeout(timer)
  timer = null
}

export function queuedUserExceptionCountForTests(): number {
  return queue.length
}

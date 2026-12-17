/** 7-day travel camp API client, cached visibility hook, audio & funnel helpers. */
import { useEffect, useState } from 'react'
import type { SpeakingRecording } from '../hooks/useSpeakingRecorder'
import { ApiError, api } from './api'
import { speak } from './audio'
import { trackFunnel, type FunnelEventName } from './funnel'
import type {
  CampCheckinResponse,
  CampDayResponse,
  CampEnrollmentSummary,
  CampHomeResponse,
  CampLandingResponse,
  CampLevel,
  CampMeResponse,
  CampPhrasebookResponse,
  CampReportResponse,
  CampRoleplayFinishResponse,
  CampRoleplayStartResponse,
  CampRoleplayTurnResponse,
  CampSpeakResult,
} from '../types/api'

const EMPTY_ME: CampMeResponse = { visible: false, camps: [] }
const CACHE_TTL_MS = 60_000
const AD_DISMISS_PREFIX = 'easyspeak_camp_ad_dismissed:'
const AD_VIEWED_PREFIX = 'easyspeak_camp_ad_viewed:'

let cachedMe: CampMeResponse | null = null
let cachedAt = 0
let inflight: Promise<CampMeResponse> | null = null
const listeners = new Set<(val: CampMeResponse) => void>()

function emitMe(val: CampMeResponse) {
  for (const fn of listeners) fn(val)
}

export async function fetchCampMe(force = false): Promise<CampMeResponse> {
  const now = Date.now()
  if (!force && cachedMe && now - cachedAt < CACHE_TTL_MS) {
    return cachedMe
  }
  if (!force && inflight) return inflight
  const run = api
    .get<CampMeResponse>('/camp/me')
    .then((res) => {
      const normalized: CampMeResponse = res && typeof res.visible === 'boolean' ? res : EMPTY_ME
      cachedMe = normalized
      cachedAt = Date.now()
      emitMe(normalized)
      return normalized
    })
    .catch(() => {
      cachedMe = EMPTY_ME
      cachedAt = Date.now()
      emitMe(EMPTY_ME)
      return EMPTY_ME
    })
    .finally(() => {
      if (inflight === run) inflight = null
    })
  inflight = run
  return run
}

export function invalidateCampMe(): void {
  cachedMe = null
  cachedAt = 0
  void fetchCampMe(true)
}

export function resetCampMeCacheForTests(): void {
  cachedMe = null
  cachedAt = 0
  inflight = null
}

export function useCampMe(): { me: CampMeResponse; loading: boolean; refresh: () => void } {
  const [me, setMe] = useState<CampMeResponse>(() => cachedMe ?? EMPTY_ME)
  const [loading, setLoading] = useState<boolean>(() => !cachedMe)

  useEffect(() => {
    let active = true
    const onUpdate = (next: CampMeResponse) => {
      if (active) {
        setMe(next)
        setLoading(false)
      }
    }
    listeners.add(onUpdate)
    void fetchCampMe(false).then((res) => {
      if (active) {
        setMe(res)
        setLoading(false)
      }
    })
    return () => {
      active = false
      listeners.delete(onUpdate)
    }
  }, [])

  return {
    me,
    loading,
    refresh: () => {
      setLoading(true)
      void fetchCampMe(true)
    },
  }
}

export function trackCamp(
  event: FunnelEventName,
  meta: Record<string, boolean | number | string> = {},
): boolean {
  return trackFunnel(event, {
    metadata: { camp: 'travel', ...meta },
  })
}

export function isCampAdDismissed(dateKey: string): boolean {
  try {
    return localStorage.getItem(`${AD_DISMISS_PREFIX}${dateKey}`) === '1'
  } catch {
    return false
  }
}

export function dismissCampAd(dateKey: string): void {
  try {
    localStorage.setItem(`${AD_DISMISS_PREFIX}${dateKey}`, '1')
  } catch {
    /* ignore */
  }
}

export function trackCampAdViewedOnce(dateKey: string): void {
  try {
    const key = `${AD_VIEWED_PREFIX}${dateKey}`
    if (localStorage.getItem(key)) return
    if (trackCamp('camp_ad_viewed', { source: 'home' })) {
      localStorage.setItem(key, '1')
    }
  } catch {
    /* ignore */
  }
}

export function getApiErrorCode(caught: unknown): string | null {
  if (!(caught instanceof ApiError)) return null
  if (caught.detail && typeof caught.detail === 'object') {
    const code = (caught.detail as { code?: unknown }).code
    if (typeof code === 'string') return code
  }
  return null
}

export function getApiErrorMessage(caught: unknown, fallback = '请求失败，请重试'): string {
  if (caught instanceof ApiError && caught.message) return caught.message
  if (caught instanceof Error && caught.message) return caught.message
  return fallback
}

export function speakCampText(text: string, slow = false): void {
  const el = speak(text)
  try {
    if (el && 'playbackRate' in el) {
      el.playbackRate = slow ? 0.7 : 1
    }
  } catch {
    /* iOS AudioContext proxy ignores playbackRate assignment safely */
  }
}

export function appendRecordingToForm(form: FormData, recording: SpeakingRecording): void {
  const extension = recording.mimeType.includes('mp4')
    ? 'm4a'
    : recording.mimeType.includes('ogg')
      ? 'ogg'
      : recording.mimeType.includes('mpeg')
        ? 'mp3'
        : 'webm'
  form.append('audio', recording.blob, `speech.${extension}`)
}

export function createClientAttemptId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `${Date.now().toString(16)}-${Math.random().toString(16).slice(2, 10)}`
}

export const campApi = {
  getLanding: () => api.get<CampLandingResponse>('/camp/travel'),
  enroll: (channel: 'free' | 'redeem', code?: string) =>
    api.post<{ enrollment: CampEnrollmentSummary }>('/camp/travel/enroll', {
      channel,
      ...(code ? { code } : {}),
    }),
  saveOnboarding: (payload: {
    destination: string
    depart_window: string
    level: CampLevel
  }) => api.post<{ enrollment: CampEnrollmentSummary }>('/camp/travel/onboarding', payload),
  getHome: () => api.get<CampHomeResponse>('/camp/travel/home'),
  getDay: (day: number) => api.get<CampDayResponse>(`/camp/travel/days/${day}`),
  submitStep: (
    day: number,
    step: string,
    payload?: {
      items?: Array<{ item_id: string; correct?: boolean; self_grade?: 'forgot' | 'fuzzy' | 'known'; replays?: number }>
      viewed?: string[]
      duration_sec?: number
    },
  ) => api.post<{ day: number; step: string; steps_done: string[] }>(`/camp/travel/days/${day}/steps/${step}`, payload ?? {}),
  submitSpeak: (params: {
    day: number
    step: 'speak' | 'baseline_speak' | 'checkin'
    itemId: string
    clientAttemptId: string
    hintLevel?: number
    skipped?: boolean
    text?: string
    recording?: SpeakingRecording
  }) => {
    const form = new FormData()
    form.append('day', String(params.day))
    form.append('step', params.step)
    form.append('item_id', params.itemId)
    form.append('client_attempt_id', params.clientAttemptId)
    form.append('hint_level', String(params.hintLevel ?? 0))
    form.append('skipped', params.skipped ? 'true' : 'false')
    if (params.text !== undefined) form.append('text', params.text)
    if (params.recording) {
      form.append('duration_ms', String(params.recording.durationMs))
      appendRecordingToForm(form, params.recording)
    }
    return api.postForm<CampSpeakResult>('/camp/travel/speak', form)
  },
  roleplayStart: (day: number) => api.post<CampRoleplayStartResponse>('/camp/travel/roleplay/start', { day }),
  roleplayTurn: (sid: string, params: { text?: string; recording?: SpeakingRecording }) => {
    const form = new FormData()
    if (params.text !== undefined) form.append('text', params.text)
    if (params.recording) appendRecordingToForm(form, params.recording)
    return api.postForm<CampRoleplayTurnResponse>(`/camp/travel/roleplay/${sid}/turn`, form)
  },
  roleplayFinish: (sid: string) => api.post<CampRoleplayFinishResponse>(`/camp/travel/roleplay/${sid}/finish`, {}),
  checkinDay: (day: number) => api.post<CampCheckinResponse>(`/camp/travel/days/${day}/checkin`, {}),
  getReport: () => api.get<CampReportResponse>('/camp/travel/report'),
  getPhrasebook: () => api.get<CampPhrasebookResponse>('/camp/travel/phrasebook'),
  applyMakeup: () => api.post<{ enrollment: CampEnrollmentSummary; expires_on: string; days_left: number }>('/camp/travel/makeup', {}),
}

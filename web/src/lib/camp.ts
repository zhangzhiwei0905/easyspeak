/** 7-day travel camp API client, cached visibility hook, audio & funnel helpers. */
import { useEffect, useState } from 'react'
import type { SpeakingRecording } from '../hooks/useSpeakingRecorder'
import { ApiError, api } from './api'
import { prefetchTts, prepareTtsPlayback, speak, stopAudio, type TtsTier } from './audio'
import { formatDateTime, formatReleaseTime } from './format'
import { trackFunnel, type FunnelEventName } from './funnel'
import type {
  CampCheckinResponse,
  CampDayResponse,
  CampEnrollmentSummary,
  CampFreeWindowState,
  CampHomeResponse,
  CampLandingResponse,
  CampMeResponse,
  CampPhrasebookResponse,
  CampReportResponse,
  CampRoleplayFinishResponse,
  CampRoleplayStartResponse,
  CampRoleplayTurnResponse,
  CampSpeakResult,
  CampUserBrief,
} from '../types/api'

const EMPTY_ME: CampMeResponse = { visible: false, camps: [] }
const CACHE_TTL_MS = 60_000
const AD_DISMISS_PREFIX = 'easyspeak_camp_ad_dismissed:'
const AD_VIEWED_PREFIX = 'easyspeak_camp_ad_viewed:'
const PROMO_DISMISS_PREFIX = 'easyspeak_camp_promo_dismissed:'
const PROMO_VIEWED_PREFIX = 'easyspeak_camp_promo_viewed:'

export type CampPromoVariant = 'invite' | 'onboarding'

let cachedMe: CampMeResponse | null = null
let cachedAt = 0
let inflight: Promise<CampMeResponse> | null = null
let promoHandledInSession = false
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
  promoHandledInSession = false
}

export function pickPrimaryCamp(camps: CampUserBrief[]): CampUserBrief | undefined {
  return (
    camps.find((c) => c.enrollment && (c.enrollment.status === 'active' || c.enrollment.status === 'onboarding')) ??
    camps.find((c) => !c.enrollment && !c.preview_only && c.can_enroll !== false && isCampFreeEnrollAvailable(c)) ??
    camps.find((c) => !c.enrollment && !c.preview_only && c.can_enroll !== false) ??
    camps.find((c) => c.enrollment && c.enrollment.status !== 'finished')
  )
}

export function pickPromoCamp(
  camps: CampUserBrief[],
): { camp: CampUserBrief; variant: CampPromoVariant } | null {
  const openUnenrolled = camps.find(
    (c) => !c.enrollment && !c.preview_only && c.can_enroll !== false && isCampFreeEnrollAvailable(c),
  )
  if (openUnenrolled) {
    return { camp: openUnenrolled, variant: 'invite' }
  }
  const onboarding = camps.find((c) => c.enrollment?.status === 'onboarding')
  if (onboarding) {
    return { camp: onboarding, variant: 'onboarding' }
  }
  return null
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

export function trackCampAdViewedOnce(dateKey: string, slug = 'travel'): void {
  try {
    const key = slug === 'travel' ? `${AD_VIEWED_PREFIX}${dateKey}` : `${AD_VIEWED_PREFIX}${slug}:${dateKey}`
    if (localStorage.getItem(key)) return
    if (trackCamp('camp_ad_viewed', { camp: slug, source: 'home' })) {
      localStorage.setItem(key, '1')
    }
  } catch {
    /* ignore */
  }
}

export function isCampPromoDismissed(
  dateKey: string,
  slug: string,
  variant: CampPromoVariant,
): boolean {
  if (promoHandledInSession) return true
  try {
    return localStorage.getItem(`${PROMO_DISMISS_PREFIX}${slug}:${variant}:${dateKey}`) === '1'
  } catch {
    return false
  }
}

export function dismissCampPromo(
  dateKey: string,
  slug: string,
  variant: CampPromoVariant,
): void {
  promoHandledInSession = true
  try {
    localStorage.setItem(`${PROMO_DISMISS_PREFIX}${slug}:${variant}:${dateKey}`, '1')
  } catch {
    /* ignore */
  }
}

export function trackCampPromoViewedOnce(
  dateKey: string,
  slug: string,
  variant: CampPromoVariant,
): void {
  try {
    const key = `${PROMO_VIEWED_PREFIX}${slug}:${variant}:${dateKey}`
    if (localStorage.getItem(key)) return
    if (trackCamp('camp_ad_viewed', { camp: slug, source: 'popup', variant })) {
      localStorage.setItem(key, '1')
    }
  } catch {
    /* ignore */
  }
}

export function formatCampYuan(cents: number): string {
  const n = cents / 100
  return Number.isInteger(n) ? String(n) : Number(n.toFixed(2)).toString()
}

export type CampWindowFields = {
  price_cents?: number
  free_open_start_at?: string | null
  free_open_end_at?: string | null
  free_window_state?: CampFreeWindowState
  free_enroll_available?: boolean
}

export function normalizeUtcIso(value?: string | null): string | null {
  if (!value) return null
  const text = value.trim()
  if (!text) return null
  return /(?:Z|[+-]\d{2}:\d{2})$/i.test(text) ? text : `${text.replace(' ', 'T')}Z`
}

export function getCampFreeWindowState(camp: CampWindowFields): CampFreeWindowState {
  if (camp.free_window_state) return camp.free_window_state
  if (camp.free_enroll_available === true) return 'always_free'
  if (camp.free_enroll_available === false) return 'redeem_only'
  return camp.price_cents === 0 ? 'always_free' : 'redeem_only'
}

export function isCampFreeEnrollAvailable(camp: CampWindowFields): boolean {
  if (typeof camp.free_enroll_available === 'boolean') return camp.free_enroll_available
  const state = getCampFreeWindowState(camp)
  return state === 'open' || state === 'always_free'
}

export function formatCampScheduleTime(value?: string | null): string | null {
  const normalized = normalizeUtcIso(value)
  if (!normalized) return null
  const instant = new Date(normalized)
  if (!Number.isFinite(instant.getTime())) return null
  return formatReleaseTime(normalized)
}

export function formatCampFreeRemaining(endIso?: string | null, nowMs = Date.now()): string | null {
  const normalized = normalizeUtcIso(endIso)
  if (!normalized) return null
  const endMs = new Date(normalized).getTime()
  if (!Number.isFinite(endMs) || endMs <= nowMs) return null
  const totalMinutes = Math.floor((endMs - nowMs) / 60_000)
  const days = Math.floor(totalMinutes / (60 * 24))
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60)
  if (days > 0 && hours > 0) return `剩 ${days} 天 ${hours} 小时`
  if (days > 0) return `剩 ${days} 天`
  if (hours > 0) return `剩 ${hours} 小时`
  return '剩不到 1 小时'
}

export function toShanghaiDatetimeLocal(iso?: string | null): string {
  const normalized = normalizeUtcIso(iso)
  if (!normalized) return ''
  const formatted = formatDateTime(normalized)
  if (!formatted || formatted === '-') return ''
  return `${formatted.slice(0, 10)}T${formatted.slice(11, 16)}`
}

export function fromShanghaiDatetimeLocal(localValue: string): string | null {
  const trimmed = localValue.trim()
  if (!trimmed) return null
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::(\d{2}))?$/.exec(trimmed)
  if (!match) return null
  const sec = match[3] || '00'
  const instant = new Date(`${match[1]}T${match[2]}:${sec}+08:00`)
  if (!Number.isFinite(instant.getTime())) return null
  return instant.toISOString().replace(/\.\d{3}Z$/, 'Z')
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

export function prepareCampAudio(): void {
  prepareTtsPlayback()
}

export function speakCampText(
  text: string,
  slow = false,
  opts?: { silentAutoplay?: boolean; onBlocked?: () => void; tier?: TtsTier },
): void {
  speak(text, 2, undefined, undefined, slow ? 0.72 : 1, opts)
}

export function stopCampAudio(): void {
  stopAudio()
}

export function prefetchCampText(text: string, tier?: TtsTier): void {
  prefetchTts(text, 2, undefined, tier)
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
  getLanding: (slug = 'travel') => api.get<CampLandingResponse>(`/camp/${slug}`),
  enroll: (channel: 'free' | 'redeem', code?: string, slug = 'travel') =>
    api.post<{ enrollment: CampEnrollmentSummary }>(`/camp/${slug}/enroll`, {
      channel,
      ...(code ? { code } : {}),
    }),
  saveOnboarding: (
    payload: {
      destination: string
      depart_window: string
    },
    slug = 'travel',
  ) => api.post<{ enrollment: CampEnrollmentSummary }>(`/camp/${slug}/onboarding`, payload),
  getHome: (slug = 'travel') => api.get<CampHomeResponse>(`/camp/${slug}/home`),
  getDay: (day: number, slug = 'travel') => api.get<CampDayResponse>(`/camp/${slug}/days/${day}`),
  submitStep: (
    day: number,
    step: string,
    payload?: {
      items?: Array<{ item_id: string; correct?: boolean; self_grade?: 'forgot' | 'fuzzy' | 'known'; replays?: number }>
      viewed?: string[]
      duration_sec?: number
    },
    slug = 'travel',
  ) => api.post<{ day: number; step: string; steps_done: string[] }>(`/camp/${slug}/days/${day}/steps/${step}`, payload ?? {}),
  submitSpeak: (params: {
    slug?: string
    day: number
    step: 'speak' | 'baseline_speak' | 'checkin'
    itemId: string
    clientAttemptId: string
    hintLevel?: number
    skipped?: boolean
    text?: string
    recording?: SpeakingRecording
  }) => {
    const campSlug = params.slug || 'travel'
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
    return api.postForm<CampSpeakResult>(`/camp/${campSlug}/speak`, form)
  },
  roleplayStart: (day: number, slug = 'travel') =>
    api.post<CampRoleplayStartResponse>(`/camp/${slug}/roleplay/start`, { day }),
  roleplayTurn: (sid: string, params: { text?: string; recording?: SpeakingRecording }, slug = 'travel') => {
    const form = new FormData()
    if (params.text !== undefined) form.append('text', params.text)
    if (params.recording) appendRecordingToForm(form, params.recording)
    return api.postForm<CampRoleplayTurnResponse>(`/camp/${slug}/roleplay/${sid}/turn`, form)
  },
  roleplayFinish: (sid: string, slug = 'travel') =>
    api.post<CampRoleplayFinishResponse>(`/camp/${slug}/roleplay/${sid}/finish`, {}),
  checkinDay: (day: number, slug = 'travel') => api.post<CampCheckinResponse>(`/camp/${slug}/days/${day}/checkin`, {}),
  getReport: (slug = 'travel') => api.get<CampReportResponse>(`/camp/${slug}/report`),
  getPhrasebook: (slug = 'travel') => api.get<CampPhrasebookResponse>(`/camp/${slug}/phrasebook`),
  applyMakeup: (slug = 'travel') =>
    api.post<{ enrollment: CampEnrollmentSummary; expires_on: string; days_left: number }>(`/camp/${slug}/makeup`, {}),
}

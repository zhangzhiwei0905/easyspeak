import { Capacitor } from '@capacitor/core'
import { LocalNotifications, type LocalNotificationSchema } from '@capacitor/local-notifications'
import { api } from './api'
import { openNativeNotificationSettings } from './nativeAudio'
import { minutesText } from './quota'
import { toast } from './toast'
import type {
  NotificationKind,
  ReminderDayPreview,
  ReminderPlanResponse,
  ReminderSettings,
  ReminderSettingsUpdate,
} from '../types/api'

const CHANNEL_ID = 'easyspeak_daily_checkin'
const PLAN_CACHE_KEY = 'easyspeak_reminder_plan_cache'
const PREPROMPT_DISMISSED_KEY = 'easyspeak_reminder_preprompt_dismissed'
const NUDGE_DISMISSED_DATE_KEY = 'easyspeak_nudge_dismissed_date'
const GUIDE_COMPLETED_KEY = 'easyspeak_notif_guide_completed_v2'

export const FIXED_MORNING_TIME = '09:00'
export const DEFAULT_CHECKIN_REMINDER_TIME = '20:30'

const MORNING_IDS = [1001, 1002, 1003, 1004, 1005, 1006, 1007]
const EVENING_IDS = [2001, 2002, 2003, 2004, 2005, 2006, 2007]
const LEGACY_COMEBACK_ID = 3001
const TEST_ID = 9001
const ALL_MANAGED_IDS = [...MORNING_IDS, ...EVENING_IDS, LEGACY_COMEBACK_ID]

export const CHECKIN_TIME_PRESETS = [
  { value: '12:30', label: '12:30' },
  { value: '18:30', label: '18:30' },
  { value: '20:30', label: '20:30 推荐' },
  { value: '21:30', label: '21:30' },
  { value: '22:00', label: '22:00' },
]

export const REMINDER_TIME_PRESETS = CHECKIN_TIME_PRESETS

export const DEFAULT_REMINDER_SETTINGS: ReminderSettings = {
  reminder_enabled: false,
  morning_reminder_enabled: true,
  reminder_time: FIXED_MORNING_TIME,
  evening_nudge_enabled: true,
  evening_nudge_time: DEFAULT_CHECKIN_REMINDER_TIME,
  ai_practice_reminder_enabled: true,
  guide_completed: false,
}

export type NotificationPermissionState = 'granted' | 'denied' | 'prompt' | 'unsupported'

interface SyncedScheduleRecord {
  slot_id: number
  kind: NotificationKind
  title: string
  body: string
  scheduled_at: string
}

interface DeliveredNotificationRecord {
  slot_id?: number
  kind: string
  title: string
  body: string
  sent_at?: string
}

const MORNING_FALLBACK_LINES = [
  '新的一天从开口说英语开始！今日实用主题已就绪，快来轻松聊两句吧～',
  '早安呀，今日生活口语新场景已经解锁，花几分钟把顺口表达装进口袋吧～',
  '今天的新主题已准时上线，带上咖啡挑几句顺口的表达练起来！',
  '早上好！今日英语新场景轻松又实用，碎片时间就能开启今天的练习～',
  '早安！新一天的好心情和地道英语都在路上了，快来打个卡吧～',
  '今日日常口语新主题已开启，只需 3 分钟就能轻松保持开口语感～',
  '早安～今天的新内容已经备好，一起来学几句马上能用得上的地道表达吧！',
]

const planListeners = new Set<() => void>()
const guideListeners = new Set<() => void>()

let cachedPlan: ReminderPlanResponse | null = readCachedPlan()
let guideModalOpen = false
let lastSyncAt = 0
let channelEnsured = false
let syncInflight: Promise<ReminderPlanResponse | null> | null = null

export function normalizeReminderSettings(raw?: Partial<ReminderSettings> | null): ReminderSettings {
  return {
    reminder_enabled: Boolean(raw?.reminder_enabled),
    morning_reminder_enabled: raw?.morning_reminder_enabled ?? true,
    reminder_time: FIXED_MORNING_TIME,
    evening_nudge_enabled: raw?.evening_nudge_enabled ?? true,
    evening_nudge_time: raw?.evening_nudge_time || DEFAULT_CHECKIN_REMINDER_TIME,
    ai_practice_reminder_enabled: raw?.ai_practice_reminder_enabled ?? true,
    guide_completed: Boolean(raw?.guide_completed || raw?.reminder_enabled),
  }
}

export function subscribeReminderPlan(listener: () => void): () => void {
  planListeners.add(listener)
  return () => {
    planListeners.delete(listener)
  }
}

function notifyPlanListeners() {
  planListeners.forEach((listener) => listener())
}

export function subscribeNotificationGuide(listener: () => void): () => void {
  guideListeners.add(listener)
  return () => {
    guideListeners.delete(listener)
  }
}

function notifyGuideListeners() {
  guideListeners.forEach((listener) => listener())
}

export function isNotificationGuideOpen(): boolean {
  return guideModalOpen
}

export function openNotificationGuide(): void {
  if (guideModalOpen) return
  guideModalOpen = true
  notifyGuideListeners()
}

export function closeNotificationGuide(): void {
  if (!guideModalOpen) return
  guideModalOpen = false
  notifyGuideListeners()
}

export function isNotificationGuideCompleted(plan?: ReminderPlanResponse | null): boolean {
  const target = plan ?? cachedPlan
  if (target?.settings?.reminder_enabled || target?.settings?.guide_completed) {
    return true
  }
  try {
    return localStorage.getItem(GUIDE_COMPLETED_KEY) === '1'
  } catch {
    return false
  }
}

export function markLocalNotificationGuideCompleted(): void {
  try {
    localStorage.setItem(GUIDE_COMPLETED_KEY, '1')
  } catch {
    /* ignore */
  }
}

function readCachedPlan(): ReminderPlanResponse | null {
  try {
    const raw = localStorage.getItem(PLAN_CACHE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as ReminderPlanResponse
    if (!parsed || typeof parsed !== 'object' || !parsed.settings) return null
    return {
      ...parsed,
      settings: normalizeReminderSettings(parsed.settings),
    }
  } catch {
    return null
  }
}

function writeCachedPlan(plan: ReminderPlanResponse) {
  const normalized: ReminderPlanResponse = {
    ...plan,
    settings: normalizeReminderSettings(plan.settings),
  }
  cachedPlan = normalized
  if (normalized.settings.guide_completed || normalized.settings.reminder_enabled) {
    markLocalNotificationGuideCompleted()
  }
  try {
    localStorage.setItem(PLAN_CACHE_KEY, JSON.stringify(normalized))
  } catch {
    /* ignore storage quota */
  }
  notifyPlanListeners()
}

export function getCachedReminderPlan(): ReminderPlanResponse | null {
  return cachedPlan
}

export function isNativeReminderSupported(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('LocalNotifications')
}

export function isLegacyNativeShell(): boolean {
  return Capacitor.isNativePlatform() && !Capacitor.isPluginAvailable('LocalNotifications')
}

export function isWebNotificationSupported(): boolean {
  return !Capacitor.isNativePlatform() && typeof window !== 'undefined' && 'Notification' in window
}

export function isPrePromptDismissed(): boolean {
  try {
    return localStorage.getItem(PREPROMPT_DISMISSED_KEY) === '1'
  } catch {
    return false
  }
}

export function dismissPrePrompt() {
  try {
    localStorage.setItem(PREPROMPT_DISMISSED_KEY, '1')
  } catch {
    /* ignore */
  }
  notifyPlanListeners()
}

export function isTodayNudgeDismissed(today: string): boolean {
  try {
    return localStorage.getItem(NUDGE_DISMISSED_DATE_KEY) === today
  } catch {
    return false
  }
}

export function dismissTodayNudge(today: string) {
  try {
    localStorage.setItem(NUDGE_DISMISSED_DATE_KEY, today)
  } catch {
    /* ignore */
  }
  notifyPlanListeners()
}

export async function getNotificationPermissionState(): Promise<NotificationPermissionState> {
  if (isNativeReminderSupported()) {
    try {
      const res = await LocalNotifications.checkPermissions()
      if (res.display === 'granted') return 'granted'
      if (res.display === 'denied') return 'denied'
      return 'prompt'
    } catch {
      return 'unsupported'
    }
  }
  if (isWebNotificationSupported()) {
    const perm = window.Notification.permission
    if (perm === 'granted') return 'granted'
    if (perm === 'denied') return 'denied'
    return 'prompt'
  }
  return 'unsupported'
}

export async function requestNotificationPermission(): Promise<NotificationPermissionState> {
  if (isNativeReminderSupported()) {
    try {
      const res = await LocalNotifications.requestPermissions()
      if (res.display === 'granted') return 'granted'
      if (res.display === 'denied') return 'denied'
      return 'prompt'
    } catch {
      return 'unsupported'
    }
  }
  if (isWebNotificationSupported()) {
    try {
      const res = await window.Notification.requestPermission()
      if (res === 'granted') return 'granted'
      if (res === 'denied') return 'denied'
      return 'prompt'
    } catch {
      return 'unsupported'
    }
  }
  return 'unsupported'
}

export async function openSystemNotificationSettings(): Promise<void> {
  const opened = await openNativeNotificationSettings()
  if (!opened) {
    toast('请在系统设置中找到 EasySpeak，开启通知权限')
  }
}

async function ensureReminderChannel() {
  if (channelEnsured || !isNativeReminderSupported() || Capacitor.getPlatform() !== 'android') return
  channelEnsured = true
  try {
    await LocalNotifications.createChannel({
      id: CHANNEL_ID,
      name: '每日学习与打卡提醒',
      description: '每天 09:00 主题推送、个人打卡提醒与 AI 场景实战提醒',
      importance: 4,
      visibility: 1,
      vibration: true,
    })
  } catch {
    channelEnsured = false
  }
}

function parseDateTimeInLocal(dateStr: string, hhmm: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number)
  const [hh, mm] = hhmm.split(':').map(Number)
  return new Date(y, (m || 1) - 1, d || 1, hh || 9, mm || 0, 0, 0)
}

function dateFallbackIndex(dateStr: string): number {
  const [y, m, d] = dateStr.split('-').map(Number)
  const seed = (y || 2026) * 372 + (m || 1) * 31 + (d || 1)
  return Math.abs(seed) % MORNING_FALLBACK_LINES.length
}

/** Fixed 09:00 daily theme push: identical copy for every learner on the same date. */
export function buildMorningCopy(day: ReminderDayPreview): { title: string; body: string } {
  if (day.theme_zh) {
    const rawIntro = (day.introduction ?? '').trim()
    if (rawIntro) {
      const compact = rawIntro.length > 52
        ? `${rawIntro.slice(0, 51).replace(/[，、；：,.;:\s]+$/, '')}…`
        : rawIntro
      const ended = /[。！？!?~～…]$/.test(compact) ? compact : `${compact}。`
      return {
        title: `今日新主题：${day.theme_zh}`,
        body: `${ended}快来轻松开口练一练吧～`,
      }
    }
    return {
      title: `今日新主题：${day.theme_zh}`,
      body: day.category_zh
        ? `今天带你走进${day.category_zh}的「${day.theme_zh}」场景，一起来解锁地道又顺口的日常表达吧～`
        : `今天一起来聊聊「${day.theme_zh}」，顺口又实用的地道表达已经准备好啦，快来打卡吧～`,
    }
  }
  return {
    title: '早安！EasySpeak 今日新主题已解锁',
    body: MORNING_FALLBACK_LINES[dateFallbackIndex(day.date)],
  }
}

/** Used by Home's in-app streak nudge bar when today is not yet checked in. */
export function buildEveningCopy(
  streakDay: number,
  rewardSeconds: number,
  nextRewardSeconds: number,
): { title: string; body: string } {
  const rewardMinutes = minutesText(rewardSeconds || 300)
  const nextMinutes = minutesText(nextRewardSeconds || 360)
  if (streakDay <= 1) {
    return {
      title: '今天还没开口说英语？',
      body: `花 3 分钟完成今日主题，完成打卡可领 +${rewardMinutes} 分钟对话时长。`,
    }
  }
  if (streakDay === 2) {
    return {
      title: '连续打卡的小火苗别灭啦',
      body: `只需 3 分钟就能稳住学习节奏，顺手领走 +${rewardMinutes} 分钟对话时长。`,
    }
  }
  if (streakDay <= 6) {
    return {
      title: `本周第 ${streakDay} 天打卡奖励等你领`,
      body: `今晚完成打卡领 +${rewardMinutes} 分钟，下次奖励升级到 +${nextMinutes} 分钟。`,
    }
  }
  return {
    title: '本周满勤大奖等你解锁',
    body: `今天还差最后 3 分钟就能领走 +${rewardMinutes} 分钟对话时长，现在开始正好。`,
  }
}

/**
 * Priority-based copy for the user's personal reminder time (`evening_nudge_time`):
 * 1. Checked in today -> AI Scenario Practice invitation (if `ai_practice_reminder_enabled` & not yet practiced AI today)
 * 2. Missed multiple days / offline -> gentle comeback nudge scaled by actual missed days
 * 3. Active continuous check-in streak -> streak protection nudge with true cross-week streak count
 * 4. Standard unchecked day -> friendly daily check-in reminder
 */
export function buildPersonalReminderForDay(
  day: ReminderDayPreview,
  offset: number,
  plan: ReminderPlanResponse,
): { kind: NotificationKind; title: string; body: string; route: string } | null {
  const settings = normalizeReminderSettings(plan.settings)
  const themeTag = day.theme_zh ? `「${day.theme_zh}」` : ''

  if (offset === 0) {
    if (plan.checked_in_today) {
      if (!settings.ai_practice_reminder_enabled || plan.practiced_ai_today) {
        return null
      }
      return {
        kind: 'ai_practice',
        route: '/conversation',
        title: '今日打卡已完成，来场 AI 场景实战？',
        body: day.theme_zh
          ? `趁热用刚学的「${day.theme_zh}」地道表达和 AI 开口聊 2 分钟，把输入真正变成口语。`
          : '刚学完的表达趁热开口说一遍印象最深，去场景实战轻松聊一局吧。',
      }
    }

    if (!settings.evening_nudge_enabled) {
      return null
    }

    const consecutive = plan.consecutive_checkin_days
      ?? (plan.streak_day > 1 ? plan.streak_day - 1 : 0)
    const daysSince = plan.days_since_last_checkin ?? null

    if (daysSince !== null && daysSince >= 2) {
      if (daysSince === 2) {
        return {
          kind: 'streak_broken',
          route: '/',
          title: '昨天错过了打卡，今天重新找回节奏吧',
          body: `今天的新主题${themeTag}只要 3 分钟，随时回来开启新一轮连胜。`,
        }
      }
      const missedDays = daysSince - 1
      return {
        kind: 'inactive_nudge',
        route: '/',
        title: missedDays >= 6
          ? '好久没开口练英语啦，今天花 3 分钟热热身吧'
          : `已经 ${missedDays} 天没来打卡啦，随时欢迎回来`,
        body: `不用有压力，花 3 分钟学完今日${themeTag || '实用表达'}，轻松找回开口语感。`,
      }
    }

    if (consecutive >= 1) {
      if (consecutive === 1) {
        return {
          kind: 'streak_guard',
          route: '/',
          title: '昨天开了个好头，今天续上第 2 天吧',
          body: `花 3 分钟完成${themeTag || '今日学习'}，点亮连续 2 天打卡记录。`,
        }
      }
      return {
        kind: 'streak_guard',
        route: '/',
        title: `已连续打卡 ${consecutive} 天，今晚别断签哦`,
        body: `只需 3 分钟学完${themeTag || '今日新内容'}，就能达成连续 ${consecutive + 1} 天记录！`,
      }
    }

    return {
      kind: 'daily_checkin',
      route: '/',
      title: '到你设定的英语打卡时间啦',
      body: `花 3 分钟体验${day.theme_zh ? `今日主题「${day.theme_zh}」` : '今日新鲜口语主题'}，顺手领走对话时长奖励。`,
    }
  }

  // Future days (offset >= 1): only fire if the user has not reopened the app between today and day+offset.
  if (!settings.evening_nudge_enabled) {
    return null
  }

  if (plan.checked_in_today) {
    const streakAtToday = Math.max(1, plan.consecutive_checkin_days || plan.streak_day || 1)
    if (offset === 1) {
      if (streakAtToday === 1) {
        return {
          kind: 'streak_guard',
          route: '/',
          title: '昨天开了个好头，今天续上第 2 天吧',
          body: `花 3 分钟完成${themeTag || '今日学习'}，点亮连续 2 天打卡记录。`,
        }
      }
      return {
        kind: 'streak_guard',
        route: '/',
        title: `已连续打卡 ${streakAtToday} 天，今晚别断签哦`,
        body: `只需 3 分钟学完${themeTag || '今日新内容'}，就能达成连续 ${streakAtToday + 1} 天记录！`,
      }
    }
    if (offset === 2) {
      return {
        kind: 'streak_broken',
        route: '/',
        title: '昨天错过了打卡，今天重新找回节奏吧',
        body: `今天的新主题${themeTag}只要 3 分钟，随时回来开启新一轮连胜。`,
      }
    }
    const missedDays = offset - 1
    return {
      kind: 'inactive_nudge',
      route: '/',
      title: missedDays >= 5
        ? '好久没开口练英语啦，今天花 3 分钟热热身吧'
        : `已经 ${missedDays} 天没来打卡啦，随时欢迎回来`,
      body: `不用有压力，花 3 分钟学完今日${themeTag || '实用表达'}，轻松找回开口语感。`,
    }
  }

  const baseDaysSince = plan.days_since_last_checkin
  if (baseDaysSince !== null && baseDaysSince !== undefined) {
    const effectiveDaysSince = baseDaysSince + offset
    if (effectiveDaysSince === 2) {
      return {
        kind: 'streak_broken',
        route: '/',
        title: '昨天错过了打卡，今天重新找回节奏吧',
        body: `今天的新主题${themeTag}只要 3 分钟，随时回来开启新一轮连胜。`,
      }
    }
    const missedDays = effectiveDaysSince - 1
    return {
      kind: 'inactive_nudge',
      route: '/',
      title: missedDays >= 6
        ? '好久没开口练英语啦，今天花 3 分钟热热身吧'
        : `已经 ${missedDays} 天没来打卡啦，随时欢迎回来`,
      body: `不用有压力，花 3 分钟学完今日${themeTag || '实用表达'}，轻松找回开口语感。`,
    }
  }

  if (offset === 1) {
    return {
      kind: 'daily_checkin',
      route: '/',
      title: '还没开启第一次英语打卡？',
      body: `花 3 分钟试试${day.theme_zh ? `今日主题「${day.theme_zh}」` : '今天准备的生活口语主题'}，轻松迈出第一步。`,
    }
  }
  return {
    kind: 'inactive_nudge',
    route: '/',
    title: `已经 ${offset} 天没来练口语啦，随时欢迎开始`,
    body: `花 3 分钟完成${themeTag || '第一次打卡'}，开启你的英语口语习惯。`,
  }
}

function inferKindFromNotification(id?: number, extra?: Record<string, unknown>): string {
  if (typeof extra?.kind === 'string' && extra.kind.trim()) {
    return extra.kind.trim()
  }
  if (typeof id === 'number') {
    if (MORNING_IDS.includes(id)) return 'morning_theme'
    if (EVENING_IDS.includes(id)) return 'daily_checkin'
    if (id === LEGACY_COMEBACK_ID) return 'inactive_nudge'
  }
  return 'daily_checkin'
}

function asValidIsoTimestamp(value: unknown): string | undefined {
  if (value instanceof Date && Number.isFinite(value.getTime())) {
    return value.toISOString()
  }
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (!trimmed) return undefined
  const ms = Date.parse(trimmed)
  return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined
}

function extractScheduledAt(notification: unknown): string | undefined {
  if (!notification || typeof notification !== 'object') return undefined
  const obj = notification as Record<string, unknown>
  const extra = obj.extra && typeof obj.extra === 'object' ? (obj.extra as Record<string, unknown>) : undefined
  const data = obj.data && typeof obj.data === 'object' ? (obj.data as Record<string, unknown>) : undefined
  const schedule = obj.schedule && typeof obj.schedule === 'object' ? (obj.schedule as Record<string, unknown>) : undefined
  return (
    asValidIsoTimestamp(extra?.scheduled_at)
    ?? asValidIsoTimestamp(data?.scheduled_at)
    ?? asValidIsoTimestamp(schedule?.at)
  )
}

async function readDeliveredManagedNotifications(): Promise<{
  slotIds: number[]
  items: DeliveredNotificationRecord[]
}> {
  if (!isNativeReminderSupported()) return { slotIds: [], items: [] }
  try {
    const delivered = await LocalNotifications.getDeliveredNotifications()
    const slotIds = new Set<number>()
    const items: DeliveredNotificationRecord[] = []
    for (const item of delivered?.notifications ?? []) {
      const id = Number(item.id)
      if (id === TEST_ID) continue
      if (Number.isFinite(id) && ALL_MANAGED_IDS.includes(id)) {
        slotIds.add(id)
      }
      const title = typeof item.title === 'string' ? item.title.trim() : ''
      const body = typeof item.body === 'string' ? item.body.trim() : ''
      if (!title) continue
      const extra = (item.extra && typeof item.extra === 'object'
        ? item.extra
        : undefined) as Record<string, unknown> | undefined
      const sentAt = extractScheduledAt(item)
      items.push({
        ...(Number.isFinite(id) ? { slot_id: id } : {}),
        kind: inferKindFromNotification(Number.isFinite(id) ? id : undefined, extra),
        title,
        body: body || title,
        ...(sentAt ? { sent_at: sentAt } : {}),
      })
    }
    return { slotIds: Array.from(slotIds), items }
  } catch {
    return { slotIds: [], items: [] }
  }
}

async function syncScheduleWithServer(
  permissionState: NotificationPermissionState,
  scheduled: SyncedScheduleRecord[],
  deliveredSlotIds: number[],
  deliveredItems: DeliveredNotificationRecord[] = [],
  preserveSchedule = false,
): Promise<void> {
  const platform = Capacitor.isNativePlatform()
    ? (Capacitor.getPlatform() === 'ios' ? 'ios' : 'android')
    : 'web'
  try {
    await api.post('/checkin/reminder-sync', {
      permission_state: permissionState,
      platform,
      scheduled,
      delivered_slot_ids: deliveredSlotIds,
      delivered_items: deliveredItems,
      preserve_schedule: preserveSchedule,
    })
  } catch {
    /* Non-blocking telemetry sync */
  }
}

export async function reportDeliveredNotification(
  notification: {
    id?: number
    title?: string
    body?: string
    extra?: Record<string, unknown>
    data?: Record<string, unknown>
    schedule?: { at?: string | Date }
  } | null | undefined,
): Promise<void> {
  if (!isNativeReminderSupported() || !notification) return
  const id = Number(notification.id)
  if (id === TEST_ID) return
  const title = typeof notification.title === 'string' ? notification.title.trim() : ''
  if (!title) return
  const body = typeof notification.body === 'string' ? notification.body.trim() : ''
  const extra = (notification.extra && typeof notification.extra === 'object'
    ? notification.extra
    : undefined) as Record<string, unknown> | undefined
  const sentAt = extractScheduledAt(notification)

  await syncScheduleWithServer(
    'granted',
    [],
    Number.isFinite(id) ? [id] : [],
    [
      {
        ...(Number.isFinite(id) ? { slot_id: id } : {}),
        kind: inferKindFromNotification(Number.isFinite(id) ? id : undefined, extra),
        title,
        body: body || title,
        ...(sentAt ? { sent_at: sentAt } : {}),
      },
    ],
    true,
  )
}

async function applyNativeSchedule(plan: ReminderPlanResponse): Promise<void> {
  if (!isNativeReminderSupported()) {
    return
  }

  const settings = normalizeReminderSettings(plan.settings)
  const perm = await getNotificationPermissionState()

  await ensureReminderChannel()
  const delivered = await readDeliveredManagedNotifications()

  try {
    await LocalNotifications.cancel({
      notifications: ALL_MANAGED_IDS.map((id) => ({ id })),
    })
  } catch {
    /* ignore cancel errors on empty queue */
  }

  if (!settings.reminder_enabled || perm !== 'granted') {
    void syncScheduleWithServer(perm, [], delivered.slotIds, delivered.items, false)
    return
  }

  const nowMs = Date.now() + 5_000
  const notifications: LocalNotificationSchema[] = []
  const syncedRecords: SyncedScheduleRecord[] = []
  const channelId = Capacitor.getPlatform() === 'android' ? CHANNEL_ID : undefined

  plan.days.slice(0, 7).forEach((day, index) => {
    if (settings.morning_reminder_enabled) {
      const morningAt = parseDateTimeInLocal(day.date, FIXED_MORNING_TIME)
      const skipTodayMorning = day.is_today && plan.checked_in_today
      if (!skipTodayMorning && morningAt.getTime() > nowMs) {
        const copy = buildMorningCopy(day)
        const slotId = MORNING_IDS[index]
        const scheduledIso = morningAt.toISOString()
        notifications.push({
          id: slotId,
          title: copy.title,
          body: copy.body,
          schedule: { at: morningAt, allowWhileIdle: true },
          channelId,
          extra: { route: '/', kind: 'morning_theme', scheduled_at: scheduledIso },
        })
        syncedRecords.push({
          slot_id: slotId,
          kind: 'morning_theme',
          title: copy.title,
          body: copy.body,
          scheduled_at: scheduledIso,
        })
      }
    }

    const personalCopy = buildPersonalReminderForDay(day, index, plan)
    if (personalCopy) {
      const personalAt = parseDateTimeInLocal(day.date, settings.evening_nudge_time)
      if (personalAt.getTime() > nowMs) {
        const slotId = EVENING_IDS[index]
        const scheduledIso = personalAt.toISOString()
        notifications.push({
          id: slotId,
          title: personalCopy.title,
          body: personalCopy.body,
          schedule: { at: personalAt, allowWhileIdle: true },
          channelId,
          extra: { route: personalCopy.route, kind: personalCopy.kind, scheduled_at: scheduledIso },
        })
        syncedRecords.push({
          slot_id: slotId,
          kind: personalCopy.kind,
          title: personalCopy.title,
          body: personalCopy.body,
          scheduled_at: scheduledIso,
        })
      }
    }
  })

  if (notifications.length > 0) {
    await LocalNotifications.schedule({ notifications })
  }
  void syncScheduleWithServer(perm, syncedRecords, delivered.slotIds, delivered.items, false)
}

export async function syncReminderSchedule(
  options: { force?: boolean; plan?: ReminderPlanResponse } = {},
): Promise<ReminderPlanResponse | null> {
  if (!options.force && !options.plan && Date.now() - lastSyncAt < 30_000 && cachedPlan) {
    return cachedPlan
  }
  if (!options.plan && syncInflight && !options.force) {
    return syncInflight
  }

  const run = async (): Promise<ReminderPlanResponse | null> => {
    try {
      const rawPlan = options.plan ?? await api.get<ReminderPlanResponse>('/checkin/reminder-plan')
      const plan: ReminderPlanResponse = {
        ...rawPlan,
        settings: normalizeReminderSettings(rawPlan.settings),
      }
      lastSyncAt = Date.now()
      writeCachedPlan(plan)
      await applyNativeSchedule(plan)
      return plan
    } catch {
      return cachedPlan
    } finally {
      syncInflight = null
    }
  }

  syncInflight = run()
  return syncInflight
}

/**
 * Invoked immediately when today's check-in completes:
 * replaces tonight's un-fired check-in reminder with an AI Scenario Practice invitation
 * (if `ai_practice_reminder_enabled` is true) or cancels it cleanly if disabled.
 */
export async function cancelTodayEveningReminder(): Promise<void> {
  if (cachedPlan) {
    writeCachedPlan({ ...cachedPlan, checked_in_today: true })
  }
  if (isNativeReminderSupported()) {
    try {
      await LocalNotifications.cancel({
        notifications: [{ id: MORNING_IDS[0] }, { id: EVENING_IDS[0] }],
      })
    } catch {
      /* ignore */
    }
  }
  await syncReminderSchedule({ force: true })
}

export async function saveReminderSettings(
  settings: ReminderSettingsUpdate,
): Promise<ReminderPlanResponse | null> {
  const payload: ReminderSettingsUpdate = {
    ...normalizeReminderSettings(settings),
    reminder_enabled: Boolean(settings.reminder_enabled),
    mark_guide_completed: Boolean(settings.mark_guide_completed || settings.reminder_enabled),
  }
  const saved = await api.put<ReminderSettings>('/user/reminder-settings', payload)
  const normalizedSaved = normalizeReminderSettings({
    ...payload,
    ...saved,
    guide_completed: Boolean(saved?.guide_completed || payload.mark_guide_completed || payload.reminder_enabled),
  })
  if (payload.mark_guide_completed || payload.reminder_enabled) {
    markLocalNotificationGuideCompleted()
  }
  if (cachedPlan) {
    return syncReminderSchedule({ force: true, plan: { ...cachedPlan, settings: normalizedSaved } })
  }
  const fetched = await syncReminderSchedule({ force: true })
  if (fetched) {
    return syncReminderSchedule({ force: true, plan: { ...fetched, settings: normalizedSaved } })
  }
  return null
}

export async function sendTestReminder(): Promise<'scheduled' | 'shown' | 'denied' | 'unsupported'> {
  const perm = await getNotificationPermissionState()
  const finalPerm = perm === 'prompt' ? await requestNotificationPermission() : perm
  if (finalPerm === 'denied') return 'denied'
  if (finalPerm === 'unsupported') return 'unsupported'

  const theme = cachedPlan?.days?.[0]?.theme_zh
  const title = theme ? `今日主题预览：${theme}` : 'EasySpeak 通知提醒测试成功'
  const checkinTime = cachedPlan?.settings?.evening_nudge_time || DEFAULT_CHECKIN_REMINDER_TIME
  const body = `每天 09:00 推送当日主题，${checkinTime} 按你的学习状态准时提醒。`

  if (isNativeReminderSupported()) {
    await ensureReminderChannel()
    await LocalNotifications.schedule({
      notifications: [
        {
          id: TEST_ID,
          title,
          body,
          schedule: { at: new Date(Date.now() + 3000), allowWhileIdle: true },
          channelId: Capacitor.getPlatform() === 'android' ? CHANNEL_ID : undefined,
          extra: { route: '/' },
        },
      ],
    })
    return 'scheduled'
  }

  if (isWebNotificationSupported() && finalPerm === 'granted') {
    new window.Notification(title, {
      body,
      icon: '/icons/app-20261106-192.png',
    })
    return 'shown'
  }

  return 'unsupported'
}

/**
 * Checks whether to open the user-controlled Notification Preference Guide Modal
 * on native launch (never force-enables notifications without explicit user choice).
 */
export function maybeOpenNotificationGuideOnLaunch(plan: ReminderPlanResponse | null): void {
  if (!isNativeReminderSupported()) return
  if (isNotificationGuideCompleted(plan)) return
  openNotificationGuide()
}

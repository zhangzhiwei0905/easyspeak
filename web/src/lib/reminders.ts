import { Capacitor } from '@capacitor/core'
import { LocalNotifications, type LocalNotificationSchema } from '@capacitor/local-notifications'
import { api } from './api'
import { minutesText } from './quota'
import type { ReminderDayPreview, ReminderPlanResponse, ReminderSettings } from '../types/api'

const CHANNEL_ID = 'easyspeak_daily_checkin'
const PLAN_CACHE_KEY = 'easyspeak_reminder_plan_cache'
const PREPROMPT_DISMISSED_KEY = 'easyspeak_reminder_preprompt_dismissed'
const NUDGE_DISMISSED_DATE_KEY = 'easyspeak_nudge_dismissed_date'
const AUTO_PROMPTED_KEY = 'easyspeak_native_notif_auto_prompted'
const AUTO_ENABLE_PENDING_KEY = 'easyspeak_native_notif_auto_enable_pending'

const MORNING_IDS = [1001, 1002, 1003, 1004, 1005, 1006, 1007]
const EVENING_IDS = [2001, 2002, 2003, 2004, 2005, 2006, 2007]
const COMEBACK_ID = 3001
const TEST_ID = 9001
const ALL_MANAGED_IDS = [...MORNING_IDS, ...EVENING_IDS, COMEBACK_ID]

export const REMINDER_TIME_PRESETS = [
  { value: '08:00', label: '08:00' },
  { value: '09:00', label: '09:00 推荐' },
  { value: '12:30', label: '12:30' },
  { value: '19:00', label: '19:00' },
  { value: '21:00', label: '21:00' },
]

export type NotificationPermissionState = 'granted' | 'denied' | 'prompt' | 'unsupported'

const MORNING_FALLBACK_LINES = [
  '今日新表达已准备好，花 3 分钟打卡领对话时长。',
  '每天 5 个地道短语，3 分钟开口练起来。',
  '早安！今日日常英语场景已就绪，来打个卡吧。',
  '趁热练一组新表达，顺手领走今日对话奖励。',
  '今日推送已上线，3 分钟稳住你的学习连胜。',
  '花 3 分钟学完今天主题，再去场景实战聊几句。',
  '新的一天，挑 5 个实用表达放进口语工具箱。',
]

const planListeners = new Set<() => void>()
let cachedPlan: ReminderPlanResponse | null = readCachedPlan()
let lastSyncAt = 0
let channelEnsured = false
let syncInflight: Promise<ReminderPlanResponse | null> | null = null
let autoPromptInflight: Promise<void> | null = null

export function subscribeReminderPlan(listener: () => void): () => void {
  planListeners.add(listener)
  return () => {
    planListeners.delete(listener)
  }
}

function notifyPlanListeners() {
  planListeners.forEach((listener) => listener())
}

function readCachedPlan(): ReminderPlanResponse | null {
  try {
    const raw = localStorage.getItem(PLAN_CACHE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as ReminderPlanResponse
    return parsed && typeof parsed === 'object' && parsed.settings ? parsed : null
  } catch {
    return null
  }
}

function writeCachedPlan(plan: ReminderPlanResponse) {
  cachedPlan = plan
  try {
    localStorage.setItem(PLAN_CACHE_KEY, JSON.stringify(plan))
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

async function ensureReminderChannel() {
  if (channelEnsured || !isNativeReminderSupported() || Capacitor.getPlatform() !== 'android') return
  channelEnsured = true
  try {
    await LocalNotifications.createChannel({
      id: CHANNEL_ID,
      name: '每日打卡提醒',
      description: '每天 09:00 新主题上线与连胜守护提醒',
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

export function buildMorningCopy(
  day: ReminderDayPreview,
  plan: ReminderPlanResponse,
  index: number,
): { title: string; body: string } {
  const rewardMinutes = minutesText(plan.reward_seconds || 300)
  if (day.theme_zh) {
    return {
      title: `今日新主题：${day.theme_zh}`,
      body: `5 个地道短语等你来聊，3 分钟打卡领 +${rewardMinutes} 分钟对话时长。`,
    }
  }
  return {
    title: 'EasySpeak 今日学习已上新',
    body: MORNING_FALLBACK_LINES[index % MORNING_FALLBACK_LINES.length],
  }
}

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
      body: `睡前花 3 分钟完成今日主题，开启第 1 天打卡领 +${rewardMinutes} 分钟。`,
    }
  }
  if (streakDay === 2) {
    return {
      title: '连续 2 天的小火苗别灭啦',
      body: `只需 3 分钟就能稳住节奏，顺手领走 +${rewardMinutes} 分钟对话时长。`,
    }
  }
  if (streakDay <= 6) {
    return {
      title: `连续 ${streakDay} 天记录等你守护`,
      body: `今晚完成打卡领 +${rewardMinutes} 分钟，明天奖励升级到 +${nextMinutes} 分钟。`,
    }
  }
  return {
    title: `${streakDay} 天连胜记录等你守护`,
    body: `今天还差最后 3 分钟就能保住连续记录，现在开始正好。`,
  }
}

async function applyNativeSchedule(plan: ReminderPlanResponse): Promise<void> {
  if (!isNativeReminderSupported()) return
  await ensureReminderChannel()
  try {
    await LocalNotifications.cancel({
      notifications: ALL_MANAGED_IDS.map((id) => ({ id })),
    })
  } catch {
    /* ignore cancel errors on empty queue */
  }

  if (!plan.settings.reminder_enabled) return
  const perm = await getNotificationPermissionState()
  if (perm !== 'granted') return

  const nowMs = Date.now() + 10_000
  const notifications: LocalNotificationSchema[] = []
  const channelId = Capacitor.getPlatform() === 'android' ? CHANNEL_ID : undefined

  plan.days.slice(0, 7).forEach((day, index) => {
    const skipTodayDone = day.is_today && plan.checked_in_today
    const morningAt = parseDateTimeInLocal(day.date, plan.settings.reminder_time)
    if (!skipTodayDone && morningAt.getTime() > nowMs) {
      const copy = buildMorningCopy(day, plan, index)
      notifications.push({
        id: MORNING_IDS[index],
        title: copy.title,
        body: copy.body,
        schedule: { at: morningAt, allowWhileIdle: true },
        channelId,
        extra: { route: '/' },
      })
    }

    if (plan.settings.evening_nudge_enabled && !skipTodayDone) {
      const eveningAt = parseDateTimeInLocal(day.date, plan.settings.evening_nudge_time)
      if (eveningAt.getTime() > nowMs) {
        const streakForDay = Math.min(7, (plan.streak_day || 1) + (day.is_today ? 0 : 1))
        const copy = buildEveningCopy(streakForDay, plan.reward_seconds, plan.next_reward_seconds)
        notifications.push({
          id: EVENING_IDS[index],
          title: copy.title,
          body: copy.body,
          schedule: { at: eveningAt, allowWhileIdle: true },
          channelId,
          extra: { route: '/' },
        })
      }
    }
  })

  // One-shot comeback nudge 2 days from now at 20:00; each app open pushes it out,
  // so active learners never see it and inactive learners get a single gentle ping.
  const comebackAt = new Date()
  comebackAt.setDate(comebackAt.getDate() + 2)
  comebackAt.setHours(20, 0, 0, 0)
  notifications.push({
    id: COMEBACK_ID,
    title: '好久没开口练英语啦',
    body: '今天的日常主题只要 3 分钟，随时回来接着聊。',
    schedule: { at: comebackAt, allowWhileIdle: true },
    channelId,
    extra: { route: '/' },
  })

  if (notifications.length > 0) {
    await LocalNotifications.schedule({ notifications })
  }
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
      const plan = options.plan ?? await api.get<ReminderPlanResponse>('/checkin/reminder-plan')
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
  void syncReminderSchedule({ force: true })
}

export async function saveReminderSettings(settings: ReminderSettings): Promise<ReminderPlanResponse | null> {
  const saved = await api.put<ReminderSettings>('/user/reminder-settings', settings)
  if (cachedPlan) {
    return syncReminderSchedule({ force: true, plan: { ...cachedPlan, settings: saved } })
  }
  const fetched = await syncReminderSchedule({ force: true })
  if (fetched) {
    return syncReminderSchedule({ force: true, plan: { ...fetched, settings: saved } })
  }
  return null
}

export async function sendTestReminder(): Promise<'scheduled' | 'shown' | 'denied' | 'unsupported'> {
  const perm = await getNotificationPermissionState()
  const finalPerm = perm === 'prompt' ? await requestNotificationPermission() : perm
  if (finalPerm === 'denied') return 'denied'
  if (finalPerm === 'unsupported') return 'unsupported'

  const theme = cachedPlan?.days?.[0]?.theme_zh
  const title = theme ? `今日主题预览：${theme}` : 'EasySpeak 打卡提醒测试成功'
  const body = '每天 09:00 新主题上线，我会准时喊你来打卡。'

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

export async function promptNativeNotificationOnLaunch(authenticated: boolean): Promise<void> {
  if (!isNativeReminderSupported()) return
  if (autoPromptInflight) {
    await autoPromptInflight
    if (!authenticated) return
  }

  const run = async () => {
    let alreadyPrompted = false
    let pendingEnable = false
    try {
      alreadyPrompted = localStorage.getItem(AUTO_PROMPTED_KEY) === '1'
      pendingEnable = localStorage.getItem(AUTO_ENABLE_PENDING_KEY) === '1'
    } catch {
      /* ignore */
    }

    if (!alreadyPrompted) {
      try {
        localStorage.setItem(AUTO_PROMPTED_KEY, '1')
      } catch {
        /* ignore */
      }
      let perm = await getNotificationPermissionState()
      if (perm === 'prompt') {
        perm = await requestNotificationPermission()
      }
      try {
        if (perm === 'granted') {
          localStorage.setItem(AUTO_ENABLE_PENDING_KEY, '1')
          pendingEnable = true
        } else if (perm === 'denied') {
          localStorage.removeItem(AUTO_ENABLE_PENDING_KEY)
          pendingEnable = false
        }
      } catch {
        /* ignore */
      }
    }

    if (authenticated && pendingEnable) {
      const plan = await syncReminderSchedule({ force: true })
      if (!plan) return
      try {
        localStorage.removeItem(AUTO_ENABLE_PENDING_KEY)
      } catch {
        /* ignore */
      }
      if (!plan.settings.reminder_enabled) {
        try {
          await saveReminderSettings({ ...plan.settings, reminder_enabled: true })
        } catch {
          /* retry manually in settings if save fails */
        }
      }
    }
  }

  autoPromptInflight = run().finally(() => {
    autoPromptInflight = null
  })
  await autoPromptInflight
}

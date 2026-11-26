import type { CheckInStatus } from '../types/api'

export const WEEKDAY_LABELS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'] as const

export interface WeeklyCheckInDay {
  date: string
  weekday: string
  checked: boolean
  isToday: boolean
  isPast: boolean
  rewardSeconds: number | null
}

export interface WeeklyCheckInView {
  days: WeeklyCheckInDay[]
  checkedCount: number
  earnedSeconds: number
}

function parseIsoDate(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return null
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])))
  return Number.isNaN(date.getTime()) ? null : date
}

function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10)
}

/** Calendar week from Monday through Sunday, anchored to the server's business date. */
export function weekDates(today: string): string[] {
  const date = parseIsoDate(today)
  if (!date) return []
  const mondayOffset = (date.getUTCDay() + 6) % 7
  date.setUTCDate(date.getUTCDate() - mondayOffset)
  return Array.from({ length: 7 }, (_, index) => {
    const day = new Date(date)
    day.setUTCDate(date.getUTCDate() + index)
    return isoDate(day)
  })
}

export function shortDateLabel(value: string): string {
  const date = parseIsoDate(value)
  return date ? `${date.getUTCMonth() + 1}月${date.getUTCDate()}日` : value
}

export function buildWeeklyCheckIn(status: CheckInStatus): WeeklyCheckInView {
  const checkedByDate = new Map(
    (status.checked_in_days ?? []).map((day) => [day.date, day.reward_seconds]),
  )
  const dates = weekDates(status.today)
  const today = status.today
  const days = dates.map((date, index) => {
    const rewardSeconds = checkedByDate.get(date)
    return {
      date,
      weekday: WEEKDAY_LABELS[index] ?? '',
      checked: rewardSeconds !== undefined,
      isToday: date === today,
      isPast: date < today,
      rewardSeconds: rewardSeconds ?? null,
    }
  })
  return {
    days,
    checkedCount: days.filter((day) => day.checked).length,
    earnedSeconds: days.reduce((total, day) => total + (day.rewardSeconds ?? 0), 0),
  }
}

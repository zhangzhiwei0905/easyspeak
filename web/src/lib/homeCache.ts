/** 首页今日内容与本周打卡的本地快照缓存（按账号 JWT subject 隔离）。
 * 让已登录用户再次打开应用时 0ms 直出已学内容，并在弱网/离线时优雅降级。 */
import type { DifficultyTier } from './difficulty'
import { activityStorageKey } from './activityStorage'
import type { CheckInStatus, TodayResponse } from '../types/api'

interface StoredTodaySnapshot {
  version: 1
  date: string
  difficulty: DifficultyTier
  savedAt: number
  data: TodayResponse
}

interface StoredCheckInSnapshot {
  version: 1
  date: string
  savedAt: number
  data: CheckInStatus
}

const todaySnapshotKey = () => activityStorageKey('home-today-snapshot')
const checkInSnapshotKey = () => activityStorageKey('home-checkin-snapshot')

export function readTodaySnapshot(date: string, difficulty: DifficultyTier): TodayResponse | null {
  try {
    const raw = localStorage.getItem(todaySnapshotKey())
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<StoredTodaySnapshot> | null
    if (
      !parsed
      || parsed.version !== 1
      || parsed.date !== date
      || parsed.difficulty !== difficulty
      || !parsed.data?.content
      || parsed.data.availability === 'before_release'
    ) {
      return null
    }
    return parsed.data
  } catch {
    return null
  }
}

export function writeTodaySnapshot(date: string, difficulty: DifficultyTier, data: TodayResponse): void {
  if (!data?.content || data.availability === 'before_release') return
  try {
    const payload: StoredTodaySnapshot = {
      version: 1,
      date,
      difficulty,
      savedAt: Date.now(),
      data,
    }
    localStorage.setItem(todaySnapshotKey(), JSON.stringify(payload))
  } catch {
    /* ignore storage quota / privacy mode failures */
  }
}

export function readCheckInSnapshot(date: string): CheckInStatus | null {
  try {
    const raw = localStorage.getItem(checkInSnapshotKey())
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<StoredCheckInSnapshot> | null
    if (!parsed || parsed.version !== 1 || parsed.date !== date || !parsed.data) {
      return null
    }
    return parsed.data
  } catch {
    return null
  }
}

export function writeCheckInSnapshot(date: string, data: CheckInStatus): void {
  if (!data) return
  try {
    const payload: StoredCheckInSnapshot = {
      version: 1,
      date,
      savedAt: Date.now(),
      data,
    }
    localStorage.setItem(checkInSnapshotKey(), JSON.stringify(payload))
  } catch {
    /* ignore storage quota / privacy mode failures */
  }
}

export function clearHomeSnapshots(subjectHint?: string): void {
  try {
    if (subjectHint) {
      const encoded = encodeURIComponent(subjectHint)
      localStorage.removeItem(`easyspeak_activity:v2:${encoded}:home-today-snapshot`)
      localStorage.removeItem(`easyspeak_activity:v2:${encoded}:home-checkin-snapshot`)
    }
    localStorage.removeItem(todaySnapshotKey())
    localStorage.removeItem(checkInSnapshotKey())
  } catch {
    /* ignore */
  }
}

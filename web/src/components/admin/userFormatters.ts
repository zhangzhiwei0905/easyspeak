import { formatDateTime } from '../../lib/format'
import type { AdminUser, AdminUserClientVersion } from '../../types/admin'

export function fmtDateTime(value?: string | null): string {
  return formatDateTime(value)
}

export function shortMonthDay(isoDate: string): string {
  return isoDate.length >= 10 ? isoDate.slice(5, 10) : isoDate
}

export function pct(part: number, total: number): number {
  return total > 0 ? Math.round((part / total) * 100) : 0
}

export function accountTypeLabel(type: AdminUser['account_type']): string {
  return type === 'sms' ? '短信账号'
    : type === 'email' ? '邮箱账号'
      : type === 'web' ? '网页账号'
        : type === 'wechat' ? '微信账号' : '其他账号'
}

export function platformLabel(platform?: AdminUser['register_platform']): string {
  if (platform === 'ios') return 'iOS'
  if (platform === 'android') return 'Android'
  if (platform === 'web') return 'Web'
  if (platform === 'wechat') return '小程序'
  return '历史未知'
}

export function platformTone(platform?: AdminUser['register_platform']): string {
  if (platform === 'ios' || platform === 'android' || platform === 'web' || platform === 'wechat') {
    return platform
  }
  return 'unknown'
}

export function studyPlatformsSummary(user: AdminUser): string {
  const list = user.study_platforms && user.study_platforms.length > 0
    ? user.study_platforms
    : (user.last_study_platform ? [user.last_study_platform] : [])
  return list.length > 0 ? list.map((p) => platformLabel(p)).join('、') : '暂无记录'
}

export function userIdentity(user: AdminUser): string {
  return user.phone ?? user.email ?? user.account_label
}

export function notificationKindLabel(kind: string): string {
  switch (kind) {
    case 'morning_theme':
      return '09:00 主题'
    case 'ai_practice':
      return '打卡后实战'
    case 'streak_guard':
      return '连胜守护'
    case 'streak_broken':
      return '断签重拾'
    case 'inactive_nudge':
      return '未上线唤醒'
    case 'daily_checkin':
      return '打卡提醒'
    case 'feedback_reply':
      return '反馈回复'
    default:
      return '学习通知'
  }
}

export function fmtShortNotifTime(iso?: string | null): string {
  const full = fmtDateTime(iso)
  return full && full.length >= 16 ? full.slice(5, 16) : full
}

export function emptyNotifReason(permissionState?: string | null, detailed = false): string {
  if (permissionState === 'denied') {
    return detailed
      ? '系统通知权限未开启，无法向设备发送通知。'
      : '系统权限未开启，无法送达'
  }
  if (permissionState === 'granted') {
    return detailed
      ? '暂无已送达的通知记录（等待下次到点自动记录）。'
      : '暂无已送达通知（等待下次到点）'
  }
  return detailed
    ? '待客户端打开热更新后同步，或尚未到首次提醒时间。'
    : '待客户端更新同步'
}

export function formatNativeVersionText(cv?: AdminUserClientVersion | null): string | null {
  if (!cv?.native_version) return null
  return cv.native_build !== null && cv.native_build !== undefined
    ? `${cv.native_version} (${cv.native_build})`
    : cv.native_version
}

export function nativeVersionTargetTitle(cv?: AdminUserClientVersion | null): string | undefined {
  if (!cv?.target_native_version) return undefined
  const target = cv.target_native_build !== null && cv.target_native_build !== undefined
    ? `${cv.target_native_version} (${cv.target_native_build})`
    : cv.target_native_version
  return cv.native_latest ? `已是最新底座（目标 ${target}）` : `需更新底座至 ${target}`
}

export function otaVersionTargetTitle(cv?: AdminUserClientVersion | null): string | undefined {
  if (!cv?.target_ota_version) return undefined
  return cv.ota_latest
    ? `OTA 已是最新（v${cv.target_ota_version}）`
    : `需更新 OTA 至 v${cv.target_ota_version}`
}

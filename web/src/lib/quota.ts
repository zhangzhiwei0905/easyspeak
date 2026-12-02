/** 对话额度共享工具：mm:ss 格式化、本次会话上限推导、流水文案映射 */

/** 单次会话硬上限（与 Agent 云端 600s 上限对齐） */
export const MAX_SESSION_SECONDS = 10 * 60
/** 开话最低门槛：余额低于它时后端 token 端点返回 402 */
export const MIN_START_SECONDS = 60
/** 余额 ≤ 3 分钟视为低额度，额度卡片进入警示样式 */
export const LOW_QUOTA_SECONDS = 3 * 60

/** m:ss 时钟格式（分钟不补零，秒补零），负数按 0 处理 */
export function formatQuotaClock(totalSeconds: number): string {
  const seconds = Math.max(0, Math.round(totalSeconds))
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

/**
 * 本次会话上限：优先 token 响应里的 session_limit_seconds；
 * 缺失时按 min(600, max(60, balance_seconds)) 推导；再兜底 600。
 */
export function resolveSessionLimit(
  explicit?: number | null,
  balanceSeconds?: number | null,
): number {
  if (typeof explicit === 'number' && Number.isFinite(explicit) && explicit > 0) {
    return Math.min(MAX_SESSION_SECONDS, Math.round(explicit))
  }
  if (typeof balanceSeconds === 'number' && Number.isFinite(balanceSeconds)) {
    return Math.min(MAX_SESSION_SECONDS, Math.max(MIN_START_SECONDS, Math.round(balanceSeconds)))
  }
  return MAX_SESSION_SECONDS
}

/** 流水 kind 的中文映射（充值页与额度明细共用） */
export const QUOTA_KIND_LABELS: Record<string, string> = {
  grant: '内测赠送',
  consume: '对话消耗',
  redeem: '兑换码充值',
  check_in: '学习签到',
  feedback: '反馈采纳奖励',
  adjust: '对账修正',
  admin_adjust: '管理员调整',
}

export function quotaKindLabel(kind: string): string {
  return QUOTA_KIND_LABELS[kind] ?? kind
}

/** 流水金额：带正负号的 m:ss，如 +15:00 / -2:05 */
export function formatSignedClock(amountSeconds: number): string {
  const sign = amountSeconds < 0 ? '-' : '+'
  return `${sign}${formatQuotaClock(Math.abs(amountSeconds))}`
}

/** 分钟数文案：整分钟显示整数，否则保留一位小数（兑换到账提示用） */
export function minutesText(seconds: number): string {
  const minutes = seconds / 60
  return Number.isInteger(minutes) ? String(minutes) : minutes.toFixed(1)
}

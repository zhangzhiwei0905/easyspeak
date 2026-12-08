/** 日期与文案格式化 */

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

export function toDateStr(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function todayStr(): string {
  return todayCN()
}

export const LATE_NIGHT_CUTOFF_HOUR = 4

export function shanghaiHour(now: Date = new Date()): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Shanghai',
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now)
  return Number(parts.find((p) => p.type === 'hour')?.value ?? '0')
}

export function isLateNightWindow(now: Date = new Date()): boolean {
  return shanghaiHour(now) < LATE_NIGHT_CUTOFF_HOUR
}

/** 学习打卡业务日期（Asia/Shanghai，凌晨 04:00 切日，照顾深夜打卡党）。 */
export function studyDateCN(now: Date = new Date()): string {
  const shifted = new Date(now.getTime() - LATE_NIGHT_CUTOFF_HOUR * 3_600_000)
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(shifted)
}

/** 业务时区（Asia/Shanghai）的今天，YYYY-MM-DD；凌晨 04:00 前归属前一天 */
export function todayCN(): string {
  return studyDateCN()
}

/** Legacy timestamp fields are UTC even when their offset was omitted. */
export function formatDateTime(value?: string | null): string {
  if (!value) return '-'
  const normalized = /(?:Z|[+-]\d{2}:\d{2})$/i.test(value) ? value : `${value.replace(' ', 'T')}Z`
  const instant = new Date(normalized)
  if (!Number.isFinite(instant.getTime())) return '-'
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(instant)
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? ''
  return `${part('year')}-${part('month')}-${part('day')} ${part('hour')}:${part('minute')}:${part('second')}`
}

/** 面向用户的上海开放时间：11月6日 09:00。 */
export function formatReleaseTime(value?: string | null): string {
  if (!value) return '每日 09:00'
  const instant = new Date(value)
  if (!Number.isFinite(instant.getTime())) return '每日 09:00'
  const parts = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(instant)
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === type)?.value ?? ''
  return `${part('month')}月${part('day')}日 ${part('hour')}:${part('minute')}`
}

export function parseDate(s: string): Date {
  const [y, m, d] = s.split('-').map(Number)
  return new Date(y, m - 1, d)
}

export function formatDateCn(s: string): { date: string; weekday: string } {
  const d = parseDate(s)
  return {
    date: `${d.getMonth() + 1}月${d.getDate()}日`,
    weekday: WEEKDAYS[d.getDay()],
  }
}

export function isToday(s: string): boolean {
  return s === todayStr()
}

export function durationText(seconds: number): string {
  const m = Math.floor(seconds / 60)
  const s = seconds % 60
  return `${m} 分 ${s} 秒`
}

/** 题型中文标签（与 miniprogram/utils/quiz-type.js 对齐） */
export function quizTypeMeta(type: string): { label: string; tone: 'default' | 'listen' | 'reorder' } {
  const mapping: Record<string, { label: string; tone: 'default' | 'listen' | 'reorder' }> = {
    phrase_meaning_choice: { label: '短语英选中', tone: 'default' },
    meaning_to_phrase_choice: { label: '短语中选英', tone: 'default' },
    phrase_reorder: { label: '短语排序', tone: 'reorder' },
    phrase_fill_input: { label: '短语语境选择', tone: 'default' },
    phrase_listening_choice: { label: '听音选义', tone: 'listen' },
    word_meaning_choice: { label: '单词英选中', tone: 'default' },
    meaning_to_word_choice: { label: '单词中选英', tone: 'default' },
    word_phonetic_choice: { label: '单词音标', tone: 'default' },
    word_context_choice: { label: '单词语境选择', tone: 'default' },
  }
  return mapping[type] || { label: type || '未知题型', tone: 'default' }
}

/** 洗牌（Fisher-Yates） */
export function shuffle<T>(arr: T[]): T[] {
  const a = [...arr]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

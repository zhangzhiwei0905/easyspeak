import type { AdminJourneyStop, AdminJourneyTimelineItem } from '../types/admin'

export const FUNNEL_EVENT_LABELS: Record<string, string> = {
  onboarding_viewed: '进入引导',
  onboarding_completed: '完成引导',
  home_viewed: '进入首页',
  lesson_started: '开始学习',
  phase_entered: '进入阶段',
  lesson_backgrounded: '切到后台',
  lesson_exited: '退出学习',
  lesson_completed: '完成学习',
  trial_offered: '展示体验课',
  trial_started: '开始体验课',
  trial_skipped: '跳过体验课',
  trial_completed: '完成体验课',
  learn_session: '正式完课入库',
  check_in: '获得每日打卡',
  review_completed: '完成间隔复习',
}

export const FUNNEL_PHASE_LABELS: Record<string, string> = {
  exposure: '曝光（听与看）',
  quiz: '测验',
  recall: '回忆',
  report: '完成报告',
}

export const FUNNEL_LEARN_TYPE_LABELS: Record<string, string> = {
  phrase: '短语课',
  word: '单词课',
  trial: '体验课',
}

export function funnelLearnTypeLabel(value?: string | null): string {
  if (!value) return '课程'
  return FUNNEL_LEARN_TYPE_LABELS[value] ?? value
}

export function funnelPhaseLabel(value?: string | null): string {
  if (!value) return '未知阶段'
  return FUNNEL_PHASE_LABELS[value] ?? value
}

export function formatJourneyStop(stop: AdminJourneyStop): string {
  const shortDate = stop.business_date.length >= 10 ? stop.business_date.slice(5) : stop.business_date
  const lt = funnelLearnTypeLabel(stop.learn_type)
  const ph = funnelPhaseLabel(stop.phase)
  const pos = stop.item_index != null && stop.item_total
    ? ` ${stop.item_index + 1}/${stop.item_total}`
    : ''
  return `停在：${shortDate} ${lt} · ${ph}${pos}`
}

const TRIAL_SKIP_REASON_LABELS: Record<string, string> = {
  intro_link: '引导页跳过',
  top_bar: '顶栏跳过',
  lesson_top: '课中跳过',
}

export function formatTimelineSummary(item: AdminJourneyTimelineItem): { title: string; detail: string } {
  const f = item.fields || {}
  if (item.kind === 'exception') {
    const reason = typeof f.reason === 'string' && f.reason ? f.reason : item.event
    const stage = typeof f.stage === 'string' && f.stage ? `（${f.stage}）` : ''
    return {
      title: `异常：${reason}${stage}`,
      detail: item.event,
    }
  }
  if (item.kind === 'checkin') {
    const streak = typeof f.streak_day === 'number' ? `本周第 ${f.streak_day} 天` : ''
    const mins = typeof f.reward_seconds === 'number' ? `+${Math.round(f.reward_seconds / 60)} 分钟` : ''
    return {
      title: '完成每日打卡',
      detail: [streak, mins].filter(Boolean).join(' · '),
    }
  }
  if (item.kind === 'session') {
    const lt = funnelLearnTypeLabel(typeof f.learn_type === 'string' ? f.learn_type : null)
    const dur = typeof f.duration_seconds === 'number' ? `${Math.round(f.duration_seconds / 60)} 分` : ''
    const total = typeof f.total_items === 'number' ? `${f.total_items} 项` : ''
    return {
      title: `完成${lt}`,
      detail: [total, dur].filter(Boolean).join(' · '),
    }
  }
  if (item.kind === 'review') {
    const total = typeof f.total_items === 'number' ? `${f.total_items} 项` : ''
    const phraseCount = typeof f.phrase_count === 'number' ? f.phrase_count : 0
    const wordCount = typeof f.word_count === 'number' ? f.word_count : 0
    const breakdown = [
      phraseCount > 0 ? `短语 ${phraseCount}` : '',
      wordCount > 0 ? `单词 ${wordCount}` : '',
    ].filter(Boolean).join(' / ')
    const passedText = typeof f.passed_count === 'number' && f.passed_count > 0 ? `通过 ${f.passed_count}` : ''
    const failedText = typeof f.failed_count === 'number' && f.failed_count > 0 ? `需巩固 ${f.failed_count}` : ''
    const durSec = typeof f.duration_seconds === 'number' ? f.duration_seconds : 0
    const dur = durSec >= 60 ? `${Math.round(durSec / 60)} 分` : durSec > 0 ? `${durSec} 秒` : ''
    return {
      title: '完成间隔复习',
      detail: [total, breakdown, passedText, failedText, dur].filter(Boolean).join(' · '),
    }
  }
  const title = FUNNEL_EVENT_LABELS[item.event] ?? item.event
  const parts: string[] = []
  if (typeof f.learn_type === 'string') parts.push(funnelLearnTypeLabel(f.learn_type))
  if (typeof f.phase === 'string') parts.push(funnelPhaseLabel(f.phase))
  if (typeof f.item_index === 'number' && typeof f.item_total === 'number' && f.item_total > 0) {
    parts.push(`${f.item_index + 1}/${f.item_total}`)
  }
  if (typeof f.difficulty === 'string') parts.push(f.difficulty)
  if (item.event === 'trial_skipped' && typeof f.reason === 'string') {
    parts.push(TRIAL_SKIP_REASON_LABELS[f.reason] ?? f.reason)
  }
  if (typeof f.duration_sec === 'number') parts.push(`${f.duration_sec}s`)
  if (f.resumed === true) parts.push('续学')
  return {
    title,
    detail: parts.join(' · '),
  }
}

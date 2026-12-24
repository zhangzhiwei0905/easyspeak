import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRight, CalendarDays, ChevronRight, CircleCheck, Flame, LibraryBig, Mic, RefreshCw, Settings, Target } from 'lucide-react'
import { api } from '../lib/api'
import { useApi } from '../hooks/useApi'
import { formatQuotaClock, minutesText } from '../lib/quota'
import type { Achievement, CheckInStatus, ProgressSummary, QuotaMe } from '../types/api'
import { EmptyState, ErrorState, LoadingDots } from '../components/States'
import PageHeader from '../components/PageHeader'
import { AchievementVisual } from '../components/Achievements'
import { achievementProgress, orderAchievements } from '../lib/achievementTiers'
import { useFeedbackUnread } from '../lib/feedbackNotifications'
import './Profile.css'

/** 成就墙入口卡里露出的徽章数（解锁的排前面，其余按进度贴近程度） */
const WALL_PREVIEW_COUNT = 6

function numberText(value: number) {
  return value.toLocaleString('zh-CN')
}

export default function Profile() {
  const navigate = useNavigate()
  const { summary: unreadFeedback } = useFeedbackUnread()
  const unreadFeedbackCount = unreadFeedback?.unread_count ?? 0
  const summary = useApi<ProgressSummary>(() => api.get('/review/progress/summary'), [])
  const achievements = useApi<{ achievements: Achievement[] }>(() => api.get('/user/achievements'), [])
  const checkin = useApi<CheckInStatus>(() => api.get('/checkin/me'), [])
  // 对话入口的剩余额度副文案：静默获取，失败不显示该段、不报错
  const [quotaText, setQuotaText] = useState<string | null>(null)
  useEffect(() => {
    if (!__CONVERSATION_ENABLED__) return
    let cancelled = false
    api.get<QuotaMe>('/quota/me')
      .then((quota) => {
        if (!cancelled) setQuotaText(formatQuotaClock(quota.balance_seconds))
      })
      .catch(() => { /* 静默降级 */ })
    return () => {
      cancelled = true
    }
  }, [])
  const data = summary.data
  const hasSummary = !!data && !summary.loading && !summary.error
  const streak = data?.active_streak_days ?? data?.study_streak ?? 0
  const activity = data?.today_activity
  const list = achievements.data?.achievements ?? []
  const unlockedCount = list.filter((item) => item.unlocked).length
  const todayActive = hasSummary && !!(
    activity?.learn_sessions
    || activity?.review_items
    || activity?.quiz_answers
    || activity?.camp_activities
    || activity?.speaking_attempts
    || activity?.conversation_sessions
    || activity?.checkins
  )
  const mastered = hasSummary ? data.memory?.mastered ?? ((data.mastered_phrases ?? 0) + (data.mastered_words ?? 0)) : 0
  const refreshing = summary.loading || achievements.loading || checkin.loading

  // 优先露出已获得的终极成就；其余保持成就墙顺序：已解锁在前，未解锁按进度排
  const ordered = orderAchievements(list)
  const earnedUltimate = ordered.find((item) => item.category === 'ultimate' && item.unlocked)
  const preview = (earnedUltimate
    ? [earnedUltimate, ...ordered.filter((item) => item.id !== earnedUltimate.id)]
    : ordered).slice(0, WALL_PREVIEW_COUNT)
  const next = ordered.find((item) => !item.unlocked && achievementProgress(item))
  const nextGap = (() => {
    if (!next) return null
    const progress = achievementProgress(next)
    if (!progress) return null
    const suffix = next.suffix ?? ''
    return `离「${next.name}」还差 ${numberText(Math.max(0, progress.target - progress.value))}${suffix}`
  })()

  return (
    <div className="page profile-page">
      <PageHeader title="我的" subtitle="每一次练习，都留下足迹。" action={
        <div className="profile-header-actions">
          <button className="icon-button" aria-label="刷新学习数据" title="刷新学习数据" disabled={refreshing} onClick={() => {
            summary.refresh()
            achievements.refresh()
            checkin.refresh()
          }}><RefreshCw size={19} aria-hidden /></button>
          <button className="icon-button icon-button--badged" aria-label="打开设置" title="设置" onClick={() => navigate('/settings')}>
            <Settings size={20} aria-hidden />
            {unreadFeedbackCount > 0 && (
              <span className="icon-button__dot" aria-label={`${unreadFeedbackCount} 条未读反馈回复`}>
                {unreadFeedbackCount > 99 ? '99+' : unreadFeedbackCount}
              </span>
            )}
          </button>
        </div>
      } />

      <section className="profile-hero" aria-label="学习数据总览">
        {summary.loading ? <LoadingDots /> : summary.error ? (
          <ErrorState message={summary.error === '__AUTH__' ? '登录状态已过期，请重新登录' : summary.error} onRetry={summary.refresh} />
        ) : data ? (
          <>
            <div className="profile-hero__stats">
              <div className="profile-hero__stat profile-hero__stat--streak">
                <span className="profile-hero__label"><Flame size={16} aria-hidden />连续学习</span>
                <div className="profile-hero__value" data-testid="profile-streak"><strong>{numberText(streak)}</strong><span>天</span></div>
                <p>{todayActive ? '今天已留下学习记录' : '今天还没有学习记录'}</p>
              </div>
              <div className="profile-hero__stat">
                <span className="profile-hero__label"><CalendarDays size={16} aria-hidden />累计学习</span>
                <div className="profile-hero__value" data-testid="profile-total-study-days"><strong>{numberText(data.total_study_days)}</strong><span>天</span></div>
                <p>记录学习与复习的日子</p>
              </div>
              <div className="profile-hero__stat">
                <span className="profile-hero__label"><LibraryBig size={16} aria-hidden />已掌握</span>
                <div className="profile-hero__value"><strong>{numberText(mastered)}</strong><span>个</span></div>
                <p>短语 {numberText(data.mastered_phrases ?? 0)} · 单词 {numberText(data.mastered_words ?? 0)}</p>
                {data.memory && <p>巩固中 {numberText(data.memory.consolidating)} · 到期 {numberText(data.memory.due)}</p>}
              </div>
              <div className="profile-hero__stat">
                <span className="profile-hero__label"><Target size={16} aria-hidden />累计答题</span>
                <div className="profile-hero__value"><strong>{numberText(data.total_quiz)}</strong><span>题</span></div>
                <p>{data.total_quiz > 0 ? `正确率 ${Math.round(data.avg_accuracy)}%` : '尚未测验'}</p>
              </div>
            </div>
            <button className="btn btn-primary profile-hero__cta" onClick={() => navigate('/', { replace: true })}>
              {todayActive ? '继续今日学习' : '开始今日学习'}<ArrowRight size={17} aria-hidden />
            </button>
          </>
        ) : <EmptyState title="暂无学习统计" />}
      </section>

      {__CONVERSATION_ENABLED__ && <button className="profile-conversation-entry" type="button" onClick={() => navigate('/conversation')}>
        <span className="profile-conversation-entry__icon"><Mic size={20} aria-hidden /></span>
        <span className="profile-conversation-entry__copy">
          <strong>开始口语对话</strong>
          <span>
            和 AI 用英语聊几分钟，随时可以打断。
            {quotaText && (
              <span className="profile-conversation-entry__quota">剩余对话额度 <strong>{quotaText}</strong></span>
            )}
          </span>
        </span>
        <ArrowRight size={18} aria-hidden />
      </button>}

      {checkin.data && (
        <section className="profile-checkin" aria-label="学习签到">
          <div className="profile-checkin__head">
            <span className="profile-checkin__title">本周学习签到</span>
            <span className="profile-checkin__state">
              {checkin.data.checked_in
                ? `今天 +${minutesText(checkin.data.reward_seconds)} 分钟已到账`
                : `完成今日学习可领 ${minutesText(checkin.data.reward_seconds)} 分钟`}
            </span>
          </div>
          <ol className="profile-checkin__days">
            {checkin.data.days.map((day) => (
              <li
                key={day.day}
                className={`profile-checkin__day${day.checked ? ' is-checked' : ''}${day.today ? ' is-today' : ''}`}
              >
                <span className="profile-checkin__day-index">第 {day.day} 天</span>
                {day.checked
                  ? <CircleCheck size={18} aria-label="已完成" />
                  : <span className="profile-checkin__day-amount">+{minutesText(day.reward_seconds)}</span>}
              </li>
            ))}
          </ol>
          <p className="profile-checkin__foot">
            {checkin.data.checked_in
              ? `本周连续第 ${checkin.data.streak_day} 天，明天完成学习再领 +${minutesText(checkin.data.next_reward_seconds)} 分钟；每周一重新计次，断一天从第 1 天重算（不影响顶部连续学习天数）`
              : `本周第 ${checkin.data.streak_day} 天，完成当天短语和单词后自动到账；每周一重新计次，断一天从第 1 天重算（不影响顶部连续学习天数）`}
          </p>
        </section>
      )}

      <section className="profile-wall" aria-label="成就墙">
        <button className="profile-wall__entry" type="button" onClick={() => navigate('/achievement-wall')}>
          <span className="profile-wall__head">
            <span className="profile-wall__title">成就墙</span>
            {achievements.loading ? <span className="profile-wall__count">同步中…</span> : achievements.error ? (
              <span className="profile-wall__count profile-wall__count--error">成就暂不可用</span>
            ) : (
              <span className="profile-wall__count"><strong>{numberText(unlockedCount)}</strong><span> / {numberText(list.length)} 已点亮</span></span>
            )}
            <ChevronRight size={18} className="profile-wall__arrow" aria-hidden />
          </span>
          {achievements.loading ? (
            <div className="profile-wall__badges" aria-hidden>
              {Array.from({ length: 4 }, (_, index) => <span key={index} className="profile-wall__badge-skeleton" />)}
            </div>
          ) : !achievements.error && preview.length > 0 && (
            <div className="profile-wall__badges">
              {preview.map((achievement) => (
                <AchievementVisual key={achievement.id} achievement={achievement} mode="collection" locked={!achievement.unlocked} className="profile-wall__badge" />
              ))}
              {list.length > WALL_PREVIEW_COUNT && (
                <span className="profile-wall__more">+{numberText(list.length - WALL_PREVIEW_COUNT)}</span>
              )}
            </div>
          )}
          <span className="profile-wall__hint">
            {achievements.error ? '点击重试前先检查网络，成就记录稍后再看'
              : earnedUltimate ? '每一份坚持，都汇成了你的光。'
                : nextGap ?? (list.length ? '每一枚徽章，都是真实花过的时间' : '完成第一次学习后，这里会长出第一枚徽章')}
          </span>
        </button>
      </section>
    </div>
  )
}

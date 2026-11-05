import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  ArrowRight, Award, BookOpen, BookOpenCheck, Check, ChevronDown, ChevronLeft,
  ChevronRight, Flame, Headphones, Languages, LockKeyhole, MessageCircle, Mic,
  NotebookTabs, RefreshCw, Settings, Target, UserRound,
  type LucideIcon,
} from 'lucide-react'
import { api } from '../lib/api'
import { useApi } from '../hooks/useApi'
import { formatDateCn, parseDate, toDateStr } from '../lib/format'
import type { Achievement, CalendarDayDetail, ProgressSummary, ReviewOverview } from '../types/api'
import { EmptyState, ErrorState, LoadingDots } from '../components/States'
import PageHeader from '../components/PageHeader'
import './Profile.css'

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日']
const ACHIEVEMENT_ICONS: Record<string, LucideIcon> = {
  learning: BookOpenCheck,
  streak: Flame,
  word: Languages,
  phrase: MessageCircle,
  quiz: Target,
}

interface FavoriteIds {
  phrases: number[]
  words: number[]
}

function numberText(value: number) {
  return value.toLocaleString('zh-CN')
}

function buildDays(year: number, month: number) {
  const padding = (new Date(year, month - 1, 1).getDay() + 6) % 7
  const length = new Date(year, month, 0).getDate()
  return [
    ...Array.from({ length: padding }, () => null),
    ...Array.from({ length }, (_, index) => toDateStr(new Date(year, month - 1, index + 1))),
  ]
}

function AchievementItem({ achievement }: { achievement: Achievement }) {
  const Icon = ACHIEVEMENT_ICONS[achievement.category] ?? Award
  const target = achievement.target ?? 0
  const progress = achievement.progress ?? 0
  const suffix = achievement.suffix ?? ''
  const pct = target > 0 ? Math.min(100, Math.round((progress / target) * 100)) : 0
  return (
    <li className={`profile-achievement${achievement.unlocked ? ' is-unlocked' : ''}`}>
      <span className="profile-achievement__icon"><Icon size={22} aria-hidden /></span>
      <div className="profile-achievement__copy">
        <h3>{achievement.name}</h3>
        <p>{achievement.desc || achievement.category_zh}</p>
        {target > 0 && (
          <div
            className="profile-achievement__bar"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={target}
            aria-valuenow={Math.min(progress, target)}
            aria-label={`${achievement.name} 进度`}
          >
            <div className="track">
              <div className="fill" style={{ width: `${achievement.unlocked ? 100 : pct}%` }} />
            </div>
            <span className="profile-achievement__num">
              {achievement.unlocked ? '已完成' : `${progress}${suffix} / ${target}${suffix}`}
            </span>
          </div>
        )}
      </div>
      <span className="profile-achievement__state">
        {achievement.unlocked ? <Check size={15} aria-hidden /> : <LockKeyhole size={14} aria-hidden />}
        {achievement.unlocked ? '已解锁' : '未解锁'}
      </span>
    </li>
  )
}

function CalendarActivity({ day, date }: { day?: CalendarDayDetail; date: string }) {
  const { date: label, weekday } = formatDateCn(date)
  const hasActivity = !!day && (day.learned || day.reviewed > 0)
  return (
    <div className="profile-day-detail" aria-live="polite">
      <div className="profile-day-detail__date">{label} <span>{weekday}</span></div>
      {hasActivity ? (
        <ul>
          {day.learned && <li><span className="profile-activity-dot" />学习{day.theme_zh ? `「${day.theme_zh}」` : '新内容'}</li>}
          {day.reviewed > 0 && <li><span className="profile-activity-dot profile-activity-dot--review" />复习 {numberText(day.reviewed_count)} 项</li>}
          {day.first_pass_rate !== null && day.learned && (
            <li className="muted">一次通过率 {Math.round(day.first_pass_rate)}%</li>
          )}
        </ul>
      ) : <p>这一天暂无学习与复习记录</p>}
    </div>
  )
}

export default function Profile() {
  const navigate = useNavigate()
  const [today] = useState(() => toDateStr(new Date()))
  const currentDate = parseDate(today)
  const [month, setMonth] = useState(() => ({ year: currentDate.getFullYear(), month: currentDate.getMonth() + 1 }))
  const [selectedDate, setSelectedDate] = useState(today)
  const [allAchievements, setAllAchievements] = useState(false)
  const summary = useApi<ProgressSummary>(() => api.get('/review/progress/summary'), [])
  const achievements = useApi<{ achievements: Achievement[] }>(() => api.get('/user/achievements'), [])
  const favorites = useApi<FavoriteIds>(() => api.get('/favorites/ids'), [])
  const calendar = useApi<ReviewOverview>(
    () => api.get(`/review/overview?year=${month.year}&month=${month.month}`),
    [month.year, month.month],
  )
  const data = summary.data
  const hasSummary = !!data && !summary.loading && !summary.error
  const streak = data?.active_streak_days ?? data?.study_streak ?? 0
  const activity = data?.today_activity
  const list = achievements.data?.achievements ?? []
  const unlocked = list.filter((achievement) => achievement.unlocked).length
  const sortedAchievements = list.toSorted((a, b) => Number(b.unlocked) - Number(a.unlocked))
  const visibleAchievements = allAchievements ? sortedAchievements : sortedAchievements.slice(0, 3)
  const calendarDays = !calendar.loading && !calendar.error ? calendar.data?.calendar_dates ?? [] : []
  const dayMap = new Map(calendarDays.map((day) => [day.date, day]))
  const activeDates = calendarDays.filter((day) => day.learned || day.reviewed > 0).length
  const refreshing = summary.loading || achievements.loading || favorites.loading || calendar.loading
  const isCurrentMonth = month.year === currentDate.getFullYear() && month.month === currentDate.getMonth() + 1
  const todayEmpty = hasSummary && !activity?.learn_sessions && !activity?.review_items && !activity?.quiz_answers

  const changeMonth = (delta: number) => {
    const next = new Date(month.year, month.month - 1 + delta, 1)
    const year = next.getFullYear()
    const nextMonth = next.getMonth() + 1
    const selected = year === currentDate.getFullYear() && nextMonth === currentDate.getMonth() + 1
      ? today : toDateStr(new Date(year, nextMonth, 0))
    setSelectedDate(selected)
    setMonth({ year, month: nextMonth })
  }

  const todayRows = [
    { label: '新内容学习', count: activity?.learn_sessions ?? 0, unit: '次', icon: BookOpen, to: '/' },
    { label: '间隔复习', count: activity?.review_items ?? 0, unit: '项', icon: Headphones, to: '/practice/review' },
    { label: '测验练习', count: activity?.quiz_answers ?? 0, unit: '题', icon: Target, to: '/practice/quiz' },
  ]

  return (
    <div className="page profile-page">
      <PageHeader title="我的" subtitle="每一次练习，都留下足迹。" action={
        <div className="profile-header-actions">
          <button className="icon-button" aria-label="刷新学习数据" title="刷新学习数据" disabled={refreshing} onClick={() => {
            summary.refresh()
            calendar.refresh()
            achievements.refresh()
            favorites.refresh()
          }}><RefreshCw size={19} aria-hidden /></button>
          <button className="icon-button" aria-label="打开设置" title="设置" onClick={() => navigate('/settings')}>
            <Settings size={20} aria-hidden />
          </button>
        </div>
      } />

      <section className="profile-identity" aria-label="个人学习概览">
        <div className="profile-identity__person">
          <span className="profile-avatar"><UserRound size={28} strokeWidth={1.6} aria-hidden /></span>
          <div>
            <h2>英语学习者</h2>
            <p>EasySpeak <span aria-hidden>·</span> {hasSummary ? `累计学习 ${numberText(data.total_study_days)} 天` : '个人学习空间'}</p>
          </div>
        </div>
        <button className="btn btn-primary profile-continue" onClick={() => navigate('/')}>继续今日学习 <ArrowRight size={17} aria-hidden /></button>
      </section>

      <section className="profile-metrics" aria-label="学习统计">
        {summary.loading ? <LoadingDots /> : summary.error ? (
          <ErrorState message={summary.error === '__AUTH__' ? '登录状态已过期，请重新登录' : summary.error} onRetry={summary.refresh} />
        ) : data ? (
          <div className="profile-metric-grid">
            <div className="profile-metric profile-metric--streak">
              <span className="profile-metric__label"><Flame size={17} aria-hidden />连续学习</span>
              <div className="profile-metric__value" data-testid="profile-streak"><strong>{numberText(streak)}</strong><span>天</span></div>
              <p>{activity && (activity.learn_sessions || activity.review_items || activity.quiz_answers) ? '今天已留下学习记录' : '今天也可以从一句开始'}</p>
            </div>
            <div className="profile-metric">
              <span className="profile-metric__label">已掌握短语</span>
              <div className="profile-metric__value"><strong>{numberText(data.mastered_phrases)}</strong><span>个</span></div>
              <p>日常表达，逐渐熟悉</p>
            </div>
            <div className="profile-metric">
              <span className="profile-metric__label">已掌握单词</span>
              <div className="profile-metric__value"><strong>{numberText(data.mastered_words)}</strong><span>个</span></div>
              <p>积累开口需要的词</p>
            </div>
            <div className="profile-metric">
              <span className="profile-metric__label">累计答题</span>
              <div className="profile-metric__value"><strong>{numberText(data.total_quiz)}</strong><span>题</span></div>
              <p>{data.total_quiz > 0 ? `正确率 ${Math.round(data.avg_accuracy)}%` : '尚未测验'}</p>
            </div>
          </div>
        ) : <EmptyState title="暂无学习统计" />}
      </section>

      {__CONVERSATION_ENABLED__ && <button className="profile-conversation-entry" type="button" onClick={() => navigate('/conversation')}>
        <span className="profile-conversation-entry__icon"><Mic size={20} aria-hidden /></span>
        <span className="profile-conversation-entry__copy">
          <strong>开始口语对话</strong>
          <span>和 AI 用英语聊几分钟，随时可以打断。</span>
        </span>
        <ArrowRight size={18} aria-hidden />
      </button>}

      <div className="profile-workspace">
        <div className="profile-history-column">
          <section className="profile-calendar-section" aria-labelledby="profile-calendar-title">
            <header className="profile-section-heading">
              <div><h2 id="profile-calendar-title">学习日历</h2><p>{calendar.loading ? '正在同步记录' : calendar.error ? '记录暂不可用' : `本月 ${activeDates} 天有学习或复习记录`}</p></div>
              <div className="profile-month-picker">
                <button className="icon-button" aria-label="查看上个月记录" title="上个月" onClick={() => changeMonth(-1)}><ChevronLeft size={18} aria-hidden /></button>
                <span className="num">{month.year}年{month.month}月</span>
                <button className="icon-button" aria-label="查看下个月记录" title="下个月" disabled={isCurrentMonth} onClick={() => changeMonth(1)}><ChevronRight size={18} aria-hidden /></button>
              </div>
            </header>
            {calendar.loading ? <LoadingDots /> : calendar.error ? <ErrorState message={calendar.error} onRetry={calendar.refresh} /> : (
              <>
                <div className="profile-calendar" role="group" aria-label={`${month.year}年${month.month}月学习记录`}>
                  {WEEKDAYS.map((day) => <span key={day} className="profile-calendar__weekday">{day}</span>)}
                  {buildDays(month.year, month.month).map((date, index) => {
                    if (!date) return <span key={`padding-${index}`} aria-hidden />
                    const day = dayMap.get(date)
                    const active = !!day && (day.learned || day.reviewed > 0)
                    const future = date > today
                    return (
                      <button key={date}
                        className={`profile-calendar__day${active ? ' has-activity' : ''}${date === today ? ' is-today' : ''}${date === selectedDate ? ' is-selected' : ''}`}
                        aria-label={`${date}${active ? '，有学习记录' : '，暂无学习记录'}`}
                        aria-pressed={date === selectedDate} disabled={future}
                        title={`${date}${active ? ' · 有学习记录' : ''}`}
                        onClick={() => setSelectedDate(date)}>
                        <span>{Number(date.slice(-2))}</span>
                        <i aria-hidden />
                      </button>
                    )
                  })}
                </div>
                <div className="profile-calendar-legend"><span><i className="profile-activity-dot" />有学习或复习</span><span className="profile-calendar-legend__today" />今天</div>
                <CalendarActivity day={dayMap.get(selectedDate)} date={selectedDate} />
              </>
            )}
          </section>

          <section className="profile-achievements-section" aria-labelledby="profile-achievements-title">
            <header className="profile-section-heading">
              <div><h2 id="profile-achievements-title">成就足迹</h2><p>{achievements.loading ? '正在加载成就' : `${unlocked} / ${list.length} 已解锁`}</p></div>
              {list.length > 3 && <button className="text-action" aria-expanded={allAchievements} onClick={() => setAllAchievements((value) => !value)}>
                {allAchievements ? '收起' : '全部成就'}<ChevronDown size={16} className={allAchievements ? 'is-rotated' : ''} aria-hidden />
              </button>}
            </header>
            {achievements.loading ? <LoadingDots /> : achievements.error ? <ErrorState message={achievements.error} onRetry={achievements.refresh} /> : list.length ? (
              <ul className="profile-achievement-list">{visibleAchievements.map((achievement) => <AchievementItem key={achievement.id} achievement={achievement} />)}</ul>
            ) : <p className="profile-muted-note">还没有成就记录</p>}
          </section>
        </div>

        <aside className="profile-side-column" aria-label="今日学习和个人入口">
          <section className="profile-today-section" aria-labelledby="profile-today-title">
            <header className="profile-section-heading"><div><h2 id="profile-today-title">今日记录</h2><p>{formatDateCn(today).date} {formatDateCn(today).weekday}</p></div><span className={`profile-today-status${todayEmpty ? '' : ' is-active'}`}>{hasSummary ? todayEmpty ? '待开始' : '已学习' : '同步中'}</span></header>
            {summary.loading ? <LoadingDots /> : summary.error ? <p className="profile-muted-note">统计恢复后显示今日记录</p> : (
              <div className="profile-action-list">
                {todayRows.map(({ label, count, unit, icon: Icon, to }) => (
                  <button className="profile-action-row" key={to} onClick={() => navigate(to)}>
                    <Icon size={19} aria-hidden /><span className="grow">{label}</span><span className="profile-action-count">{numberText(count)} <small>{unit}</small></span><ChevronRight size={16} aria-hidden />
                  </button>
                ))}
              </div>
            )}
            {todayEmpty && <p className="profile-muted-note">今天还没有学习记录</p>}
          </section>

          <section className="profile-collection-section" aria-labelledby="profile-collection-title">
            <header className="profile-section-heading"><div><h2 id="profile-collection-title">我的收藏</h2><p>留给下一次温习</p></div><NotebookTabs size={20} aria-hidden /></header>
            {favorites.loading ? <LoadingDots /> : favorites.error ? <ErrorState message={favorites.error} onRetry={favorites.refresh} /> : (
              <div className="profile-action-list">
                <button className="profile-action-row" onClick={() => navigate('/vocab?type=phrase')}>
                  <MessageCircle size={19} aria-hidden /><span className="grow">口语表达收藏</span><span className="profile-action-count">{numberText(favorites.data?.phrases.length ?? 0)}</span><ChevronRight size={16} aria-hidden />
                </button>
                <button className="profile-action-row" onClick={() => navigate('/vocab?type=word')}>
                  <Languages size={19} aria-hidden /><span className="grow">单词收藏</span><span className="profile-action-count">{numberText(favorites.data?.words.length ?? 0)}</span><ChevronRight size={16} aria-hidden />
                </button>
              </div>
            )}
          </section>

          <button className="profile-action-row profile-settings-link" onClick={() => navigate('/settings')}>
            <Settings size={20} aria-hidden /><span className="grow">通用设置</span><ChevronRight size={16} aria-hidden />
          </button>
          <div className="profile-signature"><strong>EasySpeak</strong><span>A little, every day.</span></div>
        </aside>
      </div>
    </div>
  )
}

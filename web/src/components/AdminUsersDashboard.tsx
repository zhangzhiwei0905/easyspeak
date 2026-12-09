import { useState } from 'react'
import { Bell, CalendarCheck2, Flame, Mic, MonitorSmartphone, Smartphone, TrendingUp, UserPlus } from 'lucide-react'
import { durationText } from '../lib/format'
import type { AdminDailyMetricPoint, AdminUsersDashboard } from '../types/admin'

export type UserQuickFilter =
  | 'all'
  | 'registered_today'
  | 'checked_in_today'
  | 'streak_active'
  | 'streak_7_plus'
  | 'active_today'
  | 'active_7d'
  | 'platform_ios'
  | 'platform_android'
  | 'platform_web'
  | 'has_conversation'
  | 'reminder_enabled'
  | 'outdated_native'
  | 'outdated_ota'

type TrendMetricKey = 'new_users' | 'checkins' | 'active_users'

const TREND_METRICS: Array<{ key: TrendMetricKey; label: string }> = [
  { key: 'new_users', label: '新增注册' },
  { key: 'checkins', label: '完成打卡' },
  { key: 'active_users', label: '活跃学习' },
]

function shortMonthDay(isoDate: string): string {
  return isoDate.length >= 10 ? isoDate.slice(5) : isoDate
}

function pct(part: number, total: number): number {
  return total > 0 ? Math.round((part / total) * 100) : 0
}

export default function AdminUsersDashboardPanel({
  dashboard,
  activeFilter,
  onSelectFilter,
}: {
  dashboard: AdminUsersDashboard
  activeFilter: UserQuickFilter
  onSelectFilter: (next: UserQuickFilter) => void
}) {
  const [trendMetric, setTrendMetric] = useState<TrendMetricKey>('new_users')

  const checkinPct = pct(dashboard.total_checkin_users, dashboard.total_users)
  const wauPct = pct(dashboard.active_7d, dashboard.total_users)
  const isCheckinPrevBizDay = dashboard.checkin_date !== dashboard.as_of_date

  const kpiCards: Array<{
    filterKey: UserQuickFilter
    tone: 'primary' | 'success' | 'warning' | 'accent'
    title: string
    badge: string
    hero: string
    unit: string
    meta: string
    foot: string
    icon: typeof UserPlus
  }> = [
    {
      filterKey: 'registered_today',
      tone: 'primary',
      title: '新增注册',
      badge: '今日新增',
      hero: `+${dashboard.new_today}`,
      unit: '人',
      meta: `昨日 +${dashboard.new_yesterday} · 近 7 日 +${dashboard.new_7d} · 近 30 日 +${dashboard.new_30d}`,
      foot: `累计 ${dashboard.total_users} 位注册用户`,
      icon: UserPlus,
    },
    {
      filterKey: 'checked_in_today',
      tone: 'success',
      title: '完成打卡',
      badge: isCheckinPrevBizDay ? `课程日 ${shortMonthDay(dashboard.checkin_date)}` : '今日已打卡',
      hero: `${dashboard.checked_in_today}`,
      unit: '人',
      meta: `昨日 ${dashboard.checked_in_yesterday} · 近 7 日 ${dashboard.checked_in_7d_users} 人`,
      foot: `累计打卡 ${dashboard.total_checkin_users} 人（${checkinPct}%）`,
      icon: CalendarCheck2,
    },
    {
      filterKey: 'streak_active',
      tone: 'warning',
      title: '连续在学习',
      badge: '连续 ≥2 天',
      hero: `${dashboard.streak_2_plus_users}`,
      unit: '人',
      meta: `≥3 天 ${dashboard.streak_3_plus_users} 人 · ≥7 天 ${dashboard.streak_7_plus_users} 人`,
      foot: `当前最长连续 ${dashboard.max_active_streak} 天`,
      icon: Flame,
    },
    {
      filterKey: 'active_today',
      tone: 'accent',
      title: '活跃学习',
      badge: '今日活跃',
      hero: `${dashboard.active_today}`,
      unit: '人',
      meta: `昨日 ${dashboard.active_yesterday} · 近 7 日 ${dashboard.active_7d} 人`,
      foot: `近 7 日活跃率 ${wauPct}%`,
      icon: TrendingUp,
    },
  ]

  const trend = dashboard.daily_trend ?? []
  const values = trend.map((point) => point[trendMetric])
  const last7Sum = values.slice(-7).reduce((acc, v) => acc + v, 0)
  const sum14 = values.reduce((acc, v) => acc + v, 0)
  const maxVal = Math.max(...values, 0)
  const peakPoint = trend.reduce<AdminDailyMetricPoint | null>(
    (best, point) => (!best || point[trendMetric] > best[trendMetric] ? point : best),
    null,
  )
  const peakValue = peakPoint ? peakPoint[trendMetric] : 0
  const peakLabel = peakPoint && peakValue > 0 ? ` · 峰值 ${peakValue} 人（${shortMonthDay(peakPoint.date)}）` : ''

  let trendSummary = ''
  if (trendMetric === 'new_users') {
    trendSummary = `近 7 日 +${last7Sum} 人 · 近 14 日 +${sum14} 人${peakLabel}`
  } else if (trendMetric === 'checkins') {
    trendSummary = `近 7 日 ${last7Sum} 人次 · 近 14 日 ${sum14} 人次${peakLabel}`
  } else {
    const avg7 = (last7Sum / Math.max(1, Math.min(7, trend.length))).toFixed(1)
    trendSummary = `近 7 日均值 ${avg7} 人/天${peakLabel}`
  }

  return (
    <section className="admin-users-dashboard" aria-label="用户运营看板">
      <div className="admin-users-kpi-grid">
        {kpiCards.map((card) => {
          const Icon = card.icon
          const selected = activeFilter === card.filterKey
          return (
            <button
              key={card.filterKey}
              type="button"
              className={`admin-kpi-card is-${card.tone}${selected ? ' is-active' : ''}`}
              aria-pressed={selected}
              onClick={() => onSelectFilter(selected ? 'all' : card.filterKey)}
            >
              <div className="admin-kpi-card__head">
                <span className="admin-kpi-card__title">
                  <Icon size={15} aria-hidden />
                  {card.title}
                </span>
                <span className="admin-kpi-card__badge">{card.badge}</span>
              </div>
              <div className="admin-kpi-card__hero mono">
                <strong>{card.hero}</strong>
                <span>{card.unit}</span>
              </div>
              <div className="admin-kpi-card__meta">{card.meta}</div>
              <div className="admin-kpi-card__foot">{card.foot}</div>
            </button>
          )
        })}
      </div>

      {(dashboard.register_platform_counts !== undefined
        || dashboard.study_platform_counts !== undefined
        || dashboard.total_conversation_seconds !== undefined) && (
        <div className="admin-users-platform-strip" aria-label="端来源与 AI 对话统计">
          <div className="admin-platform-stat">
            <span className="admin-platform-stat__label">
              <Smartphone size={14} aria-hidden />
              注册来源端
            </span>
            <div className="admin-platform-stat__values">
              <span>iOS <strong>{dashboard.register_platform_counts?.ios ?? 0}</strong></span>
              <span>Android <strong>{dashboard.register_platform_counts?.android ?? 0}</strong></span>
              <span>Web <strong>{dashboard.register_platform_counts?.web ?? 0}</strong></span>
              <span>历史未知 <strong>{dashboard.register_platform_counts?.unknown ?? 0}</strong></span>
            </div>
          </div>

          <div className="admin-platform-stat">
            <span className="admin-platform-stat__label">
              <MonitorSmartphone size={14} aria-hidden />
              学习使用端
            </span>
            <div className="admin-platform-stat__values">
              <span>iOS <strong>{dashboard.study_platform_counts?.ios ?? 0}</strong></span>
              <span>Android <strong>{dashboard.study_platform_counts?.android ?? 0}</strong></span>
              <span>Web <strong>{dashboard.study_platform_counts?.web ?? 0}</strong></span>
            </div>
          </div>

          <button
            type="button"
            className={`admin-platform-stat is-interactive${activeFilter === 'has_conversation' ? ' is-active' : ''}`}
            aria-pressed={activeFilter === 'has_conversation'}
            onClick={() => onSelectFilter(activeFilter === 'has_conversation' ? 'all' : 'has_conversation')}
          >
            <span className="admin-platform-stat__label">
              <Mic size={14} aria-hidden />
              AI 对话累计时长
            </span>
            <div className="admin-platform-stat__values mono">
              <strong>{durationText(dashboard.total_conversation_seconds ?? 0)}</strong>
              <span>{dashboard.conversation_users ?? 0} 人使用</span>
            </div>
          </button>

          {dashboard.reminder_enabled_users !== undefined && (
            <button
              type="button"
              className={`admin-platform-stat is-interactive${activeFilter === 'reminder_enabled' ? ' is-active' : ''}`}
              aria-pressed={activeFilter === 'reminder_enabled'}
              onClick={() => onSelectFilter(activeFilter === 'reminder_enabled' ? 'all' : 'reminder_enabled')}
            >
              <span className="admin-platform-stat__label">
                <Bell size={14} aria-hidden />
                开启学习通知
              </span>
              <div className="admin-platform-stat__values mono">
                <strong>{dashboard.reminder_enabled_users}</strong>
                <span>人已开启</span>
              </div>
            </button>
          )}
        </div>
      )}

      {trend.length > 0 && (
        <div className="admin-users-trend">
          <div className="admin-users-trend__head">
            <div>
              <h3>近 {trend.length} 天趋势</h3>
              <p className="admin-users-trend__summary">{trendSummary}</p>
            </div>
            <div
              className="admin-segment admin-segment--compact"
              role="tablist"
              aria-label="趋势指标切换"
            >
              {TREND_METRICS.map((metric) => {
                const selected = trendMetric === metric.key
                return (
                  <button
                    key={metric.key}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    className={`admin-segment__btn${selected ? ' is-active' : ''}`}
                    onClick={() => setTrendMetric(metric.key)}
                  >
                    {metric.label}
                  </button>
                )
              })}
            </div>
          </div>

          <div className="admin-trend-bars" role="img" aria-label={`${TREND_METRICS.find((m) => m.key === trendMetric)?.label ?? ''}近${trend.length}天趋势图`}>
            {trend.map((point, index) => {
              const value = point[trendMetric]
              const isToday = point.date === dashboard.as_of_date
              const heightPct = maxVal > 0 && value > 0
                ? Math.max(10, Math.round((value / maxVal) * 100))
                : 0
              const metricTitle = TREND_METRICS.find((m) => m.key === trendMetric)?.label ?? ''
              return (
                <div
                  key={point.date}
                  className={`admin-trend-col${isToday ? ' is-today' : ''}${value === 0 ? ' is-zero' : ''}${index % 2 === 1 ? ' is-odd' : ''}`}
                  title={`${point.date} ${metricTitle}：${value} 人`}
                >
                  <span className="admin-trend-col__val mono">{value}</span>
                  <div className="admin-trend-col__track">
                    <div
                      className={`admin-trend-col__bar is-${trendMetric}`}
                      style={{ height: `${heightPct}%` }}
                    />
                  </div>
                  <span className="admin-trend-col__date">{shortMonthDay(point.date)}</span>
                </div>
              )
            })}
          </div>
        </div>
      )}
    </section>
  )
}

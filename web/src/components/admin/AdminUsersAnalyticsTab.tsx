import { useCallback, useMemo, useState } from 'react'
import { DIFFICULTY_OPTIONS, LEARNING_SCENARIOS } from '../../lib/difficulty'
import { durationText } from '../../lib/format'
import type { AdminUsersAnalyticsResponse } from '../../types/admin'
import AdminEChart, { type AdminChartOption, type AdminChartPalette } from './AdminEChart'
import type { AdminUsersFilters } from './userColumns'
import { pct, shortMonthDay } from './userFormatters'

type TrendSeriesKey = 'new_users' | 'active_users' | 'checkins'

function cohortLevelClass(val: number | null): string {
  if (val == null) return 'lvl-0'
  if (val >= 72) return 'lvl-5'
  if (val >= 60) return 'lvl-4'
  if (val >= 48) return 'lvl-3'
  if (val >= 34) return 'lvl-2'
  return 'lvl-1'
}

export default function AdminUsersAnalyticsTab({
  analytics,
  days,
  onDaysChange,
  onDrillDown,
  onOpenDeletions,
}: {
  analytics: AdminUsersAnalyticsResponse
  days: 7 | 14 | 30
  onDaysChange: (next: 7 | 14 | 30) => void
  onDrillDown: (patch: Partial<AdminUsersFilters>, toastHint?: string) => void
  onOpenDeletions?: (reason?: string) => void
}) {
  const [visibleSeries, setVisibleSeries] = useState<Record<TrendSeriesKey, boolean>>({
    new_users: true,
    active_users: true,
    checkins: true,
  })

  const { dashboard, survey_summary: survey, total } = analytics
  const trend = useMemo(() => dashboard.daily_trend ?? [], [dashboard.daily_trend])

  const toggleSeries = (key: TrendSeriesKey) => {
    const activeCount = Object.values(visibleSeries).filter(Boolean).length
    if (visibleSeries[key] && activeCount <= 1) return
    setVisibleSeries((prev) => ({ ...prev, [key]: !prev[key] }))
  }

  const buildTrendOption = useCallback((palette: AdminChartPalette): AdminChartOption => {
    const seriesMeta: Array<{ key: TrendSeriesKey; name: string; color: string; area?: boolean }> = [
      { key: 'new_users', name: '新增注册', color: palette.violet },
      { key: 'active_users', name: '活跃学习', color: palette.blue, area: true },
      { key: 'checkins', name: '完成打卡', color: palette.emerald },
    ]
    const n = trend.length
    const labelStep = n > 20 ? 4 : n > 10 ? 2 : 1
    return {
      tooltip: {
        trigger: 'axis',
        backgroundColor: palette.isDark ? '#181c28' : '#1c2434',
        borderColor: 'rgba(255,255,255,0.12)',
        textStyle: { color: '#f8fafc', fontSize: 12 },
      },
      grid: { top: 14, right: 18, bottom: 26, left: 38, containLabel: false },
      xAxis: {
        type: 'category',
        boundaryGap: false,
        data: trend.map((pt) => pt.date),
        axisLine: { lineStyle: { color: palette.border } },
        axisTick: { show: false },
        axisLabel: {
          color: palette.textMuted,
          fontSize: 11,
          interval: (idx: number) => (n - 1 - idx) % labelStep === 0,
          formatter: (val: string) => shortMonthDay(val),
        },
      },
      yAxis: {
        type: 'value',
        minInterval: 1,
        splitLine: { lineStyle: { color: palette.border, type: 'dashed' } },
        axisLabel: { color: palette.textMuted, fontSize: 11 },
      },
      series: seriesMeta
        .filter((s) => visibleSeries[s.key])
        .map((s) => ({
          name: s.name,
          type: 'line' as const,
          smooth: 0.2,
          symbol: 'circle',
          symbolSize: 6,
          showSymbol: n <= 16,
          lineStyle: { width: 2.4, color: s.color },
          itemStyle: { color: s.color },
          areaStyle: s.area
            ? {
                color: {
                  type: 'linear' as const,
                  x: 0,
                  y: 0,
                  x2: 0,
                  y2: 1,
                  colorStops: [
                    { offset: 0, color: palette.isDark ? 'rgba(96, 165, 250, 0.24)' : 'rgba(45, 114, 217, 0.18)' },
                    { offset: 1, color: palette.isDark ? 'rgba(96, 165, 250, 0.01)' : 'rgba(45, 114, 217, 0.01)' },
                  ],
                },
              }
            : undefined,
          data: trend.map((pt) => pt[s.key]),
        })),
    }
  }, [trend, visibleSeries])

  const diffItems = useMemo(() => {
    return DIFFICULTY_OPTIONS.map((opt) => ({
      tier: opt.tier,
      label: opt.shortLabel,
      count: survey.difficulty_counts[opt.tier] ?? 0,
    }))
  }, [survey.difficulty_counts])
  const diffTotal = Math.max(1, diffItems.reduce((acc, item) => acc + item.count, 0))

  const buildDonutOption = useCallback((palette: AdminChartPalette): AdminChartOption => {
    const colorMap: Record<string, string> = {
      beginner: palette.emerald,
      intermediate: palette.violet,
      advanced: palette.amber,
    }
    return {
      tooltip: {
        trigger: 'item',
        backgroundColor: palette.isDark ? '#181c28' : '#1c2434',
        borderColor: 'rgba(255,255,255,0.12)',
        textStyle: { color: '#f8fafc', fontSize: 12 },
        formatter: '{b}: {c} 人 ({d}%)',
      },
      series: [
        {
          name: '学习难度',
          type: 'pie',
          radius: ['54%', '82%'],
          center: ['50%', '50%'],
          avoidLabelOverlap: false,
          label: {
            show: true,
            position: 'center',
            formatter: `{num|${survey.completed_count}}\n{sub|已选人数}`,
            rich: {
              num: { fontSize: 18, fontWeight: 700, color: palette.text, lineHeight: 22 },
              sub: { fontSize: 11, color: palette.textMuted, lineHeight: 16 },
            },
          },
          labelLine: { show: false },
          data: diffItems.map((item) => ({
            name: item.label,
            value: item.count,
            tierKey: item.tier,
            itemStyle: { color: colorMap[item.tier] ?? palette.violet },
          })),
        },
      ],
    }
  }, [diffItems, survey.completed_count])

  const act = analytics.activity_breakdown
  const streak = analytics.streak_breakdown
  const ver = analytics.version_health
  const quota = analytics.quota_buckets
  const regPlats = dashboard.register_platform_counts ?? {}
  const studyPlats = dashboard.study_platform_counts ?? {}

  const cohorts = analytics.retention_cohorts ?? []
  const avgRate = (key: 'd1_rate' | 'd3_rate' | 'd7_rate') => {
    const vals = cohorts.map((c) => c[key]).filter((v): v is number => v != null)
    return vals.length > 0 ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : null
  }
  const avgD1 = avgRate('d1_rate')
  const avgD3 = avgRate('d3_rate')
  const avgD7 = avgRate('d7_rate')

  const totalConvSecs = dashboard.total_conversation_seconds ?? 0
  const voiceUsers = dashboard.conversation_users ?? 0
  const avgVoiceSecs = voiceUsers > 0 ? Math.round(totalConvSecs / voiceUsers) : 0

  const scenarioRows = LEARNING_SCENARIOS.map((sc) => ({
    id: sc.id,
    title: sc.title,
    count: survey.scenario_counts[sc.id] ?? 0,
  })).sort((a, b) => b.count - a.count)

  const deletion = analytics.deletion_summary ?? {
    total_deleted: 0,
    deleted_today: 0,
    deleted_7d: 0,
    deleted_30d: 0,
    with_feedback_count: 0,
    feedback_rate: 0,
    same_day_count: 0,
    avg_lifetime_days: 0,
    re_registered_count: 0,
    no_reason_count: 0,
    reason_counts: [],
    lifetime_buckets: {},
    platform_counts: {},
    daily_trend: [],
  }
  const topDeletionReasons = deletion.reason_counts.filter((row) => row.count > 0).slice(0, 6)

  return (
    <div className="au-analytics-view">
      <div className="au-section-toolbar">
        <div className="au-section-toolbar__left">
          <span className="au-section-toolbar__title">用户运营分析</span>
          <span className="au-section-toolbar__meta">口径：上海时间自然日 · 点击任意数据条或分档可直接下钻到用户列表</span>
        </div>
        <div className="au-seg" role="tablist" aria-label="运营趋势统计天数">
          {([7, 14, 30] as const).map((opt) => (
            <button
              key={opt}
              type="button"
              role="tab"
              aria-selected={days === opt}
              className={`au-seg__btn${days === opt ? ' is-active' : ''}`}
              onClick={() => onDaysChange(opt)}
            >
              {opt} 天
            </button>
          ))}
        </div>
      </div>

      <div className="au-grid">
        {/* 1. Multi-series Trend */}
        <article className="au-card au-col-12">
          <div className="au-card__head">
            <div>
              <h2 className="au-card__title">近 {days} 天核心增长与学习趋势</h2>
              <p className="au-card__sub">支持图例切换，悬停可对比每日新增注册、活跃学习与完成打卡人数</p>
            </div>
            <div className="au-legend-row">
              {([
                { key: 'new_users' as const, label: '新增注册', colorClass: 'is-violet' },
                { key: 'active_users' as const, label: '活跃学习', colorClass: 'is-blue' },
                { key: 'checkins' as const, label: '完成打卡', colorClass: 'is-emerald' },
              ]).map((item) => (
                <button
                  key={item.key}
                  type="button"
                  aria-pressed={visibleSeries[item.key]}
                  className={`au-legend-btn${visibleSeries[item.key] ? ' is-on' : ''}`}
                  onClick={() => toggleSeries(item.key)}
                >
                  <span className={`au-dot ${item.colorClass}`} aria-hidden />
                  {item.label}
                </button>
              ))}
            </div>
          </div>
          {trend.length > 0 ? (
            <AdminEChart
              buildOption={buildTrendOption}
              height={230}
              ariaLabel={`近 ${days} 天新增注册、活跃学习与打卡趋势图`}
            />
          ) : (
            <div className="admin-empty">暂无趋势数据</div>
          )}
        </article>

        {/* 2. D1 / D3 / D7 Retention Cohort Heatmap */}
        <article className="au-card au-col-7">
          <div className="au-card__head">
            <div>
              <h2 className="au-card__title">新客留存队列 (D1 / D3 / D7)</h2>
              <p className="au-card__sub">按注册自然日统计后续第 1、3、7 天产生学习或打卡行为的用户留存率</p>
            </div>
            <span className="au-badge au-badge--violet">
              D1 均值 {avgD1 != null ? `${avgD1}%` : '待统计'}
            </span>
          </div>
          <div className="au-table-scroll">
            <table className="au-cohort-table" aria-label="新注册用户留存队列">
              <thead>
                <tr>
                  <th>注册批次</th>
                  <th>注册数</th>
                  <th>D1 次日</th>
                  <th>D3 三日</th>
                  <th>D7 七日</th>
                </tr>
              </thead>
              <tbody>
                {cohorts.map((row) => {
                  const renderWindowCell = (count: number | null, rate: number | null, label: string) => {
                    if (rate == null || row.size === 0) {
                      return (
                        <td>
                          <div className="au-cohort-cell lvl-0">
                            {row.size === 0 && count != null ? '0 新客' : '待统计'}
                          </div>
                        </td>
                      )
                    }
                    return (
                      <td>
                        <div
                          className={`au-cohort-cell ${cohortLevelClass(rate)}`}
                          title={`${row.date} ${label}留存 ${rate}%（${count ?? 0}/${row.size} 人）`}
                        >
                          {rate}%
                        </div>
                      </td>
                    )
                  }
                  return (
                    <tr key={row.date}>
                      <td className="mono">{shortMonthDay(row.date)}</td>
                      <td className="au-cohort-size num">{row.size} 人</td>
                      {renderWindowCell(row.d1_count, row.d1_rate, '次日')}
                      {renderWindowCell(row.d3_count, row.d3_rate, '3 日')}
                      {renderWindowCell(row.d7_count, row.d7_rate, '7 日')}
                    </tr>
                  )
                })}
                <tr className="au-cohort-avg">
                  <td>批次均值</td>
                  <td className="au-cohort-size num">
                    {cohorts.reduce((acc, c) => acc + c.size, 0)} 人
                  </td>
                  <td><div className={`au-cohort-cell ${cohortLevelClass(avgD1)}`}>{avgD1 != null ? `${avgD1}%` : '待统计'}</div></td>
                  <td><div className={`au-cohort-cell ${cohortLevelClass(avgD3)}`}>{avgD3 != null ? `${avgD3}%` : '待统计'}</div></td>
                  <td><div className={`au-cohort-cell ${cohortLevelClass(avgD7)}`}>{avgD7 != null ? `${avgD7}%` : '待统计'}</div></td>
                </tr>
              </tbody>
            </table>
          </div>
        </article>

        {/* 3. Activity & Streak Breakdown */}
        <article className="au-card au-col-5">
          <div className="au-card__head">
            <div>
              <h2 className="au-card__title">活跃分层与连续学习分布</h2>
              <p className="au-card__sub">识别活跃主力与待唤醒人群，点击任意行筛选用户</p>
            </div>
          </div>
          <div className="au-seg-bar" aria-label="活跃用户比例">
            <button
              type="button"
              className="au-seg-bar__item is-emerald"
              style={{ width: `${pct(act.active_today, total)}%` }}
              title={`今日活跃 ${act.active_today} 人`}
              onClick={() => onDrillDown({ activity: 'active_today' }, '已筛选：今日活跃学习用户')}
            />
            <button
              type="button"
              className="au-seg-bar__item is-blue"
              style={{ width: `${pct(act.active_7d_only, total)}%` }}
              title={`近 7 日活跃 ${act.active_today + act.active_7d_only} 人`}
              onClick={() => onDrillDown({ activity: 'active_7d' }, '已筛选：近 7 日活跃用户')}
            />
            <button
              type="button"
              className="au-seg-bar__item is-slate"
              style={{ width: `${pct(act.dormant, total)}%` }}
              title={`沉睡超过 7 日 ${act.dormant} 人`}
              onClick={() => onDrillDown({ activity: 'dormant' }, '已筛选：沉睡（近 7 日未学）用户')}
            />
          </div>

          <div className="au-tier-list">
            {[
              { label: '今日活跃', count: act.active_today, color: 'is-emerald', filter: { activity: 'active_today' as const }, hint: '今日活跃' },
              { label: '近 7 日活跃', count: act.active_today + act.active_7d_only, color: 'is-blue', filter: { activity: 'active_7d' as const }, hint: '近 7 日活跃' },
              { label: '沉睡 (>7日)', count: act.dormant, color: 'is-slate', filter: { activity: 'dormant' as const }, hint: '沉睡 (>7日)' },
            ].map((row) => (
              <button
                key={row.label}
                type="button"
                className="au-tier-row"
                onClick={() => onDrillDown(row.filter, `已筛选：${row.hint}`)}
              >
                <span className="au-tier-row__label"><span className={`au-dot ${row.color}`} />{row.label}</span>
                <div className="au-tier-row__track">
                  <div className={`au-tier-row__fill ${row.color}`} style={{ width: `${pct(row.count, total)}%` }} />
                </div>
                <span className="au-tier-row__val num">{row.count} 人 ({pct(row.count, total)}%)</span>
              </button>
            ))}
          </div>

          <div className="au-divider-section">
            <div className="au-card__sub" style={{ marginBottom: 8 }}>连续学习天数分层</div>
            <div className="au-tier-list">
              {[
                { label: '连续 >= 7 天', count: streak.seven_plus, color: 'is-violet', key: '7_plus' as const },
                { label: '连续 2-6 天', count: streak.two_to_six, color: 'is-amber', key: '2_6' as const },
                { label: '连续 1 天', count: streak.one, color: 'is-blue', key: '1' as const },
                { label: '暂无连续 (0天)', count: streak.zero, color: 'is-slate', key: '0' as const },
              ].map((row) => (
                <button
                  key={row.key}
                  type="button"
                  className="au-tier-row"
                  onClick={() => onDrillDown({ streak: row.key }, `已筛选：${row.label}`)}
                >
                  <span className="au-tier-row__label"><span className={`au-dot ${row.color}`} />{row.label}</span>
                  <div className="au-tier-row__track">
                    <div className={`au-tier-row__fill ${row.color}`} style={{ width: `${pct(row.count, total)}%` }} />
                  </div>
                  <span className="au-tier-row__val num">{row.count} 人 ({pct(row.count, total)}%)</span>
                </button>
              ))}
            </div>
          </div>
        </article>

        {/* 4. Platform & Version Health */}
        <article className="au-card au-col-6">
          <div className="au-card__head">
            <div>
              <h2 className="au-card__title">端来源与版本升级健康度</h2>
              <p className="au-card__sub">
                目标版本：iOS {dashboard.latest_ios_native ?? '未配置'} · Android {dashboard.latest_android_native ?? '未配置'} · OTA v{dashboard.latest_ota_version ?? dashboard.app_version ?? '-'}
              </p>
            </div>
            <button
              type="button"
              className="text-action"
              onClick={() => onDrillDown({ platform: 'unknown' }, '已筛选：历史未知注册端')}
            >
              历史未知 {regPlats.unknown ?? 0} 人
            </button>
          </div>
          <div className="au-platform-grid">
            {([
              { key: 'ios' as const, label: 'iOS', tone: 'au-badge--violet' },
              { key: 'android' as const, label: 'Android', tone: 'au-badge--success' },
              { key: 'web' as const, label: 'Web', tone: 'au-badge--info' },
            ]).map((p) => {
              const regCnt = regPlats[p.key] ?? 0
              const studyCnt = studyPlats[p.key] ?? 0
              return (
                <button
                  key={p.key}
                  type="button"
                  className="au-platform-tile"
                  onClick={() => onDrillDown({ platform: p.key }, `已筛选端来源：${p.label}`)}
                >
                  <div className="au-platform-tile__head">
                    <span>{p.label}</span>
                    <span className={`au-badge ${p.tone}`}>{pct(regCnt, total)}%</span>
                  </div>
                  <div className="au-platform-tile__nums num">
                    <span>注册 <strong>{regCnt}</strong></span>
                    <span>学习 {studyCnt}</span>
                  </div>
                </button>
              )
            })}
          </div>
          <div className="au-version-grid">
            {[
              { key: 'latest' as const, label: '底座与热更新最新', count: ver.latest, dot: 'is-emerald' },
              { key: 'outdated_ota' as const, label: 'OTA 待更新', count: ver.outdated_ota, dot: 'is-amber' },
              { key: 'outdated_native' as const, label: '客户端底座待更新', count: ver.outdated_native, dot: 'is-rose' },
              { key: 'pending_report' as const, label: '版本待上报', count: ver.pending_report, dot: 'is-slate' },
            ].map((item) => (
              <button
                key={item.key}
                type="button"
                className="au-version-btn"
                onClick={() => onDrillDown({ version: item.key }, `已筛选：${item.label}`)}
              >
                <span className="au-version-btn__left"><span className={`au-dot ${item.dot}`} />{item.label}</span>
                <span className="au-version-btn__val num">{item.count} 人</span>
              </button>
            ))}
          </div>
        </article>

        {/* 5. AI Voice & Quota Distribution */}
        <article className="au-card au-col-6">
          <div className="au-card__head">
            <div>
              <h2 className="au-card__title">AI 语音对话使用与额度分布</h2>
              <p className="au-card__sub">监控用户对话消耗深度与低余额预警，点击分档一键定位需要调额的用户</p>
            </div>
          </div>
          <div className="au-voice-callouts">
            <div className="au-voice-callout">
              <span>累计 AI 对话</span>
              <strong className="num">{durationText(totalConvSecs)}</strong>
            </div>
            <div className="au-voice-callout">
              <span>已使用人数</span>
              <strong className="num">{voiceUsers} 人 ({pct(voiceUsers, total)}%)</strong>
            </div>
            <div className="au-voice-callout">
              <span>人均消耗时长</span>
              <strong className="num">{durationText(avgVoiceSecs)}</strong>
            </div>
          </div>
          <div className="au-tier-list">
            {[
              { key: 'uninitialized' as const, label: '未激活赠送', count: quota.uninitialized, color: 'is-slate' },
              { key: 'zero' as const, label: '余额耗尽 (0分)', count: quota.zero, color: 'is-rose' },
              { key: 'low' as const, label: '低余额 (<5分)', count: quota.low, color: 'is-amber' },
              { key: 'mid' as const, label: '常规 (5-30分)', count: quota.mid, color: 'is-blue' },
              { key: 'high' as const, label: '充裕 (>=30分)', count: quota.high, color: 'is-emerald' },
            ].map((row) => (
              <button
                key={row.key}
                type="button"
                className="au-tier-row"
                onClick={() => onDrillDown({ quotaBucket: row.key }, `已筛选 AI 额度：${row.label}`)}
              >
                <span className="au-tier-row__label"><span className={`au-dot ${row.color}`} />{row.label}</span>
                <div className="au-tier-row__track">
                  <div className={`au-tier-row__fill ${row.color}`} style={{ width: `${pct(row.count, total)}%` }} />
                </div>
                <span className="au-tier-row__val num">{row.count} 人 ({pct(row.count, total)}%)</span>
              </button>
            ))}
          </div>
        </article>

        {/* 6. Difficulty & Scenarios Profile */}
        <article className="au-card au-col-12">
          <div className="au-card__head">
            <div>
              <h2 className="au-card__title">学习难度与高频场景画像</h2>
              <p className="au-card__sub">
                基于开屏引导问卷回收数据（已回收 {survey.completed_count} / {survey.total_users} 人，完成率 {pct(survey.completed_count, survey.total_users)}%）
              </p>
            </div>
          </div>
          <div className="au-profile-split">
            <div>
              <div className="au-donut-box">
                <div className="au-donut-canvas">
                  <AdminEChart
                    buildOption={buildDonutOption}
                    height={152}
                    ariaLabel="学习难度档位分布环形图"
                    onChartClick={(ev) => {
                      const d = ev.data as { tierKey?: 'beginner' | 'intermediate' | 'advanced' } | undefined
                      if (d?.tierKey) {
                        onDrillDown({ difficulty: d.tierKey }, `已筛选难度：${ev.name ?? d.tierKey}`)
                      }
                    }}
                  />
                </div>
                <div className="au-donut-legend">
                  {diffItems.map((item) => {
                    const colorClass = item.tier === 'beginner' ? 'is-emerald' : item.tier === 'advanced' ? 'is-amber' : 'is-violet'
                    return (
                      <button
                        key={item.tier}
                        type="button"
                        className="au-donut-legend-btn"
                        onClick={() => onDrillDown({ difficulty: item.tier }, `已筛选难度：${item.label}`)}
                      >
                        <span className="au-donut-legend-btn__name"><span className={`au-dot ${colorClass}`} />{item.label}</span>
                        <span className="num">{item.count} 人 ({pct(item.count, diffTotal)}%)</span>
                      </button>
                    )
                  })}
                </div>
              </div>

              <div className="au-survey-pills">
                <button type="button" className="au-survey-pill-btn" onClick={() => onDrillDown({ survey: 'completed' }, '已筛选：已完成问卷')}>
                  已完成问卷 {survey.completed_count} 人
                </button>
                <button type="button" className="au-survey-pill-btn" onClick={() => onDrillDown({ survey: 'skipped' }, '已筛选：已跳过问卷')}>
                  已跳过 {survey.skipped_count} 人
                </button>
                <button type="button" className="au-survey-pill-btn" onClick={() => onDrillDown({ survey: 'pending' }, '已筛选：待填写问卷')}>
                  待填写 {survey.pending_count} 人
                </button>
              </div>
            </div>

            <div className="au-tier-list">
              <div className="au-card__sub" style={{ marginBottom: 4 }}>高频学习场景偏好（多选统计）</div>
              {scenarioRows.map((sc) => {
                const share = pct(sc.count, survey.completed_count)
                return (
                  <div key={sc.id} className="au-tier-row is-static">
                    <span className="au-tier-row__label">{sc.title}</span>
                    <div className="au-tier-row__track">
                      <div className="au-tier-row__fill is-violet" style={{ width: `${share}%` }} />
                    </div>
                    <span className="au-tier-row__val num">{sc.count} 人 ({share}%)</span>
                  </div>
                )
              })}
            </div>
          </div>
        </article>

        {/* 7. Account Deletion & Churn Feedback */}
        <article className="au-card au-col-12" aria-label="账号注销与流失反馈">
          <div className="au-card__head">
            <div>
              <h2 className="au-card__title">账号注销与流失反馈</h2>
              <p className="au-card__sub">
                仅统计用户自主注销（不包含管理员删除测试账号），点击任意原因可查看对应明细
              </p>
            </div>
            {onOpenDeletions && (
              <button
                type="button"
                className="text-action"
                onClick={() => onOpenDeletions()}
              >
                查看注销明细
              </button>
            )}
          </div>

          {deletion.total_deleted === 0 ? (
            <div className="admin-empty">暂无用户自主注销记录</div>
          ) : (
            <div className="au-profile-split">
              <div className="au-voice-callouts au-deletion-summary-grid">
                <div className="au-voice-callout">
                  <span>累计注销</span>
                  <strong className="num">{deletion.total_deleted} 人</strong>
                </div>
                <div className="au-voice-callout">
                  <span>近 7 日 / 30 日</span>
                  <strong className="num">{deletion.deleted_7d} / {deletion.deleted_30d} 人</strong>
                </div>
                <div className="au-voice-callout">
                  <span>反馈填写率</span>
                  <strong className="num">{deletion.feedback_rate}% ({deletion.with_feedback_count} 人)</strong>
                </div>
                <div className="au-voice-callout">
                  <span>当日注销</span>
                  <strong className="num">{deletion.same_day_count} 人</strong>
                </div>
                <div className="au-voice-callout">
                  <span>平均使用天数</span>
                  <strong className="num">{deletion.avg_lifetime_days} 天</strong>
                </div>
                <div className="au-voice-callout">
                  <span>回流重注</span>
                  <strong className="num">{deletion.re_registered_count} 人</strong>
                </div>
              </div>

              <div className="au-tier-list">
                <div className="au-card__sub" style={{ marginBottom: 4 }}>主要注销原因（多选统计）</div>
                {topDeletionReasons.map((row) => (
                  <button
                    key={row.key}
                    type="button"
                    className="au-tier-row"
                    onClick={() => onOpenDeletions?.(row.key)}
                  >
                    <span className="au-tier-row__label">
                      <span className="au-dot is-rose" />
                      {row.label}
                    </span>
                    <div className="au-tier-row__track">
                      <div className="au-tier-row__fill is-rose" style={{ width: `${row.share}%` }} />
                    </div>
                    <span className="au-tier-row__val num">{row.count} 人 ({row.share}%)</span>
                  </button>
                ))}
                {deletion.no_reason_count > 0 && (
                  <button
                    type="button"
                    className="au-tier-row"
                    onClick={() => onOpenDeletions?.('none')}
                  >
                    <span className="au-tier-row__label">
                      <span className="au-dot is-slate" />
                      未选择原因
                    </span>
                    <div className="au-tier-row__track">
                      <div
                        className="au-tier-row__fill is-slate"
                        style={{ width: `${pct(deletion.no_reason_count, deletion.total_deleted)}%` }}
                      />
                    </div>
                    <span className="au-tier-row__val num">
                      {deletion.no_reason_count} 人 ({pct(deletion.no_reason_count, deletion.total_deleted)}%)
                    </span>
                  </button>
                )}
              </div>
            </div>
          )}
        </article>
      </div>
    </div>
  )
}

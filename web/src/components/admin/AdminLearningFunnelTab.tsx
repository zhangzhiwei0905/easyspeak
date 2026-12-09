import { useCallback, useMemo, useState } from 'react'
import { Loader2, RefreshCw } from 'lucide-react'
import { adminApi } from '../../lib/adminApi'
import { useAdminApi } from '../../hooks/useAdminApi'
import type { AdminFunnelStep, AdminFunnelSummary } from '../../types/admin'
import AdminEChart, { type AdminChartOption, type AdminChartPalette } from './AdminEChart'
import { pct, shortMonthDay } from './userFormatters'

const DAY_OPTIONS = [7, 14, 30] as const
type DailySeriesKey = 'home_viewed' | 'lesson_started' | 'lesson_completed' | 'checkins'

function FunnelStepsCard({
  title,
  subtitle,
  steps,
}: {
  title: string
  subtitle: string
  steps: AdminFunnelStep[]
}) {
  const firstCount = steps[0]?.count ?? 0
  let worstIdx = -1
  let worstRate = 101
  steps.forEach((step, idx) => {
    if (idx === 0) return
    const prev = steps[idx - 1].count
    const rate = prev > 0 ? (step.count / prev) * 100 : 100
    if (rate < worstRate) {
      worstRate = rate
      worstIdx = idx
    }
  })

  const lastCount = steps[steps.length - 1]?.count ?? 0

  return (
    <article className="au-card" aria-label={title}>
      <div className="au-card__head">
        <div>
          <h2 className="au-card__title">{title}</h2>
          <p className="au-card__sub">{subtitle}</p>
        </div>
        <span className="au-badge au-badge--violet">整体转化 {pct(lastCount, firstCount)}%</span>
      </div>
      <div className="au-funnel-steps">
        {steps.map((step, index) => {
          const prevCount = index > 0 ? steps[index - 1].count : step.count
          const ofFirstPct = pct(step.count, firstCount)
          const stepPct = index === 0 ? 100 : pct(step.count, prevCount)
          const barWidth = firstCount > 0 ? Math.max(step.count > 0 ? 6 : 0, Math.round((step.count / firstCount) * 100)) : 0
          const isBottleneck = index === worstIdx && worstRate < 95
          const countOnDark = barWidth >= 24
          return (
            <div key={step.key} className={`au-funnel-row${isBottleneck ? ' is-bottleneck' : ''}`}>
              <div className="au-funnel-row__name">{step.label}</div>
              <div className="au-funnel-row__track">
                <div className="au-funnel-row__fill" style={{ width: `${barWidth}%` }} />
                <span className={`au-funnel-row__count num${countOnDark ? ' is-on-dark' : ''}`}>{step.count}</span>
              </div>
              <div className="au-funnel-row__rates num">
                <span>总 <strong>{ofFirstPct}%</strong></span>
                {index > 0 && <span> · 步 {stepPct}%</span>}
                {isBottleneck && <span className="au-funnel-bottleneck">最大流失</span>}
              </div>
            </div>
          )
        })}
      </div>
    </article>
  )
}

export default function AdminLearningFunnelTab() {
  const [days, setDays] = useState<7 | 14 | 30>(7)
  const [dropoffType, setDropoffType] = useState<'all' | 'phrase' | 'word'>('all')
  const [dailyMode, setDailyMode] = useState<'chart' | 'table'>('chart')
  const [visibleSeries, setVisibleSeries] = useState<Record<DailySeriesKey, boolean>>({
    home_viewed: true,
    lesson_started: true,
    lesson_completed: true,
    checkins: true,
  })

  const { data, loading, error, refresh } = useAdminApi<AdminFunnelSummary>(
    () => adminApi.get<AdminFunnelSummary>(`/admin/funnel/summary?days=${days}`),
    [days],
  )

  const daily = useMemo(() => data?.daily ?? [], [data])

  const toggleSeries = (key: DailySeriesKey) => {
    const activeCount = Object.values(visibleSeries).filter(Boolean).length
    if (visibleSeries[key] && activeCount <= 1) return
    setVisibleSeries((prev) => ({ ...prev, [key]: !prev[key] }))
  }

  const buildDailyOption = useCallback((palette: AdminChartPalette): AdminChartOption => {
    const seriesMeta: Array<{ key: DailySeriesKey; name: string; color: string; area?: boolean }> = [
      { key: 'home_viewed', name: '进入首页', color: palette.slate },
      { key: 'lesson_started', name: '开始学习', color: palette.blue },
      { key: 'lesson_completed', name: '完成学习', color: palette.violet, area: true },
      { key: 'checkins', name: '获得打卡', color: palette.emerald },
    ]
    const n = daily.length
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
        data: daily.map((pt) => pt.date),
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
          lineStyle: { width: 2.3, color: s.color },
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
                    { offset: 0, color: palette.isDark ? 'rgba(169, 136, 255, 0.22)' : 'rgba(100, 52, 223, 0.16)' },
                    { offset: 1, color: palette.isDark ? 'rgba(169, 136, 255, 0.01)' : 'rgba(100, 52, 223, 0.01)' },
                  ],
                },
              }
            : undefined,
          data: daily.map((pt) => pt[s.key]),
        })),
    }
  }, [daily, visibleSeries])

  const filteredDropoffs = (data?.dropoffs ?? []).filter(
    (d) => dropoffType === 'all' || d.learn_type === dropoffType,
  )
  const maxDropoffUsers = Math.max(1, filteredDropoffs.reduce((m, d) => Math.max(m, d.users), 0))
  const totalDropoffUsers = filteredDropoffs.reduce((acc, d) => acc + d.users, 0)

  const phaseMeta: Array<{ key: string; label: string; buckets: string[] }> = [
    { key: 'exposure', label: '曝光（听与看）', buckets: ['1-3', '4-6', '7-10', '10+'] },
    { key: 'quiz', label: '测验', buckets: ['1-5', '6-10', '11-15', '16-20', '20+', '重试'] },
    { key: 'recall', label: '回忆', buckets: ['1-3', '4-6', '7-10', '10+'] },
  ]

  return (
    <section className="admin-funnel au-funnel-view" aria-labelledby="admin-funnel-title">
      <div className="au-section-toolbar">
        <div className="au-section-toolbar__left">
          <h2 id="admin-funnel-title" className="au-section-toolbar__title" style={{ margin: 0 }}>学习漏斗</h2>
          <span className="au-section-toolbar__meta">
            {data?.tracking_since
              ? `埋点自 ${data.tracking_since} 起采集，之前的步骤只统计注册/学习/打卡表`
              : '暂未收到前端学习漏斗埋点，当前仅展示注册/学习/打卡表统计'}
          </span>
        </div>
        <div className="au-card__actions">
          <div className="au-seg" role="tablist" aria-label="漏斗统计天数">
            {DAY_OPTIONS.map((opt) => (
              <button
                key={opt}
                type="button"
                role="tab"
                aria-selected={days === opt}
                className={`au-seg__btn${days === opt ? ' is-active' : ''}`}
                onClick={() => setDays(opt)}
              >
                {opt} 天
              </button>
            ))}
          </div>
          <button type="button" className="btn btn-outline btn-sm" onClick={refresh} disabled={loading}>
            <RefreshCw size={14} className={loading ? 'spin' : undefined} aria-hidden />刷新
          </button>
        </div>
      </div>

      {error ? (
        <div className="admin-inline-error" role="alert">
          {error}
          <button type="button" className="text-action" onClick={refresh}>重试</button>
        </div>
      ) : loading && !data ? (
        <div className="admin-list-loading"><Loader2 size={17} className="spin" aria-hidden />正在统计学习漏斗…</div>
      ) : data ? (
        <>
          <div className="au-funnel-grid">
            <FunnelStepsCard
              title="新注册用户漏斗"
              subtitle={`最近 ${data.days} 天新注册用户从注册到次日回访的转化`}
              steps={data.cohort_steps}
            />
            <FunnelStepsCard
              title="活跃用户转化"
              subtitle={`最近 ${data.days} 天所有用户从进入首页到打卡及次日回访`}
              steps={data.activity_steps}
            />
          </div>

          <div className="au-grid">
            <article className="au-card au-col-12" aria-label="学习中途流失点">
              <div className="au-card__head">
                <div>
                  <h2 className="au-card__title">流失集中点</h2>
                  <p className="au-card__sub">
                    开始学习但未完成的用户最后停留在哪个阶段与题号区间（合计 {totalDropoffUsers} 人次）
                  </p>
                </div>
                <div className="au-seg" role="tablist" aria-label="流失课程类型">
                  {([
                    { key: 'all' as const, label: '全部课程' },
                    { key: 'phrase' as const, label: '短语课' },
                    { key: 'word' as const, label: '单词课' },
                  ]).map((opt) => (
                    <button
                      key={opt.key}
                      type="button"
                      role="tab"
                      aria-selected={dropoffType === opt.key}
                      className={`au-seg__btn${dropoffType === opt.key ? ' is-active' : ''}`}
                      onClick={() => setDropoffType(opt.key)}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {filteredDropoffs.length === 0 ? (
                <div className="admin-empty">统计周期内暂无未完成流失记录</div>
              ) : (
                <div className="au-dropoff-grid">
                  {phaseMeta.map((ph) => {
                    const phaseAll = filteredDropoffs.filter((d) => d.phase === ph.key)
                    const extraBuckets = phaseAll
                      .map((d) => d.position)
                      .filter((pos) => !ph.buckets.includes(pos))
                    const orderedBuckets = [...ph.buckets, ...Array.from(new Set(extraBuckets))]
                    const rows = orderedBuckets
                      .map((bucket) => ({
                        position: bucket,
                        users: phaseAll.filter((d) => d.position === bucket).reduce((a, b) => a + b.users, 0),
                      }))
                      .filter((r) => r.users > 0 || ['1-3', '4-6', '7-10', '1-5', '6-10', '11-15', '16-20', '重试'].includes(r.position))

                    const phaseTotal = phaseAll.reduce((acc, d) => acc + d.users, 0)
                    return (
                      <div key={ph.key} className="au-dropoff-box">
                        <div className="au-dropoff-box__head">
                          <span>{ph.label}</span>
                          <span className="num">{phaseTotal} 人</span>
                        </div>
                        {rows.map((r) => {
                          const w = r.users > 0 ? Math.max(8, Math.round((r.users / maxDropoffUsers) * 100)) : 0
                          return (
                            <div key={r.position} className="au-dropoff-bucket">
                              <span className="mono">{r.position}</span>
                              <div className="au-dropoff-bucket__track">
                                <div className="au-dropoff-bucket__fill" style={{ width: `${w}%` }} />
                              </div>
                              <span className="num" style={{ textAlign: 'right' }}>{r.users} 人</span>
                            </div>
                          )
                        })}
                      </div>
                    )
                  })}
                </div>
              )}
            </article>

            <article className="au-card au-col-12" aria-label="每日转化明细">
              <div className="au-card__head">
                <div>
                  <h2 className="au-card__title">每日漏斗趋势</h2>
                  <p className="au-card__sub">每日进首页、开课、完课与打卡的去重人数</p>
                </div>
                <div className="au-card__actions">
                  {dailyMode === 'chart' && (
                    <div className="au-legend-row">
                      {([
                        { key: 'home_viewed' as const, label: '进首页', color: 'is-slate' },
                        { key: 'lesson_started' as const, label: '开始学习', color: 'is-blue' },
                        { key: 'lesson_completed' as const, label: '完成学习', color: 'is-violet' },
                        { key: 'checkins' as const, label: '打卡', color: 'is-emerald' },
                      ]).map((item) => (
                        <button
                          key={item.key}
                          type="button"
                          aria-pressed={visibleSeries[item.key]}
                          className={`au-legend-btn${visibleSeries[item.key] ? ' is-on' : ''}`}
                          onClick={() => toggleSeries(item.key)}
                        >
                          <span className={`au-dot ${item.color}`} />
                          {item.label}
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="au-seg" role="tablist" aria-label="每日漏斗展示方式">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={dailyMode === 'chart'}
                      className={`au-seg__btn${dailyMode === 'chart' ? ' is-active' : ''}`}
                      onClick={() => setDailyMode('chart')}
                    >
                      趋势图
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={dailyMode === 'table'}
                      className={`au-seg__btn${dailyMode === 'table' ? ' is-active' : ''}`}
                      onClick={() => setDailyMode('table')}
                    >
                      每日明细表
                    </button>
                  </div>
                </div>
              </div>

              {dailyMode === 'chart' ? (
                daily.length > 0 ? (
                  <AdminEChart
                    buildOption={buildDailyOption}
                    height={224}
                    ariaLabel="每日漏斗趋势图"
                  />
                ) : (
                  <div className="admin-empty">暂无每日漏斗趋势数据</div>
                )
              ) : (
                <div className="admin-table-wrap">
                  <table className="admin-users__table admin-funnel-table">
                    <thead>
                      <tr>
                        <th>日期</th>
                        <th>进首页</th>
                        <th>开始学习</th>
                        <th>完成学习</th>
                        <th>打卡</th>
                        <th>开课完课率</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[...daily].reverse().map((pt) => (
                        <tr key={pt.date}>
                          <td className="mono">{pt.date}</td>
                          <td>{pt.home_viewed}</td>
                          <td>{pt.lesson_started}</td>
                          <td>{pt.lesson_completed}</td>
                          <td><strong>{pt.checkins}</strong></td>
                          <td className="num">{pct(pt.lesson_completed, pt.lesson_started)}%</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </article>
          </div>
        </>
      ) : null}
    </section>
  )
}

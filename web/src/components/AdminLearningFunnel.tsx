import { useState } from 'react'
import { Loader2, RefreshCw } from 'lucide-react'
import { adminApi } from '../lib/adminApi'
import { useAdminApi } from '../hooks/useAdminApi'
import { funnelLearnTypeLabel, funnelPhaseLabel } from '../lib/funnelLabels'
import type { AdminFunnelStep, AdminFunnelSummary } from '../types/admin'

const DAY_OPTIONS = [7, 14, 30] as const

function FunnelStepsCard({ title, subtitle, steps }: {
  title: string
  subtitle: string
  steps: AdminFunnelStep[]
}) {
  const firstCount = steps[0]?.count ?? 0
  return (
    <section className="admin-panel admin-funnel-card" aria-label={title}>
      <div className="admin-funnel-card__head">
        <h2>{title}</h2>
        <p className="hint">{subtitle}</p>
      </div>
      <div className="admin-funnel-bars">
        {steps.map((step, index) => {
          const prevCount = index > 0 ? steps[index - 1].count : step.count
          const ofFirstPct = firstCount > 0 ? Math.round((step.count / firstCount) * 100) : 0
          const stepPct = index === 0
            ? 100
            : prevCount > 0
              ? Math.round((step.count / prevCount) * 100)
              : 0
          const barWidth = firstCount > 0 ? Math.max(step.count > 0 ? 4 : 0, Math.round((step.count / firstCount) * 100)) : 0
          return (
            <div key={step.key} className="admin-funnel-row">
              <div className="admin-funnel-row__label">
                <span>{step.label}</span>
                <strong>{step.count}</strong>
              </div>
              <div className="admin-funnel-row__track" aria-hidden>
                <div className="admin-funnel-row__fill" style={{ width: `${barWidth}%` }} />
              </div>
              <div className="admin-funnel-row__rates mono">
                <span>总 {ofFirstPct}%</span>
                {index > 0 && <span className="hint">步 {stepPct}%</span>}
              </div>
            </div>
          )
        })}
      </div>
    </section>
  )
}

export default function AdminLearningFunnel() {
  const [days, setDays] = useState<7 | 14 | 30>(7)
  const { data, loading, error, refresh } = useAdminApi<AdminFunnelSummary>(
    () => adminApi.get<AdminFunnelSummary>(`/admin/funnel/summary?days=${days}`),
    [days],
  )

  return (
    <section className="admin-funnel" aria-labelledby="admin-funnel-title">
      <div className="admin-exceptions__head">
        <div>
          <h1 id="admin-funnel-title">学习漏斗</h1>
          <p className="hint">
            {data?.tracking_since
              ? `埋点自 ${data.tracking_since} 起采集，之前的步骤只统计注册/学习/打卡表`
              : '暂未收到前端学习漏斗埋点，当前仅展示注册/学习/打卡表统计'}
          </p>
        </div>
        <div className="admin-funnel__controls">
          <div className="admin-segment admin-segment--compact" role="tablist" aria-label="统计天数">
            {DAY_OPTIONS.map((opt) => (
              <button
                key={opt}
                type="button"
                role="tab"
                aria-selected={days === opt}
                className={days === opt ? 'is-active' : ''}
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
          <div className="admin-funnel-grid">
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

          <section className="admin-panel" aria-label="学习中途流失点">
            <div className="admin-funnel-card__head">
              <h2>流失集中点</h2>
              <p className="hint">开始学习但未完成的用户最后停留在哪个阶段与题号区间</p>
            </div>
            {data.dropoffs.length === 0 ? (
              <div className="admin-empty">统计周期内暂无未完成流失记录</div>
            ) : (
              <div className="admin-table-wrap">
                <table className="admin-users__table admin-funnel-table">
                  <thead>
                    <tr>
                      <th>课程类型</th>
                      <th>停留阶段</th>
                      <th>题号区间</th>
                      <th>流失人数</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.dropoffs.map((row) => (
                      <tr key={`${row.learn_type}:${row.phase}:${row.position}`}>
                        <td>{funnelLearnTypeLabel(row.learn_type)}</td>
                        <td>{funnelPhaseLabel(row.phase)}</td>
                        <td className="mono">{row.position}</td>
                        <td><strong>{row.users}</strong></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="admin-panel" aria-label="每日转化明细">
            <div className="admin-funnel-card__head">
              <h2>每日漏斗趋势</h2>
              <p className="hint">每日进首页、开课、完课与打卡的去重人数</p>
            </div>
            <div className="admin-table-wrap">
              <table className="admin-users__table admin-funnel-table">
                <thead>
                  <tr>
                    <th>日期</th>
                    <th>进首页</th>
                    <th>开始学习</th>
                    <th>完成学习</th>
                    <th>打卡</th>
                  </tr>
                </thead>
                <tbody>
                  {[...data.daily].reverse().map((pt) => (
                    <tr key={pt.date}>
                      <td className="mono">{pt.date}</td>
                      <td>{pt.home_viewed}</td>
                      <td>{pt.lesson_started}</td>
                      <td>{pt.lesson_completed}</td>
                      <td><strong>{pt.checkins}</strong></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      ) : null}
    </section>
  )
}

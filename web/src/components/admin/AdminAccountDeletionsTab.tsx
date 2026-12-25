import { useEffect, useMemo, useState } from 'react'
import {
  ChevronLeft,
  ChevronRight,
  Clock,
  MessageSquareText,
  RotateCcw,
  Search,
  UserCheck,
  UserX,
  X,
} from 'lucide-react'
import { ErrorState, LoadingDots } from '../States'
import { adminApi } from '../../lib/adminApi'
import { useAdminApi } from '../../hooks/useAdminApi'
import { ACCOUNT_DELETION_REASONS, deletionReasonLabel } from '../../lib/accountDeletion'
import { difficultyMeta } from '../../lib/difficulty'
import { durationText } from '../../lib/format'
import type { AdminAccountDeletionListResponse } from '../../types/admin'
import { accountTypeLabel, fmtDateTime, pct, platformLabel, platformTone } from './userFormatters'

function buildDeletionQuery(params: {
  page: number
  pageSize: number
  days: 'all' | '7' | '30' | '90'
  reason: string
  hasFeedback: 'all' | 'yes' | 'no'
  platform: string
  q: string
}): string {
  const sp = new URLSearchParams()
  sp.set('page', String(params.page))
  sp.set('page_size', String(params.pageSize))
  if (params.days !== 'all') sp.set('days', params.days)
  if (params.reason !== 'all') sp.set('reason', params.reason)
  if (params.hasFeedback !== 'all') sp.set('has_feedback', params.hasFeedback)
  if (params.platform !== 'all') sp.set('platform', params.platform)
  const cleanQ = params.q.trim()
  if (cleanQ) sp.set('q', cleanQ)
  return sp.toString()
}

export default function AdminAccountDeletionsTab({
  initialReason = 'all',
  refreshTick = 0,
}: {
  initialReason?: string
  refreshTick?: number
}) {
  const [days, setDays] = useState<'all' | '7' | '30' | '90'>('all')
  const [reason, setReason] = useState<string>(initialReason || 'all')
  const [hasFeedback, setHasFeedback] = useState<'all' | 'yes' | 'no'>('all')
  const [platform, setPlatform] = useState<string>('all')
  const [queryInput, setQueryInput] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)

  useEffect(() => {
    const delay = queryInput.trim() ? 220 : 0
    const timer = window.setTimeout(() => {
      setDebouncedQuery(queryInput)
      setPage(1)
    }, delay)
    return () => window.clearTimeout(timer)
  }, [queryInput])

  const queryString = useMemo(
    () => buildDeletionQuery({
      page,
      pageSize,
      days,
      reason,
      hasFeedback,
      platform,
      q: debouncedQuery,
    }),
    [page, pageSize, days, reason, hasFeedback, platform, debouncedQuery],
  )

  const { data, loading, error, refresh } = useAdminApi<AdminAccountDeletionListResponse>(
    () => adminApi.get<AdminAccountDeletionListResponse>(`/admin/users/deletions?${queryString}`),
    [queryString, refreshTick],
  )

  if (loading && !data) return <LoadingDots />
  if (error && !data) return <ErrorState message={error} onRetry={refresh} />
  if (!data) return null

  const summary = data.summary
  const totalDeleted = summary.total_deleted
  const sameDayShare = pct(summary.same_day_count, totalDeleted)
  const reRegShare = pct(summary.re_registered_count, totalDeleted)
  const items = data.items ?? []
  const filteredTotal = data.filtered_total
  const totalPages = Math.max(1, data.pages)
  const startIdx = filteredTotal > 0 ? (data.page - 1) * data.page_size + 1 : 0
  const endIdx = Math.min(data.page * data.page_size, filteredTotal)

  const hasActiveFilters = (
    days !== 'all'
    || reason !== 'all'
    || hasFeedback !== 'all'
    || platform !== 'all'
    || queryInput.trim() !== ''
  )

  const resetFilters = () => {
    setDays('all')
    setReason('all')
    setHasFeedback('all')
    setPlatform('all')
    setQueryInput('')
    setDebouncedQuery('')
    setPage(1)
  }

  const toggleReasonFilter = (key: string) => {
    setReason((prev) => (prev === key ? 'all' : key))
    setPage(1)
  }

  const togglePlatformFilter = (key: string) => {
    setPlatform((prev) => (prev === key ? 'all' : key))
    setPage(1)
  }

  const lifetimeRows = [
    { key: 'same_day', label: '注册当日注销', count: summary.lifetime_buckets.same_day ?? 0, color: 'is-rose' },
    { key: 'd1_7', label: '1-7 天内注销', count: summary.lifetime_buckets.d1_7 ?? 0, color: 'is-amber' },
    { key: 'd8_30', label: '8-30 天内注销', count: summary.lifetime_buckets.d8_30 ?? 0, color: 'is-blue' },
    { key: 'd30_plus', label: '使用 30 天以上', count: summary.lifetime_buckets.d30_plus ?? 0, color: 'is-emerald' },
  ]

  const platformRows = [
    { key: 'ios', label: 'iOS', count: summary.platform_counts.ios ?? 0 },
    { key: 'android', label: 'Android', count: summary.platform_counts.android ?? 0 },
    { key: 'web', label: 'Web', count: summary.platform_counts.web ?? 0 },
    { key: 'wechat', label: '小程序', count: summary.platform_counts.wechat ?? 0 },
    { key: 'unknown', label: '历史未知', count: summary.platform_counts.unknown ?? 0 },
  ].filter((row) => row.count > 0 || row.key === 'ios' || row.key === 'android' || row.key === 'web')

  return (
    <div className="au-analytics-view au-deletions-view">
      {/* 4-Card Summary Strip */}
      <section className="au-kpi-strip" aria-label="账号注销运营概览">
        <div className="au-kpi-card is-rose is-static">
          <div className="au-kpi-card__head">
            <span className="au-kpi-card__label"><UserX size={14} aria-hidden />累计注销</span>
            <span className="au-kpi-card__badge">用户自主</span>
          </div>
          <div className="au-kpi-card__val num">
            <strong>{totalDeleted}</strong>
            <span>人</span>
          </div>
          <div className="au-kpi-card__meta num">
            今日 +{summary.deleted_today} · 近 7 日 +{summary.deleted_7d} · 近 30 日 +{summary.deleted_30d}
          </div>
          <div className="au-kpi-card__foot">不包含管理员删除的测试账号</div>
        </div>

        <div className="au-kpi-card is-violet is-static">
          <div className="au-kpi-card__head">
            <span className="au-kpi-card__label"><MessageSquareText size={14} aria-hidden />反馈填写率</span>
            <span className="au-kpi-card__badge">选填调研</span>
          </div>
          <div className="au-kpi-card__val num">
            <strong>{summary.feedback_rate}</strong>
            <span>%</span>
          </div>
          <div className="au-kpi-card__meta num">
            已填 {summary.with_feedback_count} / {totalDeleted} 人 · 未选原因 {summary.no_reason_count} 人
          </div>
          <div className="au-kpi-card__foot">含勾选预设原因或填写补充说明</div>
        </div>

        <div className="au-kpi-card is-amber is-static">
          <div className="au-kpi-card__head">
            <span className="au-kpi-card__label"><Clock size={14} aria-hidden />注册当日注销</span>
            <span className="au-kpi-card__badge">首日流失</span>
          </div>
          <div className="au-kpi-card__val num">
            <strong>{summary.same_day_count}</strong>
            <span>人</span>
          </div>
          <div className="au-kpi-card__meta num">
            占比 {sameDayShare}% · 平均使用 {summary.avg_lifetime_days} 天
          </div>
          <div className="au-kpi-card__foot">帮助识别开屏体验或预期落差</div>
        </div>

        <div className="au-kpi-card is-emerald is-static">
          <div className="au-kpi-card__head">
            <span className="au-kpi-card__label"><UserCheck size={14} aria-hidden />注销后回流重注</span>
            <span className="au-kpi-card__badge">同账号哈希</span>
          </div>
          <div className="au-kpi-card__val num">
            <strong>{summary.re_registered_count}</strong>
            <span>人</span>
          </div>
          <div className="au-kpi-card__meta num">占注销记录 {reRegShare}%</div>
          <div className="au-kpi-card__foot">原手机号或邮箱已重新注册账号</div>
        </div>
      </section>

      {/* Distribution Cards */}
      <div className="au-grid">
        <article className="au-card au-col-7">
          <div className="au-card__head">
            <div>
              <h2 className="au-card__title">注销原因分布</h2>
              <p className="au-card__sub">多选原因统计，点击任意原因可筛选下方注销记录（再次点击取消）</p>
            </div>
            {reason !== 'all' && (
              <button
                type="button"
                className="text-action"
                onClick={() => { setReason('all'); setPage(1) }}
              >
                清除原因筛选
              </button>
            )}
          </div>

          <div className="au-tier-list">
            {summary.reason_counts.map((row) => {
              const active = reason === row.key
              return (
                <button
                  key={row.key}
                  type="button"
                  aria-pressed={active}
                  className={`au-tier-row${active ? ' is-selected' : ''}`}
                  onClick={() => toggleReasonFilter(row.key)}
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
              )
            })}

            {summary.no_reason_count > 0 && (
              <button
                type="button"
                aria-pressed={reason === 'none'}
                className={`au-tier-row${reason === 'none' ? ' is-selected' : ''}`}
                onClick={() => toggleReasonFilter('none')}
              >
                <span className="au-tier-row__label">
                  <span className="au-dot is-slate" />
                  未选择原因
                </span>
                <div className="au-tier-row__track">
                  <div
                    className="au-tier-row__fill is-slate"
                    style={{ width: `${pct(summary.no_reason_count, totalDeleted)}%` }}
                  />
                </div>
                <span className="au-tier-row__val num">
                  {summary.no_reason_count} 人 ({pct(summary.no_reason_count, totalDeleted)}%)
                </span>
              </button>
            )}
          </div>
        </article>

        <article className="au-card au-col-5">
          <div className="au-card__head">
            <div>
              <h2 className="au-card__title">留存时长与注销端分布</h2>
              <p className="au-card__sub">观察注销发生阶段与终端来源，点击终端可筛选记录</p>
            </div>
          </div>

          <div className="au-tier-list">
            {lifetimeRows.map((row) => (
              <div key={row.key} className="au-tier-row is-static">
                <span className="au-tier-row__label">
                  <span className={`au-dot ${row.color}`} />
                  {row.label}
                </span>
                <div className="au-tier-row__track">
                  <div className={`au-tier-row__fill ${row.color}`} style={{ width: `${pct(row.count, totalDeleted)}%` }} />
                </div>
                <span className="au-tier-row__val num">{row.count} 人 ({pct(row.count, totalDeleted)}%)</span>
              </div>
            ))}
          </div>

          <div className="au-divider-section">
            <div className="au-card__sub" style={{ marginBottom: 8 }}>注销终端分布</div>
            <div className="au-platform-grid">
              {platformRows.map((row) => {
                const active = platform === row.key
                return (
                  <button
                    key={row.key}
                    type="button"
                    aria-pressed={active}
                    className={`au-platform-tile${active ? ' is-selected' : ''}`}
                    onClick={() => togglePlatformFilter(row.key)}
                  >
                    <div className="au-platform-tile__head">
                      <span>{row.label}</span>
                      <span className="au-badge au-badge--danger">{pct(row.count, totalDeleted)}%</span>
                    </div>
                    <div className="au-platform-tile__nums num">
                      <span>注销 <strong>{row.count}</strong></span>
                    </div>
                  </button>
                )
              })}
            </div>
          </div>
        </article>
      </div>

      {/* Filterable Deletion Records Table */}
      <div className="au-table-panel">
        <div className="au-table-toolbar">
          <div className="au-table-toolbar__left">
            <div className="admin-library__search au-search-box">
              <Search size={15} aria-hidden />
              <input
                aria-label="搜索注销记录"
                placeholder="搜索账号或反馈内容"
                value={queryInput}
                maxLength={80}
                onChange={(e) => setQueryInput(e.target.value)}
              />
              {queryInput && (
                <button
                  type="button"
                  className="icon-button"
                  aria-label="清空注销记录搜索"
                  onClick={() => setQueryInput('')}
                >
                  <X size={14} />
                </button>
              )}
            </div>

            <select
              className={`au-select${days !== 'all' ? ' is-filtered' : ''}`}
              aria-label="按注销时间筛选"
              value={days}
              onChange={(e) => { setDays(e.target.value as 'all' | '7' | '30' | '90'); setPage(1) }}
            >
              <option value="all">时间：全部</option>
              <option value="7">近 7 天</option>
              <option value="30">近 30 天</option>
              <option value="90">近 90 天</option>
            </select>

            <select
              className={`au-select${reason !== 'all' ? ' is-filtered' : ''}`}
              aria-label="按注销原因筛选"
              value={reason}
              onChange={(e) => { setReason(e.target.value); setPage(1) }}
            >
              <option value="all">原因：全部</option>
              {ACCOUNT_DELETION_REASONS.map((opt) => (
                <option key={opt.key} value={opt.key}>{opt.label}</option>
              ))}
              <option value="none">未选择原因</option>
            </select>

            <select
              className={`au-select${hasFeedback !== 'all' ? ' is-filtered' : ''}`}
              aria-label="按是否填写反馈筛选"
              value={hasFeedback}
              onChange={(e) => { setHasFeedback(e.target.value as 'all' | 'yes' | 'no'); setPage(1) }}
            >
              <option value="all">反馈：全部</option>
              <option value="yes">有反馈</option>
              <option value="no">无反馈</option>
            </select>

            <select
              className={`au-select${platform !== 'all' ? ' is-filtered' : ''}`}
              aria-label="按注销端筛选"
              value={platform}
              onChange={(e) => { setPlatform(e.target.value); setPage(1) }}
            >
              <option value="all">终端：全部</option>
              <option value="ios">iOS</option>
              <option value="android">Android</option>
              <option value="web">Web</option>
              <option value="wechat">小程序</option>
              <option value="unknown">历史未知</option>
            </select>
          </div>

          {hasActiveFilters && (
            <button type="button" className="btn btn-outline btn-sm" onClick={resetFilters}>
              <RotateCcw size={13} aria-hidden />
              <span>重置筛选</span>
            </button>
          )}
        </div>

        <div className="au-table-scroll">
          <table className="au-table" aria-label="账号注销记录列表">
            <thead>
              <tr>
                <th>注销账号</th>
                <th>注销时间与使用时长</th>
                <th>注销原因与反馈</th>
                <th>注销前使用情况</th>
                <th>终端与版本</th>
              </tr>
            </thead>
            <tbody>
              {items.length === 0 ? (
                <tr>
                  <td colSpan={5}>
                    <div className="admin-empty">
                      {hasActiveFilters ? '没有符合筛选条件的注销记录' : '暂无用户自主注销记录'}
                    </div>
                  </td>
                </tr>
              ) : (
                items.map((row) => {
                  const labels = row.reason_labels?.length
                    ? row.reason_labels
                    : row.reasons.map(deletionReasonLabel)
                  const diffMeta = difficultyMeta(row.difficulty_preference)
                  const effPlat = row.delete_platform || row.register_platform
                  const platTone = platformTone(effPlat)
                  return (
                    <tr key={row.id}>
                      <td>
                        <div className="au-cell-main">
                          <span className="admin-users__identity">{row.account_label}</span>
                          {row.re_registered && (
                            <span className="au-badge au-badge--success">已回流重注</span>
                          )}
                        </div>
                        <div className="au-cell-sub">
                          {accountTypeLabel(row.account_type)}
                          {row.difficulty_preference ? ` · ${diffMeta.label}` : ''}
                          {row.camp_enrolled ? ' · 曾参与训练营' : ''}
                        </div>
                      </td>

                      <td>
                        <div className="au-cell-main num">{fmtDateTime(row.deleted_at)}</div>
                        <div className="au-cell-sub num">
                          使用 {row.lifetime_days} 天
                          {row.user_created_at ? ` · 注册 ${fmtDateTime(row.user_created_at).slice(0, 10)}` : ''}
                        </div>
                      </td>

                      <td>
                        {labels.length > 0 ? (
                          <div className="au-deletion-tags">
                            {labels.map((label) => (
                              <span key={label} className="au-badge au-badge--danger">{label}</span>
                            ))}
                          </div>
                        ) : (
                          <div className="au-cell-sub">未选择预设原因</div>
                        )}
                        {row.comment && (
                          <div className="au-deletion-comment">{row.comment}</div>
                        )}
                      </td>

                      <td>
                        <div className="au-cell-main num">
                          学 {row.learned_items} 词/句 · 打卡 {row.checkin_days} 天 · 累计 {row.total_study_days} 天
                        </div>
                        <div className="au-cell-sub num">
                          学习 {durationText(row.learn_seconds)} · 答题 {row.quiz_answers} · 复习 {row.review_count}
                          {row.speaking_attempts > 0 ? ` · 口语 ${row.speaking_attempts}` : ''}
                          {row.conversation_seconds > 0 ? ` · 对话 ${durationText(row.conversation_seconds)}` : ''}
                          {` · 剩余额度 ${durationText(row.remaining_quota_seconds)}`}
                        </div>
                      </td>

                      <td>
                        <div className="au-cell-main">
                          <span className={`admin-platform-pill is-${platTone}`}>
                            {platformLabel(effPlat)}
                          </span>
                        </div>
                        <div className="au-cell-sub num">
                          注册端：{platformLabel(row.register_platform)}
                          {row.client_native_version ? ` · 原生 ${row.client_native_version}` : ''}
                          {row.client_ota_version ? ` · OTA v${row.client_ota_version}` : ''}
                        </div>
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="au-table-footer">
          <div className="au-pagination-info num">
            {filteredTotal > 0
              ? `显示第 ${startIdx}-${endIdx} 条，共 ${filteredTotal} 条${filteredTotal !== data.total ? `（总计 ${data.total} 条）` : ''}`
              : '共 0 条注销记录'}
          </div>
          <div className="au-pagination-controls">
            <select
              className="au-page-size"
              aria-label="每页注销记录条数"
              value={pageSize}
              onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1) }}
            >
              <option value={10}>10 条/页</option>
              <option value={20}>20 条/页</option>
              <option value={50}>50 条/页</option>
            </select>
            <div className="au-page-btns">
              <button
                type="button"
                className="au-page-btn"
                aria-label="上一页"
                disabled={data.page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                <ChevronLeft size={14} />
              </button>
              <span className="au-pagination-info num" style={{ padding: '0 6px' }}>
                {data.page} / {totalPages}
              </span>
              <button
                type="button"
                className="au-page-btn"
                aria-label="下一页"
                disabled={data.page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              >
                <ChevronRight size={14} />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

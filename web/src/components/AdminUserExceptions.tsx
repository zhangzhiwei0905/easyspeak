import { useEffect, useId, useRef, useState } from 'react'
import {
  AlertTriangle, CheckCircle2, ChevronLeft, ChevronRight, Copy,
  Loader2, RefreshCw, Search, X,
} from 'lucide-react'
import { adminApi } from '../lib/adminApi'
import { useAdminApi } from '../hooks/useAdminApi'
import { formatDateTime } from '../lib/format'
import { describeExceptionImpact, formatExceptionMetadataTags } from '../lib/exceptionLabels'
import { toast as showToast } from '../lib/toast'
import type {
  UserException, UserExceptionDetail, UserExceptionHealth,
  UserExceptionKind, UserExceptionListResponse, UserExceptionSeverity,
  UserExceptionSource, UserExceptionSummaryResponse,
} from '../types/admin'

const MODULES = [
  ['', '全部模块'],
  ['auth', '登录与账号'],
  ['conversation', 'AI 对话'],
  ['audio', '浏览器音频'],
  ['page', '页面异常'],
  ['pwa', 'PWA 更新'],
  ['learn', '学习'],
  ['review', '复习'],
  ['quiz', '测验'],
  ['daily', '每日内容'],
  ['favorites', '收藏'],
  ['dict', '词典'],
  ['tts', '发音'],
  ['quota', '额度与兑换'],
] as const

const SEVERITY_LABELS: Record<UserExceptionSeverity, string> = {
  error: '错误',
  warning: '警告',
  info: '提示',
}

const ACCOUNT_LABELS = {
  sms: '短信账号',
  web: '网页账号',
  wechat: '微信账号',
  other: '其他账号',
  anonymous: '未登录',
} as const

function identityText(item: UserException) {
  if (!item.authenticated) return '未登录'
  return item.phone || item.account_label || '未知账号'
}

function sourceText(source: UserExceptionSource) {
  return source === 'server' ? '服务端' : '浏览器'
}

async function copyText(value: string, label: string) {
  try {
    await navigator.clipboard.writeText(value)
    showToast(`${label}已复制`)
  } catch {
    showToast('复制失败，请手动选择')
  }
}

function ExceptionDetailDialog({ item, onClose }: {
  item: UserExceptionDetail
  onClose: () => void
}) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const titleId = useId()

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    const returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const overflow = document.body.style.overflow
    if (!dialog.open) dialog.showModal()
    document.body.style.overflow = 'hidden'
    const frame = requestAnimationFrame(() => closeRef.current?.focus())
    return () => {
      cancelAnimationFrame(frame)
      if (dialog.open) dialog.close()
      document.body.style.overflow = overflow
      if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true })
    }
  }, [item.event_id])

  const fields = [
    ['发生时间', formatDateTime(item.occurred_at)],
    ['接收时间', formatDateTime(item.received_at)],
    ['用户', identityText(item)],
    ['账号类型', ACCOUNT_LABELS[item.account_type]],
    ['用户 ID', item.user_id || '未登录'],
    ['来源', `${sourceText(item.source)} · ${item.module}`],
    ['级别', SEVERITY_LABELS[item.severity]],
    ['错误码', item.error_code],
    ['请求 ID', item.request_id || '-'],
    ['对话会话', item.session_id || '-'],
    ['请求', item.method && item.route ? `${item.method} ${item.route}` : item.route || '-'],
    ['状态码', item.status_code == null ? '-' : String(item.status_code)],
    ['应用版本', item.app_version || '-'],
    ['前端构建', item.client_build || '-'],
  ]

  return (
    <dialog
      ref={dialogRef}
      className="admin-exception-dialog"
      aria-labelledby={titleId}
      onClose={(event) => {
        if (!event.currentTarget.open) onClose()
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) dialogRef.current?.close()
      }}
    >
      <div className="admin-exception-dialog__head">
        <div>
          <span className="admin-exception-dialog__eyebrow">{item.kind === 'system' ? '系统异常' : '业务拒绝'}</span>
          <h2 id={titleId}>{item.reason}</h2>
        </div>
        <button ref={closeRef} type="button" className="icon-button" aria-label="关闭异常详情" onClick={() => dialogRef.current?.close()}>
          <X size={18} aria-hidden />
        </button>
      </div>

      <dl className="admin-exception-dialog__facts">
        {fields.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>

      {item.user_id && (
        <button type="button" className="btn btn-outline btn-sm" onClick={() => void copyText(item.user_id!, '用户 ID')}>
          <Copy size={14} aria-hidden />复制用户 ID
        </button>
      )}

      <div className="admin-exception-dialog__metadata">
        <div className="admin-form__head"><span>安全上下文</span></div>
        {(() => {
          const tags = formatExceptionMetadataTags(item.metadata)
          if (!tags.length) return null
          return (
            <div className="admin-exception-meta-tags">
              {tags.map((tag) => (
                <span key={`${tag.label}:${tag.value}`} className={`admin-exception-meta-tag${tag.tone ? ` is-${tag.tone}` : ''}`}>
                  <b>{tag.label}</b>：{tag.value}
                </span>
              ))}
            </div>
          )
        })()}
        <pre>{JSON.stringify(item.metadata ?? {}, null, 2)}</pre>
      </div>
    </dialog>
  )
}

export default function AdminUserExceptions() {
  const [days, setDays] = useState(7)
  const [kind, setKind] = useState<UserExceptionKind | 'all'>('system')
  const [severity, setSeverity] = useState<UserExceptionSeverity | ''>('')
  const [source, setSource] = useState<UserExceptionSource | ''>('')
  const [module, setModule] = useState('')
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [detail, setDetail] = useState<UserExceptionDetail | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)

  const params = new URLSearchParams({
    days: String(days),
    kind,
    page: String(page),
    size: '20',
  })
  if (severity) params.set('severity', severity)
  if (source) params.set('source', source)
  if (module) params.set('module', module)
  if (search.trim()) params.set('q', search.trim())

  const { data, loading, error, refresh } = useAdminApi<UserExceptionListResponse>(
    () => adminApi.get(`/admin/user-exceptions?${params.toString()}`),
    [days, kind, severity, source, module, search, page],
  )
  const health = useAdminApi<UserExceptionHealth>(
    () => adminApi.get('/admin/user-exceptions/health'),
    [],
  )
  const summary = useAdminApi<UserExceptionSummaryResponse>(
    () => adminApi.get(`/admin/user-exceptions/summary?days=${days}&kind=${kind}`),
    [days, kind],
  )

  const resetPage = <T,>(setter: (value: T) => void) => (value: T) => {
    setter(value)
    setPage(1)
  }

  const openDetail = async (item: UserException) => {
    setDetail({ ...item, metadata: {} })
    setDetailLoading(true)
    try {
      setDetail(await adminApi.get<UserExceptionDetail>(`/admin/user-exceptions/${encodeURIComponent(item.event_id)}`))
    } catch (caught) {
      showToast(caught instanceof Error ? caught.message : '异常详情加载失败')
      setDetail(null)
    } finally {
      setDetailLoading(false)
    }
  }

  const refreshAll = () => {
    refresh()
    health.refresh()
    summary.refresh()
  }

  const toggleGroupFilter = (code: string) => {
    setPage(1)
    if (search.trim() === code) {
      setQuery('')
      setSearch('')
    } else {
      setQuery(code)
      setSearch(code)
    }
  }

  const healthTone = health.error ? 'degraded' : health.data?.status ?? 'loading'

  return (
    <section className="admin-exceptions" aria-labelledby="admin-exceptions-title">
      <div className="admin-exceptions__head">
        <div>
          <h1 id="admin-exceptions-title">用户异常</h1>
          <p className="hint">普通用户可识别的失败会在这里按发生时间保留 30 天。</p>
        </div>
        <button type="button" className="btn btn-outline btn-sm" onClick={refreshAll} disabled={loading}>
          <RefreshCw size={14} className={loading ? 'spin' : undefined} aria-hidden />刷新
        </button>
      </div>

      <div className={`admin-exception-health is-${healthTone}`} role="status">
        {health.error ? (
          <>
            <AlertTriangle size={17} aria-hidden />
            <span>健康状态暂不可用，异常列表仍可继续查询。</span>
          </>
        ) : health.data?.status === 'degraded' ? (
          <>
            <AlertTriangle size={17} aria-hidden />
            <span>
              异常采集已降级：队列 {health.data.queued}，失败批次 {health.data.failed_batches}，丢弃 {health.data.dropped_count}。
            </span>
          </>
        ) : (
          <>
            <CheckCircle2 size={17} aria-hidden />
            <span>
              {health.data
                ? `异常采集正常 · 保留 ${health.data.retained} 条 · 队列 ${health.data.queued}`
                : '正在读取异常采集健康状态…'}
            </span>
          </>
        )}
      </div>

      {summary.data && summary.data.groups.length > 0 && (
        <section className="admin-exception-agg" aria-label="问题聚合">
          <div className="admin-exception-agg__head">
            <div>
              <h2>问题聚合</h2>
              <p className="hint">按事件码与发生阶段汇总最近 {summary.data.days} 天的用户体验问题，点击可筛选明细。</p>
            </div>
            {search.trim() && (
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => { setQuery(''); setSearch(''); setPage(1) }}
              >
                清除筛选
              </button>
            )}
          </div>
          <div className="admin-exception-agg__list">
            {summary.data.groups.slice(0, 10).map((group) => {
              const { impact } = describeExceptionImpact(group.error_code, group.stage)
              const active = search.trim() === group.error_code
              const platformEntries = Object.entries(group.context.platforms || {})
              return (
                <button
                  key={`${group.error_code}:${group.stage ?? ''}`}
                  type="button"
                  className={`admin-exception-agg__item${active ? ' is-active' : ''}`}
                  onClick={() => toggleGroupFilter(group.error_code)}
                >
                  <div className="admin-exception-agg__main">
                    <div className="admin-exception-agg__title">
                      <span className={`admin-exception-severity is-${group.severity}`}>{SEVERITY_LABELS[group.severity]}</span>
                      <strong>{impact || group.reason}</strong>
                    </div>
                    <div className="admin-exception-agg__code">
                      <code>{group.error_code}</code>
                      {group.stage && <span>阶段：{group.stage}</span>}
                    </div>
                  </div>
                  <div className="admin-exception-agg__meta">
                    <span className="admin-exception-agg__counts">
                      <b>{group.users}</b> 人 · <b>{group.count}</b> 次 · {formatDateTime(group.last_seen)}
                    </span>
                    <div className="admin-exception-agg__tags">
                      {group.context.offline > 0 && <span className="is-warn">离线 {group.context.offline}</span>}
                      {group.context.muted > 0 && <span className="is-warn">静音 {group.context.muted}</span>}
                      {platformEntries.map(([plat, cnt]) => (
                        <span key={plat}>{plat} {cnt}</span>
                      ))}
                      {group.context.versions.map((ver) => (
                        <span key={ver}>v{ver}</span>
                      ))}
                    </div>
                  </div>
                </button>
              )
            })}
          </div>
        </section>
      )}

      <div className="admin-exception-filters">
        <label>
          <span>时间范围</span>
          <select value={days} onChange={(event) => resetPage(setDays)(Number(event.target.value))}>
            <option value={7}>最近 7 天</option>
            <option value={30}>最近 30 天</option>
          </select>
        </label>
        <label>
          <span>异常类别</span>
          <select value={kind} onChange={(event) => resetPage(setKind)(event.target.value as UserExceptionKind | 'all')}>
            <option value="system">系统异常</option>
            <option value="business">业务拒绝</option>
            <option value="all">全部异常</option>
          </select>
        </label>
        <label>
          <span>严重级别</span>
          <select value={severity} onChange={(event) => resetPage(setSeverity)(event.target.value as UserExceptionSeverity | '')}>
            <option value="">全部级别</option>
            <option value="error">错误</option>
            <option value="warning">警告</option>
            <option value="info">提示</option>
          </select>
        </label>
        <label>
          <span>来源端</span>
          <select value={source} onChange={(event) => resetPage(setSource)(event.target.value as UserExceptionSource | '')}>
            <option value="">全部来源</option>
            <option value="server">服务端</option>
            <option value="browser">浏览器</option>
          </select>
        </label>
        <label>
          <span>来源模块</span>
          <select value={module} onChange={(event) => resetPage(setModule)(event.target.value)}>
            {MODULES.map(([value, label]) => <option key={value || 'all'} value={value}>{label}</option>)}
          </select>
        </label>
        <form className="admin-exception-search" onSubmit={(event) => {
          event.preventDefault()
          setPage(1)
          setSearch(query)
        }}>
          <Search size={16} aria-hidden />
          <input
            value={query}
            maxLength={120}
            placeholder="手机号、账号、用户 ID 或错误码"
            aria-label="搜索用户异常"
            onChange={(event) => setQuery(event.target.value)}
          />
          <button type="submit" className="btn btn-primary btn-sm">搜索</button>
        </form>
      </div>

      <div className="admin-exception-summary">
        <span>系统异常 <b>{data?.system_count ?? '—'}</b></span>
        <span>业务拒绝 <b>{data?.business_count ?? '—'}</b></span>
        <span>当前筛选 <b>{data?.total ?? '—'}</b></span>
      </div>

      {error ? (
        <div className="admin-inline-error" role="alert">
          {error}
          <button type="button" className="text-action" onClick={refresh}>重试</button>
        </div>
      ) : loading && !data ? (
        <div className="admin-list-loading"><Loader2 size={17} className="spin" aria-hidden />正在读取异常…</div>
      ) : !data?.items.length ? (
        <div className="admin-empty">当前筛选没有用户异常记录</div>
      ) : (
        <div className="admin-exception-list">
          <div className="admin-exception-list__head" aria-hidden>
            <span>时间 / 用户</span>
            <span>异常</span>
            <span>来源</span>
            <span>级别</span>
            <span>操作</span>
          </div>
          {data.items.map((item) => (
            <article className="admin-exception-row" key={item.event_id}>
              <div className="admin-exception-row__identity">
                <time dateTime={item.occurred_at}>{formatDateTime(item.occurred_at)}</time>
                <strong>{identityText(item)}</strong>
                <span>{ACCOUNT_LABELS[item.account_type]}{item.user_id ? ` · ${item.user_id}` : ''}</span>
              </div>
              <div className="admin-exception-row__event">
                <strong>{item.reason}</strong>
                <code>{item.error_code}</code>
                <span>{item.module}{item.route ? ` · ${item.route}` : ''}</span>
              </div>
              <div className="admin-exception-row__source">
                <b>{sourceText(item.source)}</b>
                <span>{item.app_version ? `v${item.app_version}` : '版本未知'}</span>
              </div>
              <span className={`admin-exception-severity is-${item.severity}`}>{SEVERITY_LABELS[item.severity]}</span>
              <button type="button" className="btn btn-outline btn-sm" onClick={() => void openDetail(item)}>
                查看详情
              </button>
            </article>
          ))}
        </div>
      )}

      {data && data.pages > 1 && (
        <div className="admin-pagination">
          <span>共 {data.total} 条</span>
          <div>
            <button type="button" className="icon-button" aria-label="上一页" disabled={page <= 1} onClick={() => setPage((value) => Math.max(1, value - 1))}>
              <ChevronLeft size={16} aria-hidden />
            </button>
            <span className="mono">{page} / {data.pages}</span>
            <button type="button" className="icon-button" aria-label="下一页" disabled={page >= data.pages} onClick={() => setPage((value) => value + 1)}>
              <ChevronRight size={16} aria-hidden />
            </button>
          </div>
        </div>
      )}

      {detail && (
        <>
          {detailLoading && (
            <div className="admin-exception-detail-loading" role="status">
              <Loader2 size={15} className="spin" aria-hidden />正在读取安全详情…
            </div>
          )}
          <ExceptionDetailDialog item={detail} onClose={() => setDetail(null)} />
        </>
      )}
    </section>
  )
}

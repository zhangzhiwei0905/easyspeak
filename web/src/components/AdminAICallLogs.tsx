import { useEffect, useId, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Copy, Loader2, RefreshCw, Search, X } from 'lucide-react'
import { adminApi } from '../lib/adminApi'
import { useAdminApi } from '../hooks/useAdminApi'
import { formatDateTime } from '../lib/format'
import { toast as showToast } from '../lib/toast'
import type {
  AdminAICallLogDetail,
  AdminAICallLogItem,
  AdminAICallLogListResponse,
} from '../types/admin'

const SCENE_LABELS: Record<string, string> = {
  camp_roleplay_turn: '训练营 · 角色扮演对话',
  camp_roleplay_eval: '训练营 · 角色扮演点评',
  camp_checkin_eval: '训练营 · 第6步打卡评分',
  camp_speak_eval: '训练营 · 口语练习评分',
  speaking_eval: '口语练习 · 句子评分',
  speaking_summary: '口语练习 · 总结复盘',
  speaking_question_gen: '口语题库 · AI 出题',
  conversation_hints: 'AI 对话 · 提示建议',
  conversation_recap: 'AI 对话 · 复盘总结',
  conversation_translation: 'AI 对话 · 译文翻译',
  content_gen: '每日课程 · AI 生成',
  content_audit: '每日课程 · 交叉审计',
  hard_distractor: '测验题库 · 干扰项生成',
  image_gen: '图像生成 · 封面绘图',
  admin_test: '管理后台 · 连通测试',
}

function sceneLabel(scene: string): string {
  return SCENE_LABELS[scene] || scene || '未标注场景'
}

function formatDuration(ms: number): string {
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)} s`
  return `${ms} ms`
}

async function copyText(value: string, label: string) {
  try {
    await navigator.clipboard.writeText(value)
    showToast(`${label}已复制`)
  } catch {
    showToast('复制失败，请手动选择')
  }
}

function AICallLogDetailDialog({
  item,
  onClose,
}: {
  item: AdminAICallLogDetail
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
  }, [item.id])

  const fields = [
    ['调用时间', item.created_at ? formatDateTime(item.created_at) : '-'],
    ['调用状态', item.status === 'success' ? '成功' : '失败'],
    ['业务场景', `${sceneLabel(item.scene)} (${item.scene})`],
    ['请求模型', item.model || '-'],
    ['供应商', item.provider_name || item.provider_id || '默认配置'],
    ['协议类型', item.protocol],
    ['调用耗时', formatDuration(item.duration_ms)],
    ['请求模式', item.stream ? '流式 SSE' : '非流式'],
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
          <span className="admin-exception-dialog__eyebrow">
            {item.status === 'success' ? '调用成功' : '调用失败'}
          </span>
          <h2 id={titleId}>{sceneLabel(item.scene)}</h2>
        </div>
        <button
          ref={closeRef}
          type="button"
          className="icon-button"
          aria-label="关闭调用详情"
          onClick={() => dialogRef.current?.close()}
        >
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

      {item.status === 'error' ? (
        <div className="admin-ai-log-error-box">
          <div className="admin-form__head">
            <span>失败日志</span>
            {item.error_log && (
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => void copyText(item.error_log || '', '失败日志')}
              >
                <Copy size={13} aria-hidden />复制日志
              </button>
            )}
          </div>
          <pre>{item.error_log || '未知错误'}</pre>
        </div>
      ) : (
        <div className="hint" style={{ fontSize: 12, marginBottom: 14 }}>
          调用成功，无错误日志。
        </div>
      )}

      <div className="admin-exception-dialog__metadata">
        <div className="admin-form__head">
          <span>请求提示词</span>
          {item.prompt_text && (
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => void copyText(item.prompt_text, '提示词')}
            >
              <Copy size={13} aria-hidden />复制提示词
            </button>
          )}
        </div>
        <pre>{item.prompt_text || '(无提示词内容)'}</pre>
      </div>
    </dialog>
  )
}

export default function AdminAICallLogs() {
  const [days, setDays] = useState(7)
  const [status, setStatus] = useState<'' | 'success' | 'error'>('')
  const [model, setModel] = useState('')
  const [scene, setScene] = useState('')
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [detail, setDetail] = useState<AdminAICallLogDetail | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)

  const params = new URLSearchParams({
    days: String(days),
    page: String(page),
    size: '20',
  })
  if (status) params.set('status', status)
  if (model) params.set('model', model)
  if (scene) params.set('scene', scene)
  if (search.trim()) params.set('q', search.trim())

  const { data, loading, error, refresh } = useAdminApi<AdminAICallLogListResponse>(
    () => adminApi.get(`/admin/ai/call-logs?${params.toString()}`),
    [days, status, model, scene, search, page],
  )

  const resetPage = <T,>(setter: (value: T) => void) => (value: T) => {
    setter(value)
    setPage(1)
  }

  const openDetail = async (item: AdminAICallLogItem) => {
    setDetail({
      id: item.id,
      created_at: item.created_at,
      scene: item.scene,
      provider_id: item.provider_id,
      provider_name: item.provider_name,
      protocol: item.protocol,
      model: item.model,
      stream: item.stream,
      status: item.status,
      duration_ms: item.duration_ms,
      prompt_text: item.prompt_preview,
      error_log: item.error_preview,
    })
    setDetailLoading(true)
    try {
      const full = await adminApi.get<AdminAICallLogDetail>(`/admin/ai/call-logs/${item.id}`)
      setDetail(full)
    } catch (caught) {
      showToast(caught instanceof Error ? caught.message : '调用详情加载失败')
      setDetail(null)
    } finally {
      setDetailLoading(false)
    }
  }

  const summary = data?.summary

  return (
    <section className="admin-exceptions" aria-labelledby="admin-ai-logs-title">
      <div className="admin-exceptions__head">
        <div>
          <h1 id="admin-ai-logs-title">AI 调用记录</h1>
          <p className="hint">记录全站文本模型与生图调用状态、耗时、模型、提示词及失败日志（默认保留 30 天）。</p>
        </div>
        <button type="button" className="btn btn-outline btn-sm" onClick={refresh} disabled={loading}>
          <RefreshCw size={14} className={loading ? 'spin' : undefined} aria-hidden />刷新
        </button>
      </div>

      <div className="admin-exception-summary">
        <span>总调用 <b>{summary?.total_calls ?? '—'}</b></span>
        <span>成功 <b>{summary?.success_count ?? '—'}</b></span>
        <span>失败 <b>{summary?.error_count ?? '—'}</b></span>
        <span>成功率 <b>{summary ? `${summary.success_rate}%` : '—'}</b></span>
        <span>平均耗时 <b>{summary ? formatDuration(summary.avg_duration_ms) : '—'}</b></span>
      </div>

      <div className="admin-exception-filters">
        <label>
          <span>时间范围</span>
          <select value={days} onChange={(e) => resetPage(setDays)(Number(e.target.value))}>
            <option value={1}>最近 24 小时</option>
            <option value={7}>最近 7 天</option>
            <option value={30}>最近 30 天</option>
            <option value={0}>全部记录</option>
          </select>
        </label>
        <label>
          <span>调用状态</span>
          <select value={status} onChange={(e) => resetPage(setStatus)(e.target.value as '' | 'success' | 'error')}>
            <option value="">全部状态</option>
            <option value="success">成功</option>
            <option value="error">失败</option>
          </select>
        </label>
        <label>
          <span>请求模型</span>
          <select value={model} onChange={(e) => resetPage(setModel)(e.target.value)}>
            <option value="">全部模型</option>
            {(summary?.models ?? []).map((m) => (
              <option key={m} value={m}>{m}</option>
            ))}
          </select>
        </label>
        <label>
          <span>业务场景</span>
          <select value={scene} onChange={(e) => resetPage(setScene)(e.target.value)}>
            <option value="">全部场景</option>
            {(summary?.scenes ?? []).map((s) => (
              <option key={s} value={s}>{sceneLabel(s)}</option>
            ))}
          </select>
        </label>
        <form
          className="admin-exception-search"
          onSubmit={(e) => {
            e.preventDefault()
            setPage(1)
            setSearch(query)
          }}
        >
          <Search size={16} aria-hidden />
          <input
            value={query}
            maxLength={120}
            placeholder="搜索模型、场景、提示词或报错"
            aria-label="搜索 AI 调用记录"
            onChange={(e) => setQuery(e.target.value)}
          />
          <button type="submit" className="btn btn-primary btn-sm">搜索</button>
        </form>
      </div>

      {error ? (
        <div className="admin-inline-error" role="alert">
          {error}
          <button type="button" className="text-action" onClick={refresh}>重试</button>
        </div>
      ) : loading && !data ? (
        <div className="admin-list-loading"><Loader2 size={17} className="spin" aria-hidden />正在读取调用记录…</div>
      ) : !data?.items.length ? (
        <div className="admin-empty">当前筛选没有 AI 调用记录</div>
      ) : (
        <div className="admin-ai-log-list">
          <div className="admin-ai-log-list__head" aria-hidden>
            <span>时间 / 场景</span>
            <span>模型 / 供应商</span>
            <span>提示词 / 状态摘要</span>
            <span>耗时</span>
            <span>状态</span>
            <span>操作</span>
          </div>
          {data.items.map((item) => (
            <article className="admin-ai-log-row" key={item.id}>
              <div className="admin-ai-log-row__meta">
                <time dateTime={item.created_at ?? undefined}>
                  {item.created_at ? formatDateTime(item.created_at) : '-'}
                </time>
                <strong>{sceneLabel(item.scene)}</strong>
                <code>{item.scene}</code>
              </div>
              <div className="admin-ai-log-row__model">
                <strong>{item.model || '-'}</strong>
                <span>{item.provider_name || '默认配置'} · {item.protocol}{item.stream ? ' · 流式' : ''}</span>
              </div>
              <div className="admin-ai-log-row__prompt">
                <div className="admin-ai-log-preview">{item.prompt_preview || '(无提示词)'}</div>
                {item.status === 'error' && item.error_preview && (
                  <div className="admin-ai-log-error-inline">{item.error_preview}</div>
                )}
              </div>
              <div className="admin-ai-log-row__duration mono">{formatDuration(item.duration_ms)}</div>
              <span className={`admin-ai-log-status is-${item.status}`}>
                {item.status === 'success' ? '成功' : '失败'}
              </span>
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
            <button
              type="button"
              className="icon-button"
              aria-label="上一页"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              <ChevronLeft size={16} aria-hidden />
            </button>
            <span className="mono">{page} / {data.pages}</span>
            <button
              type="button"
              className="icon-button"
              aria-label="下一页"
              disabled={page >= data.pages}
              onClick={() => setPage((p) => p + 1)}
            >
              <ChevronRight size={16} aria-hidden />
            </button>
          </div>
        </div>
      )}

      {detail && (
        <>
          {detailLoading && (
            <div className="admin-exception-detail-loading" role="status">
              <Loader2 size={15} className="spin" aria-hidden />正在读取调用详情…
            </div>
          )}
          <AICallLogDetailDialog item={detail} onClose={() => setDetail(null)} />
        </>
      )}
    </section>
  )
}

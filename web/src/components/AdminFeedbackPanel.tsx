import { useState } from 'react'
import { Check, ChevronLeft, ChevronRight, Loader2, RefreshCw, X } from 'lucide-react'
import { adminApi } from '../lib/adminApi'
import { useAdminApi } from '../hooks/useAdminApi'
import { formatDateTime } from '../lib/format'
import { minutesText } from '../lib/quota'
import { toast as showToast } from '../lib/toast'
import { ErrorState, LoadingDots } from './States'
import type {
  AdminFeedbackAcceptResponse,
  AdminFeedbackItem,
  AdminFeedbackListResponse,
  AdminFeedbackRejectResponse,
  AdminFeedbackStatus,
} from '../types/admin'

type StatusFilter = 'pending' | 'accepted' | 'rejected' | 'all'

const STATUS_TABS: Array<{ value: StatusFilter; label: string }> = [
  { value: 'pending', label: '待处理' },
  { value: 'accepted', label: '已采纳' },
  { value: 'rejected', label: '未采纳' },
  { value: 'all', label: '全部' },
]

const STATUS_LABELS: Record<AdminFeedbackStatus, string> = {
  pending: '待处理',
  accepted: '已采纳',
  rejected: '未采纳',
}

function userLabel(item: AdminFeedbackItem) {
  return item.phone || item.account_label || item.openid
}

export default function AdminFeedbackPanel() {
  const [status, setStatus] = useState<StatusFilter>('pending')
  const [page, setPage] = useState(1)
  const [notes, setNotes] = useState<Record<number, string>>({})
  const [busyId, setBusyId] = useState<number | null>(null)
  const pageSize = 20

  const { data, loading, error, refresh } = useAdminApi<AdminFeedbackListResponse>(
    () => adminApi.get<AdminFeedbackListResponse>(`/admin/feedback?status=${status}&page=${page}&page_size=${pageSize}`),
    [status, page],
  )

  const handleAccept = async (item: AdminFeedbackItem) => {
    setBusyId(item.id)
    try {
      const note = (notes[item.id] ?? '').trim() || undefined
      const res = await adminApi.post<AdminFeedbackAcceptResponse>(
        `/admin/feedback/${item.id}/accept`,
        { note },
      )
      showToast(`已采纳，已为用户增加 ${minutesText(res.added_seconds)} 分钟 AI 对话时长`)
      setNotes((prev) => {
        const next = { ...prev }
        delete next[item.id]
        return next
      })
      refresh()
    } catch (e) {
      showToast(e instanceof Error ? e.message : '操作失败')
    } finally {
      setBusyId(null)
    }
  }

  const handleReject = async (item: AdminFeedbackItem) => {
    setBusyId(item.id)
    try {
      const note = (notes[item.id] ?? '').trim() || undefined
      await adminApi.post<AdminFeedbackRejectResponse>(
        `/admin/feedback/${item.id}/reject`,
        { note },
      )
      showToast('已标记为未采纳')
      setNotes((prev) => {
        const next = { ...prev }
        delete next[item.id]
        return next
      })
      refresh()
    } catch (e) {
      showToast(e instanceof Error ? e.message : '操作失败')
    } finally {
      setBusyId(null)
    }
  }

  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.page_size)) : 1
  const rewardMinutes = data?.reward_minutes ?? 10

  return (
    <section className="card admin-feedback" aria-label="用户反馈">
      <div className="admin-feedback__head">
        <div>
          <h2 className="admin-card-title">用户反馈</h2>
          <p className="muted" style={{ fontSize: 13 }}>
            采纳后自动为该用户增加 {rewardMinutes} 分钟 AI 对话时长（同一条反馈仅发放一次）。
          </p>
        </div>
        <button type="button" className="btn btn-outline btn-sm" onClick={refresh}>
          <RefreshCw size={14} /> 刷新
        </button>
      </div>

      <div className="admin-feedback__filters" role="tablist" aria-label="反馈状态筛选">
        {STATUS_TABS.map((item) => (
          <button
            key={item.value}
            type="button"
            role="tab"
            aria-selected={status === item.value}
            className={`admin-tab${status === item.value ? ' is-active' : ''}`}
            onClick={() => {
              setStatus(item.value)
              setPage(1)
            }}
          >
            {item.label}
            {item.value === 'pending' && data && data.pending_count > 0 && (
              <span className="admin-feedback__badge">{data.pending_count}</span>
            )}
          </button>
        ))}
      </div>

      {loading && !data && <LoadingDots />}
      {error && <ErrorState message={error} onRetry={refresh} />}

      {data && data.items.length === 0 && (
        <div className="admin-feedback__empty muted">当前筛选下暂无用户反馈</div>
      )}

      {data && data.items.length > 0 && (
        <ul className="admin-feedback__list">
          {data.items.map((item) => {
            const busy = busyId === item.id
            return (
              <li key={item.id} className="admin-feedback__card">
                <div className="admin-feedback__meta">
                  <span className="admin-feedback__user">
                    <strong>{userLabel(item)}</strong>
                    <span className="admin-feedback__id">#{item.id}</span>
                  </span>
                  <span className={`feedback-status is-${item.status}`}>
                    {STATUS_LABELS[item.status]}
                    {item.status === 'accepted' && item.reward_seconds > 0
                      ? ` · +${minutesText(item.reward_seconds)} 分钟`
                      : ''}
                  </span>
                  <span className="admin-feedback__time">{formatDateTime(item.created_at)}</span>
                </div>

                <p className="admin-feedback__body">{item.content}</p>

                {item.status === 'pending' ? (
                  <div className="admin-feedback__review">
                    <input
                      type="text"
                      className="admin-input"
                      maxLength={240}
                      placeholder="可选：填写回复/备注，用户可在反馈记录中看到"
                      value={notes[item.id] ?? ''}
                      onChange={(e) => setNotes((prev) => ({ ...prev, [item.id]: e.target.value }))}
                      disabled={busy}
                    />
                    <div className="admin-feedback__btns">
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={busy}
                        onClick={() => void handleAccept(item)}
                      >
                        {busy ? <Loader2 size={14} className="spin" /> : <Check size={14} />}
                        采纳并赠送 {rewardMinutes} 分钟
                      </button>
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        disabled={busy}
                        onClick={() => void handleReject(item)}
                      >
                        <X size={14} /> 暂不采纳
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="admin-feedback__reviewed">
                    {item.admin_note && <span>回复：{item.admin_note}</span>}
                    {item.reviewed_at && (
                      <span className="muted">处理时间：{formatDateTime(item.reviewed_at)}</span>
                    )}
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}

      {data && totalPages > 1 && (
        <div className="admin-feedback__pager">
          <button
            type="button"
            className="btn btn-outline btn-sm"
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
          >
            <ChevronLeft size={14} /> 上一页
          </button>
          <span className="muted">第 {page} / {totalPages} 页（共 {data.total} 条）</span>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            disabled={page >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
          >
            下一页 <ChevronRight size={14} />
          </button>
        </div>
      )}
    </section>
  )
}

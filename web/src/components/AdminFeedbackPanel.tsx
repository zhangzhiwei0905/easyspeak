import { useEffect, useRef, useState } from 'react'
import {
  Check, ChevronLeft, ChevronRight, ImagePlus, Loader2, RefreshCw, Send, X,
} from 'lucide-react'
import { adminApi } from '../lib/adminApi'
import { apiAssetUrl } from '../lib/api'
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
import type { FeedbackImageUploadResponse } from '../types/api'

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

const REWARD_PRESETS = [5, 10, 15, 30]
const MAX_IMAGES = 3
const MAX_IMAGE_BYTES = 5 * 1024 * 1024

interface UploadedPreview {
  filename: string
  url: string
}

function userLabel(item: AdminFeedbackItem) {
  return item.phone || item.account_label || item.openid
}

export default function AdminFeedbackPanel({
  onSummaryChange,
}: {
  onSummaryChange?: (summary: { pending_count: number; unread_admin_count: number }) => void
}) {
  const [status, setStatus] = useState<StatusFilter>('pending')
  const [page, setPage] = useState(1)
  const [replyText, setReplyText] = useState<Record<number, string>>({})
  const [replyImages, setReplyImages] = useState<Record<number, UploadedPreview[]>>({})
  const [notes, setNotes] = useState<Record<number, string>>({})
  const [rewardMinutesMap, setRewardMinutesMap] = useState<Record<number, number>>({})
  const [uploadingFor, setUploadingFor] = useState<number | null>(null)
  const [busyId, setBusyId] = useState<number | null>(null)
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null)
  const fileRefs = useRef<Record<number, HTMLInputElement | null>>({})
  const pageSize = 20

  const { data, loading, error, refresh } = useAdminApi<AdminFeedbackListResponse>(
    () => adminApi.get<AdminFeedbackListResponse>(`/admin/feedback?status=${status}&page=${page}&page_size=${pageSize}`),
    [status, page],
  )

  useEffect(() => {
    if (!data || !onSummaryChange) return
    onSummaryChange({
      pending_count: data.pending_count,
      unread_admin_count: data.unread_admin_count,
    })
  }, [data, onSummaryChange])

  const defaultRewardMinutes = data?.reward_minutes ?? 10

  const handleUploadReplyFiles = async (feedbackId: number, files: FileList | null) => {
    if (!files || files.length === 0) return
    const existing = replyImages[feedbackId] ?? []
    const remaining = MAX_IMAGES - existing.length
    if (remaining <= 0) {
      showToast(`单条回复最多附带 ${MAX_IMAGES} 张图片`)
      return
    }
    setUploadingFor(feedbackId)
    try {
      for (const file of Array.from(files).slice(0, remaining)) {
        if (file.size > MAX_IMAGE_BYTES) {
          showToast('单张图片不能超过 5 MB')
          continue
        }
        const uploaded = await adminApi.upload<FeedbackImageUploadResponse>('/admin/feedback/images', file)
        setReplyImages((prev) => ({
          ...prev,
          [feedbackId]: [...(prev[feedbackId] ?? []), { filename: uploaded.filename, url: uploaded.url }],
        }))
      }
    } catch (e) {
      showToast(e instanceof Error ? e.message : '图片上传失败')
    } finally {
      setUploadingFor(null)
      const input = fileRefs.current[feedbackId]
      if (input) input.value = ''
    }
  }

  const handleSendReply = async (item: AdminFeedbackItem) => {
    const text = (replyText[item.id] ?? '').trim()
    const imgs = replyImages[item.id] ?? []
    if (!text && imgs.length === 0) {
      showToast('请填写回复内容或上传图片')
      return
    }
    setBusyId(item.id)
    try {
      await adminApi.post<AdminFeedbackItem>(`/admin/feedback/${item.id}/messages`, {
        content: text,
        image_paths: imgs.map((img) => img.filename),
      })
      showToast('已回复用户，工单保持沟通中')
      setReplyText((prev) => ({ ...prev, [item.id]: '' }))
      setReplyImages((prev) => ({ ...prev, [item.id]: [] }))
      refresh()
    } catch (e) {
      showToast(e instanceof Error ? e.message : '回复失败')
    } finally {
      setBusyId(null)
    }
  }

  const handleAccept = async (item: AdminFeedbackItem) => {
    setBusyId(item.id)
    try {
      const note = (notes[item.id] ?? '').trim() || undefined
      const rewardMinutes = rewardMinutesMap[item.id] ?? defaultRewardMinutes
      const res = await adminApi.post<AdminFeedbackAcceptResponse>(
        `/admin/feedback/${item.id}/accept`,
        { note, reward_minutes: rewardMinutes },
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

  return (
    <section className="card admin-feedback" aria-label="用户反馈">
      <div className="admin-feedback__head">
        <div>
          <h2 className="admin-card-title">用户反馈</h2>
          <p className="muted" style={{ fontSize: 13 }}>
            支持查看用户截图、多轮沟通；沟通完成后可采纳并赠送对话时长（默认 {defaultRewardMinutes} 分钟，同一反馈仅发放一次）。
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
        {data && data.unread_admin_count > 0 && (
          <span className="admin-feedback__unread-summary">
            {data.unread_admin_count} 条有用户新消息
          </span>
        )}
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
            const isUploading = uploadingFor === item.id
            const currentImgs = replyImages[item.id] ?? []
            const selectedMinutes = rewardMinutesMap[item.id] ?? defaultRewardMinutes

            return (
              <li
                key={item.id}
                className={`admin-feedback__card${item.admin_unread_count > 0 ? ' is-unread' : ''}`}
              >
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
                  {item.admin_unread_count > 0 && item.status === 'pending' && (
                    <span className="feedback-unread-pill">待回复 {item.admin_unread_count}</span>
                  )}
                  <span className="admin-feedback__time">
                    {formatDateTime(item.last_message_at || item.created_at)}
                  </span>
                </div>

                {item.content && <p className="admin-feedback__body">{item.content}</p>}

                {item.image_urls.length > 0 && (
                  <div className="feedback-thumbs">
                    {item.image_urls.map((url) => {
                      const resolved = apiAssetUrl(url) ?? url
                      return (
                        <button
                          key={url}
                          type="button"
                          className="feedback-thumb feedback-thumb--view"
                          onClick={() => setLightboxUrl(resolved)}
                        >
                          <img src={resolved} alt="用户截图" loading="lazy" />
                        </button>
                      )
                    })}
                  </div>
                )}

                {item.messages.length > 0 && (
                  <div className="admin-feedback__thread">
                    {item.messages.map((msg) => (
                      <div key={msg.id} className={`feedback-msg is-${msg.sender_role}`}>
                        <div className="feedback-msg__meta">
                          <strong>{msg.sender_role === 'admin' ? '管理员' : '用户'}</strong>
                          <span>{formatDateTime(msg.created_at)}</span>
                        </div>
                        {msg.content && <p className="feedback-msg__text">{msg.content}</p>}
                        {msg.image_urls.length > 0 && (
                          <div className="feedback-thumbs">
                            {msg.image_urls.map((url) => {
                              const resolved = apiAssetUrl(url) ?? url
                              return (
                                <button
                                  key={url}
                                  type="button"
                                  className="feedback-thumb feedback-thumb--view"
                                  onClick={() => setLightboxUrl(resolved)}
                                >
                                  <img src={resolved} alt="会话图片" loading="lazy" />
                                </button>
                              )
                            })}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {item.status === 'pending' ? (
                  <div className="admin-feedback__review">
                    <div className="admin-feedback__reply-box">
                      <textarea
                        className="admin-input admin-feedback__reply-input"
                        rows={2}
                        maxLength={1000}
                        placeholder="发送消息与用户继续沟通（不结束反馈，用户打开应用即可收到提醒）"
                        value={replyText[item.id] ?? ''}
                        onChange={(e) => setReplyText((prev) => ({ ...prev, [item.id]: e.target.value }))}
                        disabled={busy}
                      />
                      {currentImgs.length > 0 && (
                        <div className="feedback-thumbs">
                          {currentImgs.map((img) => (
                            <div key={img.filename} className="feedback-thumb">
                              <img
                                src={apiAssetUrl(img.url) ?? img.url}
                                alt="管理员附图"
                                onClick={() => setLightboxUrl(apiAssetUrl(img.url) ?? img.url)}
                              />
                              <button
                                type="button"
                                className="feedback-thumb__remove"
                                aria-label="移除图片"
                                onClick={() =>
                                  setReplyImages((prev) => ({
                                    ...prev,
                                    [item.id]: (prev[item.id] ?? []).filter(
                                      (p) => p.filename !== img.filename,
                                    ),
                                  }))
                                }
                              >
                                <X size={12} />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                      <div className="admin-feedback__reply-actions">
                        <input
                          ref={(el) => {
                            fileRefs.current[item.id] = el
                          }}
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          multiple
                          hidden
                          onChange={(e) => void handleUploadReplyFiles(item.id, e.target.files)}
                        />
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          disabled={busy || isUploading || currentImgs.length >= MAX_IMAGES}
                          onClick={() => fileRefs.current[item.id]?.click()}
                        >
                          {isUploading ? <Loader2 size={14} className="spin" /> : <ImagePlus size={14} />}
                          附图 ({currentImgs.length}/{MAX_IMAGES})
                        </button>
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          disabled={
                            busy ||
                            isUploading ||
                            (!(replyText[item.id] ?? '').trim() && currentImgs.length === 0)
                          }
                          onClick={() => void handleSendReply(item)}
                        >
                          {busy ? <Loader2 size={14} className="spin" /> : <Send size={14} />}
                          发送回复
                        </button>
                      </div>
                    </div>

                    <div className="admin-feedback__decision">
                      <input
                        type="text"
                        className="admin-input"
                        maxLength={240}
                        placeholder="结单备注（可选：采纳或暂不采纳的说明）"
                        value={notes[item.id] ?? ''}
                        onChange={(e) => setNotes((prev) => ({ ...prev, [item.id]: e.target.value }))}
                        disabled={busy}
                      />
                      <div className="admin-feedback__btns">
                        <div className="admin-feedback__reward-picker" role="group" aria-label="赠送时长">
                          <span>赠送时长：</span>
                          {REWARD_PRESETS.map((mins) => (
                            <button
                              key={mins}
                              type="button"
                              className={`admin-tab admin-tab--compact${selectedMinutes === mins ? ' is-active' : ''}`}
                              disabled={busy}
                              onClick={() =>
                                setRewardMinutesMap((prev) => ({ ...prev, [item.id]: mins }))
                              }
                            >
                              {mins}分钟
                            </button>
                          ))}
                        </div>
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          disabled={busy}
                          onClick={() => void handleAccept(item)}
                        >
                          {busy ? <Loader2 size={14} className="spin" /> : <Check size={14} />}
                          采纳并赠送 {selectedMinutes} 分钟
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
                  </div>
                ) : (
                  <div className="admin-feedback__reviewed">
                    {item.admin_note && <span>结单备注：{item.admin_note}</span>}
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

      {lightboxUrl && (
        <div
          className="feedback-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label="查看大图"
          onClick={() => setLightboxUrl(null)}
        >
          <button
            type="button"
            className="feedback-lightbox__close"
            aria-label="关闭大图"
            onClick={() => setLightboxUrl(null)}
          >
            <X size={20} />
          </button>
          <img src={lightboxUrl} alt="反馈大图" onClick={(e) => e.stopPropagation()} />
        </div>
      )}
    </section>
  )
}

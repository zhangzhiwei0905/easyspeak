import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronUp, ImagePlus, Loader2, Send, X } from 'lucide-react'
import { api, apiAssetUrl } from '../lib/api'
import { applyFeedbackUnreadCount } from '../lib/feedbackNotifications'
import { formatDateTime } from '../lib/format'
import { minutesText } from '../lib/quota'
import { toast } from '../lib/toast'
import type {
  FeedbackImageUploadResponse,
  FeedbackStatus,
  UserFeedbackItem,
  UserFeedbackListResponse,
} from '../types/api'

const FEEDBACK_STATUS_LABELS: Record<FeedbackStatus, string> = {
  pending: '待处理',
  accepted: '已采纳',
  rejected: '未采纳',
}

const MAX_IMAGES = 3
const MAX_IMAGE_BYTES = 5 * 1024 * 1024

interface UploadedPreview {
  filename: string
  url: string
}

interface Props {
  initialFocusId?: number | null
  onClose: () => void
  onRewardMinutesChange?: (minutes: number) => void
}

export default function UserFeedbackSheet({
  initialFocusId = null,
  onClose,
  onRewardMinutesChange,
}: Props) {
  const [feedbackText, setFeedbackText] = useState('')
  const [draftImages, setDraftImages] = useState<UploadedPreview[]>([])
  const [uploadingDraftImg, setUploadingDraftImg] = useState(false)
  const [submittingFeedback, setSubmittingFeedback] = useState(false)

  const [loadingFeedback, setLoadingFeedback] = useState(true)
  const [feedbackList, setFeedbackList] = useState<UserFeedbackItem[]>([])
  const [rewardMinutes, setRewardMinutes] = useState(10)
  const [expandedId, setExpandedId] = useState<number | null>(initialFocusId)

  const [replyText, setReplyText] = useState<Record<number, string>>({})
  const [replyImages, setReplyImages] = useState<Record<number, UploadedPreview[]>>({})
  const [uploadingReplyFor, setUploadingReplyFor] = useState<number | null>(null)
  const [sendingReplyFor, setSendingReplyFor] = useState<number | null>(null)
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null)

  const draftFileRef = useRef<HTMLInputElement>(null)
  const replyFileRefs = useRef<Record<number, HTMLInputElement | null>>({})

  const markRead = useCallback(async (feedbackId: number) => {
    try {
      const res = await api.post<{ ok: boolean; unread_count: number }>(
        `/feedback/${feedbackId}/read`,
        {},
      )
      setFeedbackList((prev) =>
        prev.map((item) => (item.id === feedbackId ? { ...item, user_unread_count: 0 } : item)),
      )
      applyFeedbackUnreadCount(res.unread_count)
    } catch {
      /* ignore mark read error */
    }
  }, [])

  useEffect(() => {
    let active = true
    api
      .get<UserFeedbackListResponse>('/feedback/mine')
      .then((res) => {
        if (!active) return
        setFeedbackList(res.items)
        applyFeedbackUnreadCount(res.unread_count)
        if (res.reward_minutes > 0) {
          setRewardMinutes(res.reward_minutes)
          onRewardMinutesChange?.(res.reward_minutes)
        }
        const focusTarget = initialFocusId
          ? res.items.find((item) => item.id === initialFocusId)
          : res.items.find((item) => item.user_unread_count > 0)
        if (focusTarget) {
          setExpandedId(focusTarget.id)
          if (focusTarget.user_unread_count > 0) {
            void markRead(focusTarget.id)
          }
        }
      })
      .catch(() => {
        if (active) toast('加载反馈记录失败')
      })
      .finally(() => {
        if (active) setLoadingFeedback(false)
      })
    return () => {
      active = false
    }
  }, [initialFocusId, markRead, onRewardMinutesChange])

  const uploadSingleImage = async (file: File): Promise<UploadedPreview | null> => {
    if (file.size > MAX_IMAGE_BYTES) {
      toast('单张图片不能超过 5 MB')
      return null
    }
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      toast('仅支持 PNG、JPG、WebP 图片')
      return null
    }
    const form = new FormData()
    form.append('file', file)
    const uploaded = await api.postForm<FeedbackImageUploadResponse>('/feedback/images', form)
    return { filename: uploaded.filename, url: uploaded.url }
  }

  const handleDraftFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return
    const remaining = MAX_IMAGES - draftImages.length
    if (remaining <= 0) {
      toast(`最多附带 ${MAX_IMAGES} 张图片`)
      return
    }
    setUploadingDraftImg(true)
    try {
      const slice = Array.from(files).slice(0, remaining)
      for (const file of slice) {
        const res = await uploadSingleImage(file)
        if (res) setDraftImages((prev) => [...prev, res])
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : '图片上传失败')
    } finally {
      setUploadingDraftImg(false)
      if (draftFileRef.current) draftFileRef.current.value = ''
    }
  }

  const handleReplyFiles = async (feedbackId: number, files: FileList | null) => {
    if (!files || files.length === 0) return
    const existing = replyImages[feedbackId] ?? []
    const remaining = MAX_IMAGES - existing.length
    if (remaining <= 0) {
      toast(`单条回复最多附带 ${MAX_IMAGES} 张图片`)
      return
    }
    setUploadingReplyFor(feedbackId)
    try {
      const slice = Array.from(files).slice(0, remaining)
      for (const file of slice) {
        const res = await uploadSingleImage(file)
        if (res) {
          setReplyImages((prev) => ({
            ...prev,
            [feedbackId]: [...(prev[feedbackId] ?? []), res],
          }))
        }
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : '图片上传失败')
    } finally {
      setUploadingReplyFor(null)
      const input = replyFileRefs.current[feedbackId]
      if (input) input.value = ''
    }
  }

  const submitFeedback = async () => {
    const trimmed = feedbackText.trim()
    if (draftImages.length === 0 && trimmed.length < 5) {
      toast('请至少输入 5 个字的反馈内容（或上传截图）')
      return
    }
    if (trimmed.length > 1000) {
      toast('反馈内容不能超过 1000 字')
      return
    }
    setSubmittingFeedback(true)
    try {
      const created = await api.post<UserFeedbackItem>('/feedback', {
        content: trimmed,
        image_paths: draftImages.map((img) => img.filename),
      })
      setFeedbackText('')
      setDraftImages([])
      setFeedbackList((prev) => [created, ...prev])
      setExpandedId(created.id)
      toast('反馈已提交，感谢你的建议')
    } catch (err) {
      toast(err instanceof Error ? err.message : '提交失败，请重试')
    } finally {
      setSubmittingFeedback(false)
    }
  }

  const sendFollowUp = async (item: UserFeedbackItem) => {
    const text = (replyText[item.id] ?? '').trim()
    const imgs = replyImages[item.id] ?? []
    if (!text && imgs.length === 0) {
      toast('请填写补充说明或上传图片')
      return
    }
    setSendingReplyFor(item.id)
    try {
      const updated = await api.post<UserFeedbackItem>(`/feedback/${item.id}/messages`, {
        content: text,
        image_paths: imgs.map((img) => img.filename),
      })
      setFeedbackList((prev) => prev.map((row) => (row.id === item.id ? updated : row)))
      setReplyText((prev) => ({ ...prev, [item.id]: '' }))
      setReplyImages((prev) => ({ ...prev, [item.id]: [] }))
      toast('已发送补充回复')
    } catch (err) {
      toast(err instanceof Error ? err.message : '发送失败，请重试')
    } finally {
      setSendingReplyFor(null)
    }
  }

  const toggleExpand = (item: UserFeedbackItem) => {
    const nextId = expandedId === item.id ? null : item.id
    setExpandedId(nextId)
    if (nextId === item.id && item.user_unread_count > 0) {
      void markRead(item.id)
    }
  }

  const canSubmitNew = useMemo(
    () => !submittingFeedback && !uploadingDraftImg && (draftImages.length > 0 || feedbackText.trim().length >= 5),
    [draftImages.length, feedbackText, submittingFeedback, uploadingDraftImg],
  )

  return (
    <div
      className="sheet-mask"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="sheet feedback-sheet" role="dialog" aria-modal="true" aria-label="意见反馈">
        <div className="feedback-sheet__head">
          <div>
            <h2>意见反馈</h2>
            <p>支持上传截图并与管理员多轮沟通，采纳后将赠送 {rewardMinutes} 分钟 AI 对话时长。</p>
          </div>
          <button type="button" className="icon-button" aria-label="关闭" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="feedback-sheet__form">
          <textarea
            className="feedback-sheet__textarea"
            rows={3}
            maxLength={1000}
            placeholder="请描述你遇到的问题或改进建议（至少 5 个字，可附截图）..."
            value={feedbackText}
            onChange={(e) => setFeedbackText(e.target.value)}
          />

          {draftImages.length > 0 && (
            <div className="feedback-thumbs">
              {draftImages.map((img) => (
                <div key={img.filename} className="feedback-thumb">
                  <img
                    src={apiAssetUrl(img.url) ?? img.url}
                    alt="反馈附图"
                    onClick={() => setLightboxUrl(apiAssetUrl(img.url) ?? img.url)}
                  />
                  <button
                    type="button"
                    className="feedback-thumb__remove"
                    aria-label="移除图片"
                    onClick={() =>
                      setDraftImages((prev) => prev.filter((p) => p.filename !== img.filename))
                    }
                  >
                    <X size={12} />
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="feedback-sheet__actions">
            <div className="feedback-sheet__tools">
              <input
                ref={draftFileRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                multiple
                hidden
                onChange={(e) => void handleDraftFiles(e.target.files)}
              />
              <button
                type="button"
                className="btn btn-outline btn-sm"
                disabled={uploadingDraftImg || draftImages.length >= MAX_IMAGES}
                onClick={() => draftFileRef.current?.click()}
              >
                {uploadingDraftImg ? <Loader2 size={14} className="spin" /> : <ImagePlus size={14} />}
                附图 ({draftImages.length}/{MAX_IMAGES})
              </button>
              <span className="feedback-sheet__count">{feedbackText.trim().length}/1000</span>
            </div>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={!canSubmitNew}
              onClick={() => void submitFeedback()}
            >
              {submittingFeedback ? <Loader2 size={14} className="spin" /> : '提交反馈'}
            </button>
          </div>
        </div>

        <div className="feedback-sheet__history">
          <div className="feedback-sheet__history-title">我的反馈与沟通记录</div>
          {loadingFeedback && feedbackList.length === 0 && (
            <p className="feedback-sheet__empty">加载中...</p>
          )}
          {!loadingFeedback && feedbackList.length === 0 && (
            <p className="feedback-sheet__empty">还没有提交过反馈</p>
          )}
          {feedbackList.length > 0 && (
            <ul className="feedback-sheet__list">
              {feedbackList.map((item) => {
                const isOpen = expandedId === item.id
                const currentReplyImgs = replyImages[item.id] ?? []
                const isSending = sendingReplyFor === item.id
                const isUploading = uploadingReplyFor === item.id
                return (
                  <li
                    key={item.id}
                    className={`feedback-sheet__item${item.user_unread_count > 0 ? ' is-unread' : ''}`}
                  >
                    <button
                      type="button"
                      className="feedback-sheet__item-trigger"
                      aria-expanded={isOpen}
                      onClick={() => toggleExpand(item)}
                    >
                      <div className="feedback-sheet__item-head">
                        <span className={`feedback-status is-${item.status}`}>
                          {FEEDBACK_STATUS_LABELS[item.status]}
                          {item.status === 'accepted' && item.reward_seconds > 0
                            ? ` · +${minutesText(item.reward_seconds)} 分钟`
                            : ''}
                        </span>
                        {item.user_unread_count > 0 && (
                          <span className="feedback-unread-pill">新回复 {item.user_unread_count}</span>
                        )}
                        <span className="feedback-sheet__time">{formatDateTime(item.last_message_at || item.created_at)}</span>
                        {isOpen ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                      </div>
                      <p className="feedback-sheet__content">
                        {item.content || (item.image_urls.length > 0 ? `[附 ${item.image_urls.length} 张图片]` : '')}
                      </p>
                    </button>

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
                              <img src={resolved} alt="反馈截图" loading="lazy" />
                            </button>
                          )
                        })}
                      </div>
                    )}

                    {isOpen && (
                      <div className="feedback-thread">
                        {item.messages.length > 0 && (
                          <div className="feedback-thread__messages">
                            {item.messages.map((msg) => (
                              <div
                                key={msg.id}
                                className={`feedback-msg is-${msg.sender_role}`}
                              >
                                <div className="feedback-msg__meta">
                                  <strong>{msg.sender_role === 'admin' ? '管理员' : '我'}</strong>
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
                                          <img src={resolved} alt="沟通附图" loading="lazy" />
                                        </button>
                                      )
                                    })}
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        )}

                        {item.messages.length === 0 && item.admin_note && (
                          <p className="feedback-sheet__reply">回复：{item.admin_note}</p>
                        )}

                        {item.status === 'pending' ? (
                          <div className="feedback-reply-composer">
                            <textarea
                              className="feedback-sheet__textarea feedback-sheet__textarea--compact"
                              rows={2}
                              maxLength={1000}
                              placeholder="继续回复或补充说明..."
                              value={replyText[item.id] ?? ''}
                              disabled={isSending}
                              onChange={(e) =>
                                setReplyText((prev) => ({ ...prev, [item.id]: e.target.value }))
                              }
                            />
                            {currentReplyImgs.length > 0 && (
                              <div className="feedback-thumbs">
                                {currentReplyImgs.map((img) => (
                                  <div key={img.filename} className="feedback-thumb">
                                    <img
                                      src={apiAssetUrl(img.url) ?? img.url}
                                      alt="补充附图"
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
                            <div className="feedback-sheet__actions">
                              <input
                                ref={(el) => {
                                  replyFileRefs.current[item.id] = el
                                }}
                                type="file"
                                accept="image/png,image/jpeg,image/webp"
                                multiple
                                hidden
                                onChange={(e) => void handleReplyFiles(item.id, e.target.files)}
                              />
                              <button
                                type="button"
                                className="btn btn-outline btn-sm"
                                disabled={isUploading || currentReplyImgs.length >= MAX_IMAGES}
                                onClick={() => replyFileRefs.current[item.id]?.click()}
                              >
                                {isUploading ? <Loader2 size={14} className="spin" /> : <ImagePlus size={14} />}
                                图片 ({currentReplyImgs.length}/{MAX_IMAGES})
                              </button>
                              <button
                                type="button"
                                className="btn btn-primary btn-sm"
                                disabled={
                                  isSending ||
                                  isUploading ||
                                  (!(replyText[item.id] ?? '').trim() && currentReplyImgs.length === 0)
                                }
                                onClick={() => void sendFollowUp(item)}
                              >
                                {isSending ? <Loader2 size={14} className="spin" /> : <Send size={14} />}
                                发送回复
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="feedback-thread__closed">
                            {item.status === 'accepted'
                              ? `沟通完成，已采纳并赠送 ${minutesText(item.reward_seconds)} 分钟对话时长`
                              : '该反馈已结束处理'}
                          </div>
                        )}
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      </div>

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
    </div>
  )
}

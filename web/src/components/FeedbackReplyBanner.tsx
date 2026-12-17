import { ArrowRight, MessageSquareReply, X } from 'lucide-react'
import { useLocation, useNavigate } from 'react-router-dom'
import { dismissFeedbackBanner, useFeedbackUnread } from '../lib/feedbackNotifications'
import { minutesText } from '../lib/quota'

export default function FeedbackReplyBanner() {
  const navigate = useNavigate()
  const location = useLocation()
  const { summary, dismissedAt } = useFeedbackUnread()

  if (!summary || summary.unread_count <= 0) return null
  if (dismissedAt && dismissedAt === (summary.latest_at ?? '__dismissed__')) return null

  const isAccepted = summary.latest_status === 'accepted'
  const title = isAccepted
    ? `反馈已采纳 · 获赠 ${minutesText(summary.latest_reward_seconds || 600)} 分钟对话额度`
    : `管理员回复了你的反馈（${summary.unread_count} 条新消息）`
  const target = summary.latest_feedback_id
    ? `/settings?feedback=${summary.latest_feedback_id}`
    : '/settings?feedback=open'

  return (
    <div className="feedback-reply-banner-wrap">
      <div className="feedback-reply-banner" role="status" aria-live="polite">
        <button
          type="button"
          className="feedback-reply-banner__main"
          onClick={() => navigate(target, { replace: location.pathname === '/settings' })}
        >
          <span className="feedback-reply-banner__icon" aria-hidden>
            <MessageSquareReply size={18} />
          </span>
          <span className="feedback-reply-banner__copy">
            <strong>{title}</strong>
            {summary.latest_preview && (
              <span className="feedback-reply-banner__preview">{summary.latest_preview}</span>
            )}
          </span>
          <span className="feedback-reply-banner__cta">
            查看 <ArrowRight size={14} />
          </span>
        </button>
        <button
          type="button"
          className="feedback-reply-banner__close"
          aria-label="暂不提醒"
          onClick={dismissFeedbackBanner}
        >
          <X size={15} />
        </button>
      </div>
    </div>
  )
}

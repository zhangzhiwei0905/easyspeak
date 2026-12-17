import { Clock3 } from 'lucide-react'
import { formatReleaseTime } from '../lib/format'
import type { PreviousContentInfo, ThemePreviewInfo } from '../types/api'

export default function DailyReleaseNotice({
  releaseAt,
  todayPreview,
  previousContent,
  reviewDueCount = 0,
  onViewYesterday,
  onGoReview,
}: {
  releaseAt?: string | null
  todayPreview?: ThemePreviewInfo | null
  previousContent?: PreviousContentInfo | null
  reviewDueCount?: number
  onViewYesterday?: () => void
  onGoReview?: () => void
}) {
  return (
    <section className="daily-lock anim-in" aria-labelledby="daily-lock-title">
      <span className="daily-lock__icon" aria-hidden><Clock3 size={28} strokeWidth={1.7} /></span>
      <div className="daily-lock__copy">
        <div className="eyebrow">DAILY RELEASE · 09:00</div>
        <h2 id="daily-lock-title">今日内容将在 09:00 推送</h2>
        <p>{formatReleaseTime(releaseAt)}（上海时间）推送今日内容，推送前暂不可打卡。</p>
        {todayPreview?.theme_zh && (
          <div className="daily-lock__preview" aria-label="今日主题预览">
            <div className="daily-lock__preview-head">
              <span className="daily-lock__preview-label">今日主题预览</span>
              {todayPreview.category_zh && (
                <span className="daily-lock__preview-cat">{todayPreview.category_zh}</span>
              )}
            </div>
            <div className="daily-lock__preview-zh">{todayPreview.theme_zh}</div>
            {todayPreview.theme_en && (
              <div className="daily-lock__preview-en">{todayPreview.theme_en}</div>
            )}
          </div>
        )}
        {(onViewYesterday || onGoReview) && (
          <div className="daily-lock__actions">
            {onViewYesterday && (
              <button
                type="button"
                className="btn btn-outline daily-lock__btn"
                onClick={onViewYesterday}
              >
                {previousContent ? `回顾昨日「${previousContent.theme_zh}」` : '回顾昨日内容'}
              </button>
            )}
            {onGoReview && (
              <button
                type="button"
                className="btn btn-primary daily-lock__btn"
                onClick={onGoReview}
              >
                去复习{reviewDueCount > 0 ? `（${reviewDueCount} 项）` : ''}
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  )
}

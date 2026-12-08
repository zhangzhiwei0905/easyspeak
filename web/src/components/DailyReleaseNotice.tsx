import { useNavigate } from 'react-router-dom'
import { Clock3 } from 'lucide-react'
import { formatReleaseTime } from '../lib/format'
import type { PreviousContentInfo } from '../types/api'
import { ReminderPrePromptCard } from './CheckInReminderCard'

export default function DailyReleaseNotice({
  releaseAt,
  previousContent,
  reviewDueCount = 0,
  onViewYesterday,
}: {
  releaseAt?: string | null
  previousContent?: PreviousContentInfo | null
  reviewDueCount?: number
  onViewYesterday?: () => void
}) {
  const navigate = useNavigate()
  return (
    <>
      <section className="daily-lock anim-in" aria-labelledby="daily-lock-title">
        <span className="daily-lock__icon" aria-hidden><Clock3 size={28} strokeWidth={1.7} /></span>
        <div className="daily-lock__copy">
          <div className="eyebrow">DAILY RELEASE · 09:00</div>
          <h2 id="daily-lock-title">今日内容将在 09:00 解锁</h2>
          <p>{formatReleaseTime(releaseAt)} 前暂不可打卡；开放后可查看短语和单词，并开始今日打卡。</p>
          <p className="daily-lock__cutoff">昨日打卡已于 04:00 截止，开放前可先回顾昨日表达或复习巩固。</p>
          <div className="daily-lock__actions">
            {previousContent ? (
              <button
                type="button"
                className="btn btn-outline daily-lock__btn"
                onClick={() => navigate(`/detail/${previousContent.id}`)}
              >
                回顾昨日「{previousContent.theme_zh}」
              </button>
            ) : onViewYesterday ? (
              <button
                type="button"
                className="btn btn-outline daily-lock__btn"
                onClick={onViewYesterday}
              >
                回顾昨日内容
              </button>
            ) : null}
            <button
              type="button"
              className="btn btn-primary daily-lock__btn"
              onClick={() => navigate('/practice/review', { replace: true })}
            >
              先去复习{reviewDueCount > 0 ? `（${reviewDueCount} 项）` : ''}
            </button>
          </div>
        </div>
        <div className="daily-lock__note">上海时间</div>
      </section>
      <ReminderPrePromptCard variant="before-release" compact />
    </>
  )
}

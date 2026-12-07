import { Clock3 } from 'lucide-react'
import { formatReleaseTime } from '../lib/format'
import { ReminderPrePromptCard } from './CheckInReminderCard'

export default function DailyReleaseNotice({ releaseAt }: { releaseAt?: string | null }) {
  return (
    <>
      <section className="daily-lock anim-in" aria-labelledby="daily-lock-title">
        <span className="daily-lock__icon" aria-hidden><Clock3 size={28} strokeWidth={1.7} /></span>
        <div className="daily-lock__copy">
          <div className="eyebrow">DAILY RELEASE · 09:00</div>
          <h2 id="daily-lock-title">今日内容将在 09:00 解锁</h2>
          <p>{formatReleaseTime(releaseAt)} 前暂不可打卡；开放后可查看短语和单词，并开始今日打卡。</p>
        </div>
        <div className="daily-lock__note">上海时间</div>
      </section>
      <ReminderPrePromptCard variant="before-release" compact />
    </>
  )
}

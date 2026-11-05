import { useId, useState } from 'react'
import { Check, Eye } from 'lucide-react'
import type { AchievementFeedback } from '../types/api'
import { AchievementBadge, AchievementDialog, AchievementVisual } from './Achievements'
import './AchievementCelebration.css'

export default function AchievementCelebration({ feedback }: { feedback: AchievementFeedback | null | undefined }) {
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const id = useId()
  const awards = feedback?.newly_unlocked ?? []
  if (!feedback || (!awards.length && !feedback.daily_completed)) return null

  const selected = awards.find((achievement) => achievement.id === selectedId)
  const streak = feedback.active_streak_days
  const validStreak = typeof streak === 'number' && Number.isSafeInteger(streak) && streak > 0
  const title = awards.length ? `新点亮了 ${awards.length} 枚足迹` : '今日的小胜利'
  const message = awards.length === 1
    ? `「${awards[0].name}」已加入收藏。认真花过的时间，留下了看得见的印记。`
    : awards.length > 1
      ? '这一轮的积累，留下了不同的足迹。每一枚背后，都是你认真练过的记录。'
      : '今天又为英语留出了一点时间。这次练习已经记下，按自己的节奏继续就好。'

  return (
    <section className="achievement-celebration" aria-labelledby={`${id}-title`}>
      <header className="achievement-celebration__header">
        <div className="achievement-celebration__copy">
          <div role="status" aria-live="polite" aria-atomic="true">
            <h3 id={`${id}-title`}>{title}</h3>
            <p className="achievement-celebration__message">{message}</p>
          </div>
          {validStreak && (
            <p className="achievement-celebration__streak"><Check size={14} aria-hidden />已连续学习 <strong>{streak.toLocaleString('zh-CN')}</strong> 天</p>
          )}
        </div>
        {!awards.length && <AchievementBadge category="streak" className="achievement-celebration__daily-art" />}
      </header>
      {awards.length > 0 && (
        <ul className="achievement-celebration__awards">
          {awards.map((achievement, index) => (
            <li key={achievement.id}>
              <button
                type="button"
                className="achievement-celebration__award"
                aria-label={`查看${achievement.name}`}
                aria-describedby={`${id}-condition-${index}`}
                aria-haspopup="dialog"
                title={`查看${achievement.name}`}
                onClick={() => setSelectedId(achievement.id)}
              >
                {index < 3
                  ? <AchievementVisual achievement={achievement} mode="collection" className="achievement-celebration__art" />
                  : <span className="achievement-celebration__check"><Check size={20} aria-hidden /></span>}
                <span className="achievement-celebration__award-copy">
                  <strong>{achievement.name}</strong>
                  <span id={`${id}-condition-${index}`}>{achievement.desc || achievement.category_zh || '每一次练习，都是积累'}</span>
                </span>
                <Eye size={17} aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
      {selected && (
        <AchievementDialog
          achievement={selected}
          purpose="earned"
          samples={awards}
          onSelect={(achievement) => setSelectedId(achievement.id)}
          onClose={() => setSelectedId(null)}
        />
      )}
    </section>
  )
}

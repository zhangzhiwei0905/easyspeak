import { useId, useState, type CSSProperties } from 'react'
import { Check, Eye, Heart, Sparkles, Star } from 'lucide-react'
import type { AchievementFeedback } from '../types/api'
import { achievementTier } from '../lib/achievementTiers'
import { AchievementBadge, AchievementDialog, AchievementVisual } from './Achievements'
import './AchievementCelebration.css'

const particles = [
  { className: 'star', x: '-26px', y: '-28px', r: '-24deg' },
  { className: 'heart', x: '24px', y: '-34px', r: '18deg' },
  { className: 'dot-one', x: '-38px', y: '4px', r: '32deg' },
  { className: 'dot-two', x: '38px', y: '-2px', r: '-28deg' },
  { className: 'paper-one', x: '-34px', y: '26px', r: '-46deg' },
  { className: 'paper-two', x: '32px', y: '28px', r: '42deg' },
]

export default function AchievementCelebration({
  feedback,
  variant = 'default',
}: {
  feedback: AchievementFeedback | null | undefined
  variant?: 'default' | 'ceremony'
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const id = useId()
  const awards = feedback?.newly_unlocked ?? []
  if (!feedback || (!awards.length && !feedback.daily_completed)) return null

  const selected = awards.find((achievement) => achievement.id === selectedId)
  const streak = feedback.active_streak_days
  const validStreak = typeof streak === 'number' && Number.isSafeInteger(streak) && streak > 0
  const ceremony = variant === 'ceremony'
  const title = awards.length ? `新点亮了 ${awards.length} 枚足迹` : '今日的小胜利'
  const message = awards.length === 1
    ? `「${awards[0].name}」已加入收藏。认真花过的时间，留下了看得见的印记。`
    : awards.length > 1
      ? '这一轮的积累，留下了不同的足迹。每一枚背后，都是你认真练过的记录。'
      : '今天又为英语留出了一点时间。这次练习已经记下，按自己的节奏继续就好。'

  return (
    <section className={`achievement-celebration${ceremony ? ' achievement-celebration--ceremony' : ''}`} aria-labelledby={`${id}-title`}>
      {ceremony && (
        <div className="achievement-celebration__checkin">
          <span className="achievement-celebration__checkin-mark"><Check size={30} strokeWidth={2.5} aria-hidden /></span>
          <div>
            <h3>今日打卡完成</h3>
            <p>{validStreak ? `已连续学习 ${streak.toLocaleString('zh-CN')} 天，今天的积累也算数。` : '本次学习已保存，今天的积累也算数。'}</p>
          </div>
        </div>
      )}
      <header className="achievement-celebration__header">
        <div className="achievement-celebration__copy">
          <div role="status" aria-live="polite" aria-atomic="true">
            <h3 id={`${id}-title`}>{title}</h3>
            <p className="achievement-celebration__message">{message}</p>
          </div>
          {!ceremony && validStreak && (
            <p className="achievement-celebration__streak"><Check size={14} aria-hidden />已连续学习 <strong>{streak.toLocaleString('zh-CN')}</strong> 天</p>
          )}
        </div>
        {!awards.length && <AchievementBadge category="streak" className="achievement-celebration__daily-art" />}
      </header>
      {awards.length > 0 && (
        <ul className="achievement-celebration__awards">
          {awards.map((achievement, index) => {
            const primary = ceremony && index === 0
            const tier = primary ? achievementTier(achievement) : undefined
            return (
            <li key={achievement.id} className={primary ? 'is-primary' : undefined}>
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
                  ? primary ? (
                    <span className="achievement-celebration__burst">
                      {particles.map((particle) => (
                        <i
                          key={particle.className}
                          aria-hidden
                          className={`achievement-celebration__particle achievement-celebration__particle--${particle.className}`}
                          style={{ '--particle-x': particle.x, '--particle-y': particle.y, '--particle-r': particle.r } as CSSProperties}
                        >
                          {particle.className === 'star' && <Star size={23} fill="currentColor" />}
                          {particle.className === 'heart' && <Heart size={21} fill="currentColor" />}
                        </i>
                      ))}
                      <AchievementVisual achievement={achievement} mode="collection" className="achievement-celebration__art" />
                    </span>
                  ) : <AchievementVisual achievement={achievement} mode="collection" className="achievement-celebration__art" />
                  : <span className="achievement-celebration__check"><Check size={20} aria-hidden /></span>}
                <span className="achievement-celebration__award-copy">
                  <strong>{achievement.name}</strong>
                  {tier && tier.stageName !== achievement.name && (
                    <span className="achievement-celebration__stage"><Sparkles size={14} aria-hidden />{tier.stageName}</span>
                  )}
                  <span id={`${id}-condition-${index}`}>{achievement.desc || achievement.category_zh || '每一次练习，都是积累'}</span>
                </span>
                {primary
                  ? <span className="achievement-celebration__view"><Eye size={16} aria-hidden />查看成就</span>
                  : <Eye size={17} aria-hidden />}
              </button>
            </li>
            )
          })}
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

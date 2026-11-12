import { useEffect, useId, useRef, useState, type CSSProperties } from 'react'
import { Check, Eye, Heart, Sparkles, Star, X } from 'lucide-react'
import type { Achievement, AchievementFeedback } from '../types/api'
import { achievementTier } from '../lib/achievementTiers'
import { AchievementBadge, AchievementDialog, AchievementVisual } from './Achievements'
import Confetti from './Confetti'
import './AchievementCelebration.css'

const particles = [
  { className: 'star', x: '-26px', y: '-28px', r: '-24deg' },
  { className: 'heart', x: '24px', y: '-34px', r: '18deg' },
  { className: 'dot-one', x: '-38px', y: '4px', r: '32deg' },
  { className: 'dot-two', x: '38px', y: '-2px', r: '-28deg' },
  { className: 'paper-one', x: '-34px', y: '26px', r: '-46deg' },
  { className: 'paper-two', x: '32px', y: '28px', r: '42deg' },
]

function AchievementAwardSummary({
  awards,
  onClose,
}: {
  awards: Achievement[]
  onClose: () => void
}) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const id = useId()

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    const returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const overflow = document.body.style.overflow
    if (!dialog.open) dialog.showModal()
    document.body.style.overflow = 'hidden'
    return () => {
      if (dialog.open) dialog.close()
      document.body.style.overflow = overflow
      if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true })
    }
  }, [])

  return (
    <dialog
      ref={dialogRef}
      className="achievement-awards-dialog"
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-intro`}
      onClose={(event) => {
        if (!event.currentTarget.open) onClose()
      }}
    >
      <Confetti count={24} />
      <div className="achievement-awards-dialog__top">
        <p>本次新收藏</p>
        <button
          className="achievement-icon-button"
          type="button"
          aria-label="关闭成就汇总"
          title="关闭成就汇总"
          onClick={() => dialogRef.current?.close()}
        >
          <X size={20} aria-hidden />
        </button>
      </div>
      <div className="achievement-awards-dialog__content">
        <p className="achievement-awards-dialog__eyebrow">成就解锁</p>
        <h2 id={`${id}-title`}>这一轮点亮了 {awards.length} 枚足迹</h2>
        <p id={`${id}-intro`} className="achievement-awards-dialog__intro">
          每一枚都来自你这次认真完成的练习。
        </p>
        <ul className="achievement-awards-dialog__list">
          {awards.map((achievement, index) => {
            const tier = achievementTier(achievement)
            return (
              <li
                key={achievement.id}
                style={{ '--award-index': index } as CSSProperties}
              >
                <AchievementVisual
                  achievement={achievement}
                  mode="collection"
                  className="achievement-awards-dialog__art"
                />
                <div className="achievement-awards-dialog__copy">
                  <h3>{achievement.name}</h3>
                  {tier && tier.stageName !== achievement.name && (
                    <span className="achievement-celebration__stage">
                      <Sparkles size={14} aria-hidden />
                      {tier.stageName}
                    </span>
                  )}
                  <p>{achievement.desc || achievement.category_zh || '每一次练习，都是积累'}</p>
                </div>
              </li>
            )
          })}
        </ul>
        <button
          className="achievement-awards-dialog__done"
          type="button"
          onClick={() => dialogRef.current?.close()}
        >
          <Check size={17} aria-hidden />
          收好这些足迹
        </button>
      </div>
    </dialog>
  )
}

export default function AchievementCelebration({
  feedback,
  variant = 'default',
  showCheckin = true,
  awardsOnly = false,
}: {
  feedback: AchievementFeedback | null | undefined
  variant?: 'default' | 'ceremony'
  showCheckin?: boolean
  awardsOnly?: boolean
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [summaryOpen, setSummaryOpen] = useState(false)
  const id = useId()
  const awards = feedback?.newly_unlocked ?? []
  if (!feedback || (awardsOnly && !awards.length)
    || (!awardsOnly && !awards.length && !feedback.daily_completed)) return null

  const selected = awards.find((achievement) => achievement.id === selectedId)
  const streak = feedback.active_streak_days
  const validStreak = typeof streak === 'number' && Number.isSafeInteger(streak) && streak > 0
  const ceremony = variant === 'ceremony'
  const title = awardsOnly ? '本次新成就' : awards.length ? `新点亮了 ${awards.length} 枚足迹` : '今日的小胜利'
  const message = awards.length === 1
    ? `「${awards[0].name}」已加入收藏。认真花过的时间，留下了看得见的印记。`
    : awards.length > 1
      ? '这一轮的积累，留下了不同的足迹。每一枚背后，都是你认真练过的记录。'
      : '今天又为英语留出了一点时间。这次练习已经记下，按自己的节奏继续就好。'

  return (
    <section className={`achievement-celebration${ceremony ? ' achievement-celebration--ceremony' : ''}${awardsOnly ? ' achievement-celebration--awards-only' : ''}`} aria-labelledby={`${id}-title`}>
      {ceremony && showCheckin && (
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
            {!awardsOnly && <p className="achievement-celebration__message">{message}</p>}
          </div>
          {!ceremony && validStreak && (
            <p className="achievement-celebration__streak"><Check size={14} aria-hidden />已连续学习 <strong>{streak.toLocaleString('zh-CN')}</strong> 天</p>
          )}
        </div>
        {awardsOnly && <span className="muted">{awards.length} 枚</span>}
        {!awardsOnly && !awards.length && <AchievementBadge category="streak" className="achievement-celebration__daily-art" />}
      </header>
      {awards.length > 0 && (
        <ul className="achievement-celebration__awards">
          {awards.map((achievement, index) => {
            const primary = ceremony && index === 0
            const tier = primary ? achievementTier(achievement) : undefined
            return (
            <li key={achievement.id} className={primary ? 'is-primary' : undefined}>
              <div className="achievement-celebration__award">
                {primary ? (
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
                    <button
                      type="button"
                      className="achievement-celebration__art-button"
                      aria-label={`查看${achievement.name}`}
                      aria-describedby={`${id}-condition-${index}`}
                      aria-haspopup="dialog"
                      title={`查看${achievement.name}`}
                      onClick={() => setSelectedId(achievement.id)}
                    >
                      <AchievementVisual achievement={achievement} mode="collection" className="achievement-celebration__art" />
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    className="achievement-celebration__art-button"
                    aria-label={`查看${achievement.name}`}
                    aria-describedby={`${id}-condition-${index}`}
                    aria-haspopup="dialog"
                    title={`查看${achievement.name}`}
                    onClick={() => setSelectedId(achievement.id)}
                  >
                    <AchievementVisual achievement={achievement} mode="collection" className="achievement-celebration__art" />
                  </button>
                )}
                <span className="achievement-celebration__award-copy">
                  <strong>{achievement.name}</strong>
                  {tier && tier.stageName !== achievement.name && (
                    <span className="achievement-celebration__stage"><Sparkles size={14} aria-hidden />{tier.stageName}</span>
                  )}
                  <span id={`${id}-condition-${index}`}>{achievement.desc || achievement.category_zh || '每一次练习，都是积累'}</span>
                </span>
              </div>
            </li>
            )
          })}
        </ul>
      )}
      {awards.length > 0 && (
        <button
          type="button"
          className="achievement-celebration__view"
          aria-haspopup="dialog"
          aria-label="查看成就"
          onClick={() => setSummaryOpen(true)}
        >
          <Eye size={16} aria-hidden />
          查看成就
          {awards.length > 1 && <span>{awards.length}</span>}
        </button>
      )}
      {summaryOpen && (
        <AchievementAwardSummary awards={awards} onClose={() => setSummaryOpen(false)} />
      )}
      {selected && (
        <AchievementDialog
          achievement={selected}
          purpose="earned"
          onClose={() => setSelectedId(null)}
        />
      )}
    </section>
  )
}

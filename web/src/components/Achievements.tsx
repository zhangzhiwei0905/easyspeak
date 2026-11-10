import { useEffect, useId, useRef, useState } from 'react'
import { ArrowRight, Check, ChevronDown, Eye, LockKeyhole, X } from 'lucide-react'
import type { Achievement } from '../types/api'
import Confetti from '../components/Confetti'
import { ACHIEVEMENT_BADGE_IMAGES as BADGE_IMAGES, achievementProgress, achievementTier, liveStreakTier, orderAchievements, validTarget, type AchievementVisualMode } from '../lib/achievementTiers'
import { TierBadge } from './AchievementTierVisuals'
import AchievementTierPaths from './AchievementTierPaths'
import './Achievements.css'

export interface AchievementsProps {
  achievements: Achievement[]
  streak: number | null
  todayActive: boolean | null
  onPractice: () => void
  visualMode?: AchievementVisualMode
  previewOnly?: boolean
}

const PREVIEW_SAMPLE: Achievement = {
  id: 'achievement-preview-week',
  name: '持续一周',
  icon: '',
  desc: '连续学习 7 天',
  category: 'streak',
  category_zh: '连续成长',
  unlocked: false,
  unlocked_at: null,
  target: 7,
  suffix: '天',
}

function numberText(value: number) {
  return value.toLocaleString('zh-CN', { maximumFractionDigits: 2 })
}

function isAccuracy(achievement: Achievement) {
  return achievement.id === 'quiz_accuracy' || achievement.category === 'quiz_accuracy'
}

function pendingNote(achievement: Achievement) {
  if (achievement.unlocked) return null
  if (isAccuracy(achievement)) {
    return '需累计答题至少 20 题，且正确率至少 80%；以实际解锁记录为准。'
  }
  return achievementProgress(achievement)?.percent === 100
    ? '进度已达目标，解锁状态待记录确认。'
    : null
}

export function AchievementBadge({
  category,
  locked = false,
  className = '',
}: {
  category: string
  locked?: boolean
  className?: string
}) {
  return (
    <span className={`achievement-badge${locked ? ' achievement-badge--locked' : ''}${className ? ` ${className}` : ''}`}>
      <img
        src={BADGE_IMAGES[category] ?? BADGE_IMAGES.learning}
        alt=""
        width={160}
        height={160}
        decoding="async"
      />
    </span>
  )
}

export function AchievementProgress({ achievement, collection = false, variant = 'value' }: { achievement: Achievement; collection?: boolean; variant?: 'value' | 'remaining' }) {
  const progress = achievementProgress(achievement)
  if (!progress) {
    return !achievement.unlocked
      ? <p className="achievement-progress-unavailable">进度暂不可用，以解锁记录为准</p>
      : null
  }
  const percent = achievement.unlocked ? 100 : progress.percent
  const suffix = achievement.suffix ?? ''
  const remaining = Math.max(0, progress.target - progress.value)
  const label = achievement.unlocked
    ? '已解锁'
    : variant === 'remaining'
      ? `还差 ${numberText(remaining)}${suffix}`
      : `${numberText(progress.value)}${suffix} / ${numberText(progress.target)}${suffix}`
  return (
    <div className={`achievement-progress${collection ? ' profile-achievement__bar' : ''}`}>
      <div
        className="achievement-progress__track"
        role="progressbar"
        aria-label={`${achievement.name} 进度`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-valuetext={achievement.unlocked
          ? '已解锁'
          : `${numberText(progress.value)}${suffix} / ${numberText(progress.target)}${suffix}，尚未解锁`}
      >
        <span className="achievement-progress__fill" style={{ width: `${percent}%` }} />
      </div>
      <span className="achievement-progress__number">{label}</span>
    </div>
  )
}

export function AchievementVisual({
  achievement,
  mode,
  locked = false,
  className = '',
}: {
  achievement: Achievement
  mode: AchievementVisualMode
  locked?: boolean
  className?: string
}) {
  const tier = achievementTier(achievement)
  return mode === 'classic' || !tier
    ? <AchievementBadge category={isAccuracy(achievement) ? 'quiz_accuracy' : achievement.category} locked={locked} className={className} />
    : <TierBadge category={achievement.category} tier={tier} mode={mode} locked={locked} className={className} />
}

function AchievementItem({ achievement, mode, onView }: {
  achievement: Achievement
  mode: AchievementVisualMode
  onView: (achievement: Achievement) => void
}) {
  const note = pendingNote(achievement)
  const tier = achievementTier(achievement)
  return (
    <li className={`profile-achievement${achievement.unlocked ? ' is-unlocked' : ''}`}>
      <button
        className="achievement-item__view"
        type="button"
        aria-label={`查看${achievement.name}`}
        aria-haspopup="dialog"
        title={`查看${achievement.name}`}
        onClick={() => onView(achievement)}
      >
        <AchievementVisual achievement={achievement} mode={mode} locked={!achievement.unlocked} className="achievement-item__badge" />
      </button>
      <div className="achievement-item__copy">
        <div className="achievement-item__heading">
          <h4>{achievement.name}</h4>
          <span className={`achievement-item__state${achievement.unlocked ? ' achievement-item__state--unlocked' : ''}`}>
            {achievement.unlocked ? <Check size={13} aria-hidden /> : <LockKeyhole size={12} aria-hidden />}
            {achievement.unlocked ? '已解锁' : '待点亮'}
          </span>
        </div>
        <p className="achievement-item__condition">{achievement.desc || achievement.category_zh || '每一次练习，都是积累'}</p>
        {mode !== 'classic' && tier && tier.stageName !== achievement.name && (
          <span className="achievement-stage-label">{tier.stageName}</span>
        )}
        <AchievementProgress achievement={achievement} collection />
        {note && <p className="achievement-item__note">{note}</p>}
      </div>
    </li>
  )
}

function previewSentence(category: string) {
  switch (category) {
    case 'streak': return '忙碌的日子里，你一次次为英语留出了时间。这份坚持，值得被记住。'
    case 'word': return '那些曾经陌生的单词，正在成为你表达自己的底气。'
    case 'phrase': return '从认识一句话，到有一天自然说出口，你正在慢慢靠近。'
    case 'quiz':
    case 'quiz_accuracy': return '认真想过的每一道题，都在帮你把不确定变成更熟悉。'
    case 'comeback': return '隔了一段时间，你还是愿意回来。重新开始，也是一种向前。'
    case 'ultimate': return '每一份坚持，都汇成了你的光。'
    default: return '你给英语留出的一点时间，终于有了可以看见的形状。'
  }
}

export interface AchievementDialogProps {
  achievement: Achievement
  purpose: 'preview' | 'detail' | 'earned'
  samples?: readonly Achievement[]
  nextAchievement?: Achievement
  onSelect?: (achievement: Achievement) => void
  onClose: () => void
  mode?: AchievementVisualMode
}

function lockedSentence(achievement: Achievement) {
  const condition = achievement.desc || achievement.category_zh || '按自己的节奏继续练习'
  const note = pendingNote(achievement)
  if (note) return `点亮条件：${condition}。${note}`
  const progress = achievementProgress(achievement)
  if (!progress) return `点亮条件：${condition}。当前进度暂不可用，等记录同步后再看看。`
  const suffix = achievement.suffix ?? ''
  return `点亮条件：${condition}。当前已积累 ${numberText(progress.value)}${suffix}，距离目标还差 ${numberText(progress.target - progress.value)}${suffix}。慢慢来，每一点积累都算数。`
}

function earnedDate(value: string | null) {
  if (!value) return null
  const date = new Date(value)
  return Number.isFinite(date.getTime()) ? date : null
}

export function AchievementDialog({
  achievement,
  purpose,
  samples = [],
  nextAchievement,
  onSelect,
  onClose,
  mode = 'collection',
}: AchievementDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const id = useId()
  const tier = achievementTier(achievement)
  const collected = purpose === 'earned' || achievement.unlocked
  const date = purpose !== 'preview' && collected ? earnedDate(achievement.unlocked_at) : null
  const closeLabel = purpose === 'detail' ? '关闭成就详情' : '关闭解锁反馈'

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
      className="achievement-unlock"
      data-purpose={purpose}
      aria-labelledby={`${id}-${purpose === 'detail' ? 'header' : 'title'} ${id}-name`}
      aria-describedby={`${purpose === 'preview' ? `${id}-preview ` : ''}${id}-message`}
      onClose={(event) => {
        // StrictMode can deliver a cleanup close event after the dialog has reopened.
        if (!event.currentTarget.open) onClose()
      }}
    >
      {purpose !== 'detail' && <Confetti />}
      <div className="achievement-unlock__top">
        {purpose === 'preview'
          ? <p id={`${id}-preview`} className="achievement-unlock__preview"><Eye size={15} aria-hidden />本次为预览，不计入真实记录</p>
          : <p id={`${id}-header`} className="achievement-unlock__preview">{purpose === 'earned' ? '已加入你的收藏' : '成就收藏'}</p>}
        <button className="achievement-icon-button" type="button" aria-label={closeLabel} title={closeLabel} onClick={() => dialogRef.current?.close()}>
          <X size={20} aria-hidden />
        </button>
      </div>
      <div className="achievement-unlock__content">
        <p className="achievement-unlock__eyebrow" id={`${id}-title`}>{purpose === 'detail' ? collected ? '已收藏' : '待点亮' : '成就解锁'}</p>
        <AchievementVisual achievement={achievement} mode={mode} locked={purpose === 'detail' && !collected} className="achievement-unlock__badge" />
        <h2 id={`${id}-name`}>{achievement.name}</h2>
        {mode !== 'classic' && tier && tier.stageName !== achievement.name && (
          <p className="achievement-stage-label">{tier.stageName}</p>
        )}
        <p className="achievement-unlock__condition">{achievement.desc || achievement.category_zh || '每一次练习，都是积累'}</p>
        {date && (
          <p className="achievement-unlock__date">
            获得日期 <time dateTime={date.toISOString()}>{date.toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: 'long', day: 'numeric' })}</time>
          </p>
        )}
        <p id={`${id}-message`} className="achievement-unlock__message">{purpose === 'detail' && !collected
          ? lockedSentence(achievement)
          : previewSentence(achievement.category)}</p>
        {purpose === 'detail' && !collected && <AchievementProgress achievement={achievement} />}
        {nextAchievement && (
          <div className="achievement-unlock__next">
            <span>下一小步</span>
            <p>下一枚「{nextAchievement.name}」：{nextAchievement.desc || '继续按自己的节奏练习。'}</p>
          </div>
        )}
        <button className="achievement-button achievement-unlock__remember" type="button" onClick={() => dialogRef.current?.close()}>
          <Check size={17} aria-hidden />{purpose === 'preview' ? '记住这份进步' : collected ? '收好这枚足迹' : '继续慢慢积累'}
        </button>
        {samples.length > 1 && onSelect && (
          <label className="achievement-unlock__sample">
            <span>{purpose === 'preview' ? '预览成就' : purpose === 'earned' ? '本次新收藏' : '查看收藏'}</span>
            <select value={achievement.id} onChange={(event) => {
              const selected = samples.find((sample) => sample.id === event.target.value)
              if (selected) onSelect(selected)
            }}>
              {samples.map((sample) => <option key={sample.id} value={sample.id}>{sample.name}</option>)}
            </select>
          </label>
        )}
      </div>
    </dialog>
  )
}

export default function Achievements({ achievements, streak, todayActive, onPractice, visualMode = 'collection', previewOnly = false }: AchievementsProps) {
  const [expanded, setExpanded] = useState(false)
  const [dialog, setDialog] = useState<{ achievement: Achievement; purpose: 'preview' | 'detail' } | null>(null)
  const id = useId()
  const currentStreak = typeof streak === 'number' && Number.isFinite(streak) && streak >= 0 ? streak : null
  const liveTier = liveStreakTier(currentStreak)
  const unlockedCount = achievements.filter((achievement) => achievement.unlocked).length
  const sorted = orderAchievements(achievements)
  const nextAchievement = sorted.find((achievement) => !achievement.unlocked
    && achievement.category !== 'comeback'
    && achievementProgress(achievement) !== null)
  const streakAchievements = achievements.filter((achievement) => achievement.category === 'streak')
  const pendingMilestones = streakAchievements
    .filter((achievement) => !achievement.unlocked && validTarget(achievement.target))
    .toSorted((a, b) => a.target! - b.target!)
  const nextMilestone = pendingMilestones.find((achievement) => currentStreak === null || achievement.target! > currentStreak)
    ?? pendingMilestones[0]
  const allUnlocked = achievements.length > 0 && unlockedCount === achievements.length
  const visible = expanded ? sorted : sorted.slice(0, 3)
  const samples = achievements.length ? achievements : [PREVIEW_SAMPLE]
  const remainingDays = nextMilestone && currentStreak !== null ? Math.max(0, nextMilestone.target! - currentStreak) : null
  const spotlightNote = nextAchievement ? pendingNote(nextAchievement) : null
  const selected = dialog?.achievement
  const selectedTarget = selected?.target
  const nextTarget = selected && !isAccuracy(selected) && validTarget(selectedTarget)
    ? achievements
      .filter((achievement) => achievement.category === selected.category
        && !achievement.unlocked
        && !isAccuracy(achievement)
        && validTarget(achievement.target)
        && achievement.target > selectedTarget)
      .toSorted((a, b) => a.target! - b.target!)[0]
    : undefined
  const todayCopy = todayActive === true
    ? '今天已留下学习记录'
    : todayActive === null
      ? '今日记录暂不可用，先按自己的节奏来'
      : currentStreak === 0
        ? '今天重新开始，先完成一次学习'
        : '今天再练一次，让足迹接着走'

  return (
    <section className="achievement-module" data-visual-mode={visualMode} aria-labelledby={`${id}-title`}>
      <header className="achievement-heading">
        <h2 id={`${id}-title`}>成就足迹</h2>
        <p className="achievement-count"><strong>{unlockedCount}<span> / {achievements.length}</span></strong><span>已解锁</span></p>
      </header>

      <div className="achievement-streak" data-level={liveTier?.level ?? 0}>
        <div className="achievement-streak__main">
          <div className="achievement-streak__copy">
            <p className="achievement-streak__label">连续学习</p>
            <p className="achievement-streak__value"><strong>{currentStreak === null ? '--' : numberText(currentStreak)}</strong><span>天</span></p>
            {visualMode !== 'classic' && (
              <p className="achievement-stage-label">
                {currentStreak === null ? '记录同步后点亮' : liveTier
                  ? liveTier.stageName
                  : currentStreak === 0 ? '今天，从一点开始' : '小小火苗，正在积累'}
              </p>
            )}
            <p className="achievement-streak__today">{todayActive === true && <Check size={14} aria-hidden />}{todayCopy}</p>
          </div>
          {visualMode === 'classic'
            ? <AchievementBadge category={currentStreak === 0 ? 'comeback' : 'streak'} className="achievement-streak__badge" />
            : <TierBadge category={currentStreak === 0 || currentStreak === null ? 'comeback' : 'streak'} tier={liveTier} mode={visualMode} className="achievement-streak__badge" />}
        </div>
        <div className="achievement-streak__milestone">
          <span className="achievement-streak__milestone-label">下一里程碑</span>
          {nextMilestone ? (
            <p>
              <strong>{nextMilestone.name}</strong>
              <span>{remainingDays === null
                ? `连续学习 ${numberText(nextMilestone.target!)} 天，当前记录暂不可用`
                : remainingDays > 0
                  ? `再坚持 ${numberText(remainingDays)} 天`
                  : '连续记录已达目标，成就解锁待确认'}</span>
            </p>
          ) : <p>{streakAchievements.length && streakAchievements.every((achievement) => achievement.unlocked)
            ? '连续成长的成就已集齐，照自己的节奏继续。'
            : '先留下今天的练习，里程碑以成就记录为准。'}</p>}
        </div>
      </div>

      {nextAchievement ? (
        <div className="achievement-spotlight">
          <div className="achievement-spotlight__heading">
            <div>
              <p className="achievement-eyebrow">离你最近的一枚</p>
              <h3>{nextAchievement.name}</h3>
              <p className="achievement-spotlight__condition">{nextAchievement.desc || nextAchievement.category_zh || '继续积累每一次练习'}</p>
            </div>
            <AchievementVisual achievement={nextAchievement} mode={visualMode} locked />
          </div>
          <AchievementProgress achievement={nextAchievement} />
          {spotlightNote && <p className="achievement-spotlight__note">{spotlightNote}</p>}
          <div className="achievement-spotlight__action">
            <p>{isAccuracy(nextAchievement)
              ? '认真练习，比急着拿到一枚徽章更重要。'
              : nextAchievement.category === 'streak'
                ? '只管今天这一次，不必一下想很远。'
                : nextAchievement.category === 'quiz'
                  ? '下一轮认真答过的题，也会留在积累里。'
                  : nextAchievement.category === 'word' || nextAchievement.category === 'phrase'
                    ? '慢慢熟悉，再在复习中巩固，不急着一次记住。'
                    : '把今天的一点时间，留给想学的内容。'}</p>
            <button className="achievement-button" type="button" onClick={onPractice}>
              {todayActive === true ? '继续练习' : '开始今日学习'}<ArrowRight size={17} aria-hidden />
            </button>
          </div>
        </div>
      ) : (
        <div className="achievement-empty">
          <AchievementBadge category={allUnlocked ? 'learning' : 'comeback'} />
          <div>
            <h3>{allUnlocked ? '这一页，已经被你点亮' : achievements.length ? '下一步，不必赶进度' : '第一枚足迹，从一次学习开始'}</h3>
            <p>{allUnlocked
              ? '每一枚背后，都是你真正花过的时间。下一次练习，留给自己。'
              : achievements.length
                ? '部分成就进度暂不可用。已解锁的足迹仍在下方，继续按自己的节奏练习。'
                : '这里还没有成就记录。今天学一点，给下一次回来留个起点。'}</p>
            <button className="achievement-text-button" type="button" onClick={onPractice}>去练习<ArrowRight size={16} aria-hidden /></button>
          </div>
        </div>
      )}

      {visualMode !== 'classic' && <AchievementTierPaths achievements={achievements} mode={visualMode} onPreview={(achievement) => setDialog({ achievement, purpose: 'detail' })} />}

      <div className="achievement-collection">
        <header className="achievement-collection__heading">
          <h3>你的收藏</h3>
          {previewOnly && (
            <button className="achievement-text-button achievement-preview-button" type="button" onClick={() => {
              setDialog({ achievement: nextMilestone ?? nextAchievement ?? achievements.find((achievement) => achievement.unlocked) ?? samples[0], purpose: 'preview' })
            }}><Eye size={16} aria-hidden />预览解锁反馈</button>
          )}
        </header>
        {visible.length ? (
          <ul className="achievement-collection__list" id={`${id}-collection`}>
            {visible.map((achievement) => <AchievementItem key={achievement.id} achievement={achievement} mode={visualMode} onView={(item) => setDialog({ achievement: item, purpose: 'detail' })} />)}
          </ul>
        ) : <p className="achievement-collection__empty">还没有收藏。属于你的第一枚，慢慢来。</p>}
        {achievements.length > 3 && (
          <button className="achievement-text-button achievement-collection__toggle" type="button" aria-expanded={expanded} aria-controls={`${id}-collection`} onClick={() => setExpanded((value) => !value)}>
            {expanded ? '收起' : '全部成就'}<ChevronDown size={16} className={expanded ? 'achievement-chevron--up' : ''} aria-hidden />
          </button>
        )}
      </div>

      {dialog && (
        <AchievementDialog
          achievement={dialog.achievement}
          purpose={dialog.purpose}
          samples={dialog.purpose === 'preview' ? samples : undefined}
          nextAchievement={nextTarget}
          onSelect={(achievement) => setDialog({ achievement, purpose: dialog.purpose })}
          onClose={() => setDialog(null)}
          mode={visualMode}
        />
      )}
    </section>
  )
}

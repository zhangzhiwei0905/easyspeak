import { useId, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { api } from '../lib/api'
import { safeBack } from '../lib/navigation'
import { useApi } from '../hooks/useApi'
import type { Achievement } from '../types/api'
import Navbar from '../components/Navbar'
import { EmptyState, ErrorState, LoadingDots } from '../components/States'
import { AchievementDialog, AchievementProgress, AchievementVisual } from '../components/Achievements'
import { achievementTier, tierFamilies } from '../lib/achievementTiers'
import './AchievementWall.css'

function numberText(value: number) {
  return value.toLocaleString('zh-CN', { maximumFractionDigits: 2 })
}

function WallTile({ achievement, onView }: { achievement: Achievement; onView: () => void }) {
  const tier = achievementTier(achievement)
  const locked = !achievement.unlocked
  return (
    <li className={`wall-tile${locked ? ' is-locked' : ' is-unlocked'}`}>
      <button
        className="wall-tile__view"
        type="button"
        aria-label={`查看${achievement.name}`}
        aria-haspopup="dialog"
        title={`查看${achievement.name}`}
        onClick={onView}
      >
        <AchievementVisual achievement={achievement} mode="collection" locked={locked} className="wall-tile__badge" />
      </button>
      <h3 className="wall-tile__name">{achievement.name}</h3>
      {tier && tier.stageName !== achievement.name && (
        <p className="wall-tile__stage">{tier.stageName}</p>
      )}
      <AchievementProgress achievement={achievement} variant="remaining" />
    </li>
  )
}

export default function AchievementWall() {
  const navigate = useNavigate()
  const location = useLocation()
  const id = useId()
  const achievements = useApi<{ achievements: Achievement[] }>(() => api.get('/user/achievements'), [])
  const [selected, setSelected] = useState<Achievement | null>(null)
  const list = achievements.data?.achievements ?? []
  const unlockedCount = list.filter((item) => item.unlocked).length
  const percent = list.length ? Math.round((unlockedCount / list.length) * 100) : 0
  const groups = tierFamilies(list)
  const groupedIds = new Set(groups.flatMap((group) => group.items.map((item) => item.id)))
  const ultimate = list.filter((item) => item.category === 'ultimate')
  const others = list.filter((item) => !groupedIds.has(item.id) && item.category !== 'ultimate')

  const selectedTarget = selected && typeof selected.target === 'number' ? selected.target : null
  const nextTarget = selected && !selected.unlocked && selectedTarget !== null
    ? list
      .filter((item) => item.category === selected.category
        && !item.unlocked
        && item.id !== 'quiz_accuracy' && selected.id !== 'quiz_accuracy'
        && typeof item.target === 'number'
        && item.target > selectedTarget)
      .toSorted((a, b) => (a.target ?? 0) - (b.target ?? 0))[0]
    : undefined

  const sections = [
    ...groups.map((group) => ({ key: group.category, name: group.name, items: group.items })),
    ...(others.length ? [{ key: 'more', name: '更多足迹', items: others }] : []),
    ...(ultimate.length ? [{ key: 'ultimate', name: '终极成就', items: ultimate }] : []),
  ]

  return (
    <div className="page achievement-wall-page">
      <Navbar title="成就墙" onBack={() => safeBack(navigate, location, '/profile')} />

      {achievements.loading ? <LoadingDots /> : achievements.error ? (
        <ErrorState message={achievements.error} onRetry={achievements.refresh} />
      ) : list.length === 0 ? (
        <EmptyState title="还没有成就记录" />
      ) : (
        <>
          <header className="wall-summary">
            <p className="wall-summary__count"><strong>{numberText(unlockedCount)}</strong><span> / {numberText(list.length)} 已点亮</span></p>
            <div
              className="wall-summary__bar"
              role="progressbar"
              aria-label="成就点亮进度"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={percent}
              aria-valuetext={`已点亮 ${unlockedCount} 枚，共 ${list.length} 枚`}
            >
              <span style={{ width: `${percent}%` }} />
            </div>
            <p className="wall-summary__note">{unlockedCount === list.length
              ? '整面墙都被点亮了，每一枚都是真实花过的时间。'
              : '灰色的徽章还在等它的一次练习。点击徽章可看点亮条件与剩余进度。'}</p>
          </header>

          {sections.map((section) => (
            <section key={section.key} className="wall-group" aria-labelledby={`${id}-${section.key}`}>
              <header className="wall-group__head">
                <h2 id={`${id}-${section.key}`}>{section.name}</h2>
                <span className="wall-group__count">
                  {numberText(section.items.filter((item) => item.unlocked).length)} / {numberText(section.items.length)}
                </span>
              </header>
              <ul className="wall-grid">
                {section.items.map((achievement) => (
                  <WallTile key={achievement.id} achievement={achievement} onView={() => setSelected(achievement)} />
                ))}
              </ul>
            </section>
          ))}
        </>
      )}

      {selected && (
        <AchievementDialog
          achievement={selected}
          purpose="detail"
          nextAchievement={nextTarget}
          onClose={() => setSelected(null)}
        />
      )}
    </div>
  )
}

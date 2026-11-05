import { StrictMode, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ArrowRight, ArrowUpRight, Check, RotateCcw } from 'lucide-react'
import Achievements from '../components/Achievements'
import { scenarios, scenarioAchievements, type ScenarioKey } from './achievementScenarios'
import { ACHIEVEMENT_BADGE_IMAGES } from '../lib/achievementTiers'
import '../styles/tokens.css'
import '../styles/base.css'
import '../styles/components.css'
import '../styles/experience.css'
import '../styles/motion.css'
import './achievements.css'

const FAMILIES = [
  ['streak', '每日微光'],
  ['learning', '书页生长'],
  ['word', '拾起新词'],
  ['phrase', '言语生花'],
  ['quiz', '认真练习'],
  ['comeback', '欢迎归来'],
] as const

export default function AchievementDemo() {
  const [scenario, setScenario] = useState<ScenarioKey>('day6')
  const [rounds, setRounds] = useState(0)
  const completed = rounds > 0
  const current = scenarios[scenario]
  const todayActive = current.todayActive || completed
  const streak = current.streak + Number(completed && !current.todayActive)

  const chooseScenario = (key: ScenarioKey) => {
    setScenario(key)
    setRounds(0)
  }

  return (
    <div className="achievement-demo">
      <a className="skip-link" href="#achievement-demo-main">跳到主要内容</a>
      <header className="achievement-demo-header">
        <a href="/" className="achievement-demo-brand" aria-label="返回 EasySpeak">
          <img src="/icons/app-20261103-192.png" width="36" height="36" alt="" />
          <span>EasySpeak</span>
        </a>
        <span className="achievement-demo-label">成就体验 · 示例数据</span>
        <a className="achievement-demo-return" href="/">返回应用<ArrowUpRight size={16} aria-hidden /></a>
      </header>
      <main id="achievement-demo-main" className="achievement-demo-main">
        <div className="achievement-demo-heading">
          <div><h1>我的成就</h1><p>每一点进步，都值得被温柔记住。</p></div>
          <button className="icon-button" aria-label="重置当前体验" title="重置当前体验" onClick={() => setRounds(0)}>
            <RotateCcw size={19} aria-hidden />
          </button>
        </div>
        <section className="achievement-demo-families" aria-labelledby="demo-families-title">
          <h2 id="demo-families-title">成长系列</h2>
          <div>
            {FAMILIES.map(([category, name]) => (
              <figure key={category}>
                <img src={ACHIEVEMENT_BADGE_IMAGES[category]} width="88" height="88" alt={name} />
                <figcaption>{name}</figcaption>
              </figure>
            ))}
          </div>
        </section>
        <fieldset className="achievement-demo-stages">
          <legend>体验阶段</legend>
          <div>
            {(Object.entries(scenarios) as [ScenarioKey, typeof current][]).map(([key, entry]) => (
              <button key={key} aria-pressed={scenario === key} onClick={() => chooseScenario(key)}>
                {entry.label}
              </button>
            ))}
          </div>
        </fieldset>
        <section className={`achievement-demo-daily${todayActive ? ' is-complete' : ''}`} aria-labelledby="demo-daily-title">
          <span className="achievement-demo-daily-mark" aria-hidden>{todayActive ? <Check size={24} /> : '01'}</span>
          <div className="achievement-demo-daily-copy">
            <h2 id="demo-daily-title">{completed ? '今天的小胜利，收下了' : current.title}</h2>
            <p>{todayActive ? `累计 ${current.totalDays + Number(completed && !current.todayActive)} 天留下学习记录。今天已经很好，明天再见。` : current.message}</p>
          </div>
          <button className={`btn ${todayActive ? 'btn-outline' : 'btn-primary'}`} disabled={todayActive} onClick={() => setRounds((value) => value + 1)}>
            {todayActive ? <><Check size={17} aria-hidden />今日已完成</> : <>完成一次练习<ArrowRight size={17} aria-hidden /></>}
          </button>
        </section>
        {completed && (
          <p className="achievement-demo-confirmation" role="status">
            <Check size={16} aria-hidden />
            {rounds > 1
              ? `已完成第 ${rounds} 轮示例练习，连续天数不会重复增加`
              : scenario === 'day6' ? '一周的自己 · 已加入成就收藏' : scenario === 'comeback' ? '欢迎回来 · 已加入成就收藏' : '今天的进步，已记在这里'}
          </p>
        )}
        <Achievements
          achievements={scenarioAchievements(scenario, completed)}
          streak={streak}
          todayActive={todayActive}
          onPractice={() => setRounds((value) => value + 1)}
          visualMode="collection"
          previewOnly
        />
        <footer className="achievement-demo-footer">
          <strong>EasySpeak</strong>
          <span>演示记录仅保留在当前页面，不写入账号。</span>
        </footer>
      </main>
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<StrictMode><AchievementDemo /></StrictMode>)

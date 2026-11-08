import { useLayoutEffect, useState, type CSSProperties } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  CalendarCheck,
  Check,
  CircleCheck,
  Clock3,
  CloudOff,
  Columns2,
  Heart,
  LoaderCircle,
  Moon,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Star,
  Sun,
  Wifi,
} from 'lucide-react'
import AchievementCelebration from '../components/AchievementCelebration'
import { AchievementVisual } from '../components/Achievements'
import { ErrorState, LoadingDots } from '../components/States'
import type { Achievement } from '../types/api'
import '../styles/tokens.css'
import '../styles/fonts.css'
import '../styles/base.css'
import '../styles/components.css'
import '../styles/pages.css'
import '../styles/experience.css'
import './experience-optimization.css'

type Scene = 'celebration' | 'network'
type View = 'compare' | 'before' | 'after'
type NetworkState = 'loading' | 'error' | 'offline'
type CelebrationKind = 'first' | 'streak' | 'word'

type CelebrationScenario = {
  label: string
  achievement: Achievement
  stage: string
  streak: number
  message: string
}

const celebrationScenarios: Record<CelebrationKind, CelebrationScenario> = {
  first: {
    label: '首次学习',
    stage: '翻开第一页',
    streak: 1,
    message: '第一页已经翻开了，以后每天都来一点点。',
    achievement: {
      id: 'first_learn', name: '故事开始了', icon: '', desc: '完成第一次学习',
      category: 'learning', category_zh: '累计学习', unlocked: true,
      unlocked_at: '2026-11-08T08:00:00+08:00', progress: 1, target: 1, suffix: '次',
    },
  },
  streak: {
    label: '连续 3 天',
    stage: '小小火光',
    streak: 3,
    message: '三天的小选择，已经变成一点看得见的坚持。',
    achievement: {
      id: 'streak_3', name: '三天的小约定', icon: '', desc: '连续学习 3 天',
      category: 'streak', category_zh: '连续成长', unlocked: true,
      unlocked_at: '2026-11-08T08:00:00+08:00', progress: 3, target: 3, suffix: '天',
    },
  },
  word: {
    label: '掌握 10 词',
    stage: '拾起新词',
    streak: 6,
    message: '这 10 个单词，会慢慢变成你表达自己的底气。',
    achievement: {
      id: 'word_10', name: '认得你们了', icon: '', desc: '掌握 10 个单词',
      category: 'word', category_zh: '单词掌握', unlocked: true,
      unlocked_at: '2026-11-08T08:00:00+08:00', progress: 10, target: 10, suffix: '词',
    },
  },
}

function AppHeader({ title, onBack }: { title: string; onBack?: () => void }) {
  return (
    <header className="demo-app-header">
      <button className="demo-icon-button" aria-label="返回" title="返回" onClick={onBack}>
        <ArrowLeft size={19} />
      </button>
      <strong>{title}</strong>
      <span />
    </header>
  )
}

function CompletionHeading({ streak, animated = false }: { streak: number; animated?: boolean }) {
  return (
    <section className={`demo-checkin${animated ? ' is-animated' : ''}`}>
      <span className="demo-checkmark"><Check size={30} strokeWidth={2.5} /></span>
      <h1>今日打卡完成</h1>
      <p>咖啡馆与寒暄 · 8 个短语</p>
      <span className="demo-streak"><CalendarCheck size={15} />已连续学习 {streak} 天</span>
    </section>
  )
}

function BeforeCelebration({ scenario }: { scenario: CelebrationScenario }) {
  return (
    <div className="demo-app">
      <AppHeader title="学习完成" />
      <CompletionHeading streak={scenario.streak} />
      <AchievementCelebration feedback={{
        newly_unlocked: [scenario.achievement],
        daily_completed: true,
        active_streak_days: scenario.streak,
      }} />
      <div className="demo-complete-actions">
        <button className="btn btn-primary btn-block btn-lg">去复习</button>
        <button className="btn btn-outline btn-block">返回今日</button>
      </div>
    </div>
  )
}

const particles = [
  { className: 'star', x: '-26px', y: '-28px', r: '-24deg', icon: 'star' },
  { className: 'heart', x: '24px', y: '-34px', r: '18deg', icon: 'heart' },
  { className: 'dot-one', x: '-38px', y: '4px', r: '32deg', icon: 'dot' },
  { className: 'dot-two', x: '38px', y: '-2px', r: '-28deg', icon: 'dot' },
  { className: 'paper-one', x: '-34px', y: '26px', r: '-46deg', icon: 'paper' },
  { className: 'paper-two', x: '32px', y: '28px', r: '42deg', icon: 'paper' },
]

function CelebrationArt({ achievement }: { achievement: Achievement }) {
  return (
    <div className="demo-celebration-art">
      {particles.map((particle) => (
        <i
          key={particle.className}
          aria-hidden
          className={`demo-particle demo-particle--${particle.className}`}
          style={{ '--particle-x': particle.x, '--particle-y': particle.y, '--particle-r': particle.r } as CSSProperties}
        >
          {particle.icon === 'star' && <Star size={23} fill="currentColor" />}
          {particle.icon === 'heart' && <Heart size={21} fill="currentColor" />}
        </i>
      ))}
      <AchievementVisual achievement={achievement} mode="collection" className="demo-celebration-art__badge" />
    </div>
  )
}

function AfterCelebration({ scenario }: { scenario: CelebrationScenario }) {
  const [collected, setCollected] = useState(false)
  return (
    <div className="demo-app">
      <AppHeader title="学习完成" />
      <CompletionHeading streak={scenario.streak} animated />
      {collected ? (
        <section className="demo-collected" role="status">
          <AchievementVisual achievement={scenario.achievement} mode="collection" className="demo-collected__art" />
          <div><strong>已加入成就收藏</strong><span>{scenario.achievement.name} · {scenario.stage}</span></div>
          <CircleCheck size={23} />
        </section>
      ) : (
        <section className="demo-award-reveal" aria-label="新成就解锁">
          <div className="demo-award-reveal__eyebrow"><Sparkles size={16} />新成就解锁</div>
          <CelebrationArt achievement={scenario.achievement} />
          <div className="demo-award-reveal__copy" role="status" aria-live="polite">
            <h2>{scenario.achievement.name}</h2>
            <span>{scenario.stage} · {scenario.achievement.desc}</span>
            <p>{scenario.message}</p>
          </div>
          <button className="btn btn-primary btn-block btn-lg demo-collect-button" onClick={() => setCollected(true)}>
            <Check size={18} />收好这枚足迹
          </button>
        </section>
      )}
      <div className="demo-after-complete-actions">
        <button className="btn btn-outline">返回今日</button>
        <button className="btn btn-ghost">去复习<ArrowRight size={16} /></button>
      </div>
    </div>
  )
}

function LoadingCopy() {
  return (
    <div className="demo-network-copy">
      <span className="demo-status-icon"><LoaderCircle className="spin" size={26} /></span>
      <h1>正在准备本轮测验</h1>
      <p>已确定出题范围，正在准备题目与选项。</p>
      <div className="demo-wait-note"><Clock3 size={15} />已等待 8 秒</div>
    </div>
  )
}

function NetworkBefore({ state }: { state: NetworkState }) {
  const [retrying, setRetrying] = useState(false)
  const retry = () => {
    setRetrying(true)
    window.setTimeout(() => setRetrying(false), 900)
  }
  if ((state === 'loading' || retrying) && state !== 'offline') {
    return (
      <div className="demo-app demo-before-loading">
        <LoadingDots />
        <div className="hint">正在为你整理合适的练习题…</div>
      </div>
    )
  }
  return (
    <div className="demo-app">
      <AppHeader title="闪电测验" />
      {state === 'offline' && <div className="demo-old-offline"><CloudOff size={18} />当前离线，已缓存内容可供查看</div>}
      <ErrorState
        message={state === 'offline' ? '网络连接失败，请稍后重试' : '加载失败，请检查网络后重试'}
        onRetry={retry}
      />
    </div>
  )
}

function DemoQuestion({ onBack }: { onBack: () => void }) {
  const [selected, setSelected] = useState<string | null>(null)
  const [submitted, setSubmitted] = useState(false)
  return (
    <div className="demo-app">
      <AppHeader title="闪电测验" onBack={onBack} />
      <section className="demo-question">
        <span className="type-badge">短语运用</span>
        <h2>“抢尽风头”用哪个短语表达？</h2>
        <p>选择最符合语义的表达</p>
        <div className="demo-options">
          {['steal the show', 'break the fourth wall', 'slow burn'].map((option, index) => {
            const key = String.fromCharCode(65 + index)
            return (
              <button className={`demo-option${selected === key ? ' is-selected' : ''}${submitted && index === 0 ? ' is-correct' : ''}`}
                key={option} disabled={submitted} onClick={() => setSelected(key)}>
                <span>{key}</span>{option}{submitted && index === 0 && <Check size={18} />}
              </button>
            )
          })}
        </div>
        {submitted && <div className="demo-answer-feedback is-correct"><strong>{selected === 'A' ? '回答正确' : '正确答案：steal the show'}</strong><span>常用于评价演员或现场表现特别出彩。</span></div>}
        <button className="btn btn-primary btn-block btn-lg demo-question-action" disabled={!selected} onClick={() => submitted ? onBack() : setSubmitted(true)}>
          {submitted ? '完成演示' : '确认答案'}<ArrowRight size={17} />
        </button>
      </section>
    </div>
  )
}

function NetworkAfter({ state }: { state: NetworkState }) {
  const [phase, setPhase] = useState<'initial' | 'retrying' | 'ready' | 'cancelled' | 'started'>('initial')
  const retry = () => {
    setPhase('retrying')
    window.setTimeout(() => setPhase('ready'), 900)
  }
  if (phase === 'started') return <DemoQuestion onBack={() => setPhase('ready')} />
  const loading = (state === 'loading' && phase === 'initial') || phase === 'retrying'
  return (
    <div className="demo-app">
      <AppHeader title="闪电测验" />
      {state === 'offline' && phase === 'initial' && (
        <div className="demo-new-offline" role="status">
          <CloudOff size={20} />
          <div><strong>当前离线</strong><span>本机学习草稿仍保留，联网后再加载课程内容。</span></div>
        </div>
      )}
      {loading && (
        <>
          <LoadingCopy />
          <div className="demo-loading-steps">
            <span><Check size={15} />出题范围已确定</span>
            <span><LoaderCircle className="spin" size={15} />题目与选项准备中</span>
          </div>
          <LoadingDots />
          <button className="btn btn-outline btn-block" onClick={() => setPhase('cancelled')}>取消等待</button>
        </>
      )}
      {!loading && phase === 'initial' && state === 'error' && (
        <section className="demo-recovery">
          <span className="demo-status-icon is-error"><CloudOff size={25} /></span>
          <h1>题目暂时没有准备好</h1>
          <p>还没有开始答题，重试不会影响你的学习记录。</p>
          <button className="btn btn-primary btn-block" onClick={retry}><RefreshCw size={17} />重新准备</button>
          <button className="btn btn-ghost btn-block">返回练习中心</button>
        </section>
      )}
      {!loading && phase === 'initial' && state === 'offline' && (
        <section className="demo-recovery">
          <h1>联网后继续这一轮</h1>
          <p>不会自动重复提交答案，恢复后由你确认继续。</p>
          <button className="btn btn-primary btn-block" onClick={retry}><Wifi size={17} />模拟联网</button>
        </section>
      )}
      {phase === 'cancelled' && (
        <section className="demo-recovery">
          <h1>已取消准备</h1>
          <p>没有开始答题，也没有产生学习记录。</p>
          <button className="btn btn-primary btn-block" onClick={retry}><RotateCcw size={17} />重新准备</button>
        </section>
      )}
      {phase === 'ready' && (
        <section className="demo-recovery demo-ready">
          <span className="demo-status-icon is-ready"><CircleCheck size={27} /></span>
          <h1>{state === 'loading' ? '题目已准备好' : '网络已恢复'}</h1>
          <p>10 道混合题已就绪，可以开始这一轮。</p>
          <button className="btn btn-primary btn-block btn-lg" onClick={() => setPhase('started')}>开始测验<ArrowRight size={17} /></button>
        </section>
      )}
    </div>
  )
}

export default function Demo() {
  const [theme, setTheme] = useState<'light' | 'dark'>('light')
  const [scene, setScene] = useState<Scene>('celebration')
  const [view, setView] = useState<View>(() => window.matchMedia('(max-width: 899px)').matches ? 'after' : 'compare')
  const [networkState, setNetworkState] = useState<NetworkState>('loading')
  const [celebrationKind, setCelebrationKind] = useState<CelebrationKind>('first')
  const [animationRun, setAnimationRun] = useState(0)
  useLayoutEffect(() => { document.documentElement.dataset.theme = theme }, [theme])
  const scenario = celebrationScenarios[celebrationKind]
  return (
    <div className="optimization-demo">
      <header className="demo-toolbar">
        <div className="demo-brand">
          <img src="/icons/app-20261106-192.png" width="34" height="34" alt="" />
          <strong>EasySpeak</strong><span>体验优化对比</span>
        </div>
        <div className="demo-theme" role="group" aria-label="预览外观">
          <button aria-label="浅色" title="浅色" aria-pressed={theme === 'light'} onClick={() => setTheme('light')}><Sun size={18} /></button>
          <button aria-label="深色" title="深色" aria-pressed={theme === 'dark'} onClick={() => setTheme('dark')}><Moon size={18} /></button>
        </div>
      </header>
      <nav className="demo-scene-tabs" aria-label="优化场景">
        <button aria-current={scene === 'celebration' ? 'page' : undefined} onClick={() => setScene('celebration')}><Sparkles size={17} />打卡与成就</button>
        <button aria-current={scene === 'network' ? 'page' : undefined} onClick={() => setScene('network')}><Wifi size={17} />加载与弱网</button>
      </nav>
      <div className="demo-controlbar">
        <div className="demo-segmented" role="group" aria-label="对比方式">
          <button aria-pressed={view === 'compare'} onClick={() => setView('compare')}><Columns2 size={16} />同时对比</button>
          <button aria-pressed={view === 'before'} onClick={() => setView('before')}>优化前</button>
          <button aria-pressed={view === 'after'} onClick={() => setView('after')}>优化后</button>
        </div>
        {scene === 'celebration' ? (
          <div className="demo-celebration-controls">
            <div className="demo-segmented" role="group" aria-label="成就场景">
              {(Object.keys(celebrationScenarios) as CelebrationKind[]).map((key) => (
                <button key={key} aria-pressed={celebrationKind === key} onClick={() => { setCelebrationKind(key); setAnimationRun(0) }}>
                  {celebrationScenarios[key].label}
                </button>
              ))}
            </div>
            <button className="demo-replay" onClick={() => setAnimationRun((run) => run + 1)}><RotateCcw size={16} />重播动画</button>
          </div>
        ) : (
          <div className="demo-segmented" role="group" aria-label="网络状态">
            {([['loading', '加载中'], ['error', '加载失败'], ['offline', 'App 离线']] as const).map(([key, label]) => (
              <button key={key} aria-pressed={networkState === key} onClick={() => setNetworkState(key)}>{label}</button>
            ))}
          </div>
        )}
      </div>
      <main className="demo-stage" data-view={view}>
        <section className="comparison-pane comparison-pane--before">
          <div className="comparison-label">优化前</div>
          <div className="demo-device">
            {scene === 'celebration' ? <BeforeCelebration scenario={scenario} /> : <NetworkBefore key={networkState} state={networkState} />}
          </div>
        </section>
        <section className="comparison-pane comparison-pane--after">
          <div className="comparison-label is-after">优化后</div>
          <div className="demo-device">
            {scene === 'celebration'
              ? <AfterCelebration key={`${celebrationKind}-${animationRun}`} scenario={scenario} />
              : <NetworkAfter key={networkState} state={networkState} />}
          </div>
        </section>
      </main>
    </div>
  )
}

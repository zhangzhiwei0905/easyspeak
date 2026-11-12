import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import {
  ArrowRight, BookOpen, CalendarDays, ChevronLeft, ChevronRight,
  Clock3, Coffee, Flame, Home, Library, Mic, NotebookTabs, Play,
  Star, Target, User, WandSparkles, Zap,
} from 'lucide-react'
import Learning from './Learning'
import { IconButton, PreviewDialog, PrimaryButton, SecondaryButton, SpeakButton } from './controls'

type View = 'today' | 'learning' | 'practice'
type Dialog = 'topic' | 'history' | 'voice' | null
const expressions = [
  { english: 'For here or to go?', chinese: '堂食还是带走？', note: 'for here / to go' },
  { english: 'Could I get a refill?', chinese: '可以帮我续杯吗？', note: 'get a refill' },
]
const historicalExpressions = [
  { english: 'The ending caught me off guard.', chinese: '这个结局让我始料未及。' },
  { english: 'It lived up to the hype.', chinese: '它确实名副其实。' },
]
const navigation = [
  { id: 'today', label: '今日', desktop: '今日学习', icon: Home },
  { id: 'library', label: '内容库', desktop: '内容库', icon: Library },
  { id: 'practice', label: '练习', desktop: '练习中心', icon: WandSparkles },
  { id: 'vocab', label: '生词本', desktop: '生词本', icon: NotebookTabs },
  { id: 'profile', label: '我的', desktop: '我的', icon: User },
] as const

function Brand() {
  return <span className="playful-brand">
    <img src="/icons/app-20261106-192.png" alt="" width="38" height="38" />
    <strong>EasySpeak</strong>
  </span>
}

function Navigation({ view, onNavigate }: { view: View; onNavigate: (next: View) => void }) {
  return <>
    <aside className="playful-rail">
      <button className="playful-brand-button" aria-label="EasySpeak 今日学习" onClick={() => onNavigate('today')}><Brand /></button>
      <nav aria-label="桌面主导航">{navigation.map(({ id, desktop, icon: Icon }) =>
        <button key={id} className={`playful-rail__item${view === id ? ' is-active' : ''}`}
          disabled={id !== 'today' && id !== 'practice'}
          title={id !== 'today' && id !== 'practice' ? '本轮仅预览今日、学习和练习' : desktop}
          aria-current={view === id ? 'page' : undefined}
          onClick={() => { if (id === 'today' || id === 'practice') onNavigate(id) }}>
          <Icon size={21} aria-hidden />{desktop}
        </button>)}</nav>
      <div className="playful-rail__bottom">
        <span className="playful-demo-label">示例数据 · 不写入账号</span>
        <div className="playful-mini-goal"><span>本周答题</span><strong>30 / 50</strong>
          <div className="playful-week" aria-label="本周目标完成 60%">
            {Array.from({ length: 5 }, (_, i) => <i key={i} className={i < 3 ? 'is-done' : ''} />)}
          </div></div>
      </div>
    </aside>
    <nav className="playful-mobile-nav" aria-label="手机主导航">
      {navigation.map(({ id, label, icon: Icon }) => <button key={id}
        className={view === id ? 'is-active' : ''}
        disabled={id !== 'today' && id !== 'practice'}
        title={id !== 'today' && id !== 'practice' ? '不在本次预览范围' : label}
        aria-current={view === id ? 'page' : undefined}
        onClick={() => { if (id === 'today' || id === 'practice') onNavigate(id) }}>
        <Icon size={20} aria-hidden /><span>{label}</span></button>)}
    </nav>
  </>
}

function Today({ onLearn, onPractice, onTopic }: {
  onLearn: () => void; onPractice: () => void; onTopic: (historical: boolean) => void
}) {
  const [previous, setPrevious] = useState(false)
  return <main id="playful-main-content" tabIndex={-1} className="playful-content">
    <header className="playful-topline"><div><div className="playful-kicker">DAILY PRACTICE</div><h1>今日学习</h1></div>
      <span className="playful-date-label"><CalendarDays size={17} aria-hidden />每日一个小场景</span></header>
    <div className="playful-datebar">
      <IconButton label="前一天" disabled={previous} onClick={() => setPrevious(true)}><ChevronLeft size={19} aria-hidden /></IconButton>
      <time dateTime={previous ? '2026-11-04' : '2026-11-05'}>
        <span className="playful-dot playful-dot--mint" />{previous ? '11月4日 周三 · 历史内容' : '11月5日 周四 · 今天'}
      </time>
      <IconButton label="后一天" disabled={!previous} onClick={() => setPrevious(false)}><ChevronRight size={19} aria-hidden /></IconButton>
    </div>
    <section className="playful-theme-sheet" aria-label="每日主题">
      <div className="playful-theme-image">
        <img src={previous ? '/playful-demo/scene-movies.jpg' : '/images/scene-cafe.jpg'}
          alt={previous ? '朋友在咖啡馆讨论电影' : '咖啡馆点单柜台'} width="1376" height="768" />
      </div>
      <div className="playful-theme-copy">
        <span className="playful-badge playful-badge--amber"><Coffee size={15} aria-hidden />{previous ? '历史主题' : '今日主题'}</span>
        <h2>{previous ? '电影讨论' : '咖啡馆与寒暄'}<span>{previous ? 'Movies & TV Shows' : 'Coffee & Small Talk'}</span></h2>
        <p>{previous ? '用自然的英语聊剧情、演员和观影感受。' : '从一杯咖啡开始，把点单与寒暄说得更自然。'}</p>
        <div className="playful-facts"><span><Target size={16} aria-hidden />8 个短语</span>
          <span><BookOpen size={16} aria-hidden />16 个单词</span></div>
        {!previous && <><div className="playful-progress-label"><strong>今日进度</strong><span>12 / 24</span></div>
          <div className="playful-progress" role="progressbar" aria-label="今日进度" aria-valuenow={50} aria-valuemin={0} aria-valuemax={100}>
            <span style={{ width: '50%' }} /></div></>}
        <div className="playful-actions">
          {!previous && <PrimaryButton onClick={onLearn}><Play size={17} aria-hidden />继续上次学习</PrimaryButton>}
          <SecondaryButton onClick={() => onTopic(previous)}>查看主题 <ArrowRight size={16} aria-hidden /></SecondaryButton>
        </div>
      </div>
    </section>
    <section className="playful-review-strip">
      <span className="playful-review-strip__icon"><BookOpen size={22} aria-hidden /></span>
      <div><strong>今天复习一下</strong><span>有 12 项内容到了复习时间</span></div>
      <SecondaryButton onClick={onPractice}>开始复习 <ArrowRight size={17} aria-hidden /></SecondaryButton>
    </section>
    <section className="playful-section">
      <div className="playful-section__heading"><h2>今天会用到的表达</h2><span className="playful-muted">精选 2 条</span></div>
      <div className="playful-expression-grid">{expressions.map((item) =>
        <article className="playful-expression" key={item.english}>
          <div className="playful-expression__english"><span>{item.english}</span><SpeakButton text={item.english} /></div>
          <p>{item.chinese}</p><span>{item.note}</span>
        </article>)}</div>
    </section>
    <div className="playful-tomorrow"><span><CalendarDays size={19} aria-hidden /></span><strong>明日主题</strong>
      <span>城市漫步</span><ArrowRight size={19} aria-hidden /></div>
  </main>
}

function Module({ icon, color, title, description, tag, onClick }: {
  icon: ReactNode; color: string; title: string; description: string; tag: string; onClick: () => void
}) {
  return <button className="playful-module" onClick={onClick}>
    <span className={`playful-square playful-square--${color}`}>{icon}</span>
    <span className="playful-module__tag">{tag}</span><strong>{title}</strong><p>{description}</p>
    <span className="playful-module__meta">进入示例 <ArrowRight size={19} aria-hidden /></span>
  </button>
}

function Practice({ onLearn, onQuiz, onVoice }: { onLearn: () => void; onQuiz: () => void; onVoice: () => void }) {
  const [mode, setMode] = useState('review')
  return <main id="playful-main-content" tabIndex={-1} className="playful-content playful-practice">
    <header className="playful-practice-header">
      <div><span className="playful-kicker">DAILY PRACTICE</span><h1>练习中心</h1><p>让学过的表达，留得更久。</p></div>
      <div className="playful-segmented" aria-label="练习类型">
        <button className={mode === 'review' ? 'is-active' : ''} aria-pressed={mode === 'review'} onClick={() => setMode('review')}>
          <BookOpen size={16} aria-hidden />间隔复习</button>
        <button className={mode === 'quiz' ? 'is-active' : ''} aria-pressed={mode === 'quiz'} onClick={() => setMode('quiz')}>
          <Zap size={16} aria-hidden />测验练习</button>
      </div>
    </header>
    <div className="playful-stat-grid">
      <div><span>今日待复习</span><strong>12<small>项</small></strong><em><Clock3 size={15} aria-hidden />今日安排</em></div>
      <div><span>连续学习</span><strong>7<small>天</small></strong><em className="is-mint"><Flame size={15} aria-hidden />今天也继续</em></div>
      <div><span>累计答题</span><strong>128<small>题</small></strong><em className="is-violet">正确率 82%</em></div>
      <div><span>本周目标</span><strong>30<small>/ 50 题</small></strong><div className="playful-progress"><span style={{ width: '60%' }} /></div></div>
    </div>
    {mode === 'review' && <section className="playful-due-sheet">
      <div className="playful-due-heading"><span className="playful-square playful-square--amber"><BookOpen size={22} aria-hidden /></span>
        <div><h2>今天复习一下</h2><p>从到期的短语和单词开始。</p></div><span className="playful-badge playful-badge--mint">12 项待复习</span></div>
      <div className="playful-due-preview"><div>
        <article><b>1</b><strong>For here or to go?</strong><small>堂食还是带走？</small><SpeakButton text="For here or to go?" /></article>
        <article><b>2</b><strong>Catch someone off guard</strong><small>使人始料未及</small><SpeakButton text="Catch someone off guard" /></article>
      </div></div>
      <div className="playful-due-actions"><PrimaryButton onClick={onLearn}>开始复习 <ArrowRight size={18} aria-hidden /></PrimaryButton>
        <SecondaryButton onClick={onQuiz}>快速自测 <Zap size={17} aria-hidden /></SecondaryButton></div>
    </section>}
    <section className="playful-section">
      <div className="playful-section__heading"><h2>测验与口语</h2><span className="playful-muted">选一种练习</span></div>
      <div className="playful-module-grid">
        <Module icon={<Zap size={21} />} color="amber" title="闪电测验" description="10 道混合题 · 3 分钟限时" tag="混合题型" onClick={onQuiz} />
        <Module icon={<Coffee size={21} />} color="mint" title="主题测验" description="按分类挑选内容，定向检验。" tag="场景练习" onClick={onQuiz} />
        <Module icon={<Star size={21} />} color="pink" title="测验错题" description="回看不太熟悉的表达，再练一次。" tag="4 道错题" onClick={onQuiz} />
        <Module icon={<Mic size={21} />} color="violet" title="口语对话" description="和 AI 用英语聊几分钟。" tag="对话预览" onClick={onVoice} />
      </div>
    </section>
    <section className="playful-memory-sheet"><div><h2>记忆分布</h2><p>短语和单词的当前学习状态</p></div>
      <div className="playful-memory-bar"><span /><i /><b /></div>
      <div className="playful-memory-legend"><span><i className="is-mint" />已掌握 24</span><span><i className="is-amber" />巩固中 8</span>
        <span><i className="is-violet" />新内容 16</span></div>
    </section>
  </main>
}

export default function App() {
  const [view, setView] = useState<View>('today')
  const [quizFirst, setQuizFirst] = useState(false)
  const [dialog, setDialog] = useState<Dialog>(null)
  const navigate = (next: View, quiz = false) => {
    if ('speechSynthesis' in window) window.speechSynthesis.cancel()
    setQuizFirst(quiz)
    setView(next)
  }
  useEffect(() => {
    window.scrollTo(0, 0)
    document.getElementById('playful-main-content')?.focus({ preventScroll: true })
  }, [view])
  return <div className={`playful-app${view === 'learning' ? ' playful-app--focus' : ''}`}>
    <a className="playful-skip" href="#playful-main-content">跳到主要内容</a>
    {view !== 'learning' && <Navigation view={view} onNavigate={navigate} />}
    <div className="playful-main">
      <header className="playful-demo-header">
        <button className="playful-brand-button" aria-label="EasySpeak 今日学习" onClick={() => navigate('today')}><Brand /></button>
        <span>示例数据 · 不写入账号</span>
      </header>
      {view === 'today' && <Today onLearn={() => navigate('learning')} onPractice={() => navigate('practice')} onTopic={(historical) => setDialog(historical ? 'history' : 'topic')} />}
      {view === 'learning' && <Learning quizFirst={quizFirst} onExit={() => navigate('today')} onPractice={() => navigate('practice')} />}
      {view === 'practice' && <Practice onLearn={() => navigate('learning')} onQuiz={() => navigate('learning', true)} onVoice={() => setDialog('voice')} />}
    </div>
    {dialog && <PreviewDialog title={dialog === 'voice' ? '口语对话 · 静态预览' : '主题内容'} onClose={() => setDialog(null)}>
      {dialog !== 'voice' ? <><p>{dialog === 'history' ? '电影讨论 · Movies & TV Shows' : '咖啡馆与寒暄 · Coffee & Small Talk'}</p>
        {(dialog === 'history' ? historicalExpressions : expressions).map((item) => <article key={item.english}><strong>{item.english}</strong><p>{item.chinese}</p><SpeakButton text={item.english} /></article>)}
      </> : <><p>不会连接 AI，也不会请求麦克风权限。</p>
        <article><small>AI</small><p>What did you think of the movie?</p></article>
        <article><small>你</small><p>The ending caught me off guard.</p></article>
        <article><small>AI</small><p>I know! What surprised you the most?</p></article></>}
    </PreviewDialog>}
  </div>
}

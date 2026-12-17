import { useLayoutEffect, useRef, useState } from 'react'
import { ArrowRight, Mic, Moon, Plus, Radio, Star, Sun, Volume2 } from 'lucide-react'
import VocabularyExample from '../components/VocabularyExample'
import VocabularyCard from '../components/VocabularyCard'
import DailyReleaseNotice from '../components/DailyReleaseNotice'
import '../styles/tokens.css'
import '../styles/fonts.css'
import '../styles/base.css'
import '../styles/components.css'
import '../styles/pages.css'
import '../styles/experience.css'
import '../pages/Conversation.css'
import './learning-experience.css'

type View = 'today' | 'locked' | 'details' | 'conversation'
const views: { key: View; label: string }[] = [
  { key: 'today', label: '今日学习' }, { key: 'locked', label: '09:00 前' },
  { key: 'details', label: '词汇详情' }, { key: 'conversation', label: 'AI 对话' },
]
const firstMessages = [
  { role: 'agent', text: 'Hi! What would you like to order today?' },
  { role: 'user', text: 'Could I get an oat milk latte, please?' },
  { role: 'agent', text: 'Of course. Would you like that for here or to go?' },
  { role: 'user', text: 'To go, please. And could I get a refill later?' },
  { role: 'agent', text: 'Absolutely. You can say: “Could I get a refill, please?” That sounds natural and polite.' },
]

function PreviewAudio({ text }: { text: string }) {
  return <button className="speak-btn" aria-label={`播放 ${text} 发音`} title="播放例句"
    onClick={() => {
      if (!('speechSynthesis' in window)) return
      speechSynthesis.cancel()
      const utterance = new SpeechSynthesisUtterance(text)
      utterance.lang = 'en-US'
      speechSynthesis.speak(utterance)
    }}><Volume2 size={15} /></button>
}

function Examples({ word = false }: { word?: boolean }) {
  const en = word ? 'The barista remembers my order.' : 'Could I get a refill, please?'
  return <VocabularyExample en={en} cn={word ? '咖啡师记得我点的饮品。' : '可以帮我续杯吗？'}
    pronunciation={<PreviewAudio text={en} />} showLabel={false} />
}

function Details() {
  const [phraseExpanded, setPhraseExpanded] = useState(false)
  const [wordExpanded, setWordExpanded] = useState(false)
  return <div className="preview-details">
    <VocabularyCard kind="phrase"
      title={<div className="phrase-card__en">Could I get a refill?</div>}
      actions={<PreviewAudio text="Could I get a refill?" />}
      meaning="可以帮我续杯吗？"
      usage="用 Could I get... 礼貌地提出请求，适合点单、续杯等日常场景。"
      examples={<Examples />}
      expanded={phraseExpanded} onToggle={() => setPhraseExpanded(!phraseExpanded)}
      source={<span className="src-badge">场景编写</span>}
    />
    <VocabularyCard kind="word"
      title={<div className="word-row__en">barista</div>}
      actions={<PreviewAudio text="barista" />}
      metadata={<span className="word-row__phon">n. /bəˈriːstə/</span>}
      meaning="咖啡师"
      usage="源自意大利语，指专业制作咖啡的人。"
      examples={<Examples word />}
      expanded={wordExpanded} onToggle={() => setWordExpanded(!wordExpanded)}
    />
  </div>
}

function Chat() {
  const [messages, setMessages] = useState(firstMessages)
  const ref = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    if (ref.current) ref.current.scrollTop = ref.current.scrollHeight
  }, [messages])
  return <div className="conversation-page preview-conversation">
    <section className="conversation-card is-live" aria-label="模拟实时对话">
      <div className="conversation-card__orb"><Radio size={26} /></div>
      <span className="conversation-card__status">对话演示</span>
      <p className="conversation-card__hint">Coffee & Small Talk</p>
    </section>
    <section ref={ref} className="conversation-transcript" aria-label="对话记录" aria-live="polite">
      {messages.map((line, i) => <div key={i} className={`conversation-line conversation-line--${line.role}`}>
        <span className="conversation-line__role">{line.role === 'user' ? '你' : 'AI'}</span>
        <p>{line.text}</p>
      </div>)}
    </section>
    <div className="conversation-actions">
      <button className="btn btn-primary" onClick={() => setMessages(current => [...current,
        { role: 'user', text: 'What else can I say when ordering coffee?' },
        { role: 'agent', text: 'Try “Can I have that with oat milk?” or “Could you make it decaf?” Both are friendly ways to customize your order.' },
      ])}><Plus size={18} />模拟下一轮</button>
    </div>
  </div>
}

export default function Demo() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() =>
    new URLSearchParams(location.search).get('theme') === 'dark' ? 'dark' : 'light')
  const [view, setView] = useState<View>('today')
  useLayoutEffect(() => { document.documentElement.dataset.theme = theme }, [theme])
  return <div className="experience-preview">
    <header className="preview-toolbar">
      <div className="preview-brand">
        <img src="/icons/app-20261106-192.png" width="32" height="32" alt="" />
        <strong>EasySpeak</strong><span>体验预览</span>
      </div>
      <div className="preview-theme" role="group" aria-label="预览外观">
        <button aria-pressed={theme === 'light'} title="浅色" aria-label="浅色" onClick={() => setTheme('light')}><Sun size={18} /></button>
        <button aria-pressed={theme === 'dark'} title="深色" aria-label="深色" onClick={() => setTheme('dark')}><Moon size={18} /></button>
      </div>
    </header>
    <nav className="preview-tabs" aria-label="预览页面">
      {views.map(({ key, label }) => <button key={key} aria-current={view === key ? 'page' : undefined}
        onClick={() => setView(key)}>{label}</button>)}
    </nav>
    <main className={`preview-main${view === 'conversation' ? ' is-chat' : ''}`}>
      <div className="preview-heading"><span className="eyebrow">DAILY PRACTICE</span>
        <h1>{views.find(item => item.key === view)?.label}</h1></div>
      {view === 'locked' && (
        <DailyReleaseNotice
          releaseAt="2026-11-06T01:00:00Z"
          todayPreview={{
            theme_zh: '咖啡馆与寒暄',
            theme_en: 'Coffee & Small Talk',
            category_zh: '生活场景',
            difficulty: 'intermediate',
            cefr_level: 'B1-B2',
          }}
        />
      )}
      {view === 'today' && <>
        <section className="push-card">
          <img className="theme-cover" src="/images/scene-cafe.jpg" alt="咖啡馆点单场景" />
          <span className="push-card__eyebrow">生活场景</span>
          <h2 className="push-card__zh">咖啡馆与寒暄</h2>
          <p className="push-card__en">Coffee & Small Talk</p>
          <p className="push-card__intro">从一杯咖啡开始，把点单与寒暄说得更自然。</p>
          <div className="push-card__stats">5 个短语 · 20 个单词</div>
          <div className="push-card__btns">
            <button className="push-card__btn" onClick={() => setView('details')}>查看表达 <ArrowRight size={15} /></button>
            <button className="push-card__btn push-card__btn--ghost" onClick={() => setView('conversation')}><Mic size={15} />对话演示</button>
          </div>
        </section>
        <div className="preview-progress"><Star size={18} /><span>今天的节奏</span><b>12 / 25</b>
          <div className="track"><div className="fill" style={{ width: '48%' }} /></div></div>
        <Details />
      </>}
      {view === 'details' && <Details />}
      {view === 'conversation' && <Chat />}
    </main>
  </div>
}

import { useState } from 'react'
import { ArrowLeft, ArrowRight, Check, Coffee, Lightbulb, RotateCcw, Star, Target, Volume2, X } from 'lucide-react'
import { IconButton, PrimaryButton, SecondaryButton, SpeakButton } from './controls'

const options = ['我已经吃完了', '堂食还是带走？', '请给我一杯拿铁', '这家店几点关门？']
const stages = ['听与看', '理解', '运用', '回忆']

interface LearningProps {
  onExit: () => void
  onPractice: () => void
  quizFirst?: boolean
}

export default function Learning({ onExit, onPractice, quizFirst = false }: LearningProps) {
  const [phase, setPhase] = useState<'exposure' | 'quiz' | 'done'>(quizFirst ? 'quiz' : 'exposure')
  const [selected, setSelected] = useState<string | null>(null)
  const [submitted, setSubmitted] = useState(false)
  const [favorite, setFavorite] = useState(false)
  const [slow, setSlow] = useState(false)
  const correct = selected === options[1]
  const reset = () => { setPhase('exposure'); setSelected(null); setSubmitted(false) }
  return <main id="playful-main-content" tabIndex={-1} className="playful-content playful-focus">
    <header className="playful-focus-header">
      <IconButton label="返回今日" onClick={onExit}><ArrowLeft size={21} aria-hidden /></IconButton>
      <div>咖啡馆与寒暄 · 短语<small>日常表达</small></div>
      <button className="playful-speed" title="切换语速" aria-label="切换语速" aria-pressed={slow}
        onClick={() => setSlow(!slow)}><Volume2 size={17} aria-hidden />{slow ? '0.7x' : '1.0x'}</button>
    </header>
    <ol className="playful-stage-steps" aria-label="学习阶段">
      {stages.map((label, index) => <li key={label}
        className={index === (phase === 'exposure' ? 0 : 1) ? 'is-active' : ''}
        aria-current={phase !== 'done' && index === (phase === 'exposure' ? 0 : 1) ? 'step' : undefined}>
        <span>{index + 1}</span>{label}</li>)}
    </ol>
    <div className="playful-item-progress">
      <div role="progressbar" aria-label="本轮示例进度" aria-valuemin={0} aria-valuemax={2}
        aria-valuenow={phase === 'done' ? 2 : phase === 'quiz' ? 1 : 0}>
        <span style={{ width: phase === 'done' ? '100%' : phase === 'quiz' ? '50%' : '5%' }} />
      </div><strong>{phase === 'done' ? '完成' : phase === 'quiz' ? '2 / 2' : '1 / 2'}</strong>
    </div>
    {phase === 'exposure' && <>
      <section className="playful-learning-sheet">
        <div className="playful-sheet-heading">
          <span className="playful-badge playful-badge--amber"><Coffee size={15} aria-hidden />口语表达</span>
          <button className="playful-icon-button" aria-label={favorite ? '取消收藏表达' : '收藏表达'}
            title={favorite ? '取消收藏表达' : '收藏表达'} aria-pressed={favorite} onClick={() => setFavorite(!favorite)}>
            <Star size={21} fill={favorite ? 'currentColor' : 'none'} aria-hidden />
          </button>
        </div>
        <div className="playful-learning-copy"><h1>For here or to go?</h1><h2>堂食还是带走？</h2></div>
        <div className="playful-pronunciation">
          <SpeakButton text="For here or to go?" rate={slow ? 0.7 : 1} />
          <strong>EN</strong><span>/fɔːr hɪər ɔːr tə ɡoʊ/</span>
          <SecondaryButton onClick={() => setSlow(!slow)}>{slow ? '正常' : '慢速'}</SecondaryButton>
        </div>
      </section>
      <section className="playful-context-sheet">
        <div className="playful-context-heading"><strong><Coffee size={18} aria-hidden />咖啡馆柜台</strong><span>语境例句</span></div>
        <div className="playful-dialogue"><b>A</b><p>“What can I get for you?”<small>想喝点什么？</small></p></div>
        <div className="playful-dialogue"><b>B</b><p>“A latte, please.”<small>一杯拿铁，谢谢。</small></p></div>
        <div className="playful-dialogue is-highlight"><b>A</b><p>“For here or to go?”<small>堂食还是带走？</small>
          <SpeakButton text="For here or to go?" rate={slow ? 0.7 : 1} /></p></div>
        <div className="playful-tip"><Lightbulb size={19} aria-hidden /><span>可以回答 “For here, please.” 或 “To go, thanks.”</span></div>
      </section>
      <div className="playful-focus-actions">
        <SecondaryButton label="重新开始示例" onClick={reset}><RotateCcw size={18} aria-hidden /></SecondaryButton>
        <PrimaryButton onClick={() => setPhase('quiz')}>继续 · 进入「理解」练习 <ArrowRight size={18} aria-hidden /></PrimaryButton>
      </div>
    </>}
    {phase === 'quiz' && <>
      <section className="playful-quiz-sheet">
        <div className="playful-quiz-heading"><span className="playful-badge playful-badge--mint"><Target size={15} aria-hidden />理解练习</span><span>选择释义</span></div>
        <h1>“For here or to go?” 是什么意思？</h1>
        <div className="playful-options" role="group" aria-label="答案选项">
          {options.map((option, index) => <button key={option} disabled={submitted}
            aria-pressed={selected === option}
            className={`playful-option${selected === option ? ' is-selected' : ''}${submitted && option === options[1] ? ' is-correct' : ''}${submitted && selected === option && !correct ? ' is-wrong' : ''}`}
            onClick={() => setSelected(option)}>
            <span>{String.fromCharCode(65 + index)}</span>{option}
            {submitted && option === options[1] && <Check size={18} aria-hidden />}
            {submitted && selected === option && !correct && <X size={18} aria-hidden />}
          </button>)}
        </div>
        {submitted && <div role="status" className={`playful-feedback ${correct ? 'is-correct' : 'is-wrong'}`}>
          <span>{correct ? <Check size={19} aria-hidden /> : <X size={19} aria-hidden />}</span>
          <div><strong>{correct ? '答对了，表达很自然。' : '再看一眼语境。'}</strong>
            <p>{correct ? '这句话用于确认在店里用餐还是带走。' : '正确答案：堂食还是带走？'}</p></div>
        </div>}
      </section>
      <div className="playful-focus-actions">
        <SecondaryButton onClick={reset}><RotateCcw size={18} aria-hidden />再看一遍</SecondaryButton>
        {submitted
          ? <PrimaryButton onClick={() => setPhase('done')}>继续 <ArrowRight size={18} aria-hidden /></PrimaryButton>
          : <PrimaryButton disabled={!selected} onClick={() => setSubmitted(true)}>确认答案</PrimaryButton>}
      </div>
    </>}
    {phase === 'done' && <section className="playful-complete-sheet">
      <div className="playful-complete-mark"><Check size={34} aria-hidden /></div>
      <span className="playful-badge playful-badge--mint">本轮示例完成</span>
      <h1>{correct ? '又熟悉了一句表达。' : '下一次，再试一遍。'}</h1>
      <p>{correct ? '“For here or to go?”' : 'For here or to go? · 堂食还是带走？'}</p>
      <div className="playful-complete-stats"><span><strong>1</strong>道练习</span><span><strong>{correct ? '1' : '0'}</strong>答对</span></div>
      <PrimaryButton onClick={onPractice}>去练习中心 <ArrowRight size={18} aria-hidden /></PrimaryButton>
      <SecondaryButton onClick={reset}>再看一次表达</SecondaryButton>
    </section>}
  </main>
}

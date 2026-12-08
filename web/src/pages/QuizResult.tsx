import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Check, X } from 'lucide-react'
import type { QuizResult } from '../types/api'
import { quizTypeMeta } from '../lib/format'
import { backTo } from '../lib/navigation'
import Navbar from '../components/Navbar'
import { EmptyState } from '../components/States'
import CountUp from '../components/CountUp'
import Confetti from '../components/Confetti'
import AchievementCelebration from '../components/AchievementCelebration'
import { readAchievementFeedback } from '../lib/achievementFeedback'

export default function QuizResult() {
  const navigate = useNavigate()
  const location = useLocation()
  const state = location.state as { result?: QuizResult; mode?: string; category?: string; from?: string } | null
  const result = state?.result
  const [drawn, setDrawn] = useState(false)

  useEffect(() => {
    if (!result) return
    let raf2 = 0
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => setDrawn(true))
    })
    return () => {
      cancelAnimationFrame(raf1)
      cancelAnimationFrame(raf2)
    }
  }, [result])

  if (!result)
    return (
      <div className="page page-full focus-page">
        <Navbar title="测验结果" fallback="/practice/quiz" />
        <EmptyState title="没有结果数据" desc="请从测验中心重新开始" />
      </div>
    )

  const pct = Math.round(result.accuracy)
  const wrongs = result.details.filter((d) => !d.correct)
  const title =
    pct === 100 ? '完美通关！' : pct >= 80 ? '太棒了！' : pct >= 60 ? '不错哦！' : '继续加油'
  const r = 60
  const circ = 2 * Math.PI * r

  return (
    <div className="page page-full focus-page">
      <Navbar title="测验结果" fallback="/practice/quiz" />

      <div className="result-hero">
        {pct >= 60 && <Confetti />}
        <div className="result-hero__ring">
          <svg width="140" height="140" viewBox="0 0 140 140">
            <circle cx="70" cy="70" r={r} fill="none" stroke="var(--color-border)" strokeWidth="10" />
            <circle
              className="ring-draw"
              cx="70"
              cy="70"
              r={r}
              fill="none"
              stroke="var(--color-primary)"
              strokeWidth="10"
              strokeLinecap="round"
              strokeDasharray={circ}
              strokeDashoffset={circ * (1 - (drawn ? pct / 100 : 0))}
            />
          </svg>
          <div className="result-hero__val">
            <span className="result-hero__pct"><CountUp to={pct} suffix="%" /></span>
            <span className="result-hero__label">正确率</span>
          </div>
        </div>
        <div className="result-hero__title">{title}</div>
        <div className="muted" style={{ fontSize: 'var(--fs-caption)' }}>
          共 {result.total} 题 · 答对 {result.correct} 题
        </div>
      </div>

      <div className="card result-stats" style={{ padding: '16px 0' }}>
        <div className="result-stats__cell rise" style={{ animationDelay: '0.25s' }}>
          <div className="result-stats__val">{result.total}</div>
          <div className="result-stats__label">总题数</div>
        </div>
        <span className="result-stats__sep" />
        <div className="result-stats__cell rise" style={{ animationDelay: '0.33s' }}>
          <div className="result-stats__val" style={{ color: 'var(--color-success)' }}>
            {result.correct}
          </div>
          <div className="result-stats__label">答对</div>
        </div>
        <span className="result-stats__sep" />
        <div className="result-stats__cell rise" style={{ animationDelay: '0.41s' }}>
          <div className="result-stats__val" style={{ color: 'var(--color-error)' }}>
            {wrongs.length}
          </div>
          <div className="result-stats__label">答错</div>
        </div>
      </div>

      <AchievementCelebration feedback={readAchievementFeedback(result)} />

      {wrongs.length > 0 && (
        <>
          <div className="section-title">测验错题 · {wrongs.length}</div>
          {wrongs.map((w, i) => {
            const meta = quizTypeMeta(w.question_type)
            const answered = !!w.user_answer
            return (
              <div
                className="wrong-item rise"
                key={`${w.question_type}:${w.question_id}`}
                style={{ animationDelay: `${0.3 + i * 0.06}s` }}
              >
                <div className="wrong-item__head">
                  <span
                    className={`type-badge${meta.tone === 'listen' ? ' type-badge--listen' : ''}${meta.tone === 'reorder' ? ' type-badge--reorder' : ''}`}
                  >
                    {meta.label}
                  </span>
                  <X size={15} color="var(--color-error)" />
                </div>
                <div className="wrong-item__prompt">{w.prompt}</div>
                <div className="wrong-item__answers">
                  <div className="ans-chip ans-chip--bad">
                    <X size={13} />
                    <span className="ans-chip__label">你的答案</span>
                    <span className={`ans-chip__text${answered && !hasCJK(w.user_answer) ? ' serif' : ''}${answered ? ' is-miss' : ''}`}>
                      {w.user_answer || '未作答'}
                    </span>
                  </div>
                  <div className="ans-chip ans-chip--ok">
                    <Check size={13} />
                    <span className="ans-chip__label">正确答案</span>
                    <span className={`ans-chip__text${hasCJK(w.correct_answer) ? '' : ' serif'}`}>
                      {w.correct_answer}
                    </span>
                  </div>
                </div>
                {w.hint && <div className="wrong-item__hint hint">{w.hint}</div>}
              </div>
            )
          })}
        </>
      )}

      <button
        className="btn btn-primary btn-block btn-lg"
        onClick={() => {
          const mode = state?.mode || 'lightning'
          const category = state?.category
          navigate(
            `/quiz-play?mode=${mode}${category ? `&category=${category}` : ''}`,
            { state: state?.from ? { from: state.from } : undefined, replace: true },
          )
        }}
      >
        再来一轮
      </button>
      <button className="btn btn-outline btn-block" onClick={() => backTo(navigate, location, '/practice/quiz')}>
        返回测验中心
      </button>
      <button className="btn btn-ghost btn-block" onClick={() => backTo(navigate, location, '/')}>
        回首页
      </button>
    </div>
  )
}

/** 英文内容用衬线体展示（与学习卡片一致），中文不套衬线（安卓 CJK 衬线回退不稳） */
function hasCJK(text: string) {
  return /[\u3400-\u9fff]/.test(text || '')
}

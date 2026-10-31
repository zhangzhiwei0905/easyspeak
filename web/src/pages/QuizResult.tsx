import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Check, X } from 'lucide-react'
import type { QuizResult } from '../types/api'
import Navbar from '../components/Navbar'
import { EmptyState } from '../components/States'
import CountUp from '../components/CountUp'
import Confetti from '../components/Confetti'

export default function QuizResult() {
  const navigate = useNavigate()
  const location = useLocation()
  const result = (location.state as { result?: QuizResult } | null)?.result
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
        <Navbar title="测验结果" />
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
      <Navbar title="测验结果" />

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

      {wrongs.length > 0 && (
        <>
          <div className="section-title">错题回顾 · {wrongs.length}</div>
          {wrongs.map((w) => (
            <div className="wrong-item" key={w.question_id}>
              <div className="row" style={{ gap: 6, alignItems: 'flex-start' }}>
                <X size={15} color="var(--color-error)" style={{ marginTop: 2, flex: 'none' }} />
                <div className="grow">
                  <div style={{ fontSize: 14, fontWeight: 600, lineHeight: 1.45 }}>{w.prompt}</div>
                  <div className="muted serif" style={{ fontSize: 13, marginTop: 4 }}>
                    你的答案：{w.user_answer || '（未作答）'}
                  </div>
                  <div className="row" style={{ gap: 4, marginTop: 3 }}>
                    <Check size={13} color="var(--color-success)" />
                    <span className="serif" style={{ fontSize: 13, color: 'var(--color-success)' }}>
                      {w.correct_answer}
                    </span>
                  </div>
                  {w.hint && (
                    <div className="hint" style={{ fontSize: 13, marginTop: 6, lineHeight: 1.5 }}>
                      {w.hint}
                    </div>
                  )}
                </div>
              </div>
            </div>
          ))}
        </>
      )}

      <button
        className="btn btn-primary btn-block btn-lg"
        onClick={() => {
          const mode = (location.state as { mode?: string } | null)?.mode || 'lightning'
          const category = (location.state as { category?: string } | null)?.category
          navigate(
            `/quiz-play?mode=${mode}${category ? `&category=${category}` : ''}`,
            { replace: true },
          )
        }}
      >
        再来一轮
      </button>
      <button className="btn btn-outline btn-block" onClick={() => navigate('/quiz')}>
        返回测验中心
      </button>
      <button className="btn btn-ghost btn-block" onClick={() => navigate('/')}>
        回首页
      </button>
    </div>
  )
}

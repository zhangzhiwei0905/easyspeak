import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Shuffle, LayoutGrid, Repeat, TrendingUp, Check, Flame } from 'lucide-react'
import { api } from '../lib/api'
import { useApi } from '../hooks/useApi'
import type { QuizStats, QuizCategoryItem } from '../types/api'
import { LoadingDots, ErrorState } from '../components/States'
import PracticeTabs from '../components/PracticeTabs'
import PageHeader from '../components/PageHeader'
import { clearAllQuizDrafts, RANDOM_QUIZ_COUNTS, type RandomQuizCount } from '../lib/quizStorage'

export default function Quiz() {
  const navigate = useNavigate()
  const stats = useApi<QuizStats>(() => api.get<QuizStats>('/quiz/stats'), [])
  const [categories, setCategories] = useState<QuizCategoryItem[] | null>(null)
  const [categoriesLoading, setCategoriesLoading] = useState(false)
  const [categoriesError, setCategoriesError] = useState<string | null>(null)
  const [showPicker, setShowPicker] = useState(false)
  const [selected, setSelected] = useState<string[]>([])
  const [questionCount, setQuestionCount] = useState<RandomQuizCount>(10)

  useEffect(() => {
    clearAllQuizDrafts()
  }, [])

  const loadCategories = () => {
    if (categoriesLoading) return
    setCategoriesLoading(true)
    setCategoriesError(null)
    api
      .get<QuizCategoryItem[]>('/quiz/categories')
      .then((res) => setCategories(res))
      .catch((e: unknown) => setCategoriesError(e instanceof Error ? e.message : '加载失败'))
      .finally(() => setCategoriesLoading(false))
  }

  const openPicker = () => {
    setShowPicker(true)
    if (categories === null && !categoriesLoading) loadCategories()
  }

  const s = stats.data
  const accuracy = s ? Math.round(s.accuracy) : 0

  const startRandom = () => {
    clearAllQuizDrafts()
    navigate(
      {
        pathname: '/quiz-play',
        search: `?mode=random&count=${questionCount}`,
      },
      { state: { from: '/practice/quiz' } },
    )
  }

  return (
    <div className="page quiz-page">
      <PageHeader title="练习" subtitle="把今天学到的，变成自己的。" />
      <PracticeTabs />

      {stats.loading && <LoadingDots />}
      {stats.error && stats.error !== '__AUTH__' && (
        <ErrorState message={stats.error} onRetry={stats.refresh} />
      )}

      {s && (
        <div className="quiz-summary">
          <div className="quiz-sum">
            <div className="quiz-sum__cell">
              <div className="quiz-sum__metric">
                <Flame size={16} color="var(--color-success)" />
                <span className="quiz-sum__val" style={{ color: 'var(--color-success)' }}>
                  {s.streak_days}
                </span>
                <span className="quiz-sum__unit">天</span>
              </div>
              <div className="quiz-sum__label">连续天数</div>
            </div>
            <span className="quiz-sum__sep" />
            <div className="quiz-sum__cell">
              <div className="quiz-sum__metric">
                <Check size={15} color="var(--color-primary)" />
                <span className="quiz-sum__val">{s.total_answered}</span>
                <span className="quiz-sum__unit">题</span>
              </div>
              <div className="quiz-sum__label">累计答题</div>
            </div>
            <span className="quiz-sum__sep" />
            <div className="quiz-sum__goal">
              <div className="quiz-sum__metric">
                <span className="quiz-sum__label">本周已答</span>
                <span className="quiz-sum__val">
                  {s.weekly_answered}/{s.weekly_goal}
                </span>
              </div>
              <div className="track" role="progressbar" aria-label="本周答题目标" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.max(0, Math.min(100, s.weekly_percent))}>
                <div className="fill" style={{ width: `${Math.min(100, s.weekly_percent)}%` }} />
              </div>
            </div>
          </div>
        </div>
      )}

      <div className="quiz-card quiz-card--random anim-in">
        <button type="button" className="quiz-card__trigger" onClick={startRandom}>
          <span className="quiz-card__icon">
            <Shuffle size={19} />
          </span>
          <div className="grow">
            <div className="quiz-card__title-row">
              <span className="quiz-card__title">随机出题</span>
              <span className="tag">不限时</span>
            </div>
            <div className="quiz-card__desc">{questionCount} 道混合题 · 自由作答不限时</div>
            <div className="quiz-card__tags">
              <span>9 种题型随机</span>
              <span>听音选义</span>
              <span>短语排序</span>
            </div>
          </div>
          <span className="quiz-card__arrow">›</span>
        </button>
        <div className="quiz-count-bar" role="radiogroup" aria-label="选择题目数量">
          <span className="quiz-count-bar__label">题量</span>
          <div className="quiz-count-bar__options">
            {RANDOM_QUIZ_COUNTS.map((count) => (
              <button
                key={count}
                type="button"
                role="radio"
                aria-checked={questionCount === count}
                className={`quiz-count-btn${questionCount === count ? ' is-active' : ''}`}
                onClick={() => setQuestionCount(count)}
              >
                {count} 题
              </button>
            ))}
          </div>
        </div>
      </div>

      <button
        className="quiz-card anim-in"
        style={{ animationDelay: '0.06s' }}
        onClick={openPicker}
      >
        <span className="quiz-card__icon">
          <LayoutGrid size={19} />
        </span>
        <div className="grow">
          <div className="quiz-card__title-row">
            <span className="quiz-card__title">主题测验</span>
          </div>
          <div className="quiz-card__desc">按分类挑选内容，定向检验</div>
        </div>
        <span className="quiz-card__arrow">›</span>
      </button>

      <button
        className="quiz-card anim-in"
        style={{ animationDelay: '0.12s' }}
        disabled={stats.loading || !!stats.error || !s?.wrong_count}
        onClick={() => {
          clearAllQuizDrafts()
          navigate('/quiz-play?mode=wrong_review', { state: { from: '/practice/quiz' } })
        }}
      >
        <span className="quiz-card__icon">
          <Repeat size={19} />
        </span>
        <div className="grow">
          <div className="quiz-card__title-row">
            <span className="quiz-card__title">测验错题</span>
          </div>
          <div className="quiz-card__desc">
            {stats.loading ? '正在读取错项…' : stats.error ? '错项暂不可用，请重试'
              : s && s.wrong_count > 0 ? `共 ${s.wrong_count} 项错题等待挑战` : '暂无错题，继续保持'}
          </div>
          {s && (
            <div className="quiz-card__status">
              <span>当前状态</span>
              <b style={{ color: s.wrong_count > 0 ? 'var(--color-warning)' : 'var(--color-success)' }}>
                {s.wrong_count > 0 ? '待挑战' : '已清空'}
              </b>
            </div>
          )}
        </div>
        <span className="quiz-card__arrow">›</span>
      </button>

      {s && (
        <div className="quiz-card anim-in" style={{ animationDelay: '0.18s' }}>
          <span className="quiz-card__icon">
            <TrendingUp size={19} />
          </span>
          <div className="grow">
            <div className="quiz-card__title-row">
              <span className="quiz-card__title">测验统计</span>
            </div>
            <div className="quiz-card__desc">
              总答题 {s.total_answered} · 正确率 {accuracy}%
            </div>
          </div>
          <div className="ring">
            <svg width="52" height="52" viewBox="0 0 52 52">
              <circle cx="26" cy="26" r="22" fill="none" stroke="var(--color-border)" strokeWidth="4.5" />
              <circle
                cx="26" cy="26" r="22" fill="none" stroke="var(--color-primary)" strokeWidth="4.5"
                strokeLinecap="round"
                strokeDasharray={2 * Math.PI * 22}
                strokeDashoffset={2 * Math.PI * 22 * (1 - accuracy / 100)}
              />
            </svg>
            <span className="ring__val">
              {accuracy}%<small>正确率</small>
            </span>
          </div>
        </div>
      )}

      {showPicker && (
        <div className="sheet-mask" onClick={() => setShowPicker(false)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            <div className="cal__head">
              <div>
                <div className="cal__title">选择测验类别</div>
                <div className="hint" style={{ fontSize: 13 }}>
                  按内容库大分类定向抽题
                </div>
              </div>
              <button className="hint" onClick={() => setShowPicker(false)}>✕</button>
            </div>
            <div className="ach-grid" style={{ gridTemplateColumns: 'repeat(3, 1fr)', marginTop: 14 }}>
              {(categories ?? []).map((c) => {
                const on = selected.includes(c.key)
                return (
                  <button
                    key={c.key}
                    className={`chip${on ? ' is-on' : ''}`}
                    style={{ justifyContent: 'center', display: 'flex' }}
                    onClick={() =>
                      setSelected((prev) => (on ? prev.filter((k) => k !== c.key) : [...prev, c.key]))
                    }
                  >
                    {c.label}
                  </button>
                )
              })}
            </div>
            {categoriesLoading && <LoadingDots />}
            {categoriesError && <ErrorState message={categoriesError} onRetry={loadCategories} />}
            <div style={{ display: 'flex', gap: 10, marginTop: 18 }}>
              <button className="btn btn-outline grow" onClick={() => setShowPicker(false)}>
                取消
              </button>
              <button
                className="btn btn-primary grow"
                onClick={() => {
                  clearAllQuizDrafts()
                  navigate(
                    `/quiz-play?mode=theme${selected.length ? `&category=${selected.join(',')}` : ''}`,
                    { state: { from: '/practice/quiz' } },
                  )
                }}
              >
                开始测验{selected.length ? `（${selected.length}）` : ''}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

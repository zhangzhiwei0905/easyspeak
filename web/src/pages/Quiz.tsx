import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Zap, LayoutGrid, Repeat, TrendingUp, Check, Flame } from 'lucide-react'
import { api } from '../lib/api'
import { useApi } from '../hooks/useApi'
import type { QuizStats, QuizCategoryItem } from '../types/api'
import { LoadingDots, ErrorState } from '../components/States'
import PracticeTabs from '../components/PracticeTabs'
import PageHeader from '../components/PageHeader'

export default function Quiz() {
  const navigate = useNavigate()
  const stats = useApi<QuizStats>(() => api.get<QuizStats>('/quiz/stats'), [])
  const categories = useApi<QuizCategoryItem[]>(
    () => api.get<QuizCategoryItem[]>('/quiz/categories'),
    [],
  )
  const [showPicker, setShowPicker] = useState(false)
  const [selected, setSelected] = useState<string[]>([])

  const s = stats.data
  const accuracy = s ? Math.round(s.accuracy) : 0

  const startLightning = () => {
    navigate({
      pathname: '/quiz-play',
      search: '?mode=lightning',
    })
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
              <div className="quiz-sum__label">累计完成</div>
            </div>
            <span className="quiz-sum__sep" />
            <div className="quiz-sum__goal">
              <div className="quiz-sum__metric">
                <span className="quiz-sum__label">本周目标</span>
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

      <button className="quiz-card anim-in" onClick={startLightning}>
        <span className="quiz-card__icon">
          <Zap size={19} />
        </span>
        <div className="grow">
          <div className="quiz-card__title-row">
            <span className="quiz-card__title">闪电测验</span>
            <span className="tag">限时挑战</span>
          </div>
          <div className="quiz-card__desc">10 道混合题 · 3 分钟限时</div>
          <div className="quiz-card__tags">
            <span>9 种题型随机</span>
            <span>听音选义</span>
            <span>短语排序</span>
          </div>
        </div>
        <span className="quiz-card__arrow">›</span>
      </button>

      <button
        className="quiz-card anim-in"
        style={{ animationDelay: '0.06s' }}
        onClick={() => setShowPicker(true)}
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
        onClick={() => navigate('/quiz-play?mode=wrong_review')}
      >
        <span className="quiz-card__icon">
          <Repeat size={19} />
        </span>
        <div className="grow">
          <div className="quiz-card__title-row">
            <span className="quiz-card__title">错题回顾</span>
          </div>
          <div className="quiz-card__desc">
            {stats.loading ? '正在读取错项…' : stats.error ? '错项暂不可用，请重试' : s?.memory
              ? `共 ${s.wrong_count} 项 · 待巩固 ${s.memory.pending_error} · 旧记录待验证 ${s.memory.legacy_pending}`
              : s && s.wrong_count > 0 ? `共 ${s.wrong_count} 道错题等待挑战` : '暂无错题，继续保持'}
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

      {s?.memory && <p className="hint">同一词条只计一项，历史题型保留。纠错不等于到期检验。<button className="btn btn-ghost" onClick={() => navigate('/review')}>查看记忆计划</button></p>}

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
              {(categories.data ?? []).map((c) => {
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
            {categories.loading && <LoadingDots />}
            {categories.error && <ErrorState message={categories.error} onRetry={categories.refresh} />}
            <div style={{ display: 'flex', gap: 10, marginTop: 18 }}>
              <button className="btn btn-outline grow" onClick={() => setShowPicker(false)}>
                取消
              </button>
              <button
                className="btn btn-primary grow"
                onClick={() =>
                  navigate(`/quiz-play?mode=theme${selected.length ? `&category=${selected.join(',')}` : ''}`)
                }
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

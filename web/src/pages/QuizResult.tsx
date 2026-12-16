import { useEffect, useMemo, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Check, ChevronDown, ChevronUp, Sparkles, X } from 'lucide-react'
import type { Achievement, QuizQuestion, QuizResult } from '../types/api'
import { api } from '../lib/api'
import { durationText } from '../lib/format'
import { backTo } from '../lib/navigation'
import { readAchievementFeedback } from '../lib/achievementFeedback'
import { clearAllQuizDrafts } from '../lib/quizStorage'
import { computeQuizSummary, selectNextQuizAchievements } from '../lib/quizSummary'
import Navbar from '../components/Navbar'
import { EmptyState } from '../components/States'
import CountUp from '../components/CountUp'
import Confetti from '../components/Confetti'
import SpeakButton from '../components/SpeakButton'
import AchievementCelebration from '../components/AchievementCelebration'
import { AchievementProgress, AchievementVisual } from '../components/Achievements'

interface QuizResultLocationState {
  result?: QuizResult
  mode?: string
  category?: string
  count?: number
  from?: string
  durationSeconds?: number
  questions?: QuizQuestion[]
}

export default function QuizResult() {
  const location = useLocation()
  return <QuizResultView key={location.key} />
}

function QuizResultView() {
  const navigate = useNavigate()
  const location = useLocation()
  const state = location.state as QuizResultLocationState | null
  const result = state?.result
  const durationSeconds = state?.durationSeconds
  const sourceQuestions = state?.questions

  const [drawn, setDrawn] = useState(false)
  const [detailTab, setDetailTab] = useState<'wrong' | 'all'>(() =>
    result && result.details.some((d) => !d.correct) ? 'wrong' : 'all',
  )
  const [typeFilter, setTypeFilter] = useState<string>('all')
  const [expanded, setExpanded] = useState<Record<number, boolean>>({})
  const [nextAchievements, setNextAchievements] = useState<Achievement[]>([])

  const achievementFeedback = useMemo(() => readAchievementFeedback(result), [result])
  const unlockedCount = achievementFeedback?.newly_unlocked.length ?? 0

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

  useEffect(() => {
    if (!result || unlockedCount > 0) return
    let cancelled = false
    api.get<{ achievements?: Achievement[] }>('/user/achievements')
      .then((res) => {
        if (cancelled || !Array.isArray(res?.achievements)) return
        const unlockedIds = new Set((achievementFeedback?.newly_unlocked ?? []).map((a) => a.id))
        setNextAchievements(selectNextQuizAchievements(res.achievements, unlockedIds))
      })
      .catch(() => {
        if (!cancelled) setNextAchievements([])
      })
    return () => {
      cancelled = true
    }
  }, [result, unlockedCount, achievementFeedback])

  const summary = useMemo(
    () => (result ? computeQuizSummary(result.details, sourceQuestions) : null),
    [result, sourceQuestions],
  )

  if (!result || !summary) {
    return (
      <div className="page page-full focus-page quiz-result-page">
        <Navbar title="测验结果" fallback="/practice/quiz" />
        <EmptyState title="没有结果数据" desc="请从测验中心重新开始" />
      </div>
    )
  }

  const pct = Math.round(result.accuracy)
  const wrongs = summary.enriched.filter((d) => !d.correct)
  const wrongCount = result.details.length > 0 ? wrongs.length : Math.max(0, result.total - result.correct)
  const title =
    pct === 100 ? '完美通关！' : pct >= 80 ? '表现出色！' : pct >= 60 ? '稳步推进！' : '继续加油'
  const r = 60
  const circ = 2 * Math.PI * r

  const baseList = detailTab === 'wrong' ? wrongs : summary.enriched
  const availableTypes = [...new Map(baseList.map((d) => [d.question_type, d.typeLabel])).entries()]
  const activeFilter = typeFilter !== 'all' && availableTypes.some(([type]) => type === typeFilter)
    ? typeFilter
    : 'all'
  const visibleDetails = activeFilter === 'all'
    ? baseList
    : baseList.filter((d) => d.question_type === activeFilter)

  const handleReplay = () => {
    const mode = !state?.mode || state.mode === 'lightning' ? 'random' : state.mode
    const category = state?.category
    const count = state?.count
    clearAllQuizDrafts()
    navigate(
      `/quiz-play?mode=${mode}${count ? `&count=${count}` : ''}${category ? `&category=${category}` : ''}`,
      { state: state?.from ? { from: state.from } : undefined, replace: true },
    )
  }

  const handleRetryWrongs = () => {
    clearAllQuizDrafts()
    navigate('/quiz-play?mode=wrong_review', {
      state: { from: state?.from ?? '/practice/quiz' },
      replace: true,
    })
  }

  const splitCategories = [
    ...(summary.phraseStats.total > 0 ? [{ label: '短语掌握', stats: summary.phraseStats }] : []),
    ...(summary.wordStats.total > 0 ? [{ label: '单词掌握', stats: summary.wordStats }] : []),
  ]

  return (
    <div className="page page-full focus-page quiz-result-page">
      <Navbar title="测验结果" fallback="/practice/quiz" />

      <div className="quiz-result-layout">
        <aside className="quiz-result-sidebar">
          <section className="result-hero quiz-result-hero" aria-label="测验成绩总览">
            {pct >= 60 && <Confetti />}
            <div className="result-hero__ring">
              <svg width="140" height="140" viewBox="0 0 140 140" aria-hidden="true">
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
            <div className="muted quiz-result-hero__sub">
              共 {result.total} 题 · 答对 {result.correct} 题
            </div>

            <div className="quiz-kpi-grid" aria-label="关键指标">
              <div className="quiz-kpi-cell rise" style={{ animationDelay: '0.15s' }}>
                <span className="quiz-kpi-cell__label">答对</span>
                <strong className="quiz-kpi-cell__val is-primary">{result.correct}/{result.total}</strong>
              </div>
              <div className="quiz-kpi-cell rise" style={{ animationDelay: '0.21s' }}>
                <span className="quiz-kpi-cell__label">用时</span>
                <strong className="quiz-kpi-cell__val">
                  {typeof durationSeconds === 'number' && durationSeconds > 0 ? durationText(durationSeconds) : '-'}
                </strong>
              </div>
              <div className="quiz-kpi-cell rise" style={{ animationDelay: '0.27s' }}>
                <span className="quiz-kpi-cell__label">最高连对</span>
                <strong className="quiz-kpi-cell__val is-ok">x{summary.maxStreak}</strong>
              </div>
              <div className="quiz-kpi-cell rise" style={{ animationDelay: '0.33s' }}>
                <span className="quiz-kpi-cell__label">错题数</span>
                <strong className={`quiz-kpi-cell__val${wrongCount > 0 ? ' is-bad' : ' is-ok'}`}>{wrongCount}</strong>
              </div>
            </div>

            <div className="quiz-hero-actions">
              <button type="button" className="btn btn-primary btn-block btn-lg" onClick={handleReplay}>
                再来一轮
              </button>
              {wrongs.length > 0 && state?.mode !== 'wrong_review' && (
                <button type="button" className="btn btn-outline btn-block" onClick={handleRetryWrongs}>
                  错题再练 ({wrongs.length})
                </button>
              )}
              <button
                type="button"
                className="btn btn-outline btn-block"
                onClick={() => backTo(navigate, location, '/practice/quiz')}
              >
                返回测验中心
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-block"
                onClick={() => backTo(navigate, location, '/')}
              >
                回首页
              </button>
            </div>
          </section>
        </aside>

        <div className="quiz-result-main">
          <AchievementCelebration feedback={achievementFeedback} />

          {unlockedCount === 0 && nextAchievements.length > 0 && (
            <section className="card quiz-ach-progress-card" aria-label="成就进度推进">
              <div className="quiz-section-head">
                <h3 className="quiz-section-title">
                  <Sparkles size={16} aria-hidden />
                  离下一枚成就更近了
                </h3>
                <span className="quiz-tag quiz-tag--primary">累计进展已记录</span>
              </div>
              <div className="quiz-ach-prog-list">
                {nextAchievements.map((achievement) => (
                  <div key={achievement.id} className="quiz-ach-prog">
                    <AchievementVisual
                      achievement={achievement}
                      mode="collection"
                      locked
                      className="quiz-ach-prog__art"
                    />
                    <div className="quiz-ach-prog__body">
                      <div className="quiz-ach-prog__name">{achievement.name}</div>
                      <AchievementProgress achievement={achievement} collection variant="remaining" />
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {result.details.length > 0 && (
            <>
              <section className="card quiz-summary-card" aria-label="本次答题详细总结">
                <div className="quiz-section-head">
                  <h3 className="quiz-section-title">本次答题详细总结</h3>
                  <span className="quiz-tag quiz-tag--primary">覆盖 {summary.byType.length} 种题型</span>
                </div>

                {splitCategories.length > 0 && (
                  <div className={`quiz-split-grid${splitCategories.length === 1 ? ' is-single' : ''}`}>
                    {splitCategories.map(({ label, stats }) => {
                      const ratio = Math.round((stats.correct / stats.total) * 100)
                      return (
                        <div key={label} className="quiz-split-tile">
                          <div className="quiz-split-tile__row">
                            <span className="quiz-split-tile__label">{label}</span>
                            <strong className="quiz-split-tile__val">
                              {stats.correct}/{stats.total}（{ratio}%）
                            </strong>
                          </div>
                          <div className="quiz-bar-track">
                            <div
                              className={`quiz-bar-fill${ratio >= 80 ? ' is-ok' : ratio < 70 ? ' is-bad' : ''}`}
                              style={{ width: `${ratio}%` }}
                            />
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}

                <div className="quiz-type-list" aria-label="各题型表现">
                  {summary.byType.map((item) => (
                    <div key={item.type} className="quiz-type-row">
                      <div className="quiz-type-row__name">
                        <span>{item.label}</span>
                        {item.badge && (
                          <span className={`quiz-tag ${item.badge === '优势项' ? 'quiz-tag--mint' : 'quiz-tag--bad'}`}>
                            {item.badge}
                          </span>
                        )}
                      </div>
                      <div className="quiz-bar-track">
                        <div
                          className={`quiz-bar-fill${item.accuracy >= 80 ? ' is-ok' : item.accuracy < 70 ? ' is-bad' : ''}`}
                          style={{ width: `${item.accuracy}%` }}
                        />
                      </div>
                      <span className="quiz-type-row__stat">{item.correct}/{item.total}</span>
                    </div>
                  ))}
                </div>

                {summary.diagnosis && (
                  <div className="quiz-diagnosis">
                    <strong>练习诊断：</strong>
                    {summary.diagnosis}
                  </div>
                )}
              </section>

              <section className="card quiz-details-card" aria-label="答题明细">
                <div className="quiz-section-head">
                  <h3 className="quiz-section-title">答题明细</h3>
                  <div className="quiz-tabs" role="tablist" aria-label="答题明细筛选">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={detailTab === 'wrong'}
                      className={`quiz-tab${detailTab === 'wrong' ? ' is-active' : ''}`}
                      onClick={() => {
                        setDetailTab('wrong')
                        setTypeFilter('all')
                      }}
                    >
                      只看错题 ({wrongs.length})
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={detailTab === 'all'}
                      className={`quiz-tab${detailTab === 'all' ? ' is-active' : ''}`}
                      onClick={() => {
                        setDetailTab('all')
                        setTypeFilter('all')
                      }}
                    >
                      全部题目 ({summary.enriched.length})
                    </button>
                  </div>
                </div>

                {availableTypes.length > 1 && (
                  <div className="quiz-filter-pills" aria-label="按题型筛选">
                    <button
                      type="button"
                      className={`quiz-filter-pill${activeFilter === 'all' ? ' is-active' : ''}`}
                      onClick={() => setTypeFilter('all')}
                    >
                      全部题型
                    </button>
                    {availableTypes.map(([type, label]) => (
                      <button
                        key={type}
                        type="button"
                        className={`quiz-filter-pill${activeFilter === type ? ' is-active' : ''}`}
                        onClick={() => setTypeFilter(type)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                )}

                {detailTab === 'wrong' && wrongs.length === 0 ? (
                  <div className="quiz-zero-wrong">
                    <strong>本轮全部一次答对，没有错题！</strong>
                    <span>可切换到「全部题目」逐题回顾发音和核心释义。</span>
                  </div>
                ) : (
                  <div className="quiz-detail-list">
                    {visibleDetails.map((item) => {
                      const answered = !!item.user_answer
                      const isExpanded = !!expanded[item.num]
                      return (
                        <article
                          className={`wrong-item quiz-detail-item${item.correct ? ' is-correct' : ' is-wrong'}`}
                          key={`${item.num}:${item.question_type}:${item.question_id}`}
                        >
                          <div className="wrong-item__head">
                            <div className="quiz-detail-item__meta">
                              <span className="quiz-q-num">#{item.num}</span>
                              <span
                                className={`type-badge${item.typeTone === 'listen' ? ' type-badge--listen' : ''}${item.typeTone === 'reorder' ? ' type-badge--reorder' : ''}`}
                              >
                                {item.typeLabel}
                              </span>
                              <span className={`quiz-status-pill${item.correct ? ' is-ok' : ' is-bad'}`}>
                                {item.correct ? <Check size={12} aria-hidden /> : <X size={12} aria-hidden />}
                                {item.correct ? '正确' : '答错'}
                              </span>
                            </div>
                            {item.ttsText && <SpeakButton text={item.ttsText} size={15} />}
                          </div>

                          <div className="wrong-item__prompt">{item.prompt}</div>

                          <div className="wrong-item__answers">
                            {!item.correct ? (
                              <>
                                <div className="ans-chip ans-chip--bad">
                                  <X size={13} aria-hidden />
                                  <span className="ans-chip__label">你的答案</span>
                                  <span
                                    className={`ans-chip__text${answered && !hasCJK(item.user_answer) ? ' serif' : ''}${answered ? ' is-miss' : ''}`}
                                  >
                                    {item.user_answer || '未作答'}
                                  </span>
                                </div>
                                <div className="ans-chip ans-chip--ok">
                                  <Check size={13} aria-hidden />
                                  <span className="ans-chip__label">正确答案</span>
                                  <span className={`ans-chip__text${hasCJK(item.correct_answer) ? '' : ' serif'}`}>
                                    {item.correct_answer}
                                  </span>
                                </div>
                              </>
                            ) : (
                              <div className="ans-chip ans-chip--ok">
                                <Check size={13} aria-hidden />
                                <span className="ans-chip__label">你的答案</span>
                                <span className={`ans-chip__text${hasCJK(item.correct_answer) ? '' : ' serif'}`}>
                                  {item.user_answer || item.correct_answer}
                                </span>
                              </div>
                            )}
                          </div>

                          {(item.meaningText || item.explainLines.length > 0) && (
                            <div className="wrong-item__hint hint quiz-detail-item__explain">
                              {item.meaningText && (
                                <div>
                                  <strong>核心释义：</strong>
                                  {item.meaningText}
                                </div>
                              )}
                              {isExpanded && item.explainLines.map((line, lineIdx) => (
                                <div key={lineIdx} className={!hasCJK(line) ? 'serif' : undefined}>
                                  {lineIdx === 0 && <strong>辨析与例句：</strong>}
                                  {line}
                                </div>
                              ))}
                              {item.explainLines.length > 0 && (
                                <button
                                  type="button"
                                  className="quiz-explain-toggle"
                                  aria-expanded={isExpanded}
                                  onClick={() => setExpanded((prev) => ({ ...prev, [item.num]: !isExpanded }))}
                                >
                                  <span>{isExpanded ? '收起辨析' : '展开辨析与例句'}</span>
                                  {isExpanded ? <ChevronUp size={14} aria-hidden /> : <ChevronDown size={14} aria-hidden />}
                                </button>
                              )}
                            </div>
                          )}
                        </article>
                      )
                    })}
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

/** 英文内容用衬线体展示（与学习卡片一致），中文不套衬线（安卓 CJK 衬线回退不稳） */
function hasCJK(text: string) {
  return /[\u3400-\u9fff]/.test(text || '')
}

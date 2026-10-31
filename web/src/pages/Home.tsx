import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRight, CalendarDays, ChevronLeft, ChevronRight, CircleCheck } from 'lucide-react'
import { api } from '../lib/api'
import { useApi } from '../hooks/useApi'
import type { TodayResponse } from '../types/api'
import { formatDateCn, isToday, parseDate, toDateStr } from '../lib/format'
import { LoadingDots, ErrorState, EmptyState } from '../components/States'
import PhraseCard from '../components/PhraseCard'
import WordRow from '../components/WordRow'

import { readDraft, readLearningResult } from '../lib/learningPersistence'
import { themeImage } from '../lib/themeImage'

export default function Home() {
  const navigate = useNavigate()
  const [date, setDate] = useState(() => toDateStr(new Date()))
  const [today] = useState(() => toDateStr(new Date()))

  const { data, loading, error, refresh } = useApi<TodayResponse>(
    () =>
      isToday(date)
        ? api.get<TodayResponse>('/daily/today')
        : api.get<TodayResponse>(`/daily/date/${date}`),
    [date],
  )

  const shiftDate = (delta: number) => {
    const d = parseDate(date)
    d.setDate(d.getDate() + delta)
    const next = toDateStr(d)
    if (delta > 0 && next > toDateStr(new Date())) return
    setDate(next)
  }

  const { date: dateCn, weekday } = formatDateCn(date)
  const content = data?.content
  const isTodayView = isToday(date)
  const p = data?.progress
  const phraseLearnedAll = p && p.phrases_total > 0 && p.phrases_learned >= p.phrases_total
  const wordLearnedAll = p && p.words_total > 0 && p.words_learned >= p.words_total
  const phraseProgress = p?.phrases_total ? (p.phrases_learned / p.phrases_total) * 100 : 0
  const wordProgress = p?.words_total ? (p.words_learned / p.words_total) * 100 : 0
  const drafts = content ? (['phrase', 'word'] as const)
    .map((type) => ({ type, draft: readDraft(content.id, type), result: readLearningResult(content.id, type) }))
    .filter(({ draft, result }) => draft || (result && (!result.progressSaved || !result.reportSaved))) : []
  const recentDraft = drafts.sort((a, b) => (b.draft?.savedAt ?? Infinity) - (a.draft?.savedAt ?? Infinity))[0]
  const allLearned = !!p && (p.phrases_total === 0 || phraseLearnedAll) && (p.words_total === 0 || wordLearnedAll)
  const nextLearnType = recentDraft?.type ?? (!phraseLearnedAll && content?.phrases.length ? 'phrase' : 'word')
  const nextReview = !recentDraft && allLearned && (data?.review.due_count ?? 0) > 0
  const progressTotal = (p?.phrases_total ?? 0) + (p?.words_total ?? 0)
  const completed = (p?.phrases_learned ?? 0) + (p?.words_learned ?? 0)
  const hasPendingResult = recentDraft?.result && (!recentDraft.result.progressSaved || !recentDraft.result.reportSaved)
  const primaryLabel = hasPendingResult ? '保存学习结果' : recentDraft ? '继续上次学习' : nextReview ? '开始复习' : allLearned ? '再练一遍' : '开始学习'
  // 今日打卡完成：主区换成完成卡，不再展示数字进度
  const todayDone = isTodayView && progressTotal > 0 && completed >= progressTotal && !recentDraft && !hasPendingResult

  return (
    <div className="page home-page">
      <header className="home-topbar">
        <div>
          <div className="eyebrow">EasySpeak / DAILY PRACTICE</div>
          <h1>今日学习</h1>
        </div>
        <div className="datebar">
          <button className="datebar__nav" aria-label="前一天" onClick={() => shiftDate(-1)}>
            <ChevronLeft size={17} />
          </button>
          <span className="datebar__date" aria-label="当前日期">
            <CalendarDays size={15} />
            {dateCn} {weekday}
          </span>
          <button
            className="datebar__nav"
            aria-label="后一天"
            disabled={date >= today}
            onClick={() => shiftDate(1)}
          >
            <ChevronRight size={17} />
          </button>
        </div>
      </header>

      <div className="home-kicker">
        <span>{isTodayView ? '今日学习' : '历史内容'}</span>
        <span className="mono">{date}</span>
      </div>

      {loading && <LoadingDots />}

      {error && error !== '__AUTH__' && <ErrorState message={error} onRetry={refresh} />}

      {!loading && !error && !content && (
        <EmptyState
          title="暂无内容"
          desc={`${dateCn} ${weekday} 暂无推送内容，内容每天更新`}
        />
      )}

      {!loading && !error && content && (
        <div className="home-layout">
          <div className="home-main">
            <section className="push-card anim-in stagger-in" key={content.id}>
              <img className="theme-cover" src={themeImage(content.theme_zh, content.category)} alt={content.theme_zh.includes('咖啡') ? '咖啡馆的饮品与点单柜台' : '日常城市街景'} />
              <div className="push-card__eyebrow">DAILY THEME · {content.category_zh || '日常表达'}</div>
              <div className="push-card__zh">{content.theme_zh}</div>
              <div className="push-card__en">{content.theme_en}</div>
              {content.introduction && <div className="push-card__intro">{content.introduction}</div>}
              {!todayDone && (
                <div className="push-card__stats">
                  {content.phrases.length} 个短语 · {content.words.length} 个单词
                </div>
              )}
              {isTodayView && p && progressTotal > 0 && !todayDone && (
                <div className="mobile-lesson-progress">
                  <div><span>今日进度</span><span className="num">{completed}/{progressTotal}</span></div>
                  <div className="track"><div className="fill" style={{ width: `${Math.min(100, completed / progressTotal * 100)}%` }} /></div>
                </div>
              )}
              {todayDone && (
                <div className="daily-done">
                  <span className="daily-done__check pop-in">
                    <CircleCheck size={30} strokeWidth={1.8} />
                  </span>
                  <div className="daily-done__copy rise" style={{ animationDelay: '0.12s' }}>
                    <div className="daily-done__title">今日打卡完成</div>
                    <div className="daily-done__sub">
                      {data?.tomorrow?.theme_zh ? `保持节奏，明天「${data.tomorrow.theme_zh}」见` : '保持节奏，明天继续'}
                    </div>
                  </div>
                </div>
              )}
              {isTodayView && !todayDone && (
                <div className="push-card__btns">
                  <button
                    className="push-card__btn"
                    onClick={() => navigate(nextReview ? '/practice/review' : `/learn/${content.id}/${nextLearnType}`)}
                    disabled={!nextReview && (nextLearnType === 'phrase' ? content.phrases.length === 0 : content.words.length === 0)}
                  >
                    {primaryLabel}
                    <ArrowRight size={15} />
                  </button>
                  <button
                    className="push-card__btn push-card__btn--ghost"
                    onClick={() => navigate(`/detail/${content.id}`)}
                  >
                    查看主题
                  </button>
                </div>
              )}
              {todayDone && (
                <div className="push-card__btns">
                  {(data?.review.due_count ?? 0) > 0 && (
                    <button className="push-card__btn" onClick={() => navigate('/practice/review')}>
                      去复习
                      <ArrowRight size={15} />
                    </button>
                  )}
                  <button
                    className="push-card__btn push-card__btn--ghost"
                    onClick={() => navigate(`/learn/${content.id}/${nextLearnType}`)}
                  >
                    再练一遍
                  </button>
                  <button
                    className="push-card__btn push-card__btn--ghost"
                    onClick={() => navigate(`/detail/${content.id}`)}
                  >
                    查看主题
                  </button>
                </div>
              )}
              {!isTodayView && (
                <button className="push-card__more" onClick={() => navigate(`/detail/${content.id}`)}>
                  查看主题内容 <ArrowRight size={13} />
                </button>
              )}
            </section>

            <section className="home-content-section">
              <div className="section-heading">
                <div>
                  <div className="eyebrow">A SMALL PREVIEW</div>
                  <h2>今天会用到的表达</h2>
                </div>
                <button className="text-action" onClick={() => navigate(`/detail/${content.id}`)}>
                  查看全部 <ArrowRight size={14} />
                </button>
              </div>
              <div className="preview-grid">
                {content.phrases.slice(0, 2).map((ph) => (
                  <PhraseCard key={ph.id} phrase={ph} />
                ))}
                {content.words.length > 0 && (
                  <div className="word-list-card grid-words preview-words">
                    {content.words.slice(0, 4).map((w) => (
                      <WordRow key={w.id} word={w} />
                    ))}
                  </div>
                )}
              </div>
            </section>
          </div>

          <aside className="home-rail">
            {isTodayView && p && (p.phrases_total > 0 || p.words_total > 0) && (
              <section className="rail-panel progress-panel">
                <div className="rail-panel__head">
                  <div>
                    <div className="eyebrow">YOUR PROGRESS</div>
                    <h2>今天的节奏</h2>
                  </div>
                  {phraseLearnedAll && wordLearnedAll && <CircleCheck size={19} color="var(--color-primary)" />}
                </div>
                <div className="progress-summary">
                  <span className="progress-summary__value">{progressTotal ? Math.min(100, Math.round(completed / progressTotal * 100)) : 0}%</span>
                  <span className="hint">今日完成</span>
                </div>
                {!todayDone && (
                  <>
                    <div className="rail-progress-row">
                      <span>短语</span>
                      <div className="track grow"><div className="fill" style={{ width: `${phraseProgress}%` }} /></div>
                      <b>{p.phrases_learned}/{p.phrases_total}</b>
                    </div>
                    <div className="rail-progress-row">
                      <span>单词</span>
                      <div className="track grow"><div className="fill" style={{ width: `${wordProgress}%` }} /></div>
                      <b>{p.words_learned}/{p.words_total}</b>
                    </div>
                  </>
                )}
              </section>
            )}

            {isTodayView && data && data.review.due_count > 0 && (
              <section className="review-cta rail-panel">
                <div className="review-cta__eyebrow">SPACED REVIEW</div>
                <div className="row" style={{ gap: 8 }}>
                  <span className="review-cta__title">今天复习一下</span>
                  <span className="badge-num">{data.review.due_count}</span>
                </div>
                <div className="review-cta__desc">
                  有 {data.review.due_count} 个内容到了复习时间，趁热巩固。
                </div>
                <button className="review-cta__go" onClick={() => navigate('/practice/review')}>
                  开始复习 <ArrowRight size={14} />
                </button>
              </section>
            )}

            {isTodayView && data?.tomorrow && (
              <section className="tomorrow-strip rail-panel anim-in">
                <span className="tomorrow-strip__label">明日主题</span>
                <div className="grow">
                  <div className="tomorrow-strip__title">
                    {data.tomorrow.theme_zh}
                    <span>{data.tomorrow.theme_en}</span>
                  </div>
                  <div className="tomorrow-strip__sub">明天推送 · {data.tomorrow.category_zh || '日常'}</div>
                </div>
              </section>
            )}
          </aside>
        </div>
      )}
    </div>
  )
}

import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ChevronLeft, ChevronRight, ArrowRight } from 'lucide-react'
import { api } from '../lib/api'
import { useApi } from '../hooks/useApi'
import type { TodayResponse } from '../types/api'
import { formatDateCn, isToday, parseDate, toDateStr } from '../lib/format'
import { LoadingDots, ErrorState, EmptyState } from '../components/States'
import PhraseCard from '../components/PhraseCard'
import WordRow from '../components/WordRow'
import CalendarSheet from '../components/CalendarSheet'

export default function Home() {
  const navigate = useNavigate()
  const [date, setDate] = useState(() => toDateStr(new Date()))
  const [showCal, setShowCal] = useState(false)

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

  return (
    <div className="page">
      <div className="datebar">
        <button className="datebar__nav" aria-label="前一天" onClick={() => shiftDate(-1)}>
          <ChevronLeft size={18} />
        </button>
        <button className="datebar__date" onClick={() => setShowCal(true)}>
          {dateCn} {weekday}
        </button>
        <button
          className="datebar__nav"
          aria-label="后一天"
          disabled={date >= toDateStr(new Date())}
          onClick={() => shiftDate(1)}
        >
          <ChevronRight size={18} />
        </button>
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
        <>
          <div className="push-card anim-in" key={content.id}>
            <div className="push-card__zh">{content.theme_zh}</div>
            <div className="push-card__en">{content.theme_en}</div>
            {content.introduction && <div className="push-card__intro">{content.introduction}</div>}
            <div className="push-card__stats">
              {content.phrases.length} 个短语 · {content.words.length} 个单词
            </div>
            {isTodayView && (
              <div className="push-card__btns">
                <button
                  className="push-card__btn"
                  onClick={() => navigate(`/learn/${content.id}/phrase`)}
                  disabled={content.phrases.length === 0}
                >
                  学短语
                </button>
                <button
                  className="push-card__btn push-card__btn--ghost"
                  onClick={() => navigate(`/learn/${content.id}/word`)}
                  disabled={content.words.length === 0}
                >
                  学单词
                </button>
              </div>
            )}
            <button className="push-card__more" onClick={() => navigate(`/detail/${content.id}`)}>
              查看详情 <ArrowRight size={13} />
            </button>
          </div>

          {isTodayView && data?.tomorrow && (
            <div className="tomorrow-strip anim-in">
              <span className="tomorrow-strip__label">明日主题</span>
              <div className="grow">
                <div className="tomorrow-strip__title">
                  {data.tomorrow.theme_zh}
                  <span>{data.tomorrow.theme_en}</span>
                </div>
                <div className="tomorrow-strip__sub">明天推送 · {data.tomorrow.category_zh || '日常'}</div>
              </div>
              <span className="hint">›</span>
            </div>
          )}

          {content.phrases.length > 0 && (
            <>
              <div className="section-title">今日短语</div>
              {content.phrases.map((ph) => (
                <PhraseCard key={ph.id} phrase={ph} />
              ))}
            </>
          )}

          {content.words.length > 0 && (
            <>
              <div className="section-title">今日单词</div>
              <div className="word-list-card">
                {content.words.map((w) => (
                  <WordRow key={w.id} word={w} />
                ))}
              </div>
            </>
          )}

          {isTodayView && p && (p.phrases_total > 0 || p.words_total > 0) && (
            <div className="card prog-card">
              <div className="prog-card__row">
                <span className="prog-card__label">短语</span>
                <div className="track grow">
                  <div
                    className="fill"
                    style={{ width: `${p.phrases_total ? (p.phrases_learned / p.phrases_total) * 100 : 0}%` }}
                  />
                </div>
                <span className="prog-card__val">
                  {p.phrases_learned}/{p.phrases_total}
                </span>
              </div>
              <div className="prog-card__row">
                <span className="prog-card__label">单词</span>
                <div className="track grow">
                  <div
                    className="fill"
                    style={{ width: `${p.words_total ? (p.words_learned / p.words_total) * 100 : 0}%` }}
                  />
                </div>
                <span className="prog-card__val">
                  {p.words_learned}/{p.words_total}
                </span>
              </div>
              {phraseLearnedAll && wordLearnedAll && (
                <div className="hint" style={{ textAlign: 'center', fontSize: 11 }}>
                  今日学习已完成
                </div>
              )}
            </div>
          )}

          {isTodayView && data && data.review.due_count > 0 && (
            <div className="review-cta">
              <div className="grow">
                <div className="row" style={{ gap: 8 }}>
                  <span className="review-cta__title">今日待复习</span>
                  <span className="badge-num">{data.review.due_count}</span>
                </div>
                <div className="review-cta__desc">
                  有 {data.review.due_count} 个内容到了复习时间，来巩固一下
                </div>
              </div>
              <button className="review-cta__go" onClick={() => navigate('/review')}>
                开始复习 <ArrowRight size={13} />
              </button>
            </div>
          )}
        </>
      )}

      {showCal && (
        <CalendarSheet
          initialDate={date}
          onSelect={(d) => {
            setShowCal(false)
            setDate(d)
          }}
          onClose={() => setShowCal(false)}
        />
      )}
    </div>
  )
}

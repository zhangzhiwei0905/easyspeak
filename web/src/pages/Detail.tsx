import { useEffect, useState } from 'react'
import { useParams, useNavigate, useSearchParams, useLocation } from 'react-router-dom'
import { ArrowRight, Mic } from 'lucide-react'
import { api } from '../lib/api'
import { useApi } from '../hooks/useApi'
import type { DailyContent, TodayResponse } from '../types/api'
import { todayCN } from '../lib/format'
import { LoadingDots, ErrorState, EmptyState } from '../components/States'
import Navbar from '../components/Navbar'
import ThemeCover from '../components/ThemeCover'
import { resolveLearnEntry } from '../lib/learningPersistence'
import { backTo } from '../lib/navigation'
import PhraseCard from '../components/PhraseCard'
import WordRow from '../components/WordRow'

export default function Detail() {
  const { contentId } = useParams()
  const navigate = useNavigate()
  const location = useLocation()
  const [params, setParams] = useSearchParams()
  const focus = location.state as { focusWordId?: number; focusPhraseId?: number } | null
  const tab = params.get('tab') ?? (focus?.focusWordId ? 'word' : 'phrase')
  const { data, loading, error, refresh } = useApi<DailyContent>(
    () => api.get<DailyContent>(`/daily/content/${contentId}`),
    [contentId],
  )
  const [serverProgress, setServerProgress] = useState<{ contentId: number; progress: TodayResponse['progress'] } | null>(null)
  const isTodayContent = Boolean(data?.date && data.date === todayCN())
  useEffect(() => {
    if (!isTodayContent || !data?.id) return
    let cancelled = false
    void api.get<TodayResponse>('/daily/today')
      .then((res) => {
        if (!cancelled && res.content?.id === data.id) {
          setServerProgress({ contentId: data.id, progress: res.progress })
        }
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [isTodayContent, data?.id])
  const effectiveProgress = isTodayContent && data?.id && serverProgress && serverProgress.contentId === data.id
    ? serverProgress.progress
    : null

  if (loading) return <div className="page page-full"><LoadingDots /></div>
  if (error && error !== '__AUTH__')
    return <div className="page page-full"><ErrorState message={error} onRetry={refresh} /></div>
  if (!data)
    return (
      <div className="page page-full">
        <Navbar title="内容详情" fallback="/library" />
        <EmptyState title="内容不存在" desc="可能已被移除" />
      </div>
    )

  return (
    <div className="page page-full detail-page">
      <Navbar title={data.theme_zh} fallback="/library" />

      <section className="push-card">
        <ThemeCover className="theme-cover" theme={data.theme_zh} category={data.category} imageUrl={data.image_url} />
        <div className="push-card__zh">{data.theme_zh}</div>
        <div className="push-card__en">{data.theme_en}</div>
        {data.introduction && <div className="push-card__intro">{data.introduction}</div>}
        <div className="push-card__stats">
          {data.phrases.length} 个短语 · {data.words.length} 个单词
        </div>
        {data.date && data.date < todayCN() ? (
          <>
            <div className="push-card__stats" style={{ color: 'var(--color-text-hint)' }}>
              历史内容仅支持查看，每天的内容当天学
            </div>
            <div className="push-card__btns">
              <button className="push-card__btn" onClick={() => backTo(navigate, location, '/')}>
                回今天学习
              </button>
              {__CONVERSATION_ENABLED__ && (
                <button
                  className="push-card__btn push-card__btn--ghost"
                  onClick={() => navigate(`/conversation?mode=topic&contentId=${data.id}`)}
                >
                  <Mic size={15} aria-hidden />
                  场景实战
                </button>
              )}
            </div>
          </>
        ) : (
          <div className="push-card__btns">
            <button
              className="push-card__btn"
              onClick={() => navigate(`/learn/${data.id}/${resolveLearnEntry(data.id, data.phrases.length, effectiveProgress).type}`)}
              disabled={data.phrases.length === 0 && data.words.length === 0}
            >
              开始学习
              <ArrowRight size={15} />
            </button>
            {__CONVERSATION_ENABLED__ && (
              <button
                className="push-card__btn push-card__btn--ghost"
                onClick={() => navigate(`/conversation?mode=topic&contentId=${data.id}`)}
              >
                <Mic size={15} aria-hidden />
                场景实战
              </button>
            )}
          </div>
        )}
      </section>

      {data.practice_tips && (
        <div className="practice-note">
          <div className="word-row__label">练习建议</div>
          <div style={{ fontSize: 'var(--fs-caption)', lineHeight: 1.6 }}>{data.practice_tips}</div>
        </div>
      )}

      <div className="vocab-tabs" aria-label="学习内容">
        <button className={`vocab-tab${tab === 'phrase' ? ' is-active' : ''}`} aria-pressed={tab === 'phrase'}
          onClick={() => setParams({ tab: 'phrase' }, { replace: true })}>口语表达 · {data.phrases.length}</button>
        <button className={`vocab-tab${tab === 'word' ? ' is-active' : ''}`} aria-pressed={tab === 'word'}
          onClick={() => setParams({ tab: 'word' }, { replace: true })}>单词 · {data.words.length}</button>
      </div>
      {tab === 'phrase' && data.phrases.length > 0 && (
        <>
          <div className="section-title">短语 · {data.phrases.length}</div>
          <div className="detail-phrases">{data.phrases.map((ph) => (
            <PhraseCard key={ph.id} phrase={ph} defaultExpanded={ph.id === focus?.focusPhraseId} />
          ))}</div>
        </>
      )}

      {tab === 'word' && data.words.length > 0 && (
        <>
          <div className="section-title">单词 · {data.words.length}</div>
          <div className="word-list-card">
            {data.words.map((w) => (
                <WordRow key={w.id} word={w} defaultExpanded={w.id === focus?.focusWordId} />
            ))}
          </div>
        </>
      )}
    </div>
  )
}

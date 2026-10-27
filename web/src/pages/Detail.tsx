import { useParams, useNavigate } from 'react-router-dom'
import { api } from '../lib/api'
import { useApi } from '../hooks/useApi'
import type { DailyContent } from '../types/api'
import { LoadingDots, ErrorState, EmptyState } from '../components/States'
import Navbar from '../components/Navbar'
import PhraseCard from '../components/PhraseCard'
import WordRow from '../components/WordRow'

export default function Detail() {
  const { contentId } = useParams()
  const navigate = useNavigate()
  const { data, loading, error, refresh } = useApi<DailyContent>(
    () => api.get<DailyContent>(`/daily/content/${contentId}`),
    [contentId],
  )

  if (loading) return <div className="page page-full"><LoadingDots /></div>
  if (error && error !== '__AUTH__')
    return <div className="page page-full"><ErrorState message={error} onRetry={refresh} /></div>
  if (!data)
    return (
      <div className="page page-full">
        <Navbar title="内容详情" />
        <EmptyState title="内容不存在" desc="可能已被移除" />
      </div>
    )

  return (
    <div className="page page-full">
      <Navbar title={data.theme_zh} />

      <div className="push-card">
        <div className="push-card__zh">{data.theme_zh}</div>
        <div className="push-card__en">{data.theme_en}</div>
        {data.introduction && <div className="push-card__intro">{data.introduction}</div>}
        <div className="push-card__stats">
          {data.phrases.length} 个短语 · {data.words.length} 个单词
        </div>
        <div className="push-card__btns">
          <button
            className="push-card__btn"
            onClick={() => navigate(`/learn/${data.id}/phrase`)}
            disabled={data.phrases.length === 0}
          >
            学短语
          </button>
          <button
            className="push-card__btn push-card__btn--ghost"
            onClick={() => navigate(`/learn/${data.id}/word`)}
            disabled={data.words.length === 0}
          >
            学单词
          </button>
        </div>
      </div>

      {data.practice_tips && (
        <div className="card" style={{ borderRadius: 'var(--r-md)' }}>
          <div className="word-row__label">练习建议</div>
          <div style={{ fontSize: 'var(--fs-caption)', lineHeight: 1.6 }}>{data.practice_tips}</div>
        </div>
      )}

      {data.phrases.length > 0 && (
        <>
          <div className="section-title">短语 · {data.phrases.length}</div>
          {data.phrases.map((ph) => (
            <PhraseCard key={ph.id} phrase={ph} defaultExpanded />
          ))}
        </>
      )}

      {data.words.length > 0 && (
        <>
          <div className="section-title">单词 · {data.words.length}</div>
          <div className="word-list-card">
            {data.words.map((w) => (
              <WordRow key={w.id} word={w} />
            ))}
          </div>
        </>
      )}
    </div>
  )
}

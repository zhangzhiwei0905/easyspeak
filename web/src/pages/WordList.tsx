import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { api } from '../lib/api'
import { safeBack } from '../lib/navigation'
import { useApi } from '../hooks/useApi'
import type { DailyContent } from '../types/api'
import Navbar from '../components/Navbar'
import WordRow from '../components/WordRow'
import { LoadingDots, ErrorState, EmptyState } from '../components/States'

export default function WordList() {
  const { contentId } = useParams()
  const navigate = useNavigate()
  const location = useLocation()
  const { data, loading, error, refresh } = useApi<DailyContent>(
    () => api.get<DailyContent>(`/daily/content/${contentId}`),
    [contentId],
  )

  if (loading) return <div className="page page-full"><LoadingDots /></div>
  if (error && error !== '__AUTH__')
    return <div className="page page-full"><ErrorState message={error} onRetry={refresh} /></div>

  return (
    <div className="page page-full">
      <Navbar
        title={data ? `${data.theme_zh} · 单词` : '单词列表'}
        onBack={() => safeBack(navigate, location, `/detail/${contentId}`)}
      />
      {data && data.words.length > 0 ? (
        <>
          <div className="hint" style={{ textAlign: 'center', fontSize: 13 }}>
            共 {data.words.length} 个单词
          </div>
          <div className="word-list-card">
            {data.words.map((w) => (
              <WordRow key={w.id} word={w} />
            ))}
          </div>
          <button
            className="btn btn-primary btn-block"
            onClick={() => navigate(`/learn/${contentId}/word`)}
          >
            开始学习
          </button>
        </>
      ) : (
        <EmptyState title="暂无单词" desc="该内容没有单词" />
      )}
    </div>
  )
}

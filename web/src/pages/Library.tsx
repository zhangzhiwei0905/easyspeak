import { useEffect, useReducer, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Search } from 'lucide-react'
import { api } from '../lib/api'
import { useApi } from '../hooks/useApi'
import type { DailyListResponse, CategoryItem } from '../types/api'
import { formatDateCn, isToday, todayStr } from '../lib/format'
import { LoadingDots, ErrorState, EmptyState } from '../components/States'
import PageHeader from '../components/PageHeader'
import ThemeCover from '../components/ThemeCover'

const PAGE_SIZE = 10

export default function Library() {
  const navigate = useNavigate()
  const [category, setCategory] = useState('all')
  const [page, setPage] = useState(1)

  const categories = useApi<CategoryItem[]>(() => api.get<CategoryItem[]>('/daily/categories'), [])

  const [revision, retry] = useReducer((value: number) => value + 1, 0)
  const requestKey = `${category}:${page}:${revision}`
  const [result, setResult] = useState<{
    key: string; category: string; data: DailyListResponse | null
    items: DailyListResponse['items']; error: string | null
  } | null>(null)
  useEffect(() => {
    let cancelled = false
    api.get<DailyListResponse>(`/daily/list?page=${page}&size=${PAGE_SIZE}${category !== 'all' ? `&category=${category}` : ''}`)
      .then((data) => {
        if (cancelled) return
        setResult((previous) => {
          const existing = page === 1 || previous?.category !== category ? [] : previous.items
          const ids = new Set(existing.map((item) => item.id))
          return { key: requestKey, category, data, items: [...existing, ...data.items.filter((item) => !ids.has(item.id))], error: null }
        })
      })
      .catch((error: unknown) => {
        if (cancelled) return
        setResult((previous) => ({
          key: requestKey, category, data: null,
          items: previous?.category === category ? previous.items : [],
          error: error instanceof Error ? error.message : '内容加载失败',
        }))
      })
    return () => { cancelled = true }
  }, [category, page, requestKey])
  const items = result?.category === category ? result.items : []
  const list = {
    loading: result?.key !== requestKey,
    data: result?.category === category ? result.data : null,
    error: result?.key === requestKey ? result.error : null,
    refresh: retry,
  }

  const changeCategory = (value: string) => {
    setPage(1)
    setCategory(value)
  }

  const groups: { label: string; items: typeof items }[] = []
  items.forEach((it) => {
    const { date, weekday } = formatDateCn(it.date)
    const label = isToday(it.date) ? `今天 · ${date} ${weekday}` : `${date} ${weekday}`
    const last = groups[groups.length - 1]
    if (last && last.label === label) last.items.push(it)
    else groups.push({ label, items: [it] })
  })

  const hasMore = list.data ? list.data.page < list.data.pages : false

  return (
    <div className="page library-page">
      <PageHeader title="内容库" subtitle="从一个场景，学会一组表达。" />
      <button className="search-bar" onClick={() => navigate('/search')}>
        <Search size={16} />
        <span>搜索短语 / 单词 / 主题…</span>
      </button>

      <div className="chips">
        <button
          className={`chip${category === 'all' ? ' is-on' : ''}`}
          aria-pressed={category === 'all'}
          onClick={() => changeCategory('all')}
        >
          全部
        </button>
        {(categories.data ?? []).map((c) => (
          <button
            key={c.key}
            className={`chip${category === c.key ? ' is-on' : ''}`}
            aria-pressed={category === c.key}
            onClick={() => changeCategory(c.key)}
          >
            {c.label}
          </button>
        ))}
      </div>
      {categories.error && <ErrorState message="分类加载失败" onRetry={categories.refresh} />}

      {list.loading && page === 1 && <LoadingDots />}
      {list.error && list.error !== '__AUTH__' && (
        <ErrorState message={list.error} onRetry={list.refresh} />
      )}
      {!list.loading && !list.error && items.length === 0 && (
        <EmptyState title="暂无内容" desc="还没有推送内容哦" />
      )}

      <div className="card-grid">
      {groups.map((g) => (
        <section key={g.label} className="library-group" aria-label={g.label}>
          <div className="date-group">{g.label}</div>
          {g.items.map((c) => (
            <button
              key={c.id}
              className="lib-card theme-tile anim-in"
              onClick={() => navigate(`/detail/${c.id}`)}
            >
              <ThemeCover theme={c.theme_zh} category={c.category} imageUrl={c.image_url} loading="lazy" />
              <div className="grow">
                <div className="lib-card__zh">{c.theme_zh}</div>
                <div className="lib-card__en">
                  {c.theme_en}
                  {c.category_zh ? ` · ${c.category_zh}` : ''}
                </div>
                <div className="lib-card__meta">
                  {c.phrase_count} 个短语 · {c.word_count} 个单词
                  {c.date <= todayStr() && (
                    <span className="lib-card__done">已发布</span>
                  )}
                </div>
              </div>
              <span className="hint" style={{ fontSize: 18 }}>›</span>
            </button>
          ))}
        </section>
      ))}
      </div>

      {hasMore && !list.error && (
        <button
          className="btn btn-outline btn-block"
          disabled={list.loading}
          onClick={() => setPage((p) => p + 1)}
        >
          {list.loading ? '加载中…' : '加载更多'}
        </button>
      )}
      {!hasMore && items.length > 0 && (
        <div className="hint" style={{ textAlign: 'center', fontSize: 13, padding: '4px 0' }}>
          — 没有更多内容了 —
        </div>
      )}
    </div>
  )
}

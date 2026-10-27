import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Search } from 'lucide-react'
import { api } from '../lib/api'
import { useApi } from '../hooks/useApi'
import type { DailyListResponse, CategoryItem } from '../types/api'
import { formatDateCn, isToday, todayStr } from '../lib/format'
import { LoadingDots, ErrorState, EmptyState } from '../components/States'

const PAGE_SIZE = 10

export default function Library() {
  const navigate = useNavigate()
  const [category, setCategory] = useState('all')
  const [page, setPage] = useState(1)

  const categories = useApi<CategoryItem[]>(() => api.get<CategoryItem[]>('/daily/categories'), [])

  const list = useApi<DailyListResponse>(
    () =>
      api.get<DailyListResponse>(
        `/daily/list?page=${page}&size=${PAGE_SIZE}${category !== 'all' ? `&category=${category}` : ''}`,
      ),
    [page, category],
  )

  // 翻页时累积条目
  const [items, setItems] = useState<DailyListResponse['items']>([])
  useEffect(() => {
    if (!list.data) return
    setItems((prev) =>
      list.data!.page === 1 ? list.data!.items : [...prev, ...list.data!.items],
    )
  }, [list.data])

  useEffect(() => {
    setPage(1)
    setItems([])
  }, [category])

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
    <div className="page">
      <button className="search-bar" onClick={() => navigate('/search')}>
        <Search size={16} />
        <span>搜索短语 / 单词 / 主题…</span>
      </button>

      <div className="chips">
        <button
          className={`chip${category === 'all' ? ' is-on' : ''}`}
          onClick={() => setCategory('all')}
        >
          全部
        </button>
        {(categories.data ?? []).map((c) => (
          <button
            key={c.key}
            className={`chip${category === c.key ? ' is-on' : ''}`}
            onClick={() => setCategory(c.key)}
          >
            {c.label}
          </button>
        ))}
      </div>

      {list.loading && page === 1 && <LoadingDots />}
      {list.error && list.error !== '__AUTH__' && (
        <ErrorState message={list.error} onRetry={list.refresh} />
      )}
      {!list.loading && !list.error && items.length === 0 && (
        <EmptyState title="暂无内容" desc="还没有推送内容哦" />
      )}

      {groups.map((g) => (
        <div key={g.label} style={{ display: 'contents' }}>
          <div className="date-group">{g.label}</div>
          {g.items.map((c) => (
            <button
              key={c.id}
              className="lib-card anim-in"
              onClick={() => navigate(`/detail/${c.id}`)}
            >
              <span className="lib-card__accent" />
              <div className="grow">
                <div className="lib-card__zh">{c.theme_zh}</div>
                <div className="lib-card__en">
                  {c.theme_en}
                  {c.category_zh ? ` · ${c.category_zh}` : ''}
                </div>
                <div className="lib-card__meta">
                  {c.phrase_count}个短语 · {c.word_count}个单词
                  {c.date <= todayStr() && (
                    <span className="lib-card__done">已发布</span>
                  )}
                </div>
              </div>
              <span className="hint" style={{ fontSize: 18 }}>›</span>
            </button>
          ))}
        </div>
      ))}

      {hasMore && (
        <button
          className="btn btn-outline btn-block"
          disabled={list.loading}
          onClick={() => setPage((p) => p + 1)}
        >
          {list.loading ? '加载中…' : '加载更多'}
        </button>
      )}
      {!hasMore && items.length > 0 && (
        <div className="hint" style={{ textAlign: 'center', fontSize: 11.5, padding: '4px 0' }}>
          — 没有更多内容了 —
        </div>
      )}
    </div>
  )
}

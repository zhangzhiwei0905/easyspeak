import { useEffect, useReducer, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { ChevronLeft, Search, X } from 'lucide-react'
import type { PhraseOut, WordOut } from '../types/api'
import { api } from '../lib/api'
import { ensureFavoritesLoaded, favoritesLoaded, isFavorited, subscribeFavorites } from '../lib/favorites'
import PageHeader from '../components/PageHeader'
import FavoriteStar from '../components/FavoriteStar'
import SpeakButton from '../components/SpeakButton'
import PhraseCard from '../components/PhraseCard'
import WordRow from '../components/WordRow'
import { EmptyState, ErrorState, LoadingDots } from '../components/States'

interface FavoritePage { items: (PhraseOut | WordOut)[]; pages: number }

export default function Vocab() {
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const tab = params.get('type') === 'word' ? 'word' : 'phrase'
  const query = params.get('q') ?? ''
  const selectedId = Number(params.get('item')) || null
  const [revision, retry] = useReducer((value: number) => value + 1, 0)
  const key = `${tab}:${revision}`
  const [result, setResult] = useState<{ key: string; items: (PhraseOut | WordOut)[]; error: string | null } | null>(null)
  const loading = result?.key !== key
  const items = loading ? [] : result.items
  const error = loading ? null : result.error
  const [, render] = useReducer((value: number) => value + 1, 0)

  useEffect(() => subscribeFavorites(render), [])
  useEffect(() => {
    let cancelled = false
    const load = async () => {
      await ensureFavoritesLoaded()
      const collection: (PhraseOut | WordOut)[] = []
      let page = 1
      let pages = 1
      do {
        const response = await api.get<FavoritePage>(`/favorites?type=${tab}&size=100&page=${page}`)
        if (cancelled) return
        collection.push(...response.items)
        pages = response.pages
        page++
      } while (page <= pages)
      setResult({ key, items: collection, error: null })
    }
    load().catch((e: unknown) => {
      if (!cancelled) setResult({ key, items: [], error: e instanceof Error ? e.message : '加载失败' })
    })
    return () => { cancelled = true }
  }, [tab, key])

  const collection = items.filter((item) => !favoritesLoaded() || isFavorited(tab, item.id))
  const filtered = collection.filter((item) => {
    const text = 'phrase' in item ? `${item.phrase} ${item.explanation}` : `${item.word} ${item.phonetic ?? ''}`
    return `${text} ${item.meaning ?? ''}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())
  })
  const selected = selectedId === null ? filtered[0] : filtered.find((item) => item.id === selectedId)
  const detailVisible = selectedId !== null && !!selected
  const updateQuery = (value: string) => {
    const next = new URLSearchParams(params)
    next.set('q', value)
    next.delete('item')
    setParams(next, { replace: true })
  }

  return (
    <div className={`page vocab-page${detailVisible ? ' vocab-page--detail' : ''}`}>
      <PageHeader title="生词本" subtitle="值得记住的词，留在这里。" />
      <div className="vocab-controls">
        <div className="vocab-tabs" aria-label="收藏类型">
          {(['phrase', 'word'] as const).map((type) => (
            <button key={type} className={`vocab-tab${tab === type ? ' is-active' : ''}`} aria-pressed={tab === type}
              onClick={() => setParams({ type })}>{type === 'phrase' ? '口语表达' : '单词'}</button>
          ))}
        </div>
        <label className="search-bar">
          <Search size={18} aria-hidden />
          <input aria-label="搜索收藏的内容" placeholder="搜索收藏的内容" value={query} onChange={(e) => updateQuery(e.target.value)} />
          {query && <button className="icon-button" aria-label="清空搜索" onClick={() => updateQuery('')}><X size={18} /></button>}
        </label>
      </div>
      {loading && <LoadingDots />}
      {error && <ErrorState message={error} onRetry={retry} />}
      {!loading && !error && !filtered.length && (
        <EmptyState title={query ? '没有匹配的收藏' : '这里会留下你的积累'}
          desc={query ? `没有找到“${query}”` : '还没有收藏的内容'}
          action={<button className="btn btn-primary" onClick={() => query ? updateQuery('') : navigate('/library')}>
            {query ? '清空搜索' : '探索内容库'}</button>} />
      )}
      {!loading && !error && filtered.length > 0 && (
        <div className="vocab-layout">
          <section className="vocab-list-pane">
            <div className="list-toolbar"><span className="muted">{filtered.length} 条{query ? '匹配结果' : '收藏'}</span></div>
            {filtered.map((item) => {
              const text = 'phrase' in item ? item.phrase : item.word
              return (
                <div key={item.id} className={`vocab-list-row${selected?.id === item.id ? ' is-selected' : ''}`}>
                  <button className="vocab-list-select" aria-label={`查看 ${text}`} aria-current={selected?.id === item.id ? 'true' : undefined}
                    onClick={() => { const next = new URLSearchParams(params); next.set('item', String(item.id)); setParams(next, { replace: selectedId !== null }) }}>
                    <span className="serif">{text}</span>
                    <span className="muted">{item.meaning}</span>
                  </button>
                  <SpeakButton text={text} />
                  <FavoriteStar itemType={tab} itemId={item.id} />
                </div>
              )
            })}
          </section>
          <aside className="vocab-detail-pane" aria-label="收藏详情">
            <button className="text-action vocab-mobile-back" onClick={() => {
              const next = new URLSearchParams(params); next.delete('item'); setParams(next, { replace: true })
            }}><ChevronLeft size={18} />返回生词本</button>
            <div className="eyebrow">YOUR COLLECTION</div>
            {selected && 'phrase' in selected
              ? <PhraseCard key={`phrase-${selected.id}`} phrase={selected} defaultExpanded />
              : selected && <WordRow key={`word-${selected.id}`} word={selected} defaultExpanded />}
          </aside>
        </div>
      )}
    </div>
  )
}

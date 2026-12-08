import { useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { ChevronLeft, Search, X } from 'lucide-react'
import type { PhraseOut, WordOut } from '../types/api'
import { api } from '../lib/api'
import {
  ensureFavoritesLoaded,
  favoritesLoaded,
  isDictFavorited,
  isFavorited,
  subscribeFavorites,
} from '../lib/favorites'
import PageHeader from '../components/PageHeader'
import { getPreviousRouteEntry, hasAppHistory } from '../lib/navigation'
import FavoriteStar from '../components/FavoriteStar'
import DictFavoriteStar from '../components/DictFavoriteStar'
import SpeakButton from '../components/SpeakButton'
import PhraseCard from '../components/PhraseCard'
import WordRow from '../components/WordRow'
import { EmptyState, ErrorState, LoadingDots } from '../components/States'

interface FavoritePage { items: (PhraseOut | WordOut)[]; pages: number }

/** 查词条目与内容词的数字 id 可能撞号，行键必须区分来源 */
const rowKeyOf = (item: PhraseOut | WordOut) =>
  'phrase' in item ? `p${item.id}` : item.source === 'dict' ? `d${item.word}` : `w${item.id}`

const isItemFavorited = (item: PhraseOut | WordOut) =>
  'phrase' in item
    ? isFavorited('phrase', item.id)
    : item.source === 'dict'
      ? isDictFavorited(item.word)
      : isFavorited('word', item.id)

export default function Vocab() {
  const navigate = useNavigate()
  const location = useLocation()
  const [params, setParams] = useSearchParams()
  const tab = params.get('type') === 'word' ? 'word' : 'phrase'
  const query = params.get('q') ?? ''
  const [searchText, setSearchText] = useState(query)
  const composing = useRef(false)
  const selectedKey = params.get('item')
  const [revision, retry] = useReducer((value: number) => value + 1, 0)
  const key = `${tab}:${revision}`
  const [result, setResult] = useState<{ key: string; items: (PhraseOut | WordOut)[]; error: string | null } | null>(null)
  const loading = result?.key !== key
  const loadedItems = loading ? undefined : result?.items
  const error = loading ? null : result?.error ?? null
  const [favVersion, render] = useReducer((value: number) => value + 1, 0)

  useEffect(() => subscribeFavorites(render), [])
  useEffect(() => {
    if (!composing.current) setSearchText(query)
  }, [query, tab])
  useEffect(() => {
    let cancelled = false
    const load = async () => {
      const [, firstPage] = await Promise.all([
        ensureFavoritesLoaded(),
        api.get<FavoritePage>(`/favorites?type=${tab}&size=100&page=1`),
      ])
      if (cancelled) return
      const rest = firstPage.pages > 1
        ? await Promise.all(
            Array.from({ length: firstPage.pages - 1 }, (_, idx) =>
              api.get<FavoritePage>(`/favorites?type=${tab}&size=100&page=${idx + 2}`),
            ),
          )
        : []
      if (cancelled) return
      const collection = [firstPage, ...rest].flatMap((p) => p.items)
      setResult({ key, items: collection, error: null })
    }
    load().catch((e: unknown) => {
      if (!cancelled) setResult({ key, items: [], error: e instanceof Error ? e.message : '加载失败' })
    })
    return () => { cancelled = true }
  }, [tab, key])

  const filtered = useMemo(() => {
    void favVersion
    if (!loadedItems) return []
    const loaded = favoritesLoaded()
    const collection = loaded ? loadedItems.filter((item) => isItemFavorited(item)) : loadedItems
    const q = query.trim().toLocaleLowerCase()
    if (!q) return collection
    return collection.filter((item) => {
      const text = 'phrase' in item ? `${item.phrase} ${item.explanation}` : `${item.word} ${item.phonetic ?? ''}`
      return `${text} ${item.meaning ?? ''}`.toLocaleLowerCase().includes(q)
    })
  }, [loadedItems, query, favVersion])
  // 不默认选中：进入页面/搜索过滤后无 ?item= 参数时保持无选中态，等用户点击列表行
  const selected = selectedKey === null ? undefined : filtered.find((item) => rowKeyOf(item) === selectedKey)
  const detailVisible = selectedKey !== null && !!selected
  const updateQuery = (value: string) => {
    setSearchText(value)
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
              onClick={() => setParams({ type }, { replace: true })}>{type === 'phrase' ? '口语表达' : '单词'}</button>
          ))}
        </div>
        <label className="search-bar">
          <Search size={18} aria-hidden />
          <input
            aria-label="搜索收藏的内容"
            placeholder="搜索收藏的内容"
            value={searchText}
            onCompositionStart={() => { composing.current = true }}
            onCompositionEnd={(e) => {
              composing.current = false
              updateQuery(e.currentTarget.value)
            }}
            onChange={(e) => {
              setSearchText(e.target.value)
              const native = e.nativeEvent
              if (!composing.current && !('isComposing' in native && native.isComposing)) updateQuery(e.target.value)
            }}
          />
          {searchText && <button className="icon-button" aria-label="清空搜索" onClick={() => { setSearchText(''); updateQuery('') }}><X size={18} /></button>}
        </label>
      </div>
      {loading && <LoadingDots />}
      {error && <ErrorState message={error} onRetry={retry} />}
      {!loading && !error && !filtered.length && (
        <EmptyState title={query ? '没有匹配的收藏' : '这里会留下你的积累'}
          desc={query ? `没有找到“${query}”` : '还没有收藏的内容'}
          action={<button className="btn btn-primary" onClick={() => query ? updateQuery('') : navigate('/library', { replace: true })}>
            {query ? '清空搜索' : '探索内容库'}</button>} />
      )}
      {!loading && !error && filtered.length > 0 && (
        <div className="vocab-layout">
          <section className="vocab-list-pane">
            <div className="list-toolbar"><span className="muted">{filtered.length} 条{query ? '匹配结果' : '收藏'}</span></div>
            {filtered.map((item) => {
              const text = 'phrase' in item ? item.phrase : item.word
              const rowKey = rowKeyOf(item)
              return (
                <div key={rowKey} className={`vocab-list-row${selected && rowKeyOf(selected) === rowKey ? ' is-selected' : ''}`}>
                  <button className="vocab-list-select" aria-label={`查看 ${text}`} aria-current={selected && rowKeyOf(selected) === rowKey ? 'true' : undefined}
                    onClick={() => { const next = new URLSearchParams(params); next.set('item', rowKey); setParams(next, { replace: selectedKey !== null }) }}>
                    <span className="serif">{text}</span>
                    <span className="muted">{item.meaning}</span>
                  </button>
                  <SpeakButton text={text} />
                  {'phrase' in item || item.source !== 'dict'
                    ? <FavoriteStar itemType={tab} itemId={item.id} word={'word' in item ? item.word : undefined} />
                    : <DictFavoriteStar word={item.word} />}
                </div>
              )
            })}
          </section>
          <aside className="vocab-detail-pane" aria-label="收藏详情">
            <button className="text-action vocab-mobile-back" onClick={() => {
              const prev = getPreviousRouteEntry(location)
              if (hasAppHistory(location) && prev && prev.pathname === '/vocab' && !new URLSearchParams(prev.search).has('item')) {
                navigate(-1)
              } else {
                const next = new URLSearchParams(params); next.delete('item'); setParams(next, { replace: true })
              }
            }}><ChevronLeft size={18} />返回生词本</button>
            <div className="eyebrow">YOUR COLLECTION</div>
            {selected && 'phrase' in selected
              ? <PhraseCard key={`phrase-${selected.id}`} phrase={selected} />
              : selected && <WordRow key={`word-${selected.id}`} word={selected} />}
            {!selected && (
              <div className="vocab-detail-empty">
                <div className="vocab-detail-empty__mark" aria-hidden="true">★</div>
                <div className="vocab-detail-empty__title">从列表选择一条收藏</div>
                <div className="vocab-detail-empty__desc">点击左侧的短语或单词，在这里查看完整讲解与例句。</div>
              </div>
            )}
          </aside>
        </div>
      )}
    </div>
  )
}

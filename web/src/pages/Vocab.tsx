import { useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { ChevronLeft, Search, X } from 'lucide-react'
import type { PhraseOut, SentenceFavoriteOut, WordOut } from '../types/api'
import { api } from '../lib/api'
import {
  ensureFavoritesLoaded,
  favoritesLoaded,
  isDictFavorited,
  isFavorited,
  isSentenceFavorited,
  subscribeFavorites,
} from '../lib/favorites'
import PageHeader from '../components/PageHeader'
import { getPreviousRouteEntry, hasAppHistory } from '../lib/navigation'
import FavoriteStar from '../components/FavoriteStar'
import DictFavoriteStar from '../components/DictFavoriteStar'
import SentenceFavoriteStar from '../components/SentenceFavoriteStar'
import SpeakButton from '../components/SpeakButton'
import PhraseCard from '../components/PhraseCard'
import WordRow from '../components/WordRow'
import SentenceCard, { sentenceSourceGroup } from '../components/SentenceCard'
import { EmptyState, ErrorState, LoadingDots } from '../components/States'

type VocabTab = 'phrase' | 'word' | 'sentence'
type FavoriteEntry = PhraseOut | WordOut | SentenceFavoriteOut
interface FavoritePage { items: FavoriteEntry[]; pages: number }

const TAB_LABELS: Record<VocabTab, string> = {
  phrase: '短语',
  word: '单词',
  sentence: '常用表述',
}

const isSentenceEntry = (item: FavoriteEntry): item is SentenceFavoriteOut =>
  'text' in item && !('phrase' in item) && !('word' in item)

const isPhraseEntry = (item: FavoriteEntry): item is PhraseOut => 'phrase' in item

/** 查词条目与内容词的数字 id 可能撞号，行键必须区分来源 */
const rowKeyOf = (item: FavoriteEntry) =>
  isPhraseEntry(item)
    ? `p${item.id}`
    : isSentenceEntry(item)
      ? `s${item.id}`
      : item.source === 'dict'
        ? `d${item.word}`
        : `w${item.id}`

const isItemFavorited = (item: FavoriteEntry) =>
  isPhraseEntry(item)
    ? isFavorited('phrase', item.id)
    : isSentenceEntry(item)
      ? isSentenceFavorited(item.text)
      : item.source === 'dict'
        ? isDictFavorited(item.word)
        : isFavorited('word', item.id)

export default function Vocab() {
  const navigate = useNavigate()
  const location = useLocation()
  const [params, setParams] = useSearchParams()
  const rawType = params.get('type')
  const tab: VocabTab = rawType === 'word' ? 'word' : rawType === 'sentence' ? 'sentence' : 'phrase'
  const query = params.get('q') ?? ''
  const sourceFilter = params.get('source') ?? 'all'
  const [searchText, setSearchText] = useState(query)
  const composing = useRef(false)
  const selectedKey = params.get('item')
  const [revision, retry] = useReducer((value: number) => value + 1, 0)
  const key = `${tab}:${revision}`
  const [result, setResult] = useState<{ key: string; items: FavoriteEntry[]; error: string | null } | null>(null)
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

  const liveItems = useMemo(() => {
    void favVersion
    if (!loadedItems) return []
    return favoritesLoaded() ? loadedItems.filter((item) => isItemFavorited(item)) : loadedItems
  }, [loadedItems, favVersion])

  const sourceGroups = useMemo(() => {
    if (tab !== 'sentence') return []
    const counts = new Map<string, number>()
    for (const item of liveItems) {
      if (!isSentenceEntry(item)) continue
      const group = sentenceSourceGroup(item.source_type)
      counts.set(group, (counts.get(group) ?? 0) + 1)
    }
    return [...counts.entries()]
  }, [liveItems, tab])

  const activeSource = tab === 'sentence' && sourceFilter !== 'all' && sourceGroups.some(([g]) => g === sourceFilter)
    ? sourceFilter
    : 'all'

  const filtered = useMemo(() => {
    const q = query.trim().toLocaleLowerCase()
    return liveItems.filter((item) => {
      if (tab === 'sentence' && isSentenceEntry(item) && activeSource !== 'all') {
        if (sentenceSourceGroup(item.source_type) !== activeSource) return false
      }
      if (!q) return true
      if (isPhraseEntry(item)) {
        return `${item.phrase} ${item.explanation} ${item.meaning ?? ''}`.toLocaleLowerCase().includes(q)
      }
      if (isSentenceEntry(item)) {
        return `${item.text} ${item.translation ?? ''} ${item.note ?? ''} ${item.source_label ?? ''}`.toLocaleLowerCase().includes(q)
      }
      return `${item.word} ${item.phonetic ?? ''} ${item.meaning ?? ''}`.toLocaleLowerCase().includes(q)
    })
  }, [liveItems, query, tab, activeSource])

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
  const updateSource = (group: string) => {
    const next = new URLSearchParams(params)
    if (group === 'all') next.delete('source')
    else next.set('source', group)
    next.delete('item')
    setParams(next, { replace: true })
  }

  return (
    <div className={`page vocab-page${detailVisible ? ' vocab-page--detail' : ''}`}>
      <PageHeader title="收藏夹" subtitle="这里放着你收藏的单词、短语和常用表述，随时翻看与跟读。" />
      <div className="vocab-controls">
        <div className="vocab-tabs" aria-label="收藏类型">
          {(['phrase', 'word', 'sentence'] as const).map((type) => (
            <button key={type} className={`vocab-tab${tab === type ? ' is-active' : ''}`} aria-pressed={tab === type}
              onClick={() => setParams({ type }, { replace: true })}>{TAB_LABELS[type]}</button>
          ))}
        </div>
        <label className="search-bar">
          <Search size={18} aria-hidden />
          <input
            aria-label="搜索收藏的内容"
            placeholder="搜索收藏的单词、短语或表述"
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
      {tab === 'sentence' && !loading && !error && sourceGroups.length >= 2 && (
        <div className="vocab-source-filters" role="group" aria-label="按来源筛选">
          <button
            type="button"
            className={`vocab-source-chip${activeSource === 'all' ? ' is-active' : ''}`}
            aria-pressed={activeSource === 'all'}
            onClick={() => updateSource('all')}
          >
            全部 · {liveItems.length}
          </button>
          {sourceGroups.map(([group, count]) => (
            <button
              key={group}
              type="button"
              className={`vocab-source-chip${activeSource === group ? ' is-active' : ''}`}
              aria-pressed={activeSource === group}
              onClick={() => updateSource(group)}
            >
              {group} · {count}
            </button>
          ))}
        </div>
      )}
      {loading && <LoadingDots />}
      {error && <ErrorState message={error} onRetry={retry} />}
      {!loading && !error && !filtered.length && (
        <EmptyState
          title={query ? '没有匹配的收藏' : '这里会留下你的积累'}
          desc={
            query
              ? `没有找到“${query}”`
              : tab === 'sentence'
                ? '在学习例句、口语翻译或打卡营点亮星标，好句子就会留在这里。'
                : '还没有收藏的内容'
          }
          action={
            <button
              className="btn btn-primary"
              onClick={() => (query ? updateQuery('') : navigate(tab === 'sentence' ? '/practice/speaking' : '/library', { replace: true }))}
            >
              {query ? '清空搜索' : tab === 'sentence' ? '去口语翻译练习' : '探索内容库'}
            </button>
          }
        />
      )}
      {!loading && !error && filtered.length > 0 && (
        <div className="vocab-layout">
          <section className="vocab-list-pane">
            <div className="list-toolbar"><span className="muted">{filtered.length} 条{query ? '匹配结果' : '收藏'}</span></div>
            {filtered.map((item) => {
              const rowKey = rowKeyOf(item)
              const isSelected = Boolean(selected && rowKeyOf(selected) === rowKey)
              if (isSentenceEntry(item)) {
                const badge = item.source_label || sentenceSourceGroup(item.source_type)
                return (
                  <div key={rowKey} className={`vocab-list-row${isSelected ? ' is-selected' : ''}`}>
                    <button
                      className="vocab-list-select"
                      aria-label={`查看 ${item.text}`}
                      aria-current={isSelected ? 'true' : undefined}
                      onClick={() => {
                        const next = new URLSearchParams(params)
                        next.set('item', rowKey)
                        setParams(next, { replace: selectedKey !== null })
                      }}
                    >
                      <span className="vocab-list-sentence__en serif" lang="en">{item.text}</span>
                      {(item.translation || item.note) && (
                        <span className="muted vocab-list-sentence__sub">{item.translation || item.note}</span>
                      )}
                      <span className="vocab-list-sentence__meta">
                        <span className="vocab-source-badge">{badge}</span>
                      </span>
                    </button>
                    <div className="vocab-list-row__actions">
                      <SentenceFavoriteStar
                        text={item.text}
                        translation={item.translation}
                        note={item.note}
                        sourceType={item.source_type}
                        sourceLabel={item.source_label}
                      />
                      <SpeakButton text={item.text} source="fish" tier="dynamic" />
                    </div>
                  </div>
                )
              }
              const text = isPhraseEntry(item) ? item.phrase : item.word
              return (
                <div key={rowKey} className={`vocab-list-row${isSelected ? ' is-selected' : ''}`}>
                  <button
                    className="vocab-list-select"
                    aria-label={`查看 ${text}`}
                    aria-current={isSelected ? 'true' : undefined}
                    onClick={() => {
                      const next = new URLSearchParams(params)
                      next.set('item', rowKey)
                      setParams(next, { replace: selectedKey !== null })
                    }}
                  >
                    <span className="serif">{text}</span>
                    <span className="muted">{item.meaning}</span>
                  </button>
                  <div className="vocab-list-row__actions">
                    {isPhraseEntry(item) || item.source !== 'dict'
                      ? <FavoriteStar itemType={isPhraseEntry(item) ? 'phrase' : 'word'} itemId={item.id} word={'word' in item ? item.word : undefined} />
                      : <DictFavoriteStar word={item.word} />}
                    <SpeakButton text={text} />
                  </div>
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
            }}><ChevronLeft size={18} />返回收藏夹</button>
            <div className="eyebrow">YOUR COLLECTION</div>
            {selected && isPhraseEntry(selected)
              ? <PhraseCard key={`phrase-${selected.id}`} phrase={selected} />
              : selected && isSentenceEntry(selected)
                ? <SentenceCard key={`sentence-${selected.id}`} item={selected} />
                : selected && <WordRow key={`word-${selected.id}`} word={selected} />}
            {!selected && (
              <div className="vocab-detail-empty">
                <div className="vocab-detail-empty__mark" aria-hidden="true">★</div>
                <div className="vocab-detail-empty__title">从列表选择一条收藏</div>
                <div className="vocab-detail-empty__desc">点击左侧的短语、单词或常用表述，在这里查看完整讲解、来源与例句。</div>
              </div>
            )}
          </aside>
        </div>
      )}
    </div>
  )
}

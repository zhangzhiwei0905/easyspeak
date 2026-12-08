import { useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Search, X } from 'lucide-react'
import { api } from '../lib/api'
import type { SearchResponse } from '../types/api'
import Navbar from '../components/Navbar'
import { LoadingDots, EmptyState, ErrorState } from '../components/States'

const HISTORY_KEY = 'easyspeak_search_history'

export default function SearchPage() {
  const navigate = useNavigate()
  const [keyword, setKeyword] = useState('')
  const [history, setHistory] = useState<string[]>(() => {
    try {
      const stored: unknown = JSON.parse(localStorage.getItem(HISTORY_KEY) ?? '[]')
      return Array.isArray(stored) ? stored.filter((item): item is string => typeof item === 'string').slice(0, 8) : []
    } catch {
      return []
    }
  })
  const [result, setResult] = useState<SearchResponse | null>(null)
  const [searching, setSearching] = useState(false)
  const [done, setDone] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const requestId = useRef(0)
  const composing = useRef(false)

  const updateKeyword = (value: string) => {
    requestId.current++
    setKeyword(value)
    setSearching(false)
    setDone(false)
    setError(null)
    setResult(null)
  }

  const doSearch = (kw: string) => {
    const q = kw.trim()
    if (!q) return
    const id = ++requestId.current
    setError(null)
    setKeyword(q)
    setSearching(true)
    setDone(false)
    setResult(null)
    const newHistory = [q, ...history.filter((h) => h !== q)].slice(0, 8)
    setHistory(newHistory)
    try { localStorage.setItem(HISTORY_KEY, JSON.stringify(newHistory)) } catch { /* Search works without history storage. */ }
    api
      .get<SearchResponse>(`/daily/search?q=${encodeURIComponent(q)}`)
      .then((r) => {
        if (id !== requestId.current) return
        setResult(r)
        setDone(true)
      })
      .catch(() => { if (id === requestId.current) setError('搜索失败，请重试') })
      .finally(() => { if (id === requestId.current) setSearching(false) })
  }

  const hasResult =
    done && result && result.themes.length + result.phrases.length + result.words.length > 0

  return (
    <div className="page page-full">
      <Navbar title="搜索" fallback="/library" />

      <form
        className="search-bar"
        onSubmit={(e) => {
          e.preventDefault()
          if (composing.current) return
          doSearch(keyword)
        }}
      >
        <Search size={16} />
        <input
          value={keyword}
          placeholder="短语 / 单词 / 主题"
          aria-label="搜索短语、单词或主题"
          autoFocus
          onCompositionStart={() => { composing.current = true }}
          onCompositionEnd={() => { composing.current = false }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (composing.current || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229)) {
              e.preventDefault()
            }
          }}
          onChange={(e) => updateKeyword(e.target.value)}
        />
        {keyword && (
          <button type="button" aria-label="清空" onClick={() => updateKeyword('')}>
            <X size={14} />
          </button>
        )}
      </form>

      {!result && !searching && history.length > 0 && (
        <div className="card card--md">
          <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
            <span style={{ fontSize: 14, fontWeight: 600 }}>搜索历史</span>
            <button
              className="hint"
              style={{ fontSize: 13 }}
              onClick={() => {
                setHistory([])
                try { localStorage.removeItem(HISTORY_KEY) } catch { /* History is optional. */ }
              }}
            >
              清空
            </button>
          </div>
          <div className="search-history-tags">
            {history.map((h) => (
              <button key={h} className="chip" onClick={() => doSearch(h)}>
                {h}
              </button>
            ))}
          </div>
        </div>
      )}

      {searching && <LoadingDots />}
      {error && <ErrorState message={error} onRetry={() => doSearch(keyword)} />}

      {done && !error && !hasResult && (
        <EmptyState title="没有找到相关内容" desc={`没有找到 “${keyword}” 相关的内容`} />
      )}

      {hasResult && result && (
        <>
          {result.themes.length > 0 && (
            <>
              <div className="section-title">相关主题 · {result.themes.length}</div>
              {result.themes.map((t) => (
                <button
                  key={t.id}
                  className="search-result-item"
                  onClick={() => navigate(`/detail/${t.content_id}`)}
                >
                  <div className="search-result-item__text">{t.theme_zh}</div>
                  <div className="search-result-item__meaning serif">{t.theme_en}</div>
                  <div className="search-result-item__meta">{t.date}</div>
                </button>
              ))}
            </>
          )}
          {result.phrases.length > 0 && (
            <>
              <div className="section-title">相关短语 · {result.phrases.length}</div>
              {result.phrases.map((p) => (
                <button
                  key={p.id}
                  className="search-result-item"
                  onClick={() =>
                    navigate(`/detail/${p.content_id}`, {
                      state: { focusPhraseId: p.id },
                    })
                  }
                >
                  <div className="search-result-item__text serif">{p.phrase}</div>
                  {p.meaning && <div className="search-result-item__meaning">{p.meaning}</div>}
                  <div className="search-result-item__meta">
                    {p.theme} · {p.date}
                  </div>
                </button>
              ))}
            </>
          )}
          {result.words.length > 0 && (
            <>
              <div className="section-title">相关单词 · {result.words.length}</div>
              {result.words.map((w) => (
                <button
                  key={w.id}
                  className="search-result-item"
                  onClick={() =>
                    navigate(`/detail/${w.content_id}`, { state: { focusWordId: w.id } })
                  }
                >
                  <div className="search-result-item__text serif">{w.word}</div>
                  {w.meaning && <div className="search-result-item__meaning">{w.meaning}</div>}
                  <div className="search-result-item__meta">
                    {w.theme} · {w.date}
                  </div>
                </button>
              ))}
            </>
          )}
        </>
      )}
    </div>
  )
}

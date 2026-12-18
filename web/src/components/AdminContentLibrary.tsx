import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ChevronDown, ChevronUp, Loader2, Pencil, RefreshCw, Search, Sparkles, X, ZoomIn } from 'lucide-react'
import { adminApi } from '../lib/adminApi'
import { relativeDayTag } from '../lib/contentReview'
import { DIFFICULTY_OPTIONS, difficultyMeta, type DifficultyTier } from '../lib/difficulty'
import { useAdminApi } from '../hooks/useAdminApi'
import type {
  AdminLibraryDay,
  AdminLibraryDayTier,
  AdminLibraryDaysResponse,
  AdminLibraryTierPreviewPhrase,
  AdminLibraryTierPreviewWord,
} from '../types/admin'
import AdminCoverPreviewModal, { type CoverPreviewTarget } from './AdminCoverPreviewModal'
import AdminPager from './AdminPager'
import { ErrorState } from './States'
import ThemeCover from './ThemeCover'

const COLLAPSED_PHRASES = 4
const COLLAPSED_WORDS = 5

function LibrarySearch({ query, onSearch }: { query: string; onSearch: (query: string) => void }) {
  const [draft, setDraft] = useState(query)
  const composing = useRef(false)
  return (
    <form
      className="admin-library__search"
      role="search"
      onSubmit={(event) => {
        event.preventDefault()
        if (!composing.current) onSearch(draft.trim())
      }}
    >
      <Search size={17} aria-hidden />
      <input
        aria-label="搜索课程内容"
        placeholder="搜索主题、日期、短语或单词"
        value={draft}
        maxLength={200}
        onChange={(event) => setDraft(event.target.value)}
        onCompositionStart={() => { composing.current = true }}
        onCompositionEnd={() => { composing.current = false }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && (composing.current || event.nativeEvent.isComposing || event.keyCode === 229)) {
            event.preventDefault()
          }
        }}
      />
      {draft && (
        <button
          type="button"
          className="icon-button"
          aria-label="清空内容搜索"
          title="清空"
          onClick={() => { setDraft(''); onSearch('') }}
        >
          <X size={16} />
        </button>
      )}
      <button className="icon-button" type="submit" aria-label="搜索内容" title="搜索">
        <Search size={17} />
      </button>
    </form>
  )
}

function prioritizeMatches<T>(items: T[], normalizedQuery: string, isMatch: (item: T) => boolean): {
  ordered: T[]
  matchedSet: Set<T>
} {
  const matchedSet = new Set<T>()
  if (!normalizedQuery) return { ordered: items, matchedSet }
  const matched: T[] = []
  const rest: T[] = []
  for (const item of items) {
    if (isMatch(item)) {
      matchedSet.add(item)
      matched.push(item)
    } else {
      rest.push(item)
    }
  }
  return { ordered: [...matched, ...rest], matchedSet }
}

export default function AdminContentLibrary({
  onPick,
  onAuditDay,
}: {
  onPick: (date: string, difficulty?: DifficultyTier) => void
  onAuditDay?: (dateStr: string) => void
}) {
  const [params, setParams] = useSearchParams()
  const rawPage = Number(params.get('lib_page') ?? 1)
  const page = Number.isSafeInteger(rawPage) && rawPage > 0 ? rawPage : 1
  const query = params.get('lib_q') ?? ''
  const rawSize = Number(params.get('lib_size') ?? 10)
  const size = [10, 20, 50].includes(rawSize) ? rawSize : 10
  const category = params.get('lib_category') ?? ''
  const difficulty = params.get('lib_difficulty') ?? ''

  const [selectedTiers, setSelectedTiers] = useState<Record<string, DifficultyTier>>({})
  const [expandedDays, setExpandedDays] = useState<Record<string, boolean>>({})
  const [coverPreview, setCoverPreview] = useState<CoverPreviewTarget | null>(null)

  useEffect(() => {
    setSelectedTiers({})
  }, [query, difficulty])

  const filters = new URLSearchParams({ page: String(page), size: String(size) })
  if (query) filters.set('q', query)
  if (category) filters.set('category', category)
  if (difficulty) filters.set('difficulty', difficulty)

  const data = useAdminApi<AdminLibraryDaysResponse>(
    () => adminApi.get(`/admin/content/library/days?${filters}`),
    [page, size, query, category, difficulty],
  )
  const categories = useAdminApi<{ key: string; label: string }[]>(
    () => adminApi.get('/admin/content/categories'),
    [],
  )

  const update = (key: string, value: string) => setParams((previous) => {
    const next = new URLSearchParams(previous)
    if (value) next.set(key, value)
    else next.delete(key)
    if (key !== 'lib_page') next.delete('lib_page')
    return next
  }, { replace: true })

  const result = data.data
  const normalizedQuery = query.trim().toLowerCase()

  const pickDefaultTier = (day: AdminLibraryDay): AdminLibraryDayTier | undefined => {
    if (normalizedQuery) {
      const matched = day.tiers.find((tier) => tier.matched)
      if (matched) return matched
    }
    return day.tiers.find((tier) => tier.difficulty === 'intermediate') ?? day.tiers[0]
  }

  return (
    <section className="admin-panel admin-library" aria-label="已入库课程">
      <div className="admin-section-head">
        <div className="admin-review__title-group">
          <h2>内容库</h2>
          {result && (
            <span className="admin-pill is-neutral">
              共 {result.total} 天 · {result.total_items} 篇
            </span>
          )}
        </div>
        <button className="icon-button" title="刷新内容库" aria-label="刷新内容库" onClick={data.refresh}>
          <RefreshCw size={17} className={data.loading ? 'spin' : undefined} />
        </button>
      </div>

      <div className="admin-library__filters">
        <LibrarySearch key={query} query={query} onSearch={(value) => update('lib_q', value)} />
        <label>
          <span>大主题</span>
          <select
            className="admin-input"
            aria-label="大主题"
            value={category}
            onChange={(event) => update('lib_category', event.target.value)}
          >
            <option value="">全部大主题</option>
            {categories.data?.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}
          </select>
        </label>
        <label>
          <span>难度</span>
          <select
            className="admin-input"
            aria-label="难度"
            value={difficulty}
            onChange={(event) => update('lib_difficulty', event.target.value)}
          >
            <option value="">全部难度</option>
            {DIFFICULTY_OPTIONS.map((opt) => <option key={opt.tier} value={opt.tier}>{opt.shortLabel}</option>)}
          </select>
        </label>
      </div>

      {categories.error && (
        <div className="admin-inline-error" role="alert">
          分类加载失败<button className="text-action" onClick={categories.refresh}>重试</button>
        </div>
      )}

      {data.error ? (
        <ErrorState message={data.error} onRetry={data.refresh} />
      ) : data.loading ? (
        <div className="admin-list-loading" role="status"><Loader2 className="spin" size={20} />加载内容</div>
      ) : result && (
        <>
          {result.items.length === 0 ? (
            <div className="admin-empty">没有符合条件的内容</div>
          ) : (
            <div className="admin-lib-list">
              {result.items.map((day) => {
                const chosenDiff = selectedTiers[day.date]
                const activeTier = day.tiers.find((tier) => tier.difficulty === chosenDiff) ?? pickDefaultTier(day)
                const dayTag = relativeDayTag(day.date)
                const isExpanded = Boolean(expandedDays[day.date])
                const phrases = activeTier?.phrases_preview ?? []
                const words = activeTier?.words_preview ?? []
                const hasMoreItems = phrases.length > COLLAPSED_PHRASES || words.length > COLLAPSED_WORDS

                const phraseMatches = prioritizeMatches<AdminLibraryTierPreviewPhrase>(
                  phrases,
                  normalizedQuery,
                  (p) => p.phrase.toLowerCase().includes(normalizedQuery) || p.meaning.toLowerCase().includes(normalizedQuery),
                )
                const wordMatches = prioritizeMatches<AdminLibraryTierPreviewWord>(
                  words,
                  normalizedQuery,
                  (w) => w.word.toLowerCase().includes(normalizedQuery) || w.meaning.toLowerCase().includes(normalizedQuery),
                )
                const visiblePhrases = isExpanded ? phrases : phraseMatches.ordered.slice(0, COLLAPSED_PHRASES)
                const visibleWords = isExpanded ? words : wordMatches.ordered.slice(0, COLLAPSED_WORDS)
                const introText = activeTier?.introduction || day.introduction

                return (
                  <article key={day.date} data-date={day.date} className="admin-lib-day">
                    <div className="admin-lib-day__head">
                      <div className="admin-lib-day__lead">
                        <button
                          type="button"
                          className="admin-lib-day__cover admin-cover-zoomable"
                          aria-label={`查看大图：${day.date} ${day.theme_zh || '封面'}`}
                          title="点击查看大图"
                          onClick={() => setCoverPreview({
                            theme: day.theme_zh || day.date,
                            category: day.category || 'daily',
                            imageUrl: day.image_url ?? day.effective_image_url,
                            title: `${day.date} · ${day.theme_zh || '未命名主题'}`,
                            subtitle: day.image_url ? '本日专属封面' : '大类默认封面',
                          })}
                        >
                          <ThemeCover
                            theme={day.theme_zh || day.date}
                            category={day.category || 'daily'}
                            imageUrl={day.image_url ?? day.effective_image_url}
                            alt={`${day.date} ${day.theme_zh || '封面'}`}
                            className="admin-lib-day__cover-img"
                            loading="lazy"
                          />
                          <span className="admin-cover-zoomable__badge" aria-hidden>
                            <ZoomIn size={12} />
                          </span>
                        </button>
                        <div className="admin-lib-day__meta">
                          <div className="admin-lib-day__title-row">
                            <strong className="mono admin-day-group__date">{day.date}</strong>
                            {dayTag && (
                              <span className={`admin-day-tag${dayTag === '今日' ? ' is-today' : ''}`}>{dayTag}</span>
                            )}
                            <strong className="admin-lib-day__theme">{day.theme_zh}</strong>
                            {day.category_zh && <span className="admin-pill is-neutral">{day.category_zh}</span>}
                            <span className="admin-pill is-neutral">{day.tiers.length} 档</span>
                          </div>
                          {(activeTier?.theme_en || day.theme_en) && (
                            <span className="muted admin-lib-day__theme-en">
                              {activeTier?.theme_en || day.theme_en}
                            </span>
                          )}
                          {introText && (
                            <p className="admin-lib-day__intro">{introText}</p>
                          )}
                        </div>
                      </div>

                      <div className="admin-lib-day__actions">
                        {onAuditDay && (
                          <button
                            type="button"
                            className="btn btn-outline btn-sm"
                            aria-label={`AI 评审 ${day.date} 三档`}
                            title="AI 评审该日（三档联合）"
                            onClick={() => onAuditDay(day.date)}
                          >
                            <Sparkles size={14} />AI 评审
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          aria-label={`管理 ${day.theme_zh}`}
                          title="管理内容"
                          onClick={() => onPick(day.date, activeTier?.difficulty)}
                        >
                          <Pencil size={14} />管理编辑
                        </button>
                      </div>
                    </div>

                    <div className="admin-lib-day__tiers" role="tablist" aria-label={`${day.date} 难度档位`}>
                      {day.tiers.map((tier) => {
                        const meta = difficultyMeta(tier.difficulty, tier.cefr_level)
                        const isSelected = activeTier?.id === tier.id
                        return (
                          <button
                            key={tier.id}
                            type="button"
                            role="tab"
                            aria-selected={isSelected}
                            className={`admin-lib-tier-tab is-${meta.tier}${isSelected ? ' is-active' : ''}`}
                            onClick={() => setSelectedTiers((prev) => ({ ...prev, [day.date]: tier.difficulty }))}
                          >
                            <span className={`admin-difficulty-pill is-${meta.tier}`}>{meta.badgeText}</span>
                            <span className="admin-lib-tier-tab__counts">
                              {tier.phrase_count} 短语 · {tier.word_count} 词
                            </span>
                            {normalizedQuery && tier.matched && (
                              <span className="admin-lib-tier-tab__match">匹配</span>
                            )}
                          </button>
                        )
                      })}
                    </div>

                    {activeTier && (
                      <div className="admin-lib-day__preview">
                        {phrases.length === 0 && words.length === 0 ? (
                          <div className="admin-lib-day__empty-preview">
                            {activeTier.phrase_count} 短语 · {activeTier.word_count} 单词
                          </div>
                        ) : isExpanded ? (
                          <div className="admin-lib-expanded-grid">
                            {phrases.length > 0 && (
                              <div className="admin-lib-expanded-col">
                                <div className="admin-lib-preview-label">全部短语 ({phrases.length})</div>
                                <ul className="admin-lib-expanded-list">
                                  {phrases.map((p, idx) => (
                                    <li
                                      key={`${p.phrase}-${idx}`}
                                      className={`admin-lib-expanded-item${phraseMatches.matchedSet.has(p) ? ' is-match' : ''}`}
                                    >
                                      <span className="mono admin-lib-expanded-idx">{idx + 1}.</span>
                                      <div>
                                        <strong>{p.phrase}</strong>
                                        {p.meaning && <span className="muted">{p.meaning}</span>}
                                      </div>
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            )}
                            {words.length > 0 && (
                              <div className="admin-lib-expanded-col">
                                <div className="admin-lib-preview-label">全部单词 ({words.length})</div>
                                <ul className="admin-lib-expanded-list">
                                  {words.map((w, idx) => (
                                    <li
                                      key={`${w.word}-${idx}`}
                                      className={`admin-lib-expanded-item${wordMatches.matchedSet.has(w) ? ' is-match' : ''}`}
                                    >
                                      <span className="mono admin-lib-expanded-idx">{idx + 1}.</span>
                                      <div>
                                        <strong>{w.word}</strong>
                                        {w.part_of_speech && <em className="mono">{w.part_of_speech}</em>}
                                        {w.meaning && <span className="muted">{w.meaning}</span>}
                                      </div>
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="admin-lib-preview-rows">
                            {visiblePhrases.length > 0 && (
                              <div className="admin-lib-preview-group">
                                <span className="admin-lib-preview-label">短语 ({activeTier.phrase_count})</span>
                                <div className="admin-lib-chips">
                                  {visiblePhrases.map((p, idx) => (
                                    <span
                                      key={`${p.phrase}-${idx}`}
                                      className={`admin-lib-chip${phraseMatches.matchedSet.has(p) ? ' is-match' : ''}`}
                                    >
                                      <strong>{p.phrase}</strong>
                                      {p.meaning && <span>{p.meaning}</span>}
                                    </span>
                                  ))}
                                </div>
                              </div>
                            )}
                            {visibleWords.length > 0 && (
                              <div className="admin-lib-preview-group">
                                <span className="admin-lib-preview-label">单词 ({activeTier.word_count})</span>
                                <div className="admin-lib-chips">
                                  {visibleWords.map((w, idx) => (
                                    <span
                                      key={`${w.word}-${idx}`}
                                      className={`admin-lib-chip${wordMatches.matchedSet.has(w) ? ' is-match' : ''}`}
                                    >
                                      <strong>{w.word}</strong>
                                      {w.part_of_speech && <em>{w.part_of_speech}</em>}
                                      {w.meaning && <span>{w.meaning}</span>}
                                    </span>
                                  ))}
                                </div>
                              </div>
                            )}
                          </div>
                        )}

                        {(hasMoreItems || isExpanded) && (
                          <div className="admin-lib-day__preview-foot">
                            {hasMoreItems && (
                              <button
                                type="button"
                                className="admin-lib-day__toggle"
                                aria-expanded={isExpanded}
                                onClick={() => setExpandedDays((prev) => ({ ...prev, [day.date]: !isExpanded }))}
                              >
                                {isExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                                {isExpanded
                                  ? '收起词条'
                                  : `展开全部词条 (${activeTier.phrase_count} 短语 · ${activeTier.word_count} 单词)`}
                              </button>
                            )}
                            {isExpanded && (
                              <button
                                type="button"
                                className="text-action"
                                onClick={() => onPick(day.date, activeTier.difficulty)}
                              >
                                编辑完整例句、封面与干扰项
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </article>
                )
              })}
            </div>
          )}

          <div className="admin-library__footer">
            <label>
              每页{' '}
              <select
                className="admin-input"
                aria-label="每页天数"
                value={size}
                onChange={(event) => update('lib_size', event.target.value)}
              >
                {[10, 20, 50].map((value) => <option key={value} value={value}>{value} 天</option>)}
              </select>
            </label>
            <AdminPager
              label="内容库分页"
              unit="天"
              page={result.page}
              pages={result.pages}
              total={result.total}
              onPage={(next) => update('lib_page', String(next))}
            />
          </div>
        </>
      )}

      <AdminCoverPreviewModal preview={coverPreview} onClose={() => setCoverPreview(null)} />
    </section>
  )
}

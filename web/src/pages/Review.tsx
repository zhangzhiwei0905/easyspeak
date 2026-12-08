import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Check, ChevronLeft, ChevronRight, Volume2, ArrowRight } from 'lucide-react'
import { api } from '../lib/api'
import { useApi } from '../hooks/useApi'
import type {
  AchievementFeedback, CalendarDayDetail, ExcludedReviewItem,
  ExcludedReviewListResponse, QuizQuestion, ReviewItem, ReviewOverview,
} from '../types/api'
import { shuffle, todayStr, parseDate } from '../lib/format'
import { speak, stopAudio } from '../lib/audio'
import { useAnswerAudio } from '../hooks/useAnswerAudio'
import { useCompletionAudio } from '../hooks/useCompletionAudio'
import { LoadingDots, ErrorState } from '../components/States'
import { Confirm } from '../components/Toast'
import { toast } from '../lib/toast'
import Navbar from '../components/Navbar'
import PracticeTabs from '../components/PracticeTabs'
import PageHeader from '../components/PageHeader'
import AchievementCelebration from '../components/AchievementCelebration'
import { mergeAchievementFeedback, readAchievementFeedback } from '../lib/achievementFeedback'
import AnswerFeedback from '../components/AnswerFeedback'
import AnswerDetails from '../components/AnswerDetails'
import { ignoreExerciseKey } from '../lib/exerciseKeyboard'
import { activityRequest, archiveActivity, beginMemoryActivity, recordMemoryAnswer, flushMemoryCheckpoints, sealMemoryItem, readActivityValue, persistActivityValue, type MemoryActivityDraft } from '../lib/memoryActivity'

type Mode = 'overview' | 'session' | 'summary'
interface ReviewDraft {
  mode: Mode; entries: QueueEntry[]; entryIdx: number; selectedKey: string | null; submitted: boolean
  reorderWords: string[]; tilePool: { text: string; used: boolean }[]
  itemStats: Record<string, ItemStat>; ratings: { text: string; mastery: number }[]
  achievementFeedback?: AchievementFeedback; pendingBodies: Record<string, unknown>
}

interface QueueEntry {
  item: ReviewItem
  quiz: QuizQuestion
}

interface ItemStat {
  done: number
  correct: number
  total: number
}

const WEEK = ['日', '一', '二', '三', '四', '五', '六']

/** 依正确率映射掌握度（对齐 review.js） */
function masteryFromAccuracy(acc: number): number {
  if (acc >= 1.0) return 4
  if (acc >= 0.7) return 3
  if (acc >= 0.4) return 2
  if (acc > 0) return 1
  return 0
}

export default function Review() {
  const navigate = useNavigate()
  const [mode, setMode] = useState<Mode>('overview')

  /* 会话/总结模式为全屏页，隐藏 tab 栏 */
  useEffect(() => {
    document.body.classList.toggle('no-tabbar', mode !== 'overview')
    return () => document.body.classList.remove('no-tabbar')
  }, [mode])

  /* ===== 总览 ===== */
  const now = parseDate(todayStr())
  const [ym, setYm] = useState({ y: now.getFullYear(), m: now.getMonth() + 1 })
  const [dayDetail, setDayDetail] = useState<CalendarDayDetail | null>(null)
  const [excludedOpen, setExcludedOpen] = useState(false)
  const [excludedLoading, setExcludedLoading] = useState(false)
  const [excludedItems, setExcludedItems] = useState<ExcludedReviewItem[]>([])
  const [excludedErr, setExcludedErr] = useState<string | null>(null)
  const [restoringKey, setRestoringKey] = useState<string | null>(null)

  const overview = useApi<ReviewOverview>(
    () => api.get<ReviewOverview>(`/review/overview?year=${ym.y}&month=${ym.m}`),
    [ym],
  )

  useEffect(() => {
    if (!excludedOpen) return
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setExcludedOpen(false)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [excludedOpen])

  const openExcludedSheet = async () => {
    setExcludedOpen(true)
    setExcludedLoading(true)
    setExcludedErr(null)
    try {
      const res = await api.get<ExcludedReviewListResponse>('/review/excluded')
      setExcludedItems(res.items ?? [])
    } catch (e) {
      setExcludedErr(e instanceof Error ? e.message : '加载失败，请重试')
    } finally {
      setExcludedLoading(false)
    }
  }

  const handleRestoreExcluded = async (item: ExcludedReviewItem) => {
    const key = `${item.item_type}:${item.item_id}`
    if (restoringKey) return
    setRestoringKey(key)
    try {
      await api.post('/review/restore', { item_type: item.item_type, item_id: item.item_id })
      setExcludedItems((prev) => prev.filter((it) => !(it.item_type === item.item_type && it.item_id === item.item_id)))
      toast('已恢复加入复习计划，明天起进入复习')
      overview.refresh()
    } catch (e) {
      toast(e instanceof Error ? e.message : '恢复失败，请重试')
    } finally {
      setRestoringKey(null)
    }
  }

  /* ===== 会话 ===== */
  const [entries, setEntries] = useState<QueueEntry[]>([])
  const [entryIdx, setEntryIdx] = useState(0)
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [submitted, setSubmitted] = useState(false)
  const [reorderWords, setReorderWords] = useState<string[]>([])
  const [tilePool, setTilePool] = useState<{ text: string; used: boolean }[]>([])
  const [itemStats, setItemStats] = useState<Record<string, ItemStat>>({})
  const [ratings, setRatings] = useState<{ text: string; mastery: number }[]>([])
  const [submitting, setSubmitting] = useState(false)
  const [sessionErr, setSessionErr] = useState<string | null>(null)
  const [loadingSession, setLoadingSession] = useState(false)
  const [capabilityNotice, setCapabilityNotice] = useState(false)
  const [confirmExit, setConfirmExit] = useState(false)
  const [achievementFeedback, setAchievementFeedback] = useState<AchievementFeedback>()
  const saving = useRef(false)
  const memory = useRef<MemoryActivityDraft | undefined>(undefined)
  const pendingBodies = useRef<Record<string, unknown>>({})
  const persistReview = (extra: Partial<ReviewDraft> = {}) => {
    persistActivityValue('review', { mode, entries, entryIdx, selectedKey, submitted, reorderWords, tilePool,
      itemStats, ratings, achievementFeedback, pendingBodies: pendingBodies.current, ...extra })
  }
  useEffect(() => {
    if (mode === 'overview' || !entries.length) return
    try { persistReview() } catch { setSessionErr('本地草稿保存失败，请检查设备存储后重试') }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, entries, entryIdx, selectedKey, submitted, reorderWords, tilePool, itemStats, ratings, achievementFeedback])
  const [completionSession, setCompletionSession] = useState(0)
  const playCompletion = useCompletionAudio(`${mode === 'overview' ? 'overview' : 'session'}:${completionSession}`)

  const startReview = async () => {
    setCompletionSession((session) => session + 1)
    setLoadingSession(true)
    setSessionErr(null)
    try {
      const saved = readActivityValue<ReviewDraft>('review')
      const restoreMemory = (items: ReviewItem[]) => {
        memory.current = beginMemoryActivity(items[0]?.review_quizzes[0]?.memory_activity ?? undefined,
          items.map((item) => ({ item_type: item.item_type, item_id: item.id,
            check_ids: item.review_quizzes.flatMap((q) => q.check_id ? [q.check_id] : []) })))
      }
      if (saved?.entries.length) {
        restoreMemory([...new Map(saved.entries.map((e) => [`${e.item.item_type}:${e.item.id}`, e.item])).values()])
        setEntries(saved.entries); setEntryIdx(saved.entryIdx); setSelectedKey(saved.selectedKey)
        setSubmitted(saved.submitted); setReorderWords(saved.reorderWords); setTilePool(saved.tilePool)
        setItemStats(saved.itemStats); setRatings(saved.ratings); setAchievementFeedback(saved.achievementFeedback)
        pendingBodies.current = saved.pendingBodies ?? {}
        const q = saved.entries[saved.entryIdx]?.quiz
        if (q) setReadyQuizId(`${saved.entryIdx}:${q.question_type}:${q.question_id}`)
        setMode(saved.mode === 'summary' ? 'summary' : 'session')
        return
      }
      const settings = { queue_filter: 'due' }
      const request: Record<string, unknown> = activityRequest('review', settings)
      const params = new URLSearchParams({ memory_version: '2', activity_id: String(request.activity_id),
        queue_filter: 'due' })
      const due = await api.get<{ items: ReviewItem[] }>(`/review/due?${params}`)
      restoreMemory(due.items)
      const withQuiz = due.items.filter((it) => it.review_quizzes.length > 0)
      if (withQuiz.length === 0) {
        archiveActivity('request:review')
        toast('今天没有可复习的内容')
        setLoadingSession(false)
        return
      }
      // 展平成逐题队列 → 整体洗牌 → 相邻同项尽量错开
      let queue: QueueEntry[] = withQuiz.flatMap((item) =>
        item.review_quizzes.map((quiz) => ({ item, quiz })),
      )
      queue = shuffle(queue)
      for (let i = 1; i < queue.length; i++) {
        if (queue[i].item.id === queue[i - 1].item.id) {
          const j = queue.findIndex(
            (q, k) => k > i && q.item.id !== queue[i].item.id,
          )
          if (j > -1) {
            ;[queue[i], queue[j]] = [queue[j], queue[i]]
          }
        }
      }
      const stats: Record<string, ItemStat> = {}
      withQuiz.forEach((it) => {
        stats[`${it.item_type}:${it.id}`] = { done: 0, correct: 0, total: it.review_quizzes.length }
      })
      pendingBodies.current = {}
      persistActivityValue('review', { mode: 'session', entries: queue, entryIdx: 0, selectedKey: null,
        submitted: false, reorderWords: [], tilePool: [], itemStats: stats, ratings: [], pendingBodies: {} })
      setEntries(queue)
      setEntryIdx(0)
      setItemStats(stats)
      setRatings([])
      setAchievementFeedback(undefined)
      setSelectedKey(null)
      setSubmitted(false)
      setMode('session')
    } catch (e) {
      setSessionErr(e instanceof Error ? e.message : '加载失败')
    } finally {
      setLoadingSession(false)
    }
  }

  const current = entries[entryIdx]
  const quiz = current?.quiz
  const answerAudio = useAnswerAudio(`${mode}:${entryIdx}`, current?.item.text ?? '')

  // 交互题的槽位状态（reorder / word_select）
  const answerText = useMemo(() => {
    if (!quiz) return ''
    return quiz.accepted_answers[0] || ''
  }, [quiz])

  const setupReorder = useMemo(() => {
    if (!quiz || (quiz.interaction_type !== 'reorder' && quiz.interaction_type !== 'word_select'))
      return false
    return answerText.length > 0
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quiz?.question_id, entryIdx])

  // 当前题就绪时初始化词块
  const [readyQuizId, setReadyQuizId] = useState<string | null>(null)
  const currentQuizId = quiz ? `${entryIdx}:${quiz.question_type}:${quiz.question_id}` : null
  if (
    quiz &&
    setupReorder &&
    readyQuizId !== currentQuizId &&
    !submitted
  ) {
    setReadyQuizId(currentQuizId)
    setReorderWords([])
    setTilePool(
      shuffle(
        quiz.options.length > 0
          ? quiz.options.map((o) => o.text)
          : answerText.split(' '),
      ).map((text) => ({ text, used: false })),
    )
  }
  if (quiz && !setupReorder && readyQuizId !== currentQuizId && !submitted) {
    setReadyQuizId(currentQuizId)
  }

  const currentAnswerWords = answerText.split(' ')
  const slotsFilled = reorderWords.length === currentAnswerWords.length
  const reorderCorrect =
    slotsFilled &&
    reorderWords.join(' ').toLowerCase().replace(/\s+/g, ' ').trim() ===
      answerText.toLowerCase().replace(/\s+/g, ' ').trim()

  /* 提交当前题并推进 */
  const advance = async () => {
    if (!current || !submitted || saving.current) return
    stopAudio()
    const itemId = current.item.id
    const itemKey = `${current.item.item_type}:${itemId}`
    const stat = itemStats[itemKey]
    const isCorrect = submitted && quizTypeCorrect()

    const nextStats = { ...itemStats }
    nextStats[itemKey] = {
      ...stat,
      done: stat.done + 1,
      correct: stat.correct + (isCorrect ? 1 : 0),
    }
    setSessionErr(null)

    // 该项全部答完 → 提交掌握度
    if (nextStats[itemKey].done >= nextStats[itemKey].total) {
      const acc = nextStats[itemKey].correct / nextStats[itemKey].total
      const mastery = memory.current ? (nextStats[itemKey].correct === nextStats[itemKey].total ? 4 : 0) : masteryFromAccuracy(acc)
      saving.current = true
      setSubmitting(true)
      try {
        if (!pendingBodies.current[itemKey]) {
          const envelope = await sealMemoryItem(memory.current, current.item.item_type, itemId, api.post)
          pendingBodies.current[itemKey] = { item_type: current.item.item_type, item_id: itemId, mastery,
            ...(envelope ? { memory: envelope } : {}) }
        }
        persistReview()
        const response = await api.post<{ capability_refresh?: boolean }>('/review/complete', pendingBodies.current[itemKey])
        // Receipts describe accepted evidence, not current state. Refetch instead of applying old projections.
        if (response.capability_refresh) setCapabilityNotice(true)
        setAchievementFeedback((previous) => mergeAchievementFeedback(previous, readAchievementFeedback(response)))
      } catch {
        setSessionErr('保存失败，答案已保留，请重试')
        return
      } finally {
        saving.current = false
        setSubmitting(false)
      }
    }

    try {
      persistReview({ itemStats: nextStats, selectedKey: null, submitted: false, reorderWords: [],
        entryIdx: entryIdx + 1 < entries.length ? entryIdx + 1 : entryIdx,
        mode: entryIdx + 1 < entries.length ? 'session' : 'summary',
        ratings: nextStats[itemKey].done >= nextStats[itemKey].total
          ? [...ratings, { text: current.item.text, mastery: memory.current
            ? (nextStats[itemKey].correct === nextStats[itemKey].total ? 4 : 0)
            : masteryFromAccuracy(nextStats[itemKey].correct / nextStats[itemKey].total) }] : ratings })
    } catch { setSessionErr('结果已确认，但本地确认保存失败，请重试'); return }
    if (nextStats[itemKey].done >= nextStats[itemKey].total) {
      const mastery = memory.current ? (nextStats[itemKey].correct === nextStats[itemKey].total ? 4 : 0)
        : masteryFromAccuracy(nextStats[itemKey].correct / nextStats[itemKey].total)
      setRatings((r) => [...r, { text: current.item.text, mastery }])
    }
    setItemStats(nextStats)
    setSelectedKey(null)
    setSubmitted(false)
    setReorderWords([])
    if (entryIdx + 1 < entries.length) {
      setEntryIdx(entryIdx + 1)
    } else {
      setMode('summary')
      void playCompletion()
    }
  }

  const quizTypeCorrect = (): boolean => {
    if (!quiz) return false
    if (quiz.interaction_type === 'choice' || quiz.interaction_type === 'listening_choice') {
      const sel = quiz.options.find((o) => o.key === selectedKey)
      return !!sel?.is_answer
    }
    return reorderCorrect
  }

  const tapTile = (i: number) => {
    if (tilePool[i].used || submitted || reorderWords.length >= currentAnswerWords.length) return
    const nextWords = [...reorderWords, tilePool[i].text]
    setReorderWords(nextWords)
    setTilePool(tilePool.map((t, j) => (j === i ? { ...t, used: true } : t)))
  }

  const tapSlotWord = (i: number) => {
    if (submitted) return
    const word = reorderWords[i]
    const nextWords = reorderWords.filter((_, j) => j !== i)
    setReorderWords(nextWords)
    const tileIndex = tilePool.findIndex((t) => t.used && t.text === word)
    setTilePool(tilePool.map((t, index) => index === tileIndex ? { ...t, used: false } : t))
  }

  const submitAnswer = () => {
    if (!quiz || submitted || saving.current || (setupReorder ? !slotsFilled : !selectedKey)) return
    const ok = quizTypeCorrect()
    try {
      const answer = setupReorder ? reorderWords.join(' ') : quiz.options.find((o) => o.key === selectedKey)?.text ?? ''
      if (quiz.check_id) recordMemoryAnswer(memory.current, { check_id: quiz.check_id, answer }, !ok)
      persistReview({ submitted: true })
    } catch { setSessionErr('无法保存首次回答，请检查设备存储后重试'); return }
    if (!answerAudio.start(ok)) return
    void flushMemoryCheckpoints(memory.current, api.post).catch(() => { /* Exact early receipt is retried before finalizing. */ })
    setSubmitted(true)
    if (navigator.vibrate) navigator.vibrate(ok ? 15 : 40)
  }

  const keyHandlerRef = useRef<(event: KeyboardEvent) => void>(() => {})
  keyHandlerRef.current = (event: KeyboardEvent) => {
    if (event.key !== 'Enter' || ignoreExerciseKey(event) || confirmExit) return
    if (mode !== 'session' || !quiz || submitting) return
    event.preventDefault()
    if (submitted) void answerAudio.advance(advance)
    else submitAnswer()
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => keyHandlerRef.current(event)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  /* ===== 渲染：总览 ===== */
  if (mode === 'overview') {
    const ov = overview.data
    const hasSavedDraft = !!readActivityValue<ReviewDraft>('review')
    return (
      <div className="page">
        <PageHeader title="练习" subtitle="让学过的表达，留得更久。" />
        <PracticeTabs />

        {overview.loading && <LoadingDots />}
        {overview.error && overview.error !== '__AUTH__' && (
          <ErrorState message={overview.error} onRetry={overview.refresh} />
        )}

        {ov && !overview.error && (
          <>
            <section className="practice-start">
              <div><div className="muted">今日待复习</div><strong>{ov.due_count}<small>项</small></strong></div>
              {ov.due_count > 0 || hasSavedDraft
                ? <button className="btn btn-primary" onClick={() => void startReview()} disabled={loadingSession || ov.policy_mode === 'frozen'}>{loadingSession ? '准备中…' : hasSavedDraft ? '继续复习' : '开始复习'} <ArrowRight size={17} /></button>
                : <span className="muted">{ov.memory ? '今天没有到期检验' : '今天已完成，明天继续'}</span>}
            </section>
            {ov.policy_mode === 'frozen' && <p role="status">复习功能维护中，暂不接受新练习。</p>}
            {sessionErr && <div className="save-status save-status--error" role="alert">{sessionErr}</div>}
            {capabilityNotice && <p role="status" className="muted">记忆版本已更新，已重新获取当前状态；本轮已确认的首次回答保持不变。</p>}
            <div className="practice-overview-grid">
            <section>
            <h2>记忆状态</h2>
            <div>
              {(ov.memory ? [
                { label: '巩固中', n: ov.memory.consolidating, color: 'var(--color-primary)' },
                { label: '已掌握', n: ov.memory.mastered, color: 'var(--color-success)' },
              ] : [
                { label: '巩固中', n: ov.memory_summary.forgetting_count + ov.memory_summary.consolidating_count, color: 'var(--color-primary)' },
                { label: '已掌握', n: ov.memory_summary.mastered_count, color: 'var(--color-success)' },
              ]).map((r) => (
                <div className="mem-row" key={r.label}>
                  <span className="mem-row__dot" style={{ background: r.color }} />
                  <span className="mem-row__label">{r.label}</span>
                  <span className="mem-row__count" style={{ color: r.color }}>{r.n.toLocaleString('zh-CN')}</span>
                </div>
              ))}
            </div>
            {(ov.excluded_count ?? 0) > 0 && (
              <button
                type="button"
                className="review-excluded-btn"
                onClick={() => void openExcludedSheet()}
              >
                <span>已标记免复习（{ov.excluded_count} 项）</span>
                <span>管理</span>
              </button>
            )}
            {!!ov.review_schedule?.length && (
              <div className="review-schedule">
                <h3>复习节奏</h3>
                <dl>
                  {ov.review_schedule.map((row) => (
                    <div key={row.interval_days}>
                      <dt>{row.interval_days} 天后</dt>
                      <dd>{row.count.toLocaleString('zh-CN')}<small>项</small></dd>
                    </div>
                  ))}
                </dl>
              </div>
            )}
            </section>
            <section>
            <h2>复习日历</h2>
            <div className="review-cal">
              <div className="cal__head">
                <span className="cal__title">
                  {ym.y}年{ym.m}月
                </span>
                <span className="cal__navs">
                  <button
                    aria-label="上个月"
                    onClick={() =>
                      setYm((p) => (p.m === 1 ? { y: p.y - 1, m: 12 } : { ...p, m: p.m - 1 }))
                    }
                  >
                    <ChevronLeft size={17} />
                  </button>
                  <button
                    aria-label="下个月"
                    onClick={() =>
                      setYm((p) => (p.m === 12 ? { y: p.y + 1, m: 1 } : { ...p, m: p.m + 1 }))
                    }
                  >
                    <ChevronRight size={17} />
                  </button>
                </span>
              </div>
              <div className="cal__week">
                {WEEK.map((w) => (
                  <span key={w}>{w}</span>
                ))}
              </div>
              <div className="cal__grid">
                {buildCalendar(ov.calendar_dates, ym).map((cell, i) =>
                  cell === null ? (
                    <span key={`e${i}`} className="cal__day is-off" />
                  ) : (
                    <button
                      key={cell.detail.date}
                      className={`cal__day review-cal__day${cell.isToday ? ' is-today' : ''}${
                        cell.detail.reviewed > 0 ? ' is-studied' : ''
                      }`}
                      onClick={() => (cell.detail.has_content || cell.detail.reviewed ? setDayDetail(cell.detail) : null)}
                    >
                      {Number(cell.detail.date.slice(8, 10))}
                      {cell.detail.reviewed > 0 && <i className="cal__dot" />}
                    </button>
                  ),
                )}
              </div>
            </div>
            </section>
            </div>
          </>
        )}

        {dayDetail && (
          <div className="sheet-mask" onClick={() => setDayDetail(null)}>
            <div className="sheet" onClick={(e) => e.stopPropagation()}>
              <div className="cal__head">
                <span className="cal__title">{dayDetail.date}</span>
                <button className="hint" onClick={() => setDayDetail(null)}>✕</button>
              </div>
              {dayDetail.reviewed > 0 && (
                <>
                  <div className="section-title section-title--plain" style={{ marginTop: 8, fontSize: 15 }}>当日复习</div>
                  <div className="row" style={{ gap: 18, flexWrap: 'wrap', fontSize: 13 }}>
                    <span>{dayDetail.reviewed_count} 项复习</span>
                    <span>平均掌握度 {dayDetail.avg_mastery.toFixed(1)}/4</span>
                    <span>短语 {dayDetail.review_phrase_count} / 单词 {dayDetail.review_word_count}</span>
                  </div>
                </>
              )}
              {dayDetail.has_content && (
                <>
                  <div className="section-title section-title--plain" style={{ marginTop: 14, fontSize: 15 }}>当日新内容</div>
                  <div className="row" style={{ gap: 18, flexWrap: 'wrap', fontSize: 13 }}>
                    <span>{dayDetail.theme_zh}</span>
                    <span>{dayDetail.phrase_count} 个短语 · {dayDetail.word_count} 个单词</span>
                    {dayDetail.first_pass_rate !== null && <span>一次通过 {Math.round(dayDetail.first_pass_rate)}%</span>}
                  </div>
                </>
              )}
              {!dayDetail.reviewed && !dayDetail.has_content && (
                <div className="hint" style={{ textAlign: 'center', padding: 20 }}>该日暂无学习记录</div>
              )}
            </div>
          </div>
        )}

        {excludedOpen && (
          <div className="sheet-mask" onClick={() => setExcludedOpen(false)}>
            <div
              className="sheet"
              role="dialog"
              aria-modal="true"
              aria-label="已标记免复习内容"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="cal__head">
                <span className="cal__title">已标记免复习</span>
                <button type="button" className="hint" aria-label="关闭" onClick={() => setExcludedOpen(false)}>✕</button>
              </div>
              <p className="hint" style={{ fontSize: 13, marginTop: 4 }}>
                这些内容已在学习中标记为「已掌握」，不会出现在待复习队列中。
              </p>
              {excludedLoading && <LoadingDots />}
              {excludedErr && <ErrorState message={excludedErr} onRetry={() => void openExcludedSheet()} />}
              {!excludedLoading && !excludedErr && excludedItems.length === 0 && (
                <div className="hint" style={{ textAlign: 'center', padding: 20 }}>暂无免复习内容</div>
              )}
              {!excludedLoading && !excludedErr && excludedItems.length > 0 && (
                <div className="review-excluded-list">
                  {excludedItems.map((item) => {
                    const key = `${item.item_type}:${item.item_id}`
                    return (
                      <div key={key} className="review-excluded-item">
                        <div className="review-excluded-item__copy">
                          <strong>{item.text}</strong>
                          <span>{item.meaning || (item.item_type === 'phrase' ? '短语' : '单词')}</span>
                        </div>
                        <button
                          type="button"
                          className="btn btn-outline review-excluded-item__btn"
                          disabled={restoringKey === key}
                          onClick={() => void handleRestoreExcluded(item)}
                        >
                          {restoringKey === key ? '恢复中…' : '恢复复习'}
                        </button>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    )
  }

  /* ===== 渲染：会话 ===== */
  if (mode === 'session' && current && quiz) {
    const isChoice = quiz.interaction_type === 'choice' || quiz.interaction_type === 'listening_choice'
    const isReorder = !isChoice
    const correctOption = quiz.options.find((o) => o.is_answer)
    return (
      <div className="page page-full focus-page">
        <Navbar title="复习测验" backLabel="退出复习" onBack={() => setConfirmExit(true)} />

        <div>
          <div className="row" style={{ justifyContent: 'space-between', marginBottom: 6 }}>
            <span className="hint mono" style={{ fontSize: 13 }}>
              第 {entryIdx + 1} / {entries.length} 题
            </span>
            <span className="tag">
              {current.item.item_type === 'phrase' ? '短语' : '单词'}
            </span>
          </div>
          <div className="track">
            <div
              className={`fill${submitted ? ' is-bump' : ''}`}
              style={{ width: `${((entryIdx + 1) / entries.length) * 100}%` }}
            />
          </div>
        </div>

        <div
          className={`quiz-card-main anim-in${submitted ? (quizTypeCorrect() ? ' is-ok' : ' is-bad') : ''}`}
          key={`${quiz.question_id}-${entryIdx}`}
        >
          <span className="type-badge">{current.item.item_type === 'phrase' ? '口语表达' : '单词'}</span>

          {quiz.interaction_type === 'listening_choice' && (
            <div className="audio-area">
              <button
                className="audio-btn"
                aria-label="播放发音"
                onClick={() => speak(quiz.tts_text || current.item.text)}
              >
                <Volume2 size={24} />
              </button>
              <span className="audio-label">点击重新播放</span>
            </div>
          )}

          <div className="prompt" style={{ textAlign: isReorder ? 'left' : 'center' }}>
            {quiz.prompt}
          </div>

          {isChoice && (
            <div className="opts">
              {quiz.options.map((opt) => {
                const isSel = selectedKey === opt.key
                const isAns = submitted && opt.is_answer
                const isWrong = submitted && isSel && !opt.is_answer
                const isDim = submitted && !isSel && !opt.is_answer
                return (
                  <button
                    key={opt.key}
                    className={`opt${isSel && !submitted ? ' is-selected' : ''}${isAns ? ' is-correct' : ''}${isWrong ? ' is-wrong' : ''}${isDim ? ' is-dim' : ''}`}
                    disabled={submitted}
                    onClick={() => setSelectedKey(opt.key)}
                  >
                    <span className="opt__key">{opt.key}</span>
                    <span className="opt__text">{opt.text}</span>
                  </button>
                )
              })}
            </div>
          )}

          {isReorder && (
            <>
              <div className="word-row__label">已选答案（点击可撤回）</div>
              <div className="slots">
                {reorderWords.map((w, i) => (
                  <button
                    key={i}
                    className={`slot${submitted ? (reorderCorrect ? ' is-correct' : ' is-wrong') : ''}`}
                    onClick={() => tapSlotWord(i)}
                  >
                    {w}
                  </button>
                ))}
                {reorderWords.length === 0 && (
                  <span className="hint" style={{ fontSize: 13 }}>选择词块</span>
                )}
              </div>
              <div className="tiles">
                {tilePool.map((t, i) => (
                  <button key={i} className="tile" disabled={t.used} onClick={() => tapTile(i)}>
                    {t.text}
                  </button>
                ))}
              </div>
            </>
          )}

          {submitted && (
            <AnswerFeedback
              correct={quizTypeCorrect()}
              title={quizTypeCorrect() ? '答对了' : isChoice ? '答错了' : '再看看'}
            >
              {!quizTypeCorrect() && (
                <div className="feedback__sub serif">
                  {isChoice ? `正确答案：${correctOption?.text ?? ''}` : answerText}
                </div>
              )}
              <AnswerDetails meaning={quiz.meaning ?? current.item.meaning} explanation={quiz.explanation}
                hint={quiz.question_type === 'word_phonetic_choice' ? quiz.hint : undefined} />
            </AnswerFeedback>
          )}

          {sessionErr && <div className="save-status save-status--error" role="alert">{sessionErr}</div>}
          <div className="focus-actions">
          {!submitted && (
            <button
              className="btn btn-primary btn-block"
              disabled={isChoice ? !selectedKey : !slotsFilled}
              onClick={submitAnswer}
            >
              提交答案
            </button>
          )}
          {submitted && (
            <button
              className={`btn btn-primary btn-block${submitting ? '' : ' btn-wiggle'}`}
              disabled={submitting}
              onClick={() => void answerAudio.advance(advance)}
            >
              {submitting ? '保存中…' : sessionErr ? '重试保存' : '继续'}
            </button>
          )}
          </div>
        </div>
        {confirmExit && <Confirm title="退出本轮复习？" desc="本轮题目和首次回答已保存在此设备，下次可以继续。" confirmText="退出"
          onCancel={() => setConfirmExit(false)} onConfirm={() => { setConfirmExit(false); setMode('overview'); overview.refresh() }} />}
      </div>
    )
  }

  /* ===== 渲染：总结 ===== */
  const avg = ratings.length
    ? ratings.reduce((s, r) => s + r.mastery, 0) / ratings.length
    : 0
  const label =
    avg >= 3.5 ? '太棒了！' : avg >= 2.5 ? '不错哦！' : avg >= 1.5 ? '继续加油' : '需要复习'
  const distLabels: Record<number, string> = {
    0: '完全忘了',
    1: '有点印象',
    2: '想起来了',
    3: '比较熟悉',
    4: '完全掌握',
  }

  return (
    <div className="page page-full focus-page">
      <div className="result-hero">
        <div className="result-hero__completion-mark"><Check size={30} strokeWidth={2.5} aria-hidden /></div>
        <div className="result-hero__title" style={{ marginTop: 16 }}>复习完成！</div>
        <div className="muted" style={{ fontSize: 'var(--fs-caption)' }}>
          {memory.current ? '本轮首次回答已保存；是否晋级以服务器当前记忆状态为准。' : `平均掌握度 ${avg.toFixed(1)} / 4 · ${label}`}
        </div>
      </div>

      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {(memory.current ? [4, 0] : [4, 3, 2, 1, 0]).map((lv) => {
          const n = ratings.filter((r) => r.mastery === lv).length
          return (
            <div className="prog-card__row" key={lv}>
              <span className="prog-card__label" style={{ width: 62 }}>{memory.current ? (lv === 4 ? '本轮全对' : '需要巩固') : distLabels[lv]}</span>
              <div className="track grow">
                <div
                  className="fill"
                  style={{ width: `${ratings.length ? (n / ratings.length) * 100 : 0}%` }}
                />
              </div>
              <span className="prog-card__val">{n}</span>
            </div>
          )
        })}
      </div>

      <AchievementCelebration feedback={achievementFeedback} />

      <button className="btn btn-primary btn-block btn-lg" onClick={() => {
        try { archiveActivity('review'); archiveActivity('request:review') }
        catch { setSessionErr('本地确认保存失败'); return }
        void startReview()
      }}>
        再来一轮
      </button>
      <button className="btn btn-ghost btn-block" onClick={() => navigate('/practice/quiz', { replace: true })}>
        去测一测 <ArrowRight size={15} />
      </button>
      <button className="btn btn-outline btn-block" onClick={() => {
         try { archiveActivity('review'); archiveActivity('request:review') } catch { setSessionErr('本地确认保存失败'); return }
         setMode('overview'); overview.refresh()
       }}>
        返回
      </button>
    </div>
  )
}

function buildCalendar(details: CalendarDayDetail[], ym: { y: number; m: number }) {
  const firstDay = new Date(ym.y, ym.m - 1, 1).getDay()
  const days = new Date(ym.y, ym.m, 0).getDate()
  const today = todayStr()
  const cells: (null | { detail: CalendarDayDetail; isToday: boolean })[] = [
    ...Array.from({ length: firstDay }, () => null),
    ...Array.from({ length: days }, (_, i) => {
      const date = `${ym.y}-${String(ym.m).padStart(2, '0')}-${String(i + 1).padStart(2, '0')}`
      const detail = details.find((d) => d.date === date)
      return detail ? { detail, isToday: date === today } : null
    }),
  ]
  return cells
}

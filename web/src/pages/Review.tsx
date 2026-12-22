import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ChevronLeft, ChevronRight, Volume2, ArrowRight, CheckCircle2 } from 'lucide-react'
import { api } from '../lib/api'
import { useApi } from '../hooks/useApi'
import type {
  AchievementFeedback, CalendarDayDetail, ExcludedReviewItem,
  ExcludedReviewListResponse, QuizResult, QuizResultItem, ReviewItem, ReviewOverview,
} from '../types/api'
import { shuffle, todayStr, parseDate, quizTypeMeta } from '../lib/format'
import { buildInterleavedReviewQueue, type ReviewQueueEntry } from '../lib/reviewQueue'
import { speak, stopAudio } from '../lib/audio'
import { useAnswerAudio } from '../hooks/useAnswerAudio'
import { useCompletionAudio } from '../hooks/useCompletionAudio'
import { LoadingDots, ErrorState } from '../components/States'
import { Confirm } from '../components/Toast'
import { toast } from '../lib/toast'
import Navbar from '../components/Navbar'
import PracticeTabs from '../components/PracticeTabs'
import PageHeader from '../components/PageHeader'
import QuizResultBoard from '../components/QuizResultBoard'
import { mergeAchievementFeedback, readAchievementFeedback } from '../lib/achievementFeedback'
import AnswerFeedback from '../components/AnswerFeedback'
import AnswerDetails from '../components/AnswerDetails'
import DoubleClickLookupText from '../components/DoubleClickLookupText'
import { isFinePointer } from '../lib/lookupSelection'
import { ignoreExerciseKey } from '../lib/exerciseKeyboard'
import {
  activityStorageKey, beginMemoryActivity, recordMemoryAnswer, flushMemoryCheckpoints,
  sealMemoryItem, sealMemoryReviewMastered30d, type MemoryActivityDraft,
} from '../lib/memoryActivity'

type Mode = 'overview' | 'session' | 'summary'

interface ItemStat {
  done: number
  correct: number
  total: number
}

interface PendingReviewSkip {
  itemKey: string
  item: ReviewItem
  body: Record<string, unknown>
  entriesSnapshot: ReviewQueueEntry[]
  entryIdxSnapshot: number
  itemStatsSnapshot: Record<string, ItemStat>
  timerId?: number
}

const WEEK = ['日', '一', '二', '三', '四', '五', '六']
const REVIEW_BATCH_OPTIONS = [15, 20, 30] as const
type ReviewBatchSize = (typeof REVIEW_BATCH_OPTIONS)[number]
const REVIEW_BATCH_STORAGE_KEY = 'easyspeak_review_batch_size'

function readReviewBatchSize(): ReviewBatchSize {
  try {
    const raw = Number(localStorage.getItem(REVIEW_BATCH_STORAGE_KEY))
    if (REVIEW_BATCH_OPTIONS.includes(raw as ReviewBatchSize)) {
      return raw as ReviewBatchSize
    }
  } catch {
    /* ignore storage errors */
  }
  return 20
}

function newReviewActivityId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID()
    }
  } catch {
    /* fallback below */
  }
  return `review-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

function clearStoredReviewKeys(activityId?: string) {
  try {
    localStorage.removeItem(activityStorageKey('review'))
    localStorage.removeItem(activityStorageKey('request:review'))
    if (activityId) {
      localStorage.removeItem(activityStorageKey(`memory:${activityId}`))
    }
  } catch {
    /* ignore storage errors */
  }
}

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
  const [batchSize, setBatchSize] = useState<ReviewBatchSize>(readReviewBatchSize)

  const selectBatchSize = (size: ReviewBatchSize) => {
    setBatchSize(size)
    try {
      localStorage.setItem(REVIEW_BATCH_STORAGE_KEY, String(size))
    } catch {
      /* ignore storage errors */
    }
  }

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
  const [entries, setEntries] = useState<ReviewQueueEntry[]>([])
  const [entryIdx, setEntryIdx] = useState(0)
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [submitted, setSubmitted] = useState(false)
  const [reorderWords, setReorderWords] = useState<string[]>([])
  const [tilePool, setTilePool] = useState<{ text: string; used: boolean }[]>([])
  const [itemStats, setItemStats] = useState<Record<string, ItemStat>>({})
  const [reviewDetails, setReviewDetails] = useState<QuizResultItem[]>([])
  const [sessionDurationSeconds, setSessionDurationSeconds] = useState<number | undefined>(undefined)
  const [submitting, setSubmitting] = useState(false)
  const [sessionErr, setSessionErr] = useState<string | null>(null)
  const [loadingSession, setLoadingSession] = useState(false)
  const [capabilityNotice, setCapabilityNotice] = useState(false)
  const [confirmExit, setConfirmExit] = useState(false)
  const [achievementFeedback, setAchievementFeedback] = useState<AchievementFeedback>()
  const [undoSkip, setUndoSkip] = useState<PendingReviewSkip | null>(null)
  const [skippedMasteredCount, setSkippedMasteredCount] = useState(0)
  const [failedSkipBodies, setFailedSkipBodies] = useState<Array<{ key: string; text: string; body: Record<string, unknown> }>>([])
  const saving = useRef(false)
  const memory = useRef<MemoryActivityDraft | undefined>(undefined)
  const pendingBodies = useRef<Record<string, unknown>>({})
  const pendingSkipRef = useRef<PendingReviewSkip | null>(null)
  const skipFlushPromiseRef = useRef<Promise<void>>(Promise.resolve())
  const sessionStartedAt = useRef<number>(Date.now())
  const scrollRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    clearStoredReviewKeys()
  }, [])
  useEffect(() => {
    scrollRef.current?.scrollTo(0, 0)
  }, [mode, entryIdx])
  const [completionSession, setCompletionSession] = useState(0)
  const playCompletion = useCompletionAudio(`${mode === 'overview' ? 'overview' : 'session'}:${completionSession}`)

  const commitSkipBody = async (itemKey: string, text: string, body: Record<string, unknown>) => {
    try {
      const response = await api.post<{ capability_refresh?: boolean }>('/review/complete', body)
      if (response.capability_refresh) setCapabilityNotice(true)
      setAchievementFeedback((previous) => mergeAchievementFeedback(previous, readAchievementFeedback(response)))
      setFailedSkipBodies((prev) => prev.filter((item) => item.key !== itemKey))
    } catch {
      setFailedSkipBodies((prev) => (
        prev.some((item) => item.key === itemKey)
          ? prev
          : [...prev, { key: itemKey, text, body }]
      ))
      setSessionErr('跳过记录保存失败，请点击重试')
    }
  }

  const flushPendingSkip = () => {
    const pending = pendingSkipRef.current
    if (!pending) return skipFlushPromiseRef.current
    if (pending.timerId !== undefined) window.clearTimeout(pending.timerId)
    pendingSkipRef.current = null
    setUndoSkip(null)
    const run = skipFlushPromiseRef.current.then(() =>
      commitSkipBody(pending.itemKey, pending.item.text, pending.body),
    )
    skipFlushPromiseRef.current = run
    return run
  }

  const retryFailedSkips = async () => {
    const snapshot = [...failedSkipBodies]
    if (!snapshot.length || saving.current) return
    saving.current = true
    setSubmitting(true)
    setSessionErr(null)
    try {
      for (const entry of snapshot) {
        await commitSkipBody(entry.key, entry.text, entry.body)
      }
    } finally {
      saving.current = false
      setSubmitting(false)
    }
  }

  useEffect(() => {
    const onPageHide = () => {
      void flushPendingSkip()
    }
    window.addEventListener('pagehide', onPageHide)
    return () => {
      window.removeEventListener('pagehide', onPageHide)
      void flushPendingSkip()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const startReview = async () => {
    setCompletionSession((session) => session + 1)
    setLoadingSession(true)
    setSessionErr(null)
    try {
      await flushPendingSkip()
      await skipFlushPromiseRef.current
      clearStoredReviewKeys(memory.current?.context.activity_id)
      const activityId = newReviewActivityId()
      const params = new URLSearchParams({
        memory_version: '2',
        activity_id: activityId,
        queue_filter: 'due',
        limit: String(batchSize),
      })
      const due = await api.get<{ items: ReviewItem[] }>(`/review/due?${params}`)
      const withQuiz = due.items.filter((it) => it.review_quizzes.length > 0)
      if (withQuiz.length === 0) {
        memory.current = undefined
        toast('今天没有可复习的内容')
        setMode('overview')
        overview.refresh()
        return
      }
      memory.current = beginMemoryActivity(
        withQuiz[0]?.review_quizzes[0]?.memory_activity ?? undefined,
        withQuiz.map((item) => ({
          item_type: item.item_type,
          item_id: item.id,
          check_ids: item.review_quizzes.flatMap((q) => q.check_id ? [q.check_id] : []),
        })),
      )
      // 跨词条打乱并交错编排，保证同一词条不连续出现，且所有题型答完才进入下一区间
      const queue = buildInterleavedReviewQueue(withQuiz)
      const stats: Record<string, ItemStat> = {}
      withQuiz.forEach((it) => {
        stats[`${it.item_type}:${it.id}`] = { done: 0, correct: 0, total: it.review_quizzes.length }
      })
      pendingBodies.current = {}
      pendingSkipRef.current = null
      skipFlushPromiseRef.current = Promise.resolve()
      sessionStartedAt.current = Date.now()
      setEntries(queue)
      setEntryIdx(0)
      setItemStats(stats)
      setReviewDetails([])
      setUndoSkip(null)
      setSkippedMasteredCount(0)
      setFailedSkipBodies([])
      setSessionDurationSeconds(undefined)
      setAchievementFeedback(undefined)
      setSelectedKey(null)
      setSubmitted(false)
      setReorderWords([])
      setTilePool([])
      setReadyQuizId(null)
      setMode('session')
    } catch (e) {
      setSessionErr(e instanceof Error ? e.message : '加载失败')
    } finally {
      setLoadingSession(false)
    }
  }

  const current = entries[entryIdx]
  const quiz = current?.quiz
  const answerAudio = useAnswerAudio(
    `${mode}:${entryIdx}:${current?.item.item_type ?? ''}:${current?.item.id ?? ''}:${quiz?.question_id ?? ''}`,
    current?.item.text ?? '',
  )

  // 交互题的槽位状态（reorder / word_select）
  const answerText = useMemo(() => {
    if (!quiz) return ''
    return quiz.accepted_answers[0] || ''
  }, [quiz])

  const setupReorder = useMemo(() => {
    if (!quiz || (quiz.interaction_type !== 'reorder' && quiz.interaction_type !== 'word_select'))
      return false
    return answerText.length > 0
  }, [current?.item.item_type, current?.item.id, quiz?.question_id, quiz?.interaction_type, answerText, entryIdx])

  // 当前题就绪时初始化词块
  const [readyQuizId, setReadyQuizId] = useState<string | null>(null)
  const currentQuizId = current && quiz
    ? `${entryIdx}:${current.item.item_type}:${current.item.id}:${quiz.question_type}:${quiz.question_id}`
    : null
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
    if (!current || !quiz || !submitted || saving.current) return
    stopAudio()
    const itemId = current.item.id
    const itemKey = `${current.item.item_type}:${itemId}`
    const stat = itemStats[itemKey]
    const isCorrect = submitted && quizTypeCorrect()
    const isChoiceQ = quiz.interaction_type === 'choice' || quiz.interaction_type === 'listening_choice'
    const userAnswer = isChoiceQ
      ? (quiz.options.find((o) => o.key === selectedKey)?.text ?? '')
      : reorderWords.join(' ')
    const correctAnswer = isChoiceQ
      ? (quiz.options.find((o) => o.is_answer)?.text ?? quiz.accepted_answers[0] ?? '')
      : (quiz.accepted_answers[0] ?? '')
    const detailItem: QuizResultItem = {
      question_id: quiz.question_id,
      question_type: quiz.question_type,
      prompt: quiz.prompt,
      user_answer: userAnswer,
      correct_answer: correctAnswer,
      correct: isCorrect,
      hint: quiz.hint ?? current.item.examples[0] ?? null,
      tts_text: quiz.tts_text ?? current.item.text ?? null,
      meaning: quiz.meaning ?? current.item.meaning ?? null,
      explanation: quiz.explanation ?? current.item.explanation ?? null,
    }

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
          pendingBodies.current[itemKey] = {
            item_type: current.item.item_type,
            item_id: itemId,
            mastery,
            question_type: quiz.question_type,
            ...(envelope ? { memory: envelope } : {}),
          }
        }
        const response = await api.post<{ capability_refresh?: boolean }>('/review/complete', pendingBodies.current[itemKey])
        delete pendingBodies.current[itemKey]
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

    setReviewDetails((prev) => [...prev, detailItem])
    setItemStats(nextStats)
    setSelectedKey(null)
    setSubmitted(false)
    setReorderWords([])
    if (entryIdx + 1 < entries.length) {
      setEntryIdx(entryIdx + 1)
    } else {
      saving.current = true
      setSubmitting(true)
      try {
        await flushPendingSkip()
        await skipFlushPromiseRef.current
      } finally {
        saving.current = false
        setSubmitting(false)
      }
      clearStoredReviewKeys(memory.current?.context.activity_id)
      setSessionDurationSeconds(Math.max(1, Math.round((Date.now() - sessionStartedAt.current) / 1000)))
      setMode('summary')
      void playCompletion()
    }
  }

  const quizTypeCorrect = (keyOverride?: string): boolean => {
    if (!quiz) return false
    if (quiz.interaction_type === 'choice' || quiz.interaction_type === 'listening_choice') {
      const key = keyOverride ?? selectedKey
      const sel = quiz.options.find((o) => o.key === key)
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

  const handleSkipMastered30d = async () => {
    if (!current || !quiz || submitted || submitting || saving.current) return
    const itemKey = `${current.item.item_type}:${current.item.id}`
    if ((itemStats[itemKey]?.done ?? 0) > 0) return

    stopAudio()
    answerAudio.cancel()
    if (pendingSkipRef.current) {
      void flushPendingSkip()
    }

    const envelope = sealMemoryReviewMastered30d(memory.current, current.item.item_type, current.item.id)
    const body: Record<string, unknown> = {
      item_type: current.item.item_type,
      item_id: current.item.id,
      mastery: 4,
      mastered_30d: true,
      question_type: quiz.question_type,
      ...(envelope ? { memory: envelope } : {}),
    }

    const entriesSnapshot = entries
    const entryIdxSnapshot = entryIdx
    const itemStatsSnapshot = itemStats
    const nextEntries = entries.filter((e, i) => i < entryIdx || `${e.item.item_type}:${e.item.id}` !== itemKey)
    const nextStats = { ...itemStats }
    delete nextStats[itemKey]

    setSessionErr(null)

    if (entryIdx < nextEntries.length) {
      setSelectedKey(null)
      setSubmitted(false)
      setReorderWords([])
      setEntries(nextEntries)
      setItemStats(nextStats)
      setSkippedMasteredCount((c) => c + 1)
      const pending: PendingReviewSkip = {
        itemKey,
        item: current.item,
        body,
        entriesSnapshot,
        entryIdxSnapshot,
        itemStatsSnapshot,
      }
      pending.timerId = window.setTimeout(() => {
        if (pendingSkipRef.current === pending) {
          void flushPendingSkip()
        }
      }, 5000)
      pendingSkipRef.current = pending
      setUndoSkip(pending)
      return
    }

    saving.current = true
    setSubmitting(true)
    try {
      await skipFlushPromiseRef.current
      const response = await api.post<{ capability_refresh?: boolean }>('/review/complete', body)
      if (response.capability_refresh) setCapabilityNotice(true)
      setAchievementFeedback((previous) => mergeAchievementFeedback(previous, readAchievementFeedback(response)))
      setSkippedMasteredCount((c) => c + 1)
      setSelectedKey(null)
      setSubmitted(false)
      setReorderWords([])
      clearStoredReviewKeys(memory.current?.context.activity_id)
      setSessionDurationSeconds(Math.max(1, Math.round((Date.now() - sessionStartedAt.current) / 1000)))
      setMode('summary')
      void playCompletion()
    } catch {
      setSessionErr('保存失败，请重试')
    } finally {
      saving.current = false
      setSubmitting(false)
    }
  }

  const handleUndoSkip = () => {
    const pending = pendingSkipRef.current
    if (!pending) return
    if (pending.timerId !== undefined) window.clearTimeout(pending.timerId)
    pendingSkipRef.current = null
    setUndoSkip(null)
    stopAudio()
    answerAudio.cancel()
    setEntries(pending.entriesSnapshot)
    setEntryIdx(pending.entryIdxSnapshot)
    setItemStats(pending.itemStatsSnapshot)
    setSkippedMasteredCount((c) => Math.max(0, c - 1))
    setSelectedKey(null)
    setSubmitted(false)
    setReorderWords([])
    setReadyQuizId(null)
    setSessionErr(null)
  }

  const submitAnswer = (keyOverride?: string) => {
    const key = keyOverride ?? selectedKey
    if (!quiz || submitted || saving.current || (setupReorder ? !slotsFilled : !key)) return
    if (pendingSkipRef.current) {
      void flushPendingSkip()
    }
    const ok = quizTypeCorrect(key ?? undefined)
    try {
      const answer = setupReorder ? reorderWords.join(' ') : quiz.options.find((o) => o.key === key)?.text ?? ''
      if (quiz.check_id) recordMemoryAnswer(memory.current, { check_id: quiz.check_id, answer }, !ok)
    } catch { setSessionErr('无法保存首次回答，请检查设备存储后重试'); return }
    if (!answerAudio.start(ok)) return
    void flushMemoryCheckpoints(memory.current, api.post).catch(() => { /* Exact early receipt is retried before finalizing. */ })
    setSelectedKey(key)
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
    return (
      <div className="page">
        <PageHeader title="练习" subtitle="让学过的表达，留得更久。" />
        <PracticeTabs />

        {overview.loading && <LoadingDots />}
        {overview.error && overview.error !== '__AUTH__' && (
          <ErrorState message={overview.error} onRetry={overview.refresh} />
        )}

        {ov && !overview.error && (() => {
          const dailyTarget = ov.daily_target ?? 20
          const todayDone = ov.memory ? ov.memory.checked_today : 0
          const hasBacklog = ov.due_count > batchSize
          return (
          <>
            <section className="practice-start">
              <div className="practice-start__copy">
                <div className="muted">{hasBacklog ? '本轮建议复习' : '今日待复习'}</div>
                <strong>{hasBacklog ? batchSize : ov.due_count}<small>项</small></strong>
                {hasBacklog && (
                  <div className="practice-start__sub muted">
                    {ov.memory ? `今日已完成 ${todayDone}/${dailyTarget} 项 · ` : ''}全部待复习 {ov.due_count} 项
                  </div>
                )}
              </div>
              <div className="practice-start__controls">
                {ov.due_count > 15 && (
                  <div className="review-batch-bar" role="radiogroup" aria-label="每轮复习数量">
                    <span className="quiz-count-bar__label">每轮</span>
                    <div className="quiz-count-bar__options">
                      {REVIEW_BATCH_OPTIONS.map((size) => (
                        <button
                          key={size}
                          type="button"
                          role="radio"
                          aria-checked={batchSize === size}
                          className={`quiz-count-btn${batchSize === size ? ' is-active' : ''}`}
                          onClick={() => selectBatchSize(size)}
                        >
                          {size} 题
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                {ov.due_count > 0
                  ? <button className="btn btn-primary" onClick={() => void startReview()} disabled={loadingSession || ov.policy_mode === 'frozen'}>{loadingSession ? '准备中…' : '开始复习'} <ArrowRight size={17} /></button>
                  : <span className="muted">{ov.memory ? '今天没有到期检验' : '今天已完成，明天继续'}</span>}
              </div>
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
          )
        })()}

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
    const typeMeta = quizTypeMeta(quiz.question_type)
    const currentItemKey = `${current.item.item_type}:${current.item.id}`
    const canSkipMastered30d = !submitted && (itemStats[currentItemKey]?.done ?? 0) === 0
    return (
      <div className="focus-page--bounded focus-page--in-shell">
        <div className="focus-page__scroll" ref={scrollRef} data-scroll-root="true">
          <div className="page page-full focus-page">
        <Navbar title="复习测验" backLabel="退出复习" onBack={() => setConfirmExit(true)} />

        <div>
          <div className="row" style={{ justifyContent: 'space-between', marginBottom: 6 }}>
            <span className="hint mono" style={{ fontSize: 13 }}>
              第 {entryIdx + 1} / {entries.length} 题
              {current.stageTotal > 1 ? ` · 本词 ${current.stageIndex + 1}/${current.stageTotal}` : ''}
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
          key={`${current.item.item_type}-${current.item.id}-${quiz.question_id}-${entryIdx}`}
        >
          <div className="learn-card__top">
            <span
              className={`type-badge${typeMeta.tone === 'listen' ? ' type-badge--listen' : ''}${typeMeta.tone === 'reorder' ? ' type-badge--reorder' : ''}`}
            >
              {typeMeta.tone === 'listen' ? <Volume2 size={12} /> : null}
              {typeMeta.label}
            </span>
            {canSkipMastered30d && (
              <button
                key={`mastered30d-${currentItemKey}-${entryIdx}`}
                type="button"
                className="learn-known-btn"
                disabled={submitting}
                onClick={(e) => {
                  e.currentTarget.blur()
                  void handleSkipMastered30d()
                }}
              >
                <CheckCircle2 size={14} aria-hidden />
                已掌握 · 30天
              </button>
            )}
          </div>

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
            <DoubleClickLookupText text={quiz.prompt} />
          </div>

          {isChoice && (
            <div className="opts">
              {quiz.options.map((opt) => {
                const isSel = selectedKey === opt.key
                const isAns = submitted && opt.is_answer
                const isWrong = submitted && isSel && !opt.is_answer
                const isDim = submitted && !isSel && !opt.is_answer
                const optClass = `opt${isSel && !submitted ? ' is-selected' : ''}${isAns ? ' is-correct' : ''}${isWrong ? ' is-wrong' : ''}${isDim ? ' is-dim' : ''}`
                if (submitted) {
                  return (
                    <div key={opt.key} className={`${optClass} is-submitted`}>
                      <span className="opt__key">{opt.key}</span>
                      <span className="opt__text"><DoubleClickLookupText text={opt.text} /></span>
                    </div>
                  )
                }
                return (
                  <button
                    key={opt.key}
                    className={optClass}
                    disabled={submitting}
                    onClick={() => setSelectedKey(opt.key)}
                    onDoubleClick={() => {
                      if (!isFinePointer() || submitted || submitting || saving.current) return
                      setSelectedKey(opt.key)
                      submitAnswer(opt.key)
                    }}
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
                  {isChoice ? (
                    <>正确答案：<DoubleClickLookupText text={correctOption?.text ?? ''} /></>
                  ) : (
                    <DoubleClickLookupText text={answerText} />
                  )}
                </div>
              )}
              <AnswerDetails meaning={quiz.meaning ?? current.item.meaning} explanation={quiz.explanation}
                hint={quiz.question_type === 'word_phonetic_choice' ? quiz.hint : undefined} />
            </AnswerFeedback>
          )}

          {sessionErr && (
            <div className="save-status save-status--error" role="alert">
              <span>{sessionErr}</span>
              {failedSkipBodies.length > 0 && !submitted && (
                <button type="button" className="text-action" onClick={() => void retryFailedSkips()}>重试跳过保存</button>
              )}
            </div>
          )}
          </div>
          </div>
        </div>
        <div className="focus-actions">
          {!submitted && (
            <button
              className="btn btn-primary btn-block"
              disabled={isChoice ? !selectedKey : !slotsFilled}
              onClick={() => submitAnswer()}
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
        {undoSkip && mode === 'session' && (
          <div className="learn-undo-toast" role="status">
            <span>已标记「{undoSkip.item.text}」为已掌握，约 30 天后再复习</span>
            <button type="button" className="learn-undo-toast__btn" onClick={handleUndoSkip}>撤销</button>
          </div>
        )}
        {confirmExit && <Confirm title="退出复习？" desc="已提交保存的词汇已自动进入下一复习区间；未作答的词汇下次进入将继续复习。" confirmText="退出"
          onCancel={() => setConfirmExit(false)} onConfirm={() => {
            void (async () => {
              answerAudio.cancel()
              await flushPendingSkip()
              await skipFlushPromiseRef.current
              clearStoredReviewKeys(memory.current?.context.activity_id)
              memory.current = undefined
              setConfirmExit(false)
              setMode('overview')
              overview.refresh()
            })()
          }} />}
      </div>
    )
  }

  /* ===== 渲染：总结 ===== */
  const totalCount = reviewDetails.length
  const correctCount = reviewDetails.filter((d) => d.correct).length
  const wrongCount = totalCount - correctCount
  const accuracy = totalCount > 0 ? Math.round((correctCount / totalCount) * 100) : 0
  const reviewResult: QuizResult = {
    total: totalCount,
    correct: correctCount,
    accuracy,
    details: reviewDetails,
    achievement_feedback: achievementFeedback,
  }

  return (
    <QuizResultBoard
      key={completionSession}
      variant="review"
      navTitle="复习结果"
      navBackLabel="返回复习"
      onNavBack={() => {
        setMode('overview')
        overview.refresh()
      }}
      result={reviewResult}
      durationSeconds={sessionDurationSeconds}
      questions={entries.map((entry) => entry.quiz)}
      heroTitle="复习完成！"
      heroBadge={
        wrongCount === 0 && totalCount > 0
          ? '本轮全对'
          : wrongCount === 0 && skippedMasteredCount > 0
            ? '全部已掌握'
            : undefined
      }
      skippedCount={skippedMasteredCount}
      actions={(
        <>
          <button type="button" className="btn btn-primary btn-block btn-lg" onClick={() => void startReview()}>
            再来一轮
          </button>
          <button
            type="button"
            className="btn btn-outline btn-block"
            onClick={() => {
              setMode('overview')
              overview.refresh()
            }}
          >
            返回
          </button>
          <button
            type="button"
            className="btn btn-outline btn-block"
            onClick={() => navigate('/practice/quiz', { replace: true })}
          >
            去测一测 <ArrowRight size={15} />
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-block"
            onClick={() => navigate('/')}
          >
            回首页
          </button>
        </>
      )}
    />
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

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { Check, CheckCircle2, ChevronDown, ChevronUp, Clock, Flame } from 'lucide-react'
import { ApiError, api } from '../lib/api'
import type { LearnItem, LearnSessionResponse } from '../types/api'
import { speak, stopAudio, prefetchTts, getAudioState, cleanTtsText } from '../lib/audio'
import { flushFunnel, trackFunnel } from '../lib/funnel'
import { reportBrowserException } from '../lib/userExceptionReporter'
import { useAnswerAudio } from '../hooks/useAnswerAudio'
import { useCompletionAudio } from '../hooks/useCompletionAudio'
import { shuffle, durationText, todayCN } from '../lib/format'
import { backTo, safeBack } from '../lib/navigation'
import { minutesText } from '../lib/quota'
import Navbar from '../components/Navbar'
import { LoadingDots, ErrorState, EmptyState } from '../components/States'
import { Confirm } from '../components/Toast'
import FavoriteStar from '../components/FavoriteStar'
import SentenceFavoriteStar from '../components/SentenceFavoriteStar'
import SpeakButton from '../components/SpeakButton'
import AchievementCelebration from '../components/AchievementCelebration'
import LearnWeakDrillModal from '../components/LearnWeakDrillModal'
import { ReminderPrePromptCard } from '../components/CheckInReminderCard'
import AnswerFeedback from '../components/AnswerFeedback'
import AnswerDetails from '../components/AnswerDetails'
import { cancelTodayEveningReminder } from '../lib/reminders'
import { ignoreExerciseKey } from '../lib/exerciseKeyboard'
import { buildLearnWeakItems } from '../lib/learnDebrief'
import { toast } from '../lib/toast'
import {
  activityRequest, archiveActivity, beginMemoryActivity, hydrateMemoryActivity, markMemoryAssisted,
  markMemoryKnown, unmarkMemoryKnown, recordMemoryAnswer, flushMemoryCheckpoints,
  sealMemoryActivity, type MemoryActivityDraft,
} from '../lib/memoryActivity'
import DoubleClickLookupText from '../components/DoubleClickLookupText'
import { isFinePointer } from '../lib/lookupSelection'
import {
  learningOwnerScope, draftKey, readDraft, readLearningResult, persistLearningResult, submitLearningResult, preserveLearningData,
  fetchServerLearnDraft, saveServerLearnDraft, deleteServerLearnDraft,
  type LearnDraft as Draft, type LearnPhase as Phase, type QuizEntry, type Attempt, type SavedLearningResult,
} from '../lib/learningPersistence'

/**
 * 四阶段学习流程（对齐小程序 learn-session）：
 * 1 曝光（≥0.5s/项 + 自动发音）→ 2/3 阶段测验（答错进重试队列）→ 4 延迟回忆（自评/拼短语）→ 报告
 * 草稿实时存 localStorage，中途退出下次自动续学。
 */

const MIN_EXPOSURE_MS = 500
const EXPOSURE_EXAMPLE_DELAY_MS = 700

interface KnownUndoState {
  item: LearnItem
  phase: Phase
  exposureIndex: number
  quizQueue: QuizEntry[]
  quizIndex: number
  retryQueue: QuizEntry[]
  recallOrder: number[]
  recallIndex: number
  masteryResults: Record<number, number>
  knownIds: number[]
  selectedKey: string | null
  submitted: boolean
  flipped: boolean
  wordSelectDone: boolean
  wordSelectOk: boolean
}

function itemText(item: LearnItem) {
  return item.type === 'phrase' ? item.phrase : item.word
}

function itemExample(item: LearnItem) {
  return item.type === 'phrase' ? item.example_en : item.example
}

function newAttempt(): Attempt {
  return { stage2Passed: false, stage3Passed: false, stage2First: false, stage3First: false, enteredRetry: false }
}

export default function LearnSession() {
  const { contentId, learnType } = useParams<{ contentId: string; learnType: 'phrase' | 'word' }>()
  const { search } = useLocation()
  return <LearnSessionInner key={`${contentId ?? ''}:${learnType ?? ''}:${search}`} />
}

function LearnSessionInner() {
  const { contentId, learnType } = useParams<{ contentId: string; learnType: 'phrase' | 'word' }>()
  const [searchParams] = useSearchParams()
  const routerLocation = useLocation()
  const navigate = useNavigate()

  const [session, setSession] = useState<LearnSessionResponse | null>(null)
  const [loadErr, setLoadErr] = useState<string | null>(null)
  const [resumed, setResumed] = useState(false)
  const [confirmExit, setConfirmExit] = useState(false)

  const [phase, setPhase] = useState<Phase>('exposure')
  const [exposureIndex, setExposureIndex] = useState(0)
  const [exposureReady, setExposureReady] = useState(false)
  const [quizQueue, setQuizQueue] = useState<QuizEntry[]>([])
  const [quizIndex, setQuizIndex] = useState(0)
  const [retryQueue, setRetryQueue] = useState<QuizEntry[]>([])
  const [attemptState, setAttemptState] = useState<Record<number, Attempt>>({})
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [submitted, setSubmitted] = useState(false)
  const [recallOrder, setRecallOrder] = useState<number[]>([])
  const [recallIndex, setRecallIndex] = useState(0)
  const [masteryResults, setMasteryResults] = useState<Record<number, number>>({})
  const [knownIds, setKnownIds] = useState<number[]>([])
  const [undoKnown, setUndoKnown] = useState<KnownUndoState | null>(null)
  const [flipped, setFlipped] = useState(false)
  const [slots, setSlots] = useState<(string | null)[]>([])
  const [tiles, setTiles] = useState<{ text: string; used: boolean }[]>([])
  const [wordSelectDone, setWordSelectDone] = useState(false)
  const [wordSelectOk, setWordSelectOk] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [draftError, setDraftError] = useState(false)
  const [historical, setHistorical] = useState(false)
  // 服务器端该类型已学完（换设备/旧缓存导致入口误判时的兜底提示）
  const [alreadyDone, setAlreadyDone] = useState(false)
  const [weakExpanded, setWeakExpanded] = useState<Record<number, boolean>>({})
  const [drillOpen, setDrillOpen] = useState(false)
  const [drillDone, setDrillDone] = useState(false)
  const startTime = useRef<number>(Date.now())
  const pendingSave = useRef<SavedLearningResult | null>(null)
  const saving = useRef(false)
  const memory = useRef<MemoryActivityDraft | undefined>(undefined)
  const stage4Assisted = useRef(false)
  const undoTimerRef = useRef<number | undefined>(undefined)
  const latestDraftRef = useRef<Draft | null>(null)
  const draftSyncTimerRef = useRef<number | undefined>(undefined)
  const lastKnownTapRef = useRef<number>(0)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const funnelRef = useRef<{
    started: boolean
    completed: boolean
    exitSent: boolean
    mode: 'today' | 'history' | 'practice'
    attemptKey: string
    phase: Phase
    itemIndex: number
    itemTotal: number
    lastPhase: Phase | null
  }>({
    started: false,
    completed: false,
    exitSent: false,
    mode: 'today',
    attemptKey: '',
    phase: 'exposure',
    itemIndex: 0,
    itemTotal: 0,
    lastPhase: null,
  })
  const isPracticeReplay = searchParams.has('practice')
  const recordFirst = (checkId: string, answer: string | boolean | null, failed: boolean, assisted = false, skipped = false) => {
    try {
      recordMemoryAnswer(memory.current, { check_id: checkId, answer, revealed: assisted, skipped }, failed || assisted || skipped)
      void flushMemoryCheckpoints(memory.current, api.post).catch(() => { /* Retry durable checkpoints before final saving. */ })
      return true
    } catch { setDraftError(true); return false }
  }
  const items = useMemo(() => session?.items ?? [], [session])
  const exposureItem = items[exposureIndex]
  const activeQuizEntry = quizQueue[quizIndex]
  const recallItem = useMemo(() => {
    const id = recallOrder[recallIndex]
    return items.find((it) => it.id === id)
  }, [recallOrder, recallIndex, items])

  useEffect(() => {
    scrollRef.current?.scrollTo(0, 0)
  }, [phase, exposureIndex, quizIndex, recallIndex])
  const answerAudioKey = phase === 'quiz'
    ? `quiz:${quizIndex}:${activeQuizEntry?.item.id ?? ''}:${activeQuizEntry?.stage ?? ''}`
    : phase === 'recall'
      ? `recall:${recallIndex}:${recallItem?.id ?? ''}`
      : phase
  const answerAudio = useAnswerAudio(answerAudioKey)
  const playCompletion = useCompletionAudio(`${contentId}:${learnType}`)
  const completionFeedback = pendingSave.current?.achievementFeedback
  const completionCheckIn = pendingSave.current?.checkIn
  const dailyCompleted = saved && pendingSave.current?.dailyCompleted === true
  const checkedInByReport = saved && completionCheckIn?.checked_in === true
  const checkInCompleted = dailyCompleted || checkedInByReport
  const singleTypeCompleted = saved && pendingSave.current?.dailyCompleted === false
  const canContinueOptionalWords = singleTypeCompleted && learnType === 'phrase' && !session?.other_type_completed
  const needsPhraseForCheckIn = singleTypeCompleted && !checkedInByReport && learnType === 'word' && !session?.other_type_completed
  const currentTypeLabel = learnType === 'phrase' ? '短语' : '单词'
  const nextLearnType = learnType === 'phrase' ? 'word' : 'phrase'
  const nextTypeLabel = nextLearnType === 'phrase' ? '短语' : '单词'
  const activeStreakDays = completionFeedback?.active_streak_days
  const hasActiveStreak = typeof activeStreakDays === 'number'
    && Number.isSafeInteger(activeStreakDays) && activeStreakDays > 0
  const weakItems = useMemo(
    () => buildLearnWeakItems(items, attemptState, masteryResults),
    [items, attemptState, masteryResults],
  )
  const drillableWeakItems = useMemo(
    () => weakItems.filter((item) => item.drillQuiz && item.drillQuiz.options.length > 0),
    [weakItems],
  )
  const knownCount = countDist(masteryResults, 5)
  const rememberedCount = countDist(masteryResults, 4) + countDist(masteryResults, 3)
  const reviewCount = countDist(masteryResults, 0) + countDist(masteryResults, 1)
  const canPracticeScene = __CONVERSATION_ENABLED__ && saved && checkInCompleted
  const summaryCells = [
    ...(knownCount > 0 ? [{ label: '已掌握', n: knownCount }] : []),
    { label: '记住了', n: rememberedCount },
    { label: '待复习', n: reviewCount },
    ...(weakItems.length > 0 ? [{ label: '卡壳', n: weakItems.length }] : []),
  ]

  /* ===== 加载 / 恢复 ===== */
  useEffect(() => {
    if (!contentId || (learnType !== 'word' && learnType !== 'phrase')) {
      setLoadErr('学习内容不存在')
      return
    }
    let cancelled = false
    const key = draftKey(contentId, learnType)
    const localDraft = readDraft(contentId, learnType)
    const pending = readLearningResult(contentId, learnType)
    const restoreMemory = (res: LearnSessionResponse) => {
      memory.current = beginMemoryActivity(res.memory_activity ?? undefined, res.items.map((item) => ({
        item_type: item.type, item_id: item.id,
        check_ids: ['stage2', 'stage3', 'stage4'].map((stage) => `${item.type}:${item.id}:${stage}`),
      })))
    }
    if (pending?.session && (!pending.progressSaved || !pending.reportSaved)) {
      pendingSave.current = pending
      restoreMemory(pending.session)
      setSession(pending.session)
      setMasteryResults(pending.masteryResults)
      setAttemptState(pending.attemptState)
      setSaveError('上次学习结果尚未保存完成，请重试')
      setPhase('report')
      return
    }

    const init = async () => {
      const remote = isPracticeReplay
        ? { draft: null, alreadyCompleted: false }
        : await fetchServerLearnDraft(contentId, learnType)
      if (cancelled) return

      let draft: Draft | null = localDraft
      let fromRemote = false
      if (remote.alreadyCompleted && !isPracticeReplay) {
        draft = null
        try {
          preserveLearningData(key)
          localStorage.removeItem(key)
        } catch { /* ignore */ }
      } else if (remote.draft && (!localDraft || remote.draft.savedAt >= localDraft.savedAt)) {
        draft = remote.draft
        fromRemote = true
      }

      if (fromRemote && draft) {
        if (draft.memoryDraft) {
          hydrateMemoryActivity(
            draft.memoryDraft,
            `learn:${contentId}:${learnType}`,
            { content_id: Number(contentId), learn_type: learnType },
          )
        }
        try {
          localStorage.setItem(key, JSON.stringify({ ...draft, ownerScope: learningOwnerScope() }))
        } catch {
          setDraftError(true)
        }
      }

      let request: Record<string, unknown>
      try {
        if (draft && !draft.session) preserveLearningData(key)
        if (!draft && localStorage.getItem(key)) preserveLearningData(key)
        request = draft && !draft.session
          ? { content_id: Number(contentId), learn_type: learnType }
          : activityRequest(`learn:${contentId}:${learnType}`, { content_id: Number(contentId), learn_type: learnType })
      } catch {
        reportBrowserException('browser.learn.draft_sync_failed', {
          stage: 'local_activity',
          learn_type: learnType,
          content_id: Number(contentId) || 0,
        })
        if (!cancelled) setLoadErr('无法保留本地活动，请检查设备存储后重试。原草稿未删除。')
        return
      }

      try {
        const res = draft?.session
          ? draft.session
          : await api.post<LearnSessionResponse>('/learn/session', request)
        if (cancelled) return
        if (!res.items.length) {
          reportBrowserException('browser.learn.session_load_failed', {
            stage: 'empty_items',
            learn_type: learnType,
            content_id: Number(contentId) || 0,
          })
          setLoadErr('该主题暂时没有可学习的内容')
          return
        }
        restoreMemory(res)
        setSession(res)
        const mode: 'today' | 'history' | 'practice' = isPracticeReplay
          ? 'practice'
          : res.content_date && res.content_date < todayCN()
            ? 'history'
            : 'today'
        const attemptKey = `${contentId}:${learnType}:${todayCN()}`
        const markStarted = (resumedSession: boolean, initPhase: Phase, initIdx: number, initTotal: number) => {
          funnelRef.current = {
            started: true,
            completed: false,
            exitSent: false,
            mode,
            attemptKey,
            phase: initPhase,
            itemIndex: initIdx,
            itemTotal: initTotal,
            lastPhase: null,
          }
          trackFunnel('lesson_started', {
            attempt_key: attemptKey,
            content_id: Number(contentId),
            learn_type: learnType,
            phase: initPhase,
            item_index: initIdx,
            item_total: res.items.length,
            metadata: {
              resumed: resumedSession,
              mode,
              item_total: res.items.length,
            },
          })
        }
        if (draft) {
          const d = draft
          const ids = new Set(res.items.map((item) => item.id))
          const validPhaseBounds =
            (d.phase === 'exposure' && d.exposureIndex >= 0 && d.exposureIndex < res.items.length)
            || (d.phase === 'quiz' && d.quizIndex >= 0 && d.quizIndex < d.quizQueue.length)
            || (d.phase === 'recall' && d.recallIndex >= 0 && d.recallIndex < d.recallOrder.length)
          if (validPhaseBounds
            && d.recallOrder.every((id) => ids.has(id))
            && d.quizQueue.every((entry) => ids.has(entry.item.id))) {
            setPhase(d.phase)
            setExposureIndex(d.exposureIndex)
            setQuizQueue(d.quizQueue)
            setQuizIndex(d.quizIndex)
            setRetryQueue(d.retryQueue)
            setAttemptState(d.attemptState)
            setRecallOrder(d.recallOrder)
            setRecallIndex(d.recallIndex)
            setMasteryResults(d.masteryResults)
            setKnownIds(d.knownIds ?? [])
            startTime.current = d.startTime
            setResumed(true)
            const resumedIdx = d.phase === 'exposure' ? d.exposureIndex : d.phase === 'quiz' ? d.quizIndex : d.recallIndex
            const resumedTotal = d.phase === 'exposure' ? res.items.length : d.phase === 'quiz' ? d.quizQueue.length : d.recallOrder.length
            markStarted(true, d.phase, resumedIdx, resumedTotal)
            return
          }
        }
        // 新会话（非续学）：历史内容只允许查看详情，当天学当天的，养成打卡习惯
        if (res.content_date && res.content_date < todayCN()) {
          setHistorical(true)
          latestDraftRef.current = null
          return
        }
        // 已学完的类型不开新会话（?practice=1 表示用户主动要求再练一遍）
        if ((res.already_completed || remote.alreadyCompleted) && !isPracticeReplay) {
          setAlreadyDone(true)
          latestDraftRef.current = null
          try { preserveLearningData(key) } catch { setDraftError(true) }
          return
        }
        const as: Record<number, Attempt> = {}
        res.items.forEach((it) => (as[it.id] = newAttempt()))
        setAttemptState(as)
        setQuizQueue([
          ...res.items.map((it) => ({ item: it, stage: 2 as const })),
          ...res.items.map((it) => ({ item: it, stage: 3 as const })),
        ])
        setRecallOrder(shuffle(res.items.map((it) => it.id)))
        try { preserveLearningData(key) } catch { setDraftError(true) }
        markStarted(false, 'exposure', 0, res.items.length)
      } catch (e: unknown) {
        if (!cancelled) {
          const msg = e instanceof Error ? e.message : '加载失败'
          reportBrowserException('browser.learn.session_load_failed', {
            stage: 'init',
            learn_type: learnType,
            content_id: Number(contentId) || 0,
            ...(e instanceof ApiError ? { api_status: e.status } : {}),
            error_hint: msg.slice(0, 80),
          })
          setLoadErr(msg)
        }
      }
    }

    void init()
    return () => { cancelled = true }
  }, [contentId, learnType, isPracticeReplay])

  useEffect(() => {
    const f = funnelRef.current
    if (!f.started || phase === 'report' || alreadyDone || historical) return
    const idx = phase === 'exposure' ? exposureIndex : phase === 'quiz' ? quizIndex : recallIndex
    const tot = phase === 'exposure' ? items.length : phase === 'quiz' ? quizQueue.length : recallOrder.length
    f.phase = phase
    f.itemIndex = idx
    f.itemTotal = tot
    if (f.lastPhase !== phase && contentId && (learnType === 'phrase' || learnType === 'word')) {
      f.lastPhase = phase
      trackFunnel('phase_entered', {
        attempt_key: f.attemptKey,
        content_id: Number(contentId),
        learn_type: learnType,
        phase,
        item_index: idx,
        item_total: tot,
      })
    }
  }, [phase, exposureIndex, items.length, quizIndex, quizQueue.length, recallIndex, recallOrder.length, alreadyDone, historical, contentId, learnType])

  useEffect(() => {
    if (!contentId || (learnType !== 'phrase' && learnType !== 'word')) return
    const emitExit = (kind: 'lesson_backgrounded' | 'lesson_exited') => {
      const f = funnelRef.current
      if (!f.started || f.completed || f.exitSent || f.phase === 'report') return
      if (kind === 'lesson_exited') f.exitSent = true
      const elapsedSec = Math.max(0, Math.round((Date.now() - startTime.current) / 1000))
      trackFunnel(kind, {
        attempt_key: f.attemptKey,
        content_id: Number(contentId),
        learn_type: learnType,
        phase: f.phase,
        item_index: f.itemIndex,
        item_total: f.itemTotal,
        metadata: { elapsed_sec: elapsedSec },
      })
      void flushFunnel({ keepalive: true })
    }
    const onVis = () => {
      if (document.visibilityState === 'hidden') emitExit('lesson_backgrounded')
    }
    const onPageHide = () => emitExit('lesson_exited')
    document.addEventListener('visibilitychange', onVis)
    window.addEventListener('pagehide', onPageHide)
    return () => {
      document.removeEventListener('visibilitychange', onVis)
      window.removeEventListener('pagehide', onPageHide)
      emitExit('lesson_exited')
    }
  }, [contentId, learnType])

  useEffect(() => () => {
    stopAudio()
    if (undoTimerRef.current !== undefined) window.clearTimeout(undoTimerRef.current)
  }, [])

  /* ===== 草稿保存（本地 + 跨端云端同步） ===== */
  useEffect(() => {
    if (!contentId || !learnType || !session || phase === 'report' || alreadyDone || historical || isPracticeReplay) {
      latestDraftRef.current = null
      return
    }
    const draft: Draft = {
      version: 2,
      session,
      savedAt: Date.now(),
      phase,
      exposureIndex,
      quizQueue,
      quizIndex,
      retryQueue,
      attemptState,
      recallOrder,
      recallIndex,
      masteryResults,
      knownIds,
      memoryDraft: memory.current,
      startTime: startTime.current,
    }
    latestDraftRef.current = draft
    try {
      localStorage.setItem(draftKey(contentId, learnType), JSON.stringify({ ...draft, ownerScope: learningOwnerScope() }))
    } catch {
      setDraftError(true)
      reportBrowserException('browser.learn.draft_sync_failed', {
        stage: 'local_draft',
        learn_type: learnType,
        content_id: Number(contentId) || 0,
      })
    }
    if (draftSyncTimerRef.current !== undefined) window.clearTimeout(draftSyncTimerRef.current)
    draftSyncTimerRef.current = window.setTimeout(() => {
      draftSyncTimerRef.current = undefined
      if (latestDraftRef.current) {
        void saveServerLearnDraft(contentId, learnType, latestDraftRef.current).then((ok) => {
          if (!ok) {
            reportBrowserException('browser.learn.draft_sync_failed', {
              stage: 'draft_sync',
              learn_type: learnType,
              content_id: Number(contentId) || 0,
            })
          }
        })
      }
    }, 600)
  }, [
    contentId, learnType, session, phase, alreadyDone, historical, isPracticeReplay,
    exposureIndex, quizQueue, quizIndex, retryQueue, attemptState, recallOrder, recallIndex, masteryResults, knownIds,
  ])

  useEffect(() => {
    if (!contentId || (learnType !== 'word' && learnType !== 'phrase') || isPracticeReplay) return
    const flushDraft = () => {
      if (!latestDraftRef.current) return
      if (draftSyncTimerRef.current !== undefined) {
        window.clearTimeout(draftSyncTimerRef.current)
        draftSyncTimerRef.current = undefined
      }
      void saveServerLearnDraft(contentId, learnType, latestDraftRef.current, { keepalive: true })
    }
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flushDraft()
    }
    window.addEventListener('pagehide', flushDraft)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener('pagehide', flushDraft)
      document.removeEventListener('visibilitychange', onVisibility)
      flushDraft()
    }
  }, [contentId, learnType, isPracticeReplay])

  /* ===== 曝光计时 + 自动发音 ===== */
  useEffect(() => {
    if (phase !== 'exposure' || !exposureItem) return
    setExposureReady(false)
    let cancelled = false
    let exampleTimer: number | undefined
    const target = itemText(exposureItem)
    const example = itemExample(exposureItem)
    const el = speak(target)
    if (example) prefetchTts(example, 2, 'fish')
    const onTargetEnded = example ? () => {
      // A manual playback change or a new card owns the shared element now.
      if (cancelled || getAudioState().text !== cleanTtsText(target)) return
      exampleTimer = window.setTimeout(() => {
        if (cancelled) return
        const audio = getAudioState()
        if (audio.text !== cleanTtsText(target) || audio.playing || audio.loading) return
        speak(example, 2, 'fish')
      }, EXPOSURE_EXAMPLE_DELAY_MS)
    } : undefined
    if (onTargetEnded) el.addEventListener('ended', onTargetEnded, { once: true })
    // Warm both audio files for the next card without prefetching the whole lesson.
    const next = items[exposureIndex + 1]
    if (next) {
      prefetchTts(itemText(next))
      const nextExample = itemExample(next)
      if (nextExample) prefetchTts(nextExample, 2, 'fish')
    }
    const t = window.setTimeout(() => setExposureReady(true), MIN_EXPOSURE_MS)
    return () => {
      cancelled = true
      window.clearTimeout(t)
      if (exampleTimer !== undefined) window.clearTimeout(exampleTimer)
      if (onTargetEnded) el.removeEventListener('ended', onTargetEnded)
    }
  }, [phase, exposureIndex, exposureItem, items])

  /* ===== 阶段 2/3 测验 ===== */
  const quiz = activeQuizEntry
    ? activeQuizEntry.stage === 2
      ? activeQuizEntry.item.stage2_quiz
      : activeQuizEntry.item.stage3_quiz
    : null

  const submitQuiz = (keyOverride?: string) => {
    const key = keyOverride ?? selectedKey
    if (!key || !quiz || !activeQuizEntry || submitted) return
    const ok = key === quiz.answer
    if (!recordFirst(`${activeQuizEntry.item.type}:${activeQuizEntry.item.id}:stage${activeQuizEntry.stage}`, key, !ok)) return
    if (!answerAudio.start(ok, itemText(activeQuizEntry.item))) return
    setSelectedKey(key)
    setSubmitted(true)
    if (navigator.vibrate) navigator.vibrate(ok ? 15 : 40)
    const itemId = activeQuizEntry.item.id
    const stageKey = activeQuizEntry.stage === 2 ? 'stage2' : 'stage3'
    const passedKey = `${stageKey}Passed` as 'stage2Passed' | 'stage3Passed'
    const firstKey = `${stageKey}First` as 'stage2First' | 'stage3First'
    setAttemptState((prev) => {
      const a = { ...prev[itemId] }
      if (!a[passedKey]) {
        a[passedKey] = ok
        a[firstKey] = ok && !a.enteredRetry
      }
      return { ...prev, [itemId]: a }
    })
  }

  const nextQuiz = () => {
    if (!activeQuizEntry || !quiz) return
    const itemId = activeQuizEntry.item.id
    const stage = activeQuizEntry.stage
    const passedNow = selectedKey === quiz.answer

    if (!passedNow) {
      // 答错 → 进入重试队列（按 item+stage 去重）
      setRetryQueue((rq) =>
        rq.some((e) => e.item.id === itemId && e.stage === stage)
          ? rq
          : [...rq, activeQuizEntry],
      )
      setAttemptState((prev) => ({
        ...prev,
        [itemId]: { ...prev[itemId], enteredRetry: true },
      }))
    }

    setSelectedKey(null)
    setSubmitted(false)

    if (quizIndex + 1 < quizQueue.length) {
      setQuizIndex(quizIndex + 1)
    } else {
      // 一轮结束：若有重试队列，洗牌后继续
      if (retryQueue.length > 0 || !passedNow) {
        const pending = [...retryQueue]
        if (!passedNow && !retryQueue.some((e) => e.item.id === itemId && e.stage === stage)) {
          pending.push(activeQuizEntry)
        }
        const dedup: QuizEntry[] = []
        for (const e of pending) {
          if (!dedup.some((d) => d.item.id === e.item.id && d.stage === e.stage)) dedup.push(e)
        }
        if (dedup.length > 0) {
          setQuizQueue((q) => [...q, ...shuffle(dedup)])
          setQuizIndex(quizIndex + 1)
          setRetryQueue([])
          return
        }
      }
      setPhase('recall')
      setRecallIndex(0)
    }
  }

  /* ===== 阶段 4 回忆 ===== */
  useEffect(() => {
    if (phase !== 'recall' || !recallItem) return
    prefetchTts(itemText(recallItem))
    setFlipped(false)
    stage4Assisted.current = false
    setWordSelectDone(false)
    setWordSelectOk(false)
    const st4 = recallItem.stage4_quiz
    if (st4?.word_tiles && st4.word_tiles.length > 0) {
      // 短语按词块拼写；单词按字母块拼写（letter_select 无空格）
      const slotsCount = st4.type === 'letter_select'
        ? st4.correct_phrase.replace(/\s+/g, '').length
        : st4.correct_phrase.split(' ').length
      setSlots(Array(slotsCount).fill(null))
      setTiles(shuffle(st4.word_tiles).map((t) => ({ text: t, used: false })))
    } else {
      setSlots([])
      setTiles([])
    }
  }, [phase, recallItem])

  const rateMastery = (m: number) => {
    if (!recallItem) return
    if (!recallItem.stage4_quiz?.word_tiles?.length
      && !recordFirst(`${recallItem.type}:${recallItem.id}:stage4`, m > 0, m <= 0)) return
    // 翻卡发音/跟读可能还在响，切下一项前停掉
    stopAudio()
    const finalResults = { ...masteryResults, [recallItem.id]: m }
    setMasteryResults(finalResults)
    if (recallIndex + 1 < recallOrder.length) {
      setRecallIndex(recallIndex + 1)
    } else {
      // 最后一项：state 更新尚未生效，必须把完整结果显式传入，否则提交会少一项
      finishSession(finalResults)
    }
  }

  const tapTile = (i: number) => {
    if (tiles[i].used || wordSelectDone) return
    const emptyIdx = slots.findIndex((s) => s === null)
    if (emptyIdx === -1) return
    fillTileAtIndex(i, emptyIdx)
  }

  /** 把第 tileIndex 个词块放进第 slotIndex 个槽位（点按与键盘输入共用） */
  const fillTileAtIndex = (tileIndex: number, slotIndex: number) => {
    const nextSlots = [...slots]
    nextSlots[slotIndex] = tiles[tileIndex].text
    setSlots(nextSlots)
    setTiles(tiles.map((t, j) => (j === tileIndex ? { ...t, used: true } : t)))
  }

  const tapSlot = (i: number) => {
    if (slots[i] === null || wordSelectDone) return
    const word = slots[i]
    const nextSlots = [...slots]
    nextSlots[i] = null
    setSlots(nextSlots)
    const tileIndex = tiles.findIndex((t) => t.used && t.text === word)
    setTiles(tiles.map((t, index) => index === tileIndex ? { ...t, used: false } : t))
  }

  /** 键盘字母 → 消耗一个未使用的同字母词块；没有可用词块则忽略 */
  const fillLetter = (letter: string) => {
    if (wordSelectDone) return
    const emptyIdx = slots.findIndex((s) => s === null)
    if (emptyIdx === -1) return
    const tileIdx = tiles.findIndex((t) => !t.used && t.text.toLowerCase() === letter)
    if (tileIdx === -1) return
    fillTileAtIndex(tileIdx, emptyIdx)
  }

  /** 提示：把第一个空槽的正确词块填进去；若该词块被占在别的槽里，先腾出来 */
  const giveHint = () => {
    if (wordSelectDone || !recallItem?.stage4_quiz) return
    try { markMemoryAssisted(memory.current, `${recallItem.type}:${recallItem.id}:stage4`) }
    catch { setDraftError(true); return }
    stage4Assisted.current = true
    const st4 = recallItem.stage4_quiz
    const answer = st4.type === 'letter_select'
      ? [...st4.correct_phrase.replace(/\s+/g, '')]
      : st4.correct_phrase.split(' ')
    const emptyIdx = slots.findIndex((s) => s === null)
    if (emptyIdx === -1 || !answer[emptyIdx]) return
    const needed = answer[emptyIdx].toLowerCase()

    const nextSlots: (string | null)[] = [...slots]
    const nextTiles = tiles.map((t) => ({ ...t }))
    let tileIdx = nextTiles.findIndex((t) => !t.used && t.text.toLowerCase() === needed)
    if (tileIdx === -1) {
      // 需要的词块被占在别的槽：从最靠后的占用槽腾出来（同字母词块等价，腾哪个都对）
      for (let i = nextSlots.length - 1; i >= 0; i--) {
        if (nextSlots[i] && nextSlots[i]!.toLowerCase() === needed) {
          const freed = nextTiles.findIndex((t) => t.used && t.text === nextSlots[i])
          if (freed !== -1) nextTiles[freed] = { ...nextTiles[freed], used: false }
          nextSlots[i] = null
          break
        }
      }
      tileIdx = nextTiles.findIndex((t) => !t.used && t.text.toLowerCase() === needed)
      if (tileIdx === -1) return
    }
    const target = nextSlots.findIndex((s) => s === null)
    nextSlots[target] = nextTiles[tileIdx].text
    nextTiles[tileIdx] = { ...nextTiles[tileIdx], used: true }
    setSlots(nextSlots)
    setTiles(nextTiles)
  }

  /** 跳过：等同答错——展示正确答案，mastery 归 0 进复习队列 */
  const skipSpelling = () => {
    if (wordSelectDone || !recallItem) return
    if (!recordFirst(`${recallItem.type}:${recallItem.id}:stage4`, null, true, false, true)) return
    setWordSelectDone(true)
    setWordSelectOk(false)
    answerAudio.start(false, itemText(recallItem))
    setMasteryResults((prev) => ({ ...prev, [recallItem.id]: 0 }))
  }

  /* Spelling letters remain local; Enter follows only an unambiguous primary action. */
  const keyHandlerRef = useRef<(e: KeyboardEvent) => void>(() => {})
  keyHandlerRef.current = (e: KeyboardEvent) => {
    if (ignoreExerciseKey(e) || confirmExit) return
    if (phase === 'recall' && recallItem?.stage4_quiz?.type === 'letter_select' && !wordSelectDone) {
      if (e.key === 'Backspace') {
        e.preventDefault()
        for (let i = slots.length - 1; i >= 0; i--) {
          if (slots[i]) { tapSlot(i); break }
        }
        return
      }
      if (/^[a-zA-Z]$/.test(e.key)) { fillLetter(e.key.toLowerCase()); return }
    }
    if (e.key !== 'Enter') return
    e.preventDefault()
    if (phase === 'exposure') {
      if (!exposureReady || !exposureItem) return
      advanceExposure()
    } else if (phase === 'quiz' && activeQuizEntry && quiz) {
      if (submitted) void answerAudio.advance(nextQuiz)
      else if (selectedKey) submitQuiz()
    } else if (phase === 'recall' && recallItem) {
      if (slots.length > 0) {
        if (wordSelectDone) void answerAudio.advance(() => rateMastery(wordSelectOk ? 4 : 0))
        else if (!slots.some((s) => s === null)) checkWordSelect(slots)
      } else if (!flipped) {
        answerAudio.start(null, itemText(recallItem))
        setFlipped(true)
      }
      // Revealed self-recall requires an explicit mastery selection, never a default rating.
    }
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => keyHandlerRef.current(e)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const checkWordSelect = (filled: (string | null)[]) => {
    if (!recallItem || !recallItem.stage4_quiz || wordSelectDone) return
    const st4 = recallItem.stage4_quiz
    const answer = st4.type === 'letter_select'
      ? [...st4.correct_phrase.replace(/\s+/g, '')]
      : st4.correct_phrase.split(' ')
    const ok = filled.every((s, i) => (s ?? '').toLowerCase() === (answer[i] ?? '').toLowerCase())
    const text = st4.type === 'letter_select' ? filled.join('') : filled.join(' ')
    if (!recordFirst(`${recallItem.type}:${recallItem.id}:stage4`, text, !ok, stage4Assisted.current)) return
    if (!answerAudio.start(ok, itemText(recallItem))) return
    setWordSelectDone(true)
    setWordSelectOk(ok)
    setMasteryResults((prev) => ({ ...prev, [recallItem.id]: ok ? 4 : 0 }))
  }

  /* ===== 结束提交 ===== */
  const saveSession = useCallback(async () => {
    if (!pendingSave.current || saving.current) return
    saving.current = true
    setSubmitting(true)
    setSaveError(null)
    try {
      if (!pendingSave.current.progress.memory) {
        const envelope = await sealMemoryActivity(memory.current, api.post)
        pendingSave.current.progress.memory = envelope
        pendingSave.current.report.memory = envelope
      }
      if (!persistLearningResult(pendingSave.current)) throw new Error('本地结果无法保存')
      await submitLearningResult(pendingSave.current, api.post)
      funnelRef.current.completed = true
      if (contentId && (learnType === 'phrase' || learnType === 'word')) {
        trackFunnel('lesson_completed', {
          attempt_key: funnelRef.current.attemptKey || `${contentId}:${learnType}:${todayCN()}`,
          content_id: Number(contentId),
          learn_type: learnType,
          phase: 'report',
          item_total: items.length,
          metadata: {
            duration_sec: pendingSave.current.report.duration_seconds,
            checked_in: Boolean(pendingSave.current.checkIn?.checked_in),
          },
        })
      }
      setSaved(true)
      if (pendingSave.current.checkIn?.checked_in) {
        void cancelTodayEveningReminder()
      }
      void playCompletion()
      try {
        const current = pendingSave.current.report
        preserveLearningData(draftKey(current.content_id, current.learn_type))
        localStorage.removeItem(draftKey(current.content_id, current.learn_type))
        archiveActivity(`request:learn:${current.content_id}:${current.learn_type}`)
        void deleteServerLearnDraft(current.content_id, current.learn_type as 'phrase' | 'word')
      } catch { /* Acknowledged result remains durable. */ }
    } catch (err: unknown) {
      const hint = err instanceof Error ? err.message.slice(0, 80) : undefined
      reportBrowserException('browser.learn.report_save_failed', {
        stage: 'save_session',
        learn_type: learnType ?? 'unknown',
        content_id: Number(contentId) || 0,
        ...(err instanceof ApiError ? { api_status: err.status } : {}),
        ...(hint ? { error_hint: hint } : {}),
      })
      setSaveError('学习记录保存失败，当前结果已保留，请重试')
    } finally {
      saving.current = false
      setSubmitting(false)
    }
  }, [playCompletion, contentId, learnType, items.length])

  const finishSession = useCallback((resultsOverride?: Record<number, number>, knownOverride?: number[]) => {
    if (!contentId || !learnType || submitting || pendingSave.current) return
    if (undoTimerRef.current !== undefined) window.clearTimeout(undoTimerRef.current)
    if (draftSyncTimerRef.current !== undefined) {
      window.clearTimeout(draftSyncTimerRef.current)
      draftSyncTimerRef.current = undefined
    }
    latestDraftRef.current = null
    setUndoKnown(null)
    setPhase('report')

    const results = resultsOverride ?? masteryResults
    const activeKnown = new Set(knownOverride ?? knownIds)
    const progressItems = Object.entries(results).map(([id, m]) => ({
      item_id: Number(id),
      item_type: learnType,
      mastery: m,
      ...(activeKnown.has(Number(id)) ? { known: true } : {}),
    }))
    const dist = { forgot: 0, fuzzy: 0, remembered: 0, solid: 0 }
    Object.values(results).forEach((m) => {
      if (m <= 0) dist.forgot++
      else if (m <= 1) dist.fuzzy++
      else if (m <= 3) dist.remembered++
      else dist.solid++
    })
    const firstPass = Object.values(attemptState).filter(
      (a) => a.stage2Passed && a.stage3Passed && a.stage2First && a.stage3First && !a.enteredRetry,
    ).length
    const bothPassed = Object.values(attemptState).filter((a) => a.stage2Passed && a.stage3Passed).length

    const duration = Math.round((Date.now() - startTime.current) / 1000)
    pendingSave.current = {
      session: session ?? undefined,
      progressSaved: false,
      reportSaved: false,
      masteryResults: results,
      attemptState,
      progress: {
        content_id: Number(contentId),
        learn_type: learnType,
        items: progressItems,
      },
      report: {
        content_id: Number(contentId),
        learn_type: learnType,
        total_items: items.length,
        first_pass_correct: firstPass,
        retry_correct: bothPassed - firstPass,
        duration_seconds: duration,
        mastery_distribution: dist,
      },
    }
    if (!persistLearningResult(pendingSave.current)) setDraftError(true)
    void saveSession()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contentId, learnType, masteryResults, knownIds, attemptState, submitting, items.length, saveSession, session])

  const advanceExposure = () => {
    stopAudio()
    const knownSet = new Set(knownIds)
    let nextIdx = -1
    for (let i = exposureIndex + 1; i < items.length; i++) {
      if (!knownSet.has(items[i].id)) {
        nextIdx = i
        break
      }
    }
    if (nextIdx !== -1) {
      setExposureIndex(nextIdx)
    } else if (quizQueue.length > 0) {
      setPhase('quiz')
      setQuizIndex(0)
      setSelectedKey(null)
      setSubmitted(false)
    } else if (recallOrder.length > 0) {
      setPhase('recall')
      setRecallIndex(0)
    } else {
      finishSession()
    }
  }

  const markCurrentKnown = (item: LearnItem) => {
    if (phase === 'report' || submitting || pendingSave.current) return
    if (knownIds.includes(item.id)) return
    const now = Date.now()
    if (now - lastKnownTapRef.current < 60) return
    lastKnownTapRef.current = now
    stopAudio()
    answerAudio.cancel()
    const snapshot: KnownUndoState = {
      item,
      phase,
      exposureIndex,
      quizQueue,
      quizIndex,
      retryQueue,
      recallOrder,
      recallIndex,
      masteryResults,
      knownIds,
      selectedKey,
      submitted,
      flipped,
      wordSelectDone,
      wordSelectOk,
    }
    try {
      markMemoryKnown(memory.current, item.type, item.id)
    } catch {
      setDraftError(true)
      return
    }
    const nextKnownIds = [...knownIds, item.id]
    const nextKnownSet = new Set(nextKnownIds)
    const nextMasteryResults = { ...masteryResults, [item.id]: 5 }
    const nextQuizQueue = phase === 'exposure'
      ? quizQueue.filter((entry) => entry.item.id !== item.id)
      : quizQueue.filter((entry, idx) => idx < quizIndex || entry.item.id !== item.id)
    const nextRetryQueue = retryQueue.filter((entry) => entry.item.id !== item.id)
    const nextRecallOrder = phase === 'recall'
      ? recallOrder.filter((id, idx) => idx < recallIndex || id !== item.id)
      : recallOrder.filter((id) => id !== item.id)

    setKnownIds(nextKnownIds)
    setMasteryResults(nextMasteryResults)
    setQuizQueue(nextQuizQueue)
    setRetryQueue(nextRetryQueue)
    setRecallOrder(nextRecallOrder)

    let keptSessionOpen = true
    if (phase === 'exposure') {
      let nextExpIdx = -1
      for (let i = exposureIndex + 1; i < items.length; i++) {
        if (!nextKnownSet.has(items[i].id)) {
          nextExpIdx = i
          break
        }
      }
      if (nextExpIdx !== -1) {
        setExposureIndex(nextExpIdx)
      } else if (nextQuizQueue.length > 0) {
        setPhase('quiz')
        setQuizIndex(0)
        setSelectedKey(null)
        setSubmitted(false)
      } else if (nextRecallOrder.length > 0) {
        setPhase('recall')
        setRecallIndex(0)
      } else {
        keptSessionOpen = false
        finishSession(nextMasteryResults, nextKnownIds)
      }
    } else if (phase === 'quiz') {
      setSelectedKey(null)
      setSubmitted(false)
      if (quizIndex < nextQuizQueue.length) {
        // quizIndex now points to the next item after filtering
      } else if (nextRetryQueue.length > 0) {
        const dedup: QuizEntry[] = []
        for (const entry of nextRetryQueue) {
          if (!dedup.some((d) => d.item.id === entry.item.id && d.stage === entry.stage)) dedup.push(entry)
        }
        setQuizQueue([...nextQuizQueue, ...shuffle(dedup)])
        setQuizIndex(nextQuizQueue.length)
        setRetryQueue([])
      } else if (nextRecallOrder.length > 0) {
        setPhase('recall')
        setRecallIndex(0)
      } else {
        keptSessionOpen = false
        finishSession(nextMasteryResults, nextKnownIds)
      }
    } else if (phase === 'recall') {
      setFlipped(false)
      setWordSelectDone(false)
      setWordSelectOk(false)
      if (recallIndex >= nextRecallOrder.length) {
        keptSessionOpen = false
        finishSession(nextMasteryResults, nextKnownIds)
      }
    }

    if (keptSessionOpen) {
      if (undoTimerRef.current !== undefined) window.clearTimeout(undoTimerRef.current)
      setUndoKnown(snapshot)
      undoTimerRef.current = window.setTimeout(() => {
        setUndoKnown(null)
        undoTimerRef.current = undefined
      }, 5000)
    }
  }

  const handleUndoKnown = () => {
    if (!undoKnown || phase === 'report') return
    if (undoTimerRef.current !== undefined) {
      window.clearTimeout(undoTimerRef.current)
      undoTimerRef.current = undefined
    }
    stopAudio()
    answerAudio.cancel()
    unmarkMemoryKnown(memory.current, undoKnown.item.type, undoKnown.item.id)
    setPhase(undoKnown.phase)
    setExposureIndex(undoKnown.exposureIndex)
    setQuizQueue(undoKnown.quizQueue)
    setQuizIndex(undoKnown.quizIndex)
    setRetryQueue(undoKnown.retryQueue)
    setRecallOrder(undoKnown.recallOrder)
    setRecallIndex(undoKnown.recallIndex)
    setMasteryResults(undoKnown.masteryResults)
    setKnownIds(undoKnown.knownIds)
    setSelectedKey(undoKnown.selectedKey)
    setSubmitted(undoKnown.submitted)
    setFlipped(undoKnown.flipped)
    setWordSelectDone(undoKnown.wordSelectDone)
    setWordSelectOk(undoKnown.wordSelectOk)
    setUndoKnown(null)
  }

  /* ===== 渲染 ===== */
  if (loadErr)
    return (
      <div className="viewport-shell">
        <div className="viewport-scroll" data-scroll-root="true">
          <div className="page page-full learn-session-page">
            <Navbar title="沉浸学习" />
            <ErrorState message={loadErr} onRetry={() => window.location.reload()} />
          </div>
        </div>
      </div>
    )
  if (!session)
    return (
      <div className="viewport-shell">
        <div className="viewport-scroll" data-scroll-root="true">
          <div className="page page-full learn-session-page">
            <LoadingDots />
          </div>
        </div>
      </div>
    )
  if (historical)
    return (
      <div className="viewport-shell">
        <div className="viewport-scroll" data-scroll-root="true">
          <div className="page page-full learn-session-page">
            <Navbar title="沉浸学习" fallback="/" />
            <EmptyState
              title="历史内容不能重复学习"
              desc="每天的内容当天学，养成打卡的习惯。历史主题可以在内容库里回顾详情。"
              action={
                <button className="btn btn-primary" onClick={() => backTo(navigate, routerLocation, '/')}>
                  回今天学习
                </button>
              }
            />
          </div>
        </div>
      </div>
    )
  if (alreadyDone)
    return (
      <div className="viewport-shell">
        <div className="viewport-scroll" data-scroll-root="true">
          <div className="page page-full learn-session-page">
            <Navbar title="沉浸学习" fallback="/" />
            <EmptyState
              title={`今天已学完${learnType === 'phrase' ? '短语' : '单词'}`}
              desc={session.other_type_completed
                ? '今日该部分已学习完成，可以回首页查看或再练一遍。'
                : `这部分今天已经学习过了，可以直接去学${nextTypeLabel}。`}
              action={
                <div className="row" style={{ gap: 10, flexWrap: 'wrap', justifyContent: 'center' }}>
                  {!session.other_type_completed && (
                    <button
                      className="btn btn-primary"
                      onClick={() => navigate(`/learn/${contentId}/${nextLearnType}`, { replace: true })}
                    >
                      去学{nextTypeLabel}
                    </button>
                  )}
                  <button
                    className={session.other_type_completed ? 'btn btn-primary' : 'btn btn-outline'}
                    onClick={() => backTo(navigate, routerLocation, '/')}
                  >
                    回今天学习
                  </button>
                  <button
                    className="btn btn-outline"
                    onClick={() => navigate(`/learn/${contentId}/${learnType}?practice=1`, { replace: true })}
                  >
                    再练一遍
                  </button>
                </div>
              }
            />
          </div>
        </div>
      </div>
    )

  const stageLabel =
    phase === 'exposure'
        ? '第一阶段 · 听与看'
      : phase === 'quiz'
        ? activeQuizEntry?.stage === 2 ? '第二阶段 · 理解' : '第三阶段 · 运用'
        : '第四阶段 · 回忆'

  const header = (
    <Navbar
      title={`${session.theme_zh} · ${learnType === 'phrase' ? '短语' : '单词'}`}
      onBack={() => setConfirmExit(true)}
    />
  )

  const progressRow = (
    <div>
      <div className="row" style={{ justifyContent: 'space-between', marginBottom: 6 }}>
        <span className="learn-stage-tag">{stageLabel}</span>
        <span className="hint mono" style={{ fontSize: 13 }}>
          {phase === 'exposure' && `${exposureIndex + 1} / ${items.length}`}
          {phase === 'quiz' && `${quizIndex + 1} / ${quizQueue.length}`}
          {phase === 'recall' && `${recallIndex + 1} / ${recallOrder.length}`}
        </span>
      </div>
      <div className="track">
        <div
          className="fill"
          style={{
            width:
              phase === 'exposure'
                ? `${((exposureIndex + 1) / items.length) * 100}%`
                : phase === 'quiz'
                  ? `${((quizIndex + 1) / quizQueue.length) * 100}%`
                  : `${((recallIndex + 1) / recallOrder.length) * 100}%`,
          }}
        />
      </div>
    </div>
  )

  let activeFocusActions: ReactNode = null
  if (phase === 'exposure' && exposureItem) {
    activeFocusActions = (
      <button
        className="btn btn-primary btn-block btn-lg"
        disabled={!exposureReady}
        onClick={advanceExposure}
      >
        {exposureReady ? '继续' : '阅读中…'}
      </button>
    )
  } else if (phase === 'quiz' && quiz && activeQuizEntry) {
    activeFocusActions = (
      <button
        className={`btn btn-primary btn-block${submitted ? ' btn-wiggle' : ''}`}
        disabled={!selectedKey}
        onClick={() => { if (submitted) void answerAudio.advance(nextQuiz); else submitQuiz() }}
      >
        {submitted ? '继续' : '确认'}
      </button>
    )
  } else if (phase === 'recall' && recallItem) {
    if (slots.length === 0) {
      activeFocusActions = flipped ? (
        <div className="mastery-btns" onClick={(e) => e.stopPropagation()}>
          <button className="mastery-btn mastery-btn--0" onClick={() => void answerAudio.advance(() => rateMastery(0))}>还没记住</button>
          <button className="mastery-btn mastery-btn--4" onClick={() => void answerAudio.advance(() => rateMastery(4))}>记住了</button>
        </div>
      ) : (
        <button className="btn btn-primary btn-block" onClick={() => {
          answerAudio.start(null, itemText(recallItem))
          setFlipped(true)
        }}>
          揭示答案
        </button>
      )
    } else {
      activeFocusActions = (
        <button
          className={`btn btn-primary btn-block${wordSelectDone ? ' btn-wiggle' : ''}`}
          disabled={!wordSelectDone && slots.some((s) => s === null)}
          onClick={() => {
            if (!wordSelectDone) checkWordSelect(slots)
            else void answerAudio.advance(() => rateMastery(wordSelectOk ? 4 : 0))
          }}
        >
          {wordSelectDone ? '继续' : '确认答案'}
        </button>
      )
    }
  }

  const overlays = (
    <>
      {drillOpen && drillableWeakItems.length > 0 && (
        <LearnWeakDrillModal
          items={drillableWeakItems}
          onClose={() => setDrillOpen(false)}
          onComplete={(correctCount, totalCount) => {
            setDrillDone(true)
            setDrillOpen(false)
            toast(`已完成 ${totalCount} 个卡壳表达巩固（答对 ${correctCount}/${totalCount}）`)
          }}
        />
      )}

      {undoKnown && phase !== 'report' && (
        <div className="learn-undo-toast" role="status">
          <span>已标记「{itemText(undoKnown.item)}」为已掌握，不再进入复习</span>
          <button type="button" className="learn-undo-toast__btn" onClick={handleUndoKnown}>撤销</button>
        </div>
      )}
      {confirmExit && (
        <Confirm
          title="退出学习？"
          desc={draftError ? '当前设备无法保存草稿，退出将丢失进度。' : '进度已自动同步，切换手机或网页端都可以继续学习。'}
          confirmText="退出"
          onConfirm={() => {
            if (draftSyncTimerRef.current !== undefined) {
              window.clearTimeout(draftSyncTimerRef.current)
              draftSyncTimerRef.current = undefined
            }
            if (contentId && (learnType === 'word' || learnType === 'phrase') && latestDraftRef.current) {
              const pendingDraft = latestDraftRef.current
              latestDraftRef.current = null
              void saveServerLearnDraft(contentId, learnType, pendingDraft, { keepalive: true })
            }
            safeBack(navigate, routerLocation, '/')
          }}
          onCancel={() => setConfirmExit(false)}
        />
      )}
    </>
  )

  const sessionBody = (
    <div className="page page-full learn-session-page">
      {header}
      {resumed && phase !== 'report' && <div className="resume-note" role="status">已恢复上次学习进度 <button className="text-action" onClick={() => setResumed(false)}>知道了</button></div>}
      {draftError && <div className="save-status save-status--error" role="alert">当前设备无法保存本地进度，请在离开前完成学习。</div>}
      {phase !== 'report' && <ol className="learn-steps" aria-label="学习阶段">
        {['听与看', '理解', '运用', '回忆'].map((label, index) => {
          const active = phase === 'exposure' ? 0 : phase === 'recall' ? 3 : activeQuizEntry?.stage === 2 ? 1 : 2
          return <li key={label} className={index === active ? 'is-current' : index < active ? 'is-complete' : ''} aria-current={index === active ? 'step' : undefined}><span>{index + 1}</span>{label}</li>
        })}
      </ol>}
      {phase !== 'report' && progressRow}

      {/* ===== 阶段 1：曝光 ===== */}
      {phase === 'exposure' && exposureItem && (
        <div className="learn-card anim-in" key={exposureItem.id}>
          <div className="learn-card__top">
            <span className="learn-card__top-spacer" aria-hidden />
            <button
              key={`known-exposure-${exposureItem.id}`}
              type="button"
              className="learn-known-btn"
              onClick={(e) => {
                e.currentTarget.blur()
                markCurrentKnown(exposureItem)
              }}
            >
              <CheckCircle2 size={14} aria-hidden />
              已掌握
            </button>
          </div>
          <DoubleClickLookupText text={itemText(exposureItem)} className="learn-card__en" />
          {exposureItem.type === 'word' && <div className="muted">{exposureItem.phonetic} · {exposureItem.part_of_speech}</div>}
          <div className="learn-card__zh">{exposureItem.meaning}</div>
          <div className="learn-card__actions">
            <FavoriteStar itemType={exposureItem.type} itemId={exposureItem.id}
              word={exposureItem.type === 'word' ? exposureItem.word : undefined} size={18} />
            <SpeakButton text={itemText(exposureItem)} size={16} preload />
          </div>
          {exposureItem.type === 'phrase' && exposureItem.example_en && (
            <details className="learn-card__ex" open>
              <summary>语境例句</summary>
              <DoubleClickLookupText text={exposureItem.example_en} className="serif" />
              <div className="muted">{exposureItem.example_cn}</div>
              <div className="learn-card__ex-actions">
                <SentenceFavoriteStar
                  text={exposureItem.example_en}
                  translation={exposureItem.example_cn}
                  note={exposureItem.phrase}
                  sourceType="learn_example"
                  sourceLabel="每日学习 · 例句"
                  size={15}
                />
                <SpeakButton text={exposureItem.example_en} source="fish" size={15} preload />
              </div>
            </details>
          )}
          {exposureItem.type === 'word' && exposureItem.example && (
            <div className="learn-card__ex">
              <DoubleClickLookupText text={exposureItem.example} className="serif" />
              {exposureItem.example_cn && <div className="muted">{exposureItem.example_cn}</div>}
              <div className="learn-card__ex-actions">
                <SentenceFavoriteStar
                  text={exposureItem.example}
                  translation={exposureItem.example_cn}
                  note={exposureItem.word}
                  sourceType="learn_example"
                  sourceLabel="每日学习 · 例句"
                  size={15}
                />
                <SpeakButton text={exposureItem.example} source="fish" size={15} preload />
              </div>
            </div>
          )}
        </div>
      )}

      {/* ===== 阶段 2/3：测验 ===== */}
      {phase === 'quiz' && quiz && activeQuizEntry && (
        <div
          className={`quiz-card-main anim-in${submitted ? (selectedKey === quiz.answer ? ' is-ok' : ' is-bad') : ''}`}
          key={`${activeQuizEntry.item.id}-${activeQuizEntry.stage}-${quizIndex}`}
        >
          <div className="learn-card__top">
            <span className="type-badge">
              {activeQuizEntry.stage === 2 ? '理解' : '运用'}
            </span>
            <button
              key={`known-quiz-${activeQuizEntry.item.id}-${activeQuizEntry.stage}-${quizIndex}`}
              type="button"
              className="learn-known-btn"
              onClick={(e) => {
                e.currentTarget.blur()
                markCurrentKnown(activeQuizEntry.item)
              }}
            >
              <CheckCircle2 size={14} aria-hidden />
              已掌握
            </button>
          </div>
          <div className="prompt" style={{ textAlign: 'left' }}><DoubleClickLookupText text={quiz.question} /></div>
          <div className="opts">
            {quiz.options.map((opt) => {
              const isSel = selectedKey === opt.key
              const isAnswer = submitted && opt.key === quiz.answer
              const isWrongPick = submitted && isSel && opt.key !== quiz.answer
              const isDim = submitted && !isSel && opt.key !== quiz.answer
              const optClass = `opt${isSel && !submitted ? ' is-selected' : ''}${isAnswer ? ' is-correct' : ''}${isWrongPick ? ' is-wrong' : ''}${isDim ? ' is-dim' : ''}`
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
                  onClick={() => setSelectedKey(opt.key)}
                  onDoubleClick={() => {
                    if (!isFinePointer() || submitted) return
                    setSelectedKey(opt.key)
                    submitQuiz(opt.key)
                  }}
                >
                  <span className="opt__key">{opt.key}</span>
                  <span className="opt__text">{opt.text}</span>
                </button>
              )
            })}
          </div>
          {submitted && (
            <AnswerFeedback
              correct={selectedKey === quiz.answer}
              title={selectedKey === quiz.answer ? '回答正确' : '回答错误'}
            >
              {selectedKey !== quiz.answer && (
                <div className="feedback__sub">
                  正确答案：{quiz.answer}.{' '}
                  <DoubleClickLookupText text={quiz.options.find((o) => o.key === quiz.answer)?.text ?? ''} />
                </div>
              )}
              <AnswerDetails meaning={activeQuizEntry.item.meaning} hint={quiz.hint} />
            </AnswerFeedback>
          )}
        </div>
      )}

      {/* ===== 阶段 4：回忆 ===== */}
      {phase === 'recall' && recallItem && (
        <div
          className={`learn-card learn-flip anim-in${wordSelectDone ? (wordSelectOk ? ' is-ok' : ' is-bad') : ''}`}
          key={recallItem.id}
        >
          <div className="learn-card__top">
            <span className="learn-stage-tag">
              {slots.length === 0
                ? (flipped ? '回忆自评' : '用英语怎么说？')
                : (recallItem.type === 'word' ? '拼出这个单词' : '拼出这个短语')}
            </span>
            <button
              key={`known-recall-${recallItem.id}`}
              type="button"
              className="learn-known-btn"
              onClick={(e) => {
                e.currentTarget.blur()
                markCurrentKnown(recallItem)
              }}
            >
              <CheckCircle2 size={14} aria-hidden />
              已掌握
            </button>
          </div>
          {slots.length === 0 ? (
            /* 自评翻卡 */
            flipped ? (
              <>
                <DoubleClickLookupText text={itemText(recallItem)} className="learn-card__en" />
                {recallItem.type === 'word' && <div className="muted">{recallItem.phonetic} · {recallItem.part_of_speech}</div>}
                <div className="learn-card__zh">{recallItem.meaning}</div>
                <div className="learn-card__actions">
                  <FavoriteStar itemType={recallItem.type} itemId={recallItem.id}
                    word={recallItem.type === 'word' ? recallItem.word : undefined} size={18} />
                  <SpeakButton text={itemText(recallItem)} size={16} preload />
                </div>
                {recallItem.type === 'word' && recallItem.example && (
                  <div className="learn-card__ex">
                    <DoubleClickLookupText text={recallItem.example} className="serif" />
                    {recallItem.example_cn && <div className="muted">{recallItem.example_cn}</div>}
                    <div className="learn-card__ex-actions">
                      <SentenceFavoriteStar
                        text={recallItem.example}
                        translation={recallItem.example_cn}
                        note={recallItem.word}
                        sourceType="learn_example"
                        sourceLabel="每日学习 · 例句"
                        size={15}
                      />
                      <SpeakButton text={recallItem.example} source="fish" size={15} preload />
                    </div>
                  </div>
                )}
              </>
            ) : (
              <>
                <div className="learn-card__zh" style={{ fontSize: 20, fontWeight: 600 }}>
                  {recallItem.meaning}
                </div>
              </>
            )
          ) : (
            /* 拼写：短语按词块、单词按字母 */
            <>
              <div className="learn-card__zh" style={{ fontSize: 18, fontWeight: 600 }}>
                {recallItem.meaning}
              </div>
              <div className="learn-card__actions">
                <SpeakButton text={itemText(recallItem)} size={18} preload />
              </div>
              <div
                className={`slots${recallItem.stage4_quiz?.type === 'letter_select' ? ' slots--letters' : ''}`}
                style={recallItem.stage4_quiz?.type === 'letter_select'
                  ? {
                      display: 'grid',
                      // 长单词不换行：每格最多和候选块一样大（44px），空间不足时等比缩小；
                      // 配合 CSS 的 aspect-ratio:1 保持正方形，字号缩小而不是把格子压成细长矩形。
                      gridTemplateColumns: `repeat(${slots.length}, minmax(0, 44px))`,
                      justifyContent: 'center',
                    }
                  : undefined}
                onClick={(e) => e.stopPropagation()}
              >
                {slots.map((s, i) => (
                  <button
                    key={i}
                    className={`slot${s ? ' is-filled' : ''}${wordSelectDone && s ? (wordSelectOk ? ' is-correct' : ' is-wrong') : ''}`}
                    onClick={() => tapSlot(i)}
                  >
                    {s ?? ''}
                  </button>
                ))}
              </div>
              <div className="tiles" onClick={(e) => e.stopPropagation()}>
                {tiles.map((t, i) => (
                  <button key={i} className="tile" disabled={t.used} onClick={() => tapTile(i)}>
                    {t.text}
                  </button>
                ))}
              </div>
              {!wordSelectDone && (
                <div className="row" style={{ justifyContent: 'center', gap: 10 }}>
                  <button
                    className="btn btn-outline"
                    disabled={!slots.some((s) => s === null)}
                    onClick={giveHint}
                  >
                    提示
                  </button>
                  <button className="btn btn-outline" onClick={skipSpelling}>
                    跳过
                  </button>
                </div>
              )}
              {recallItem.stage4_quiz?.type === 'letter_select' && !wordSelectDone && (
                <div className="hint" style={{ textAlign: 'center' }}>
                  支持键盘输入：字母填入 · 退格删除 · 回车提交
                </div>
              )}
              {wordSelectDone && (
                <AnswerFeedback correct={wordSelectOk} title={wordSelectOk ? '拼写正确' : '再看看'}>
                  <AnswerDetails meaning={recallItem.meaning} />
                  {!wordSelectOk && recallItem.stage4_quiz && (
                    <div className="feedback__sub serif">
                      <DoubleClickLookupText text={recallItem.stage4_quiz.correct_phrase} />
                    </div>
                  )}
                </AnswerFeedback>
              )}
            </>
          )}
        </div>
      )}

      {/* ===== 报告 ===== */}
      {phase === 'report' && (
        <div className="learn-report-focus anim-in">
          <section className="result-hero learn-report-hero" aria-label="今日学习结果">
            <div className="result-hero__completion-mark result-hero__completion-mark--ceremony">
              <Check size={28} strokeWidth={2.5} aria-hidden />
            </div>
            <div className="result-hero__title" role="status" aria-live="polite">
              {checkInCompleted
                ? '今日打卡完成'
                : singleTypeCompleted
                  ? `${currentTypeLabel}学习完成`
                  : '学习完成！'}
            </div>
            <div className="muted learn-report-hero__sub">
              {session.theme_zh} · {currentTypeLabel} {items.length} 项 · 本次学习用时{' '}
              {durationText(pendingSave.current?.report.duration_seconds ?? 0)}
            </div>
            {checkInCompleted && !dailyCompleted && canContinueOptionalWords && (
              <div className="muted learn-report-hero__hint">
                已完成短语课并打卡，可继续学单词巩固（可选）
              </div>
            )}
            {needsPhraseForCheckIn && (
              <div className="muted learn-report-hero__hint">
                完成短语课即可打卡
              </div>
            )}
            {!checkInCompleted && singleTypeCompleted && learnType === 'phrase' && !session?.other_type_completed && (
              <div className="muted learn-report-hero__hint">
                完成短语课即可打卡，可继续学单词巩固（可选）
              </div>
            )}
            {checkInCompleted && hasActiveStreak && (
              <p className="result-hero__streak">
                <Flame size={16} aria-hidden />
                已连续打卡 {activeStreakDays.toLocaleString('zh-CN')} 天
              </p>
            )}
          </section>

          <div
            className={`learn-result-summary learn-result-summary--compact${knownCount > 0 ? ' learn-result-summary--three' : ''}`}
            style={{ gridTemplateColumns: `repeat(${summaryCells.length}, minmax(0, 1fr))` }}
            aria-label="本次学习结果"
          >
            {summaryCells.map((cell) => (
              <div key={cell.label} className="learn-result-summary__cell">
                <span>{cell.label}</span>
                <strong>{cell.n}<small>项</small></strong>
              </div>
            ))}
          </div>

          {saved && checkInCompleted && completionCheckIn?.checked_in && (
            <>
              <section className="learning-checkin-receipt" aria-label="学习签到奖励">
                <span className="learning-checkin-receipt__icon"><Clock size={20} aria-hidden /></span>
                <div className="learning-checkin-receipt__copy">
                  <strong>签到奖励 +{minutesText(completionCheckIn.reward_seconds)} 分钟</strong>
                  <span>本周连续第 {completionCheckIn.streak_day}/{completionCheckIn.reward_days} 天，明天 +{minutesText(completionCheckIn.next_reward_seconds)} 分钟</span>
                </div>
              </section>
              <ReminderPrePromptCard variant="post-checkin" previewTheme={session.theme_zh} />
            </>
          )}

          {saved && <AchievementCelebration variant="ceremony" showCheckin={false} awardsOnly feedback={completionFeedback} />}

          {weakItems.length > 0 ? (
            <section className="card learn-weak-card" aria-label="本课卡壳表达">
              <div className="learn-weak-card__head">
                <h3 className="learn-weak-card__title">本课卡壳（{weakItems.length}）</h3>
                <span className={`learn-weak-tag${drillDone ? ' is-done' : ''}`}>
                  {drillDone ? '✓ 已趁热巩固' : '点击展开辨析'}
                </span>
              </div>
              <div className="learn-weak-list">
                {weakItems.map((w) => {
                  const isExpanded = !!weakExpanded[w.item.id]
                  return (
                    <div key={w.item.id} className="learn-weak-row">
                      <div className="learn-weak-row__head">
                        <button
                          type="button"
                          className="learn-weak-row__toggle"
                          aria-expanded={isExpanded}
                          onClick={() => setWeakExpanded((prev) => ({ ...prev, [w.item.id]: !isExpanded }))}
                        >
                          <span className="learn-weak-row__main">
                            <span className="learn-weak-row__en serif">{w.text}</span>
                            <span className="learn-weak-row__cn">{w.meaning}</span>
                          </span>
                          <span className="learn-weak-row__right">
                            <span className="learn-weak-tag is-warn">{w.issueTag}</span>
                            <span className="learn-weak-row__chev" aria-hidden="true">
                              {isExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                            </span>
                          </span>
                        </button>
                        <SpeakButton text={w.text} size={15} />
                      </div>
                      {isExpanded && (
                        <div className="learn-weak-row__detail">
                          {w.tip && (
                            <div>
                              <strong>辨析：</strong>
                              {w.tip}
                            </div>
                          )}
                          {w.exampleEn && (
                            <div className="learn-weak-row__example">
                              <div className="serif">
                                <strong>例句：</strong>
                                <DoubleClickLookupText text={w.exampleEn} />
                              </div>
                              <div className="row" style={{ gap: 10, flex: 'none' }}>
                                <SentenceFavoriteStar
                                  text={w.exampleEn}
                                  translation={w.exampleCn}
                                  note={w.text}
                                  sourceType="learn_example"
                                  sourceLabel="每日学习 · 例句"
                                  size={13}
                                />
                                <SpeakButton text={w.exampleEn} source="fish" size={13} />
                              </div>
                            </div>
                          )}
                          {w.exampleCn && <div className="muted">{w.exampleCn}</div>}
                          {!w.tip && !w.exampleEn && !w.exampleCn && (
                            <div className="muted">核心释义：{w.meaning || '暂无补充说明'}</div>
                          )}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            </section>
          ) : (
            items.length > knownCount && (
              <div className="learn-zero-weak" aria-label="本课掌握情况">
                本课全部一次稳稳拿下，没有卡壳表达！
              </div>
            )
          )}

          <div className="learn-report-actions">
            {needsPhraseForCheckIn ? (
              <>
                {drillableWeakItems.length > 0 && !drillDone ? (
                  <div className="learn-report-actions__pair">
                    <button
                      type="button"
                      className="btn btn-primary btn-lg"
                      onClick={() => navigate(`/learn/${contentId}/phrase`, { replace: true })}
                    >
                      继续短语打卡
                    </button>
                    <button
                      type="button"
                      className="btn btn-outline btn-lg"
                      onClick={() => setDrillOpen(true)}
                    >
                      趁热巩固 {drillableWeakItems.length} 词（30秒）
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="btn btn-primary btn-block btn-lg"
                    onClick={() => navigate(`/learn/${contentId}/phrase`, { replace: true })}
                  >
                    继续短语打卡
                  </button>
                )}
              </>
            ) : drillableWeakItems.length > 0 && !drillDone ? (
              <>
                <div className="learn-report-actions__pair">
                  <button
                    type="button"
                    className="btn btn-primary btn-lg"
                    onClick={() => setDrillOpen(true)}
                  >
                    趁热巩固这 {drillableWeakItems.length} 个词（30秒）
                  </button>
                  {canPracticeScene ? (
                    <button
                      type="button"
                      className="btn btn-outline btn-lg"
                      onClick={() => navigate(`/conversation?mode=topic&contentId=${contentId}`, { replace: true })}
                    >
                      练今日场景实战
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-outline btn-lg"
                      disabled={!saved}
                      onClick={() => navigate('/practice/review', { replace: true })}
                    >
                      去复习
                    </button>
                  )}
                </div>
                {canPracticeScene && (
                  <button
                    type="button"
                    className="btn btn-outline btn-block"
                    disabled={!saved}
                    onClick={() => navigate('/practice/review', { replace: true })}
                  >
                    去复习
                  </button>
                )}
              </>
            ) : (
              <>
                {canPracticeScene ? (
                  <div className="learn-report-actions__pair">
                    <button
                      type="button"
                      className="btn btn-primary btn-lg"
                      onClick={() => navigate(`/conversation?mode=topic&contentId=${contentId}`, { replace: true })}
                    >
                      练今日场景实战
                    </button>
                    <button
                      type="button"
                      className="btn btn-outline btn-lg"
                      disabled={!saved}
                      onClick={() => navigate('/practice/review', { replace: true })}
                    >
                      去复习
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="btn btn-primary btn-block btn-lg"
                    disabled={!saved}
                    onClick={() => navigate('/practice/review', { replace: true })}
                  >
                    去复习
                  </button>
                )}
                {drillableWeakItems.length > 0 && drillDone && (
                  <button
                    type="button"
                    className="btn btn-outline btn-block"
                    onClick={() => setDrillOpen(true)}
                  >
                    再巩固一遍
                  </button>
                )}
              </>
            )}

            {canContinueOptionalWords && (
              <button
                type="button"
                className="btn btn-outline btn-block"
                onClick={() => navigate(`/learn/${contentId}/word`, { replace: true })}
              >
                继续学单词（可选）
              </button>
            )}

            <button
              type="button"
              className="btn btn-ghost btn-block"
              disabled={!saved}
              onClick={() => backTo(navigate, routerLocation, '/')}
            >
              返回今日
            </button>
          </div>
        </div>
      )}

      {submitting && <div className="save-status hint" role="status">正在保存学习记录…</div>}
      {saved && <div className="save-status" role="status">学习记录已保存</div>}
      {saveError && (
        <div className="save-status save-status--error">
          <span>{saveError}</span>
          <button className="text-action" onClick={() => void saveSession()}>重试</button>
        </div>
      )}
    </div>
  )

  if (activeFocusActions !== null) {
    return (
      <div className="focus-page--bounded">
        <div className="focus-page__scroll" ref={scrollRef} data-scroll-root="true">
          {sessionBody}
        </div>
        <div className="focus-actions">{activeFocusActions}</div>
        {overlays}
      </div>
    )
  }

  return (
    <div className="viewport-shell">
      <div className="viewport-scroll" ref={scrollRef} data-scroll-root="true">
        {sessionBody}
      </div>
      {overlays}
    </div>
  )
}

function countDist(m: Record<number, number>, target: number) {
  return Object.values(m).filter((v) => v === target).length
}

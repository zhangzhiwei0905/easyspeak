import { useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { Check, X, Volume2, Flame, Clock3, LoaderCircle } from 'lucide-react'
import { api } from '../lib/api'
import { backTo } from '../lib/navigation'
import type { QuizQuestion, QuizResult } from '../types/api'
import { speak, stopAudio } from '../lib/audio'
import { useAnswerAudio } from '../hooks/useAnswerAudio'
import { useCompletionAudio } from '../hooks/useCompletionAudio'
import { shuffle, quizTypeMeta } from '../lib/format'
import Navbar from '../components/Navbar'
import { LoadingDots, ErrorState, EmptyState } from '../components/States'
import { Confirm } from '../components/Toast'
import AnswerFeedback from '../components/AnswerFeedback'
import AnswerDetails from '../components/AnswerDetails'
import DoubleClickLookupText from '../components/DoubleClickLookupText'
import { isFinePointer } from '../lib/lookupSelection'
import { ignoreExerciseKey } from '../lib/exerciseKeyboard'
import { activityRequest, archiveActivity, beginMemoryActivity, recordMemoryAnswer, flushMemoryCheckpoints, sealMemoryActivity, readActivityValue, persistActivityValue, type MemoryActivityDraft } from '../lib/memoryActivity'
import { clearQuizDraft, parseQuizCount } from '../lib/quizStorage'

interface QuizDraft {
  questions: QuizQuestion[]
  idx: number
  selectedKey: string | null
  submitted: boolean
  streak: number
  reorderWords: string[]
  tilePool: { text: string; used: boolean }[]
  answers: { question_id: number; question_type: string; answer: string }[]
  startedAt?: number
  finalBody?: unknown
  result?: QuizResult
}
/** Issued check IDs and durable first responses are the authority after partial page writes. */
function recoverQuizAnswers(questions: QuizQuestion[], memory: MemoryActivityDraft | undefined, fallback: QuizDraft['answers']) {
  if (!memory) return fallback
  return questions.flatMap((q) => {
    const first = q.check_id ? memory.firstAnswers[q.check_id] : undefined
    return first && !first.skipped && typeof first.answer === 'string'
      ? [{ question_id: q.question_id, question_type: q.question_type, answer: first.answer }] : []
  })
}

export default function QuizPlay() {
  const navigate = useNavigate()
  const location = useLocation()
  const [params] = useSearchParams()
  const modeParam = params.get('mode') || 'random'
  const categoryParam = params.get('category')
  const countParam = parseQuizCount(params.get('count'))

  const [questions, setQuestions] = useState<QuizQuestion[] | null>(null)
  const [loadErr, setLoadErr] = useState<string | null>(null)
  const [loadAttempt, setLoadAttempt] = useState(0)
  const [loadCancelled, setLoadCancelled] = useState(false)
  const [waitSeconds, setWaitSeconds] = useState(0)
  const [idx, setIdx] = useState(0)
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [submitted, setSubmitted] = useState(false)
  const [streak, setStreak] = useState(0)
  const [reorderWords, setReorderWords] = useState<string[]>([])
  const [tilePool, setTilePool] = useState<{ text: string; used: boolean }[]>([])
  const [answers, setAnswers] = useState<{ question_id: number; question_type: string; answer: string }[]>([])
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [confirmExit, setConfirmExit] = useState(false)
  const finished = useRef(false)
  const archived = useRef(false)
  const startedAtRef = useRef<number>(Date.now())
  const memory = useRef<MemoryActivityDraft | undefined>(undefined)
  const finalBody = useRef<unknown>(undefined)
  const completedResult = useRef<QuizResult | undefined>(undefined)
  const scrollRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    scrollRef.current?.scrollTo(0, 0)
  }, [idx])

  const isRandom = modeParam === 'random' || modeParam === 'lightning'
  const isWrong = modeParam === 'wrong_review'
  const requestedCount = isRandom ? countParam : 10
  const draftName = `quiz:${modeParam}:${categoryParam ?? ''}${isRandom && countParam !== 10 ? `:${countParam}` : ''}`
  const persistQuiz = (extra: Partial<QuizDraft> = {}) => {
    if (!questions || archived.current) return
    persistActivityValue(draftName, { questions, idx, selectedKey, submitted, streak,
      reorderWords, tilePool, answers, startedAt: startedAtRef.current, finalBody: finalBody.current, result: completedResult.current, ...extra })
  }
  const from = (location.state as { from?: string } | null)?.from
  const exitToQuiz = () => backTo(navigate, location, '/practice/quiz')
  const confirmExitQuiz = () => {
    answerAudio.cancel()
    stopAudio()
    clearQuizDraft(draftName, memory.current?.context.activity_id)
    exitToQuiz()
  }
  const loadRequestId = useRef(0)
  const playCompletion = useCompletionAudio(`${modeParam}:${categoryParam}:${requestedCount}:${loadAttempt}`)

  const title = isWrong ? '测验错题' : isRandom ? '随机出题' : '主题测验'

  useEffect(() => {
    const requestCounter = loadRequestId
    const requestId = ++requestCounter.current
    setQuestions(null)
    setLoadErr(null)
    setLoadCancelled(false)
    setWaitSeconds(0)
    const body: Record<string, unknown> = {
      mode: isRandom ? 'random' : isWrong ? 'wrong_review' : 'theme',
      question_count: requestedCount,
    }
    if (!isRandom && !isWrong && categoryParam) {
      body.category = categoryParam.split(',')
    }
    let request: Record<string, unknown>
    const saved = readActivityValue<QuizDraft>(draftName)
    try { request = activityRequest(draftName, body) }
    catch { setLoadErr('无法保留本地活动，请检查设备存储后重试'); return }
    if (saved?.result) {
      const recoveredDuration = typeof saved.startedAt === 'number' && Number.isFinite(saved.startedAt)
        ? Math.max(1, Math.round((Date.now() - saved.startedAt) / 1000))
        : undefined
      try {
        archiveActivity(draftName)
        archiveActivity(`request:${draftName}`)
        archived.current = true
      } catch { /* Retain the acknowledged result if storage is full. */ }
      navigate('/quiz-result', {
        state: {
          result: saved.result,
          mode: isRandom ? 'random' : modeParam,
          category: categoryParam,
          count: isRandom ? countParam : undefined,
          from,
          durationSeconds: recoveredDuration,
          questions: saved.questions,
        },
        replace: true,
      })
      return
    }
    const load = saved?.questions ? Promise.resolve(saved.questions) : api.post<QuizQuestion[]>('/quiz/generate', request)
    load.then((qs) => {
        if (requestCounter.current !== requestId) return
        const grouped = new Map<string, { item_type: 'word' | 'phrase'; item_id: number; check_ids: string[] }>()
        qs.forEach((q) => {
          if (!q.check_id || !q.item_type) return
          const key = `${q.item_type}:${q.question_id}`
          const item = grouped.get(key) ?? { item_type: q.item_type, item_id: q.question_id, check_ids: [] }
          item.check_ids.push(q.check_id)
          grouped.set(key, item)
        })
        memory.current = beginMemoryActivity(qs[0]?.memory_activity ?? undefined, [...grouped.values()])
        if (saved) {
          startedAtRef.current = typeof saved.startedAt === 'number' && Number.isFinite(saved.startedAt)
            ? saved.startedAt
            : Date.now()
          const current = qs[saved.idx]
          const first = current?.check_id ? memory.current?.firstAnswers[current.check_id] : undefined
          setIdx(saved.idx)
          setSelectedKey(first ? current.options.find((option) => option.text === first.answer)?.key ?? saved.selectedKey : saved.selectedKey)
          setSubmitted(!!first || saved.submitted)
          setStreak(saved.streak); setReorderWords(first && typeof first.answer === 'string' ? first.answer.split(' ') : saved.reorderWords); setTilePool(saved.tilePool)
          setAnswers(recoverQuizAnswers(qs, memory.current, saved.answers))
          finalBody.current = saved.finalBody
          if (saved.finalBody) setSaveError('上次交卷尚未确认，结果已保留，请重试')
          const q = qs[saved.idx]
          if (q) setReadyId(`${saved.idx}:${q.question_type}:${q.question_id}`)
        } else {
          startedAtRef.current = Date.now()
          persistActivityValue(draftName, { questions: qs, idx: 0, selectedKey: null, submitted: false,
            streak: 0, reorderWords: [], tilePool: [], answers: [], startedAt: startedAtRef.current })
        }
        setQuestions(qs)
      })
      .catch((e: unknown) => {
        if (requestCounter.current === requestId) setLoadErr(e instanceof Error ? e.message : '加载失败')
      })
    return () => {
      if (requestCounter.current === requestId) requestCounter.current++
    }
  }, [isRandom, isWrong, categoryParam, countParam, requestedCount, loadAttempt, draftName, modeParam, navigate, from])

  useEffect(() => {
    if (!questions) return
    try { persistQuiz() } catch { setSaveError('本地草稿保存失败，请检查设备存储后重试') }
    // Persist the visible activity when answers/progress change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [questions, idx, selectedKey, submitted, streak, reorderWords, tilePool, answers])

  const waitingForQuestions = !questions && !loadErr && !loadCancelled
  useEffect(() => {
    if (!waitingForQuestions) return
    const timer = window.setInterval(() => setWaitSeconds((seconds) => seconds + 1), 1000)
    return () => window.clearInterval(timer)
  }, [waitingForQuestions, loadAttempt])

  const retryLoad = () => setLoadAttempt((attempt) => attempt + 1)
  const cancelLoad = () => {
    loadRequestId.current++
    setLoadErr(null)
    setLoadCancelled(true)
  }

  const q = questions?.[idx]
  const meta = q ? quizTypeMeta(q.question_type) : null

  const answerText = useMemo(() => q?.accepted_answers[0] ?? '', [q])
  const answerAudio = useAnswerAudio(`${idx}`, q?.tts_text ?? '')
  const isReorder = q?.interaction_type === 'reorder' || q?.interaction_type === 'word_select'
  const answerWords = answerText.split(' ').filter(Boolean)
  const reorderDone = reorderWords.length === answerWords.length
  const reorderOk =
    reorderDone &&
    reorderWords.join(' ').toLowerCase().replace(/\s+/g, ' ').trim() ===
      answerText.toLowerCase().replace(/\s+/g, ' ').trim()

  // 题目切换时初始化 reorder 词块
  const [readyId, setReadyId] = useState<string | null>(null)
  const qid = q ? `${idx}:${q.question_type}:${q.question_id}` : null
  if (q && isReorder && readyId !== qid && !submitted) {
    setReadyId(qid)
    setReorderWords([])
    setTilePool(shuffle(q.options.map((o) => o.text)).map((text) => ({ text, used: false })))
  }
  if (q && !isReorder && readyId !== qid) {
    setReadyId(qid)
  }

  const currentAnswer = (keyOverride?: string): string => {
    if (!q) return ''
    if (isReorder) return reorderWords.join(' ')
    const key = keyOverride ?? selectedKey
    const sel = q.options.find((o) => o.key === key)
    return sel?.text ?? ''
  }

  const isCorrectNow = (keyOverride?: string): boolean => {
    if (!q) return false
    if (isReorder) return reorderOk
    const key = keyOverride ?? selectedKey
    const sel = q.options.find((o) => o.key === key)
    return !!sel?.is_answer
  }

  const submit = (keyOverride?: string) => {
    const key = keyOverride ?? selectedKey
    if (!q || submitted || finished.current || saving || (isReorder ? !reorderDone : !key)) return
    const ok = isCorrectNow(key ?? undefined)
    const answerVal = currentAnswer(key ?? undefined)
    const nextAnswers = [...answers, { question_id: q.question_id, question_type: q.question_type, answer: answerVal }]
    try {
      if (q.check_id) recordMemoryAnswer(memory.current, { check_id: q.check_id, answer: answerVal }, !ok)
      persistQuiz({ selectedKey: key, submitted: true, answers: nextAnswers, streak: ok ? streak + 1 : 0 })
    } catch { setSaveError('无法保存首次回答，草稿已保留，请检查设备存储'); return }
    if (!answerAudio.start(ok)) return
    void flushMemoryCheckpoints(memory.current, api.post).catch(() => { /* Exact checkpoint is durable. */ })
    setSelectedKey(key)
    setSubmitted(true)
    if (navigator.vibrate) navigator.vibrate(ok ? 15 : 40)
    if (ok) {
      setStreak((s) => s + 1)
    } else {
      setStreak(0)
    }
    setAnswers(nextAnswers)
  }

  const finish = async () => {
    if (!questions || finished.current) return
    finished.current = true
    answerAudio.cancel()
    stopAudio()
    setSaving(true)
    setSaveError(null)
    try {
      const confirmedAnswers = recoverQuizAnswers(questions, memory.current, answers)
      setAnswers(confirmedAnswers)
      if (finalBody.current && memory.current) {
        const previous = finalBody.current as { answers: QuizDraft['answers'] }
        if (JSON.stringify(previous.answers) !== JSON.stringify(confirmedAnswers)) {
          // Only the invalid attached history is repaired; sealed evidence and first answers never change.
          persistActivityValue(`${draftName}:unreconciled-final`, finalBody.current)
          finalBody.current = { ...previous, answers: confirmedAnswers }
        }
      }
      if (!finalBody.current) {
        const envelope = await sealMemoryActivity(memory.current, api.post, true)
        finalBody.current = { answers: confirmedAnswers, ...(envelope ? { memory: envelope } : {}) }
      }
      persistQuiz({ answers: confirmedAnswers })
      const result = await api.post<QuizResult>('/quiz/submit', finalBody.current)
      completedResult.current = result
      persistQuiz({ result })
      // QuizPlay owns this bounded playback before handoff. Historical result
      // routes never own a sound or a persisted navigation token.
      if (!await playCompletion()) return
      try {
        archiveActivity(draftName)
        archiveActivity(`request:${draftName}`)
        archived.current = true
      } catch { /* Keep acknowledged result for quiet recovery. */ }
      navigate('/quiz-result', {
        state: {
          result,
          mode: isRandom ? 'random' : modeParam,
          category: categoryParam,
          count: isRandom ? countParam : undefined,
          from,
          durationSeconds: Math.max(1, Math.round((Date.now() - startedAtRef.current) / 1000)),
          questions,
        },
        replace: true,
      })
    } catch (e) {
      finished.current = false
      setSaveError(e instanceof Error ? e.message : '交卷失败，请重试')
    } finally {
      setSaving(false)
    }
  }

  const next = () => {
    if (!questions || saving) return
    // 听力题提交后会在朗读原文，切题时必须停掉，别让声音串到下一题
    stopAudio()
    if (idx + 1 >= questions.length) {
      void finish()
      return
    }
    setSelectedKey(null)
    setSubmitted(false)
    setReorderWords([])
    if (questions && idx + 1 < questions.length) {
      setIdx(idx + 1)
    }
  }

  /* Web 端回车 = 主按钮：未作答→确认答案，已提交→下一题，交卷失败→重试交卷 */
  const keyHandlerRef = useRef<(e: KeyboardEvent) => void>(() => {})
  keyHandlerRef.current = (e: KeyboardEvent) => {
    if (e.key !== 'Enter' || ignoreExerciseKey(e)) return
    if (confirmExit) return
    if (saveError) {
      e.preventDefault()
      void finish()
      return
    }
    if (!q || finished.current || saving) return
    e.preventDefault()
    if (!submitted) {
      if (isReorder ? reorderDone : !!selectedKey) submit()
    } else {
      void answerAudio.advance(next)
    }
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => keyHandlerRef.current(e)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  if (loadErr)
    return (
      <div className="viewport-shell">
        <div className="viewport-scroll" data-scroll-root="true">
          <div className="page page-full focus-page">
            <Navbar title={title} onBack={exitToQuiz} />
            <ErrorState message={loadErr} onRetry={retryLoad} />
            <button className="btn btn-ghost btn-block" onClick={exitToQuiz}>返回练习中心</button>
          </div>
        </div>
      </div>
    )
  if (questions?.length === 0) return (
    <div className="viewport-shell">
      <div className="viewport-scroll" data-scroll-root="true">
        <div className="page page-full focus-page"><Navbar title={title} onBack={exitToQuiz} />
          <EmptyState title={isWrong ? '暂无错题' : '当前没有可用题目'} desc={isWrong ? '所有错题已完成，继续保持。' : '换个主题再试试。'}
            action={<button className="btn btn-primary" onClick={exitToQuiz}>返回测验</button>} />
        </div>
      </div>
    </div>
  )
  if (!questions || !q || !meta)
    return (
      <div className="viewport-shell">
        <div className="viewport-scroll" data-scroll-root="true">
          <div className="page page-full focus-page">
            <Navbar title={title} onBack={exitToQuiz} />
            {loadCancelled ? (
              <EmptyState
                title="已取消准备"
                desc="还没有开始答题，也没有产生学习记录。"
                action={<div className="quiz-load-actions">
                  <button className="btn btn-primary btn-block" onClick={retryLoad}>重新准备</button>
                  <button className="btn btn-ghost btn-block" onClick={exitToQuiz}>返回练习中心</button>
                </div>}
              />
            ) : (
              <section className="quiz-loading" aria-labelledby="quiz-loading-title">
                <div className="quiz-loading__copy">
                  <span className="quiz-loading__icon"><LoaderCircle className="spin" size={26} aria-hidden /></span>
                  <h1 id="quiz-loading-title">正在准备本轮测验</h1>
                  <p role="status">出题范围已确定，正在准备题目与选项。</p>
                  <span className="quiz-loading__elapsed"><Clock3 size={15} aria-hidden />已等待 {waitSeconds} 秒</span>
                </div>
                <div className="quiz-loading__steps" aria-label="准备状态">
                  <span><Check size={15} aria-hidden />出题范围已确定</span>
                  <span><LoaderCircle className="spin" size={15} aria-hidden />题目与选项准备中</span>
                </div>
                <LoadingDots />
                <button className="btn btn-outline btn-block" onClick={cancelLoad}>取消等待</button>
              </section>
            )}
          </div>
        </div>
      </div>
    )

  return (
    <div className="focus-page--bounded">
      <div className="focus-page__scroll" ref={scrollRef} data-scroll-root="true">
        <div className="page page-full focus-page">
      <Navbar title={title} onBack={() => setConfirmExit(true)} />

      <div className="qplay-meta">
        <div className="grow">
          <div className="qplay-meta__head">
            <span className="qplay-meta__label">
              {idx + 1} / {questions.length}
            </span>

            {streak >= 2 && (
              <span key={streak} className="streak-chip pop-in">
                <Flame size={12} />
                连对 x{streak}
              </span>
            )}
          </div>
          <div className="track">
            <div
              className={`fill${submitted ? ' is-bump' : ''}`}
              style={{ width: `${((idx + (submitted ? 1 : 0)) / questions.length) * 100}%` }}
            />
          </div>
        </div>
      </div>

      <div
        className={`quiz-card-main anim-in${submitted ? (isCorrectNow() ? ' is-ok' : ' is-bad') : ''}`}
        key={qid}
      >
        <span
          className={`type-badge${meta.tone === 'listen' ? ' type-badge--listen' : ''}${meta.tone === 'reorder' ? ' type-badge--reorder' : ''}`}
        >
          {meta.tone === 'listen' ? <Volume2 size={12} /> : null}
          {meta.label}
        </span>

        {q.interaction_type === 'listening_choice' && (
          <div className="audio-area">
            <button
              className="audio-btn"
              aria-label="播放发音"
              onClick={() => speak(q.tts_text || '')}
            >
              <Volume2 size={24} />
            </button>
            <span className="audio-label">点击重新播放</span>
          </div>
        )}

        <div className="prompt"><DoubleClickLookupText text={q.prompt} /></div>

        {(q.interaction_type === 'choice' || q.interaction_type === 'listening_choice') && (
          <div className="opts">
            {q.options.map((opt) => {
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
                    {isAns && <Check size={16} color="var(--color-success)" />}
                    {isWrong && <X size={16} color="var(--color-error)" />}
                  </div>
                )
              }
              return (
                <button
                  key={opt.key}
                  className={optClass}
                  disabled={saving}
                  onClick={() => setSelectedKey(opt.key)}
                  onDoubleClick={() => {
                    if (!isFinePointer() || submitted || saving || finished.current) return
                    setSelectedKey(opt.key)
                    submit(opt.key)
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
            <div className="word-row__label">按顺序点击词块拼出短语</div>
            <div className="slots">
              {reorderWords.map((w, i) => (
                <button
                  key={i}
                  className={`slot${submitted ? (reorderOk ? ' is-correct' : ' is-wrong') : ''}`}
                  disabled={submitted}
                  onClick={() => {
                    const nextWords = reorderWords.filter((_, j) => j !== i)
                    setReorderWords(nextWords)
                    const tileIndex = tilePool.findIndex((t) => t.used && t.text === w)
                    setTilePool(tilePool.map((t, index) => index === tileIndex ? { ...t, used: false } : t))
                  }}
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
                <button
                  key={i}
                  className="tile"
                  disabled={t.used || submitted || reorderDone || saving}
                  onClick={() => {
                    const nextWords = [...reorderWords, t.text]
                    setReorderWords(nextWords)
                    setTilePool(tilePool.map((x, j) => (j === i ? { ...x, used: true } : x)))
                  }}
                >
                  {t.text}
                </button>
              ))}
            </div>
            {reorderWords.length > 0 && !submitted && (
              <button
                className="btn btn-outline btn-sm"
                onClick={() => {
                  setReorderWords([])
                  setTilePool(tilePool.map((t) => ({ ...t, used: false })))
                }}
              >
                重选
              </button>
            )}
          </>
        )}

        {submitted && (
          <AnswerFeedback correct={isCorrectNow()} title={isCorrectNow() ? '回答正确' : '回答错误'}>
            {!isCorrectNow() && (
              <div className="feedback__sub serif">正确答案：<DoubleClickLookupText text={answerText} /></div>
            )}
            <AnswerDetails meaning={q.meaning} explanation={q.explanation}
              hint={q.question_type === 'word_phonetic_choice' ? q.hint : undefined} />
          </AnswerFeedback>
        )}

        {saveError && <div className="save-status save-status--error" role="alert">交卷失败，答案已保留。{saveError}</div>}
        </div>
        </div>
      </div>
      <div className="focus-actions">
        {saveError ? <button className="btn btn-primary" disabled={saving} onClick={() => void finish()}>{saving ? '保存中…' : '重试交卷'}</button> : !submitted ? (
          <button
            className="btn btn-primary btn-block btn-lg"
            disabled={isReorder ? !reorderDone : !selectedKey}
            onClick={() => submit()}
          >
            确认答案
          </button>
        ) : (
          <button
            className={`btn btn-primary btn-block btn-lg${saving ? '' : ' btn-wiggle'}`}
            disabled={saving}
            onClick={() => void answerAudio.advance(next)}
          >
            {saving ? '保存中…' : idx + 1 < questions.length ? '下一题' : '查看结果'}
          </button>
        )}
      </div>
      {confirmExit && <Confirm title="退出本轮测验？" desc="退出后当前进度不会保留，下次开始将重新随机出题。" confirmText="退出"
        onCancel={() => setConfirmExit(false)} onConfirm={confirmExitQuiz} />}
    </div>
  )
}

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { Check, X, Volume2 } from 'lucide-react'
import { api } from '../lib/api'
import type { LearnItem, LearnSessionResponse } from '../types/api'
import { speak, sfxCorrect, sfxWrong } from '../lib/audio'
import { shuffle, durationText } from '../lib/format'
import Navbar from '../components/Navbar'
import { LoadingDots, ErrorState } from '../components/States'
import { Confirm } from '../components/Toast'

/**
 * 四阶段学习流程（对齐小程序 learn-session）：
 * 1 曝光（4s/项 + 自动发音）→ 2/3 阶段测验（答错进重试队列）→ 4 延迟回忆（自评/拼短语）→ 报告
 * 草稿实时存 localStorage，中途退出下次自动续学。
 */

const MIN_EXPOSURE_MS = 4000

type Phase = 'exposure' | 'quiz' | 'recall' | 'report'

interface QuizEntry {
  item: LearnItem
  stage: 2 | 3
}

interface Attempt {
  stage2Passed: boolean
  stage3Passed: boolean
  stage2First: boolean
  stage3First: boolean
  enteredRetry: boolean
}

interface Draft {
  savedAt: number
  phase: Phase
  exposureIndex: number
  quizQueue: QuizEntry[]
  quizIndex: number
  retryQueue: QuizEntry[]
  attemptState: Record<number, Attempt>
  recallOrder: number[]
  recallIndex: number
  masteryResults: Record<number, number>
  startTime: number
}

const draftKey = (contentId: string, learnType: string) =>
  `easyspeak_learn_draft:${contentId}:${learnType}`

function itemText(item: LearnItem) {
  return item.type === 'phrase' ? item.phrase : item.word
}

function newAttempt(): Attempt {
  return { stage2Passed: false, stage3Passed: false, stage2First: false, stage3First: false, enteredRetry: false }
}

export default function LearnSession() {
  const { contentId, learnType } = useParams<{ contentId: string; learnType: 'phrase' | 'word' }>()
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
  const [flipped, setFlipped] = useState(false)
  const [slots, setSlots] = useState<(string | null)[]>([])
  const [tiles, setTiles] = useState<{ text: string; used: boolean }[]>([])
  const [wordSelectDone, setWordSelectDone] = useState(false)
  const [wordSelectOk, setWordSelectOk] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const startTime = useRef<number>(Date.now())

  const items = session?.items ?? []

  /* ===== 加载 / 恢复 ===== */
  useEffect(() => {
    if (!contentId || !learnType) return
    const key = draftKey(contentId, learnType)
    const raw = localStorage.getItem(key)

    api
      .post<LearnSessionResponse>('/learn/session', { content_id: Number(contentId), learn_type: learnType })
      .then((res) => {
        setSession(res)
        if (raw) {
          try {
            const d = JSON.parse(raw) as Draft
            if (d.savedAt > Date.now() - 24 * 3600 * 1000 && d.phase !== 'report') {
              setPhase(d.phase)
              setExposureIndex(d.exposureIndex)
              setQuizQueue(d.quizQueue)
              setQuizIndex(d.quizIndex)
              setRetryQueue(d.retryQueue)
              setAttemptState(d.attemptState)
              setRecallOrder(d.recallOrder)
              setRecallIndex(d.recallIndex)
              setMasteryResults(d.masteryResults)
              startTime.current = d.startTime
              setResumed(true)
              return
            }
          } catch {
            /* 损坏的草稿直接重开 */
          }
        }
        const as: Record<number, Attempt> = {}
        res.items.forEach((it) => (as[it.id] = newAttempt()))
        setAttemptState(as)
        setQuizQueue([
          ...res.items.map((it) => ({ item: it, stage: 2 as const })),
          ...res.items.map((it) => ({ item: it, stage: 3 as const })),
        ])
        setRecallOrder(shuffle(res.items.map((it) => it.id)))
        localStorage.removeItem(key)
      })
      .catch((e: unknown) => setLoadErr(e instanceof Error ? e.message : '加载失败'))
  }, [contentId, learnType])

  /* ===== 草稿保存 ===== */
  useEffect(() => {
    if (!contentId || !learnType || !session || phase === 'report') return
    const draft: Draft = {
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
      startTime: startTime.current,
    }
    localStorage.setItem(draftKey(contentId, learnType), JSON.stringify(draft))
  }, [
    contentId, learnType, session, phase, exposureIndex, quizQueue, quizIndex,
    retryQueue, attemptState, recallOrder, recallIndex, masteryResults,
  ])

  /* ===== 曝光计时 + 自动发音 ===== */
  const exposureItem = items[exposureIndex]
  useEffect(() => {
    if (phase !== 'exposure' || !exposureItem) return
    setExposureReady(false)
    if (resumed) setResumed(false)
    speak(itemText(exposureItem))
    const t = window.setTimeout(() => setExposureReady(true), MIN_EXPOSURE_MS)
    return () => window.clearTimeout(t)
  }, [phase, exposureIndex, exposureItem, resumed])

  /* ===== 阶段 2/3 测验 ===== */
  const activeQuizEntry = quizQueue[quizIndex]
  const quiz = activeQuizEntry
    ? activeQuizEntry.stage === 2
      ? activeQuizEntry.item.stage2_quiz
      : activeQuizEntry.item.stage3_quiz
    : null

  const submitQuiz = () => {
    if (!selectedKey || !quiz || !activeQuizEntry) return
    const ok = selectedKey === quiz.answer
    setSubmitted(true)
    if (ok) sfxCorrect()
    else sfxWrong()
    if (navigator.vibrate) navigator.vibrate(ok ? 15 : 40)
    const itemId = activeQuizEntry.item.id
    const stageKey = activeQuizEntry.stage === 2 ? 'stage2' : 'stage3'
    const passedKey = `${stageKey}Passed` as 'stage2Passed' | 'stage3Passed'
    const firstKey = `${stageKey}First` as 'stage2First' | 'stage3First'
    setAttemptState((prev) => {
      const a = { ...prev[itemId] }
      if (!a[passedKey]) {
        a[passedKey] = true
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
  const recallItem = useMemo(() => {
    const id = recallOrder[recallIndex]
    return items.find((it) => it.id === id)
  }, [recallOrder, recallIndex, items])

  useEffect(() => {
    if (phase !== 'recall' || !recallItem) return
    setFlipped(false)
    setWordSelectDone(false)
    setWordSelectOk(false)
    const st4 = recallItem.stage4_quiz
    if (recallItem.type === 'phrase' && st4?.word_tiles && st4.word_tiles.length > 0) {
      setSlots(Array(st4.correct_phrase.split(' ').length).fill(null))
      setTiles(shuffle(st4.word_tiles).map((t) => ({ text: t, used: false })))
    } else {
      setSlots([])
      setTiles([])
    }
  }, [phase, recallItem])

  const rateMastery = (m: number) => {
    if (!recallItem) return
    setMasteryResults((prev) => ({ ...prev, [recallItem.id]: m }))
    if (recallIndex + 1 < recallOrder.length) {
      setRecallIndex(recallIndex + 1)
    } else {
      finishSession()
    }
  }

  const tapTile = (i: number) => {
    if (tiles[i].used || wordSelectDone) return
    const emptyIdx = slots.findIndex((s) => s === null)
    if (emptyIdx === -1) return
    const nextSlots = [...slots]
    nextSlots[emptyIdx] = tiles[i].text
    setSlots(nextSlots)
    setTiles(tiles.map((t, j) => (j === i ? { ...t, used: true } : t)))
    if (nextSlots.every((s) => s !== null)) {
      window.setTimeout(() => checkWordSelect(nextSlots), 300)
    }
  }

  const tapSlot = (i: number) => {
    if (slots[i] === null || wordSelectDone) return
    const word = slots[i]
    const nextSlots = [...slots]
    nextSlots[i] = null
    setSlots(nextSlots)
    setTiles(tiles.map((t) => (!t.used && t.text === word ? { ...t, used: false } : t)))
  }

  const checkWordSelect = (filled: (string | null)[]) => {
    if (!recallItem || !recallItem.stage4_quiz) return
    const answer = recallItem.stage4_quiz.correct_phrase.split(' ')
    const ok = filled.every((s, i) => (s ?? '').toLowerCase() === answer[i].toLowerCase())
    setWordSelectDone(true)
    setWordSelectOk(ok)
    if (ok) {
      sfxCorrect()
      speak(itemText(recallItem))
    } else {
      sfxWrong()
    }
    setMasteryResults((prev) => ({ ...prev, [recallItem.id]: ok ? 4 : 0 }))
  }

  /* ===== 结束提交 ===== */
  const finishSession = useCallback(() => {
    if (!contentId || !learnType || submitting) return
    setSubmitting(true)
    setPhase('report')
    localStorage.removeItem(draftKey(contentId, learnType))

    const progressItems = Object.entries(masteryResults).map(([id, m]) => ({
      item_id: Number(id),
      item_type: learnType,
      mastery: m,
    }))
    const dist = { forgot: 0, fuzzy: 0, remembered: 0, solid: 0 }
    Object.values(masteryResults).forEach((m) => {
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
    api
      .post('/learn/progress', {
        content_id: Number(contentId),
        learn_type: learnType,
        items: progressItems,
      })
      .catch(() => {})
    api
      .post('/learn/report', {
        content_id: Number(contentId),
        learn_type: learnType,
        total_items: items.length,
        first_pass_correct: firstPass,
        retry_correct: bothPassed - firstPass,
        duration_seconds: duration,
        mastery_distribution: dist,
      })
      .catch(() => {})
      .finally(() => setSubmitting(false))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contentId, learnType, masteryResults, attemptState, submitting, items.length])

  /* ===== 渲染 ===== */
  if (loadErr)
    return (
      <div className="page page-full">
        <Navbar title="沉浸学习" />
        <ErrorState message={loadErr} onRetry={() => location.reload()} />
      </div>
    )
  if (!session)
    return (
      <div className="page page-full">
        <LoadingDots />
      </div>
    )

  const stageLabel =
    phase === 'exposure'
      ? '第一阶段 · 曝光'
      : phase === 'quiz'
        ? activeQuizEntry?.stage === 2 ? '第二阶段 · 理解' : '第三阶段 · 练习'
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
        <span className="hint mono" style={{ fontSize: 11 }}>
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

  return (
    <div className="page page-full">
      {header}
      {phase !== 'report' && progressRow}

      {/* ===== 阶段 1：曝光 ===== */}
      {phase === 'exposure' && exposureItem && (
        <div className="learn-card anim-in" key={exposureItem.id}>
          <div className="learn-card__en">{itemText(exposureItem)}</div>
          <button className="speak-btn" onClick={() => speak(itemText(exposureItem))} aria-label="播放发音">
            <Volume2 size={16} />
          </button>
          <div className="learn-card__zh">{exposureItem.meaning}</div>
          {exposureItem.type === 'phrase' && exposureItem.example_en && (
            <div className="learn-card__ex">
              <div className="serif">{exposureItem.example_en}</div>
              <div className="muted">{exposureItem.example_cn}</div>
            </div>
          )}
          {exposureItem.type === 'word' && exposureItem.example && (
            <div className="learn-card__ex serif">{exposureItem.example}</div>
          )}
          <button
            className="btn btn-primary btn-block btn-lg"
            disabled={!exposureReady}
            onClick={() => {
              if (exposureIndex + 1 < items.length) setExposureIndex(exposureIndex + 1)
              else {
                setPhase('quiz')
                setQuizIndex(0)
              }
            }}
          >
            {exposureReady ? '继续' : '阅读中…'}
          </button>
        </div>
      )}

      {/* ===== 阶段 2/3：测验 ===== */}
      {phase === 'quiz' && quiz && activeQuizEntry && (
        <div className="quiz-card-main anim-in" key={`${activeQuizEntry.item.id}-${activeQuizEntry.stage}-${quizIndex}`}>
          <span className="type-badge">
            {activeQuizEntry.stage === 2 ? '理解' : '练习'} · {itemText(activeQuizEntry.item).slice(0, 20)}
          </span>
          <div className="prompt" style={{ textAlign: 'left' }}>{quiz.question}</div>
          <div className="opts">
            {quiz.options.map((opt) => {
              const isSel = selectedKey === opt.key
              const isAnswer = submitted && opt.key === quiz.answer
              const isWrongPick = submitted && isSel && opt.key !== quiz.answer
              return (
                <button
                  key={opt.key}
                  className={`opt${isSel && !submitted ? ' is-selected' : ''}${isAnswer ? ' is-correct' : ''}${isWrongPick ? ' is-wrong' : ''}`}
                  disabled={submitted}
                  onClick={() => setSelectedKey(opt.key)}
                >
                  <span className="opt__key">{opt.key}</span>
                  <span className="opt__text">{opt.text}</span>
                </button>
              )
            })}
          </div>
          {submitted && (
            <div className={`feedback ${selectedKey === quiz.answer ? 'feedback--ok' : 'feedback--bad'}`}>
              <span className="feedback__ic">
                {selectedKey === quiz.answer ? <Check size={14} /> : <X size={14} />}
              </span>
              <div>
                <div className="feedback__text">
                  {selectedKey === quiz.answer ? '回答正确' : '回答错误'}
                </div>
                {selectedKey !== quiz.answer && (
                  <div className="feedback__sub">
                    正确答案：{quiz.answer}.{' '}
                    {quiz.options.find((o) => o.key === quiz.answer)?.text}
                  </div>
                )}
              </div>
            </div>
          )}
          <button
            className="btn btn-primary btn-block"
            disabled={!selectedKey}
            onClick={() => (submitted ? nextQuiz() : submitQuiz())}
          >
            {submitted ? '继续' : '确认'}
          </button>
        </div>
      )}

      {/* ===== 阶段 4：回忆 ===== */}
      {phase === 'recall' && recallItem && (
        <div className="learn-card learn-flip anim-in" key={recallItem.id}>
          {slots.length === 0 ? (
            /* 自评翻卡 */
            flipped ? (
              <>
                <div className="learn-card__en">{itemText(recallItem)}</div>
                <button className="speak-btn" onClick={() => speak(itemText(recallItem))}>
                  <Volume2 size={16} />
                </button>
                <div className="mastery-btns" onClick={(e) => e.stopPropagation()}>
                  <button className="mastery-btn mastery-btn--0" onClick={() => rateMastery(0)}>忘了</button>
                  <button className="mastery-btn mastery-btn--1" onClick={() => rateMastery(1)}>模糊</button>
                  <button className="mastery-btn mastery-btn--3" onClick={() => rateMastery(3)}>记住了</button>
                  <button className="mastery-btn mastery-btn--4" onClick={() => rateMastery(4)}>牢固</button>
                </div>
              </>
            ) : (
              <>
                <div className="learn-stage-tag">回想一下，然后翻面</div>
                <div className="learn-card__zh" style={{ fontSize: 20, fontWeight: 600 }}>
                  {recallItem.meaning}
                </div>
                <div className="hint" style={{ fontSize: 11 }}>点击卡片翻面</div>
              </>
            )
          ) : (
            /* 拼短语 */
            <>
              <div className="learn-stage-tag">拼出这个短语</div>
              <div className="learn-card__zh" style={{ fontSize: 18, fontWeight: 600 }}>
                {recallItem.meaning}
              </div>
              <div className="slots" onClick={(e) => e.stopPropagation()}>
                {slots.map((s, i) => (
                  <button
                    key={i}
                    className={`slot${wordSelectDone && s ? (wordSelectOk ? ' is-correct' : ' is-wrong') : ''}`}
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
              {wordSelectDone && (
                <div className={`feedback ${wordSelectOk ? 'feedback--ok' : 'feedback--bad'}`}>
                  <span className="feedback__ic">
                    {wordSelectOk ? <Check size={14} /> : <X size={14} />}
                  </span>
                  <div>
                    <div className="feedback__text">{wordSelectOk ? '拼写正确' : '再看看'}</div>
                    {!wordSelectOk && recallItem.stage4_quiz && (
                      <div className="feedback__sub serif">
                        {recallItem.stage4_quiz.correct_phrase}
                      </div>
                    )}
                  </div>
                </div>
              )}
              <button
                className="btn btn-primary btn-block"
                disabled={!wordSelectDone}
                onClick={() => {
                  if (recallIndex + 1 < recallOrder.length) setRecallIndex(recallIndex + 1)
                  else finishSession()
                }}
              >
                继续
              </button>
            </>
          )}
          {slots.length === 0 && !flipped && (
            <button className="btn btn-primary btn-block" onClick={() => setFlipped(true)}>
              翻面
            </button>
          )}
        </div>
      )}

      {/* ===== 报告 ===== */}
      {phase === 'report' && (
        <div className="anim-in" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="result-hero">
            <div className="result-hero__ring">
              <svg width="140" height="140" viewBox="0 0 140 140">
                <circle cx="70" cy="70" r="60" fill="none" stroke="var(--color-border)" strokeWidth="9" />
                <circle
                  cx="70" cy="70" r="60" fill="none" stroke="var(--color-primary)" strokeWidth="9"
                  strokeLinecap="round"
                  strokeDasharray={2 * Math.PI * 60}
                  strokeDashoffset={
                    2 * Math.PI * 60 * (1 - firstPassRate(attemptState))
                  }
                />
              </svg>
              <div className="result-hero__val">
                <span className="result-hero__pct">{Math.round(firstPassRate(attemptState) * 100)}%</span>
                <span className="result-hero__label">一遍就过</span>
              </div>
            </div>
            <div className="result-hero__title">学习完成！</div>
            <div className="muted" style={{ fontSize: 'var(--fs-caption)' }}>
              {items.length} 项里 {firstPassCount(attemptState)} 项一遍就过 · 用时{' '}
              {durationText(Math.round((Date.now() - startTime.current) / 1000))}
            </div>
          </div>
          <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {[
              { label: '牢记', n: countDist(masteryResults, 4) },
              { label: '记住', n: countDist(masteryResults, 3) },
              { label: '待复习', n: countDist(masteryResults, 0) + countDist(masteryResults, 1) },
            ].map((r) => (
              <div key={r.label} className="prog-card__row">
                <span className="prog-card__label" style={{ width: 48 }}>{r.label}</span>
                <div className="track grow">
                  <div className="fill" style={{ width: `${items.length ? (r.n / items.length) * 100 : 0}%` }} />
                </div>
                <span className="prog-card__val">{r.n}</span>
              </div>
            ))}
          </div>
          <button className="btn btn-primary btn-block btn-lg" onClick={() => navigate('/')}>
            回首页
          </button>
          <button
            className="btn btn-outline btn-block"
            onClick={() => {
              if (contentId && learnType) localStorage.removeItem(draftKey(contentId, learnType))
              location.reload()
            }}
          >
            再学一遍
          </button>
        </div>
      )}

      {confirmExit && (
        <Confirm
          title="退出学习？"
          desc="进度已自动保存草稿，下次进入继续"
          confirmText="退出"
          onConfirm={() => navigate(-1)}
          onCancel={() => setConfirmExit(false)}
        />
      )}
      {submitting && <div className="hint" style={{ textAlign: 'center' }}>正在保存学习记录…</div>}
    </div>
  )
}

function firstPassCount(a: Record<string, Attempt>) {
  return Object.values(a).filter(
    (x) => x.stage2Passed && x.stage3Passed && x.stage2First && x.stage3First && !x.enteredRetry,
  ).length
}

function firstPassRate(a: Record<string, Attempt>) {
  const values = Object.values(a)
  if (values.length === 0) return 0
  return firstPassCount(a) / values.length
}

function countDist(m: Record<number, number>, target: number) {
  return Object.values(m).filter((v) => v === target).length
}

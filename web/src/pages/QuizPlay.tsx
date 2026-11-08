import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Check, X, Timer, Volume2, Flame, Clock3, LoaderCircle } from 'lucide-react'
import { api } from '../lib/api'
import type { QuizQuestion, QuizResult } from '../types/api'
import { speak, stopAudio } from '../lib/audio'
import { useAnswerAudio } from '../hooks/useAnswerAudio'
import { shuffle, quizTypeMeta } from '../lib/format'
import Navbar from '../components/Navbar'
import { LoadingDots, ErrorState, EmptyState } from '../components/States'
import { Confirm } from '../components/Toast'
import { toast } from '../lib/toast'

const LIGHTNING_SECONDS = 180

export default function QuizPlay() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const modeParam = params.get('mode') || 'lightning'
  const categoryParam = params.get('category')

  const [questions, setQuestions] = useState<QuizQuestion[] | null>(null)
  const [loadErr, setLoadErr] = useState<string | null>(null)
  const [loadAttempt, setLoadAttempt] = useState(0)
  const [loadCancelled, setLoadCancelled] = useState(false)
  const [waitSeconds, setWaitSeconds] = useState(0)
  const [idx, setIdx] = useState(0)
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [submitted, setSubmitted] = useState(false)
  const [correctCount, setCorrectCount] = useState(0)
  const [streak, setStreak] = useState(0)
  const [reorderWords, setReorderWords] = useState<string[]>([])
  const [tilePool, setTilePool] = useState<{ text: string; used: boolean }[]>([])
  const [answers, setAnswers] = useState<{ question_id: number; question_type: string; answer: string }[]>([])
  const [remaining, setRemaining] = useState(LIGHTNING_SECONDS)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [confirmExit, setConfirmExit] = useState(false)
  const finished = useRef(false)
  const loadRequestId = useRef(0)

  const isLightning = modeParam === 'lightning'
  const isWrong = modeParam === 'wrong_review'
  const title = isWrong ? '错题回顾' : isLightning ? '闪电测验' : '主题测验'

  useEffect(() => {
    const requestCounter = loadRequestId
    const requestId = ++requestCounter.current
    setQuestions(null)
    setLoadErr(null)
    setLoadCancelled(false)
    setWaitSeconds(0)
    const body: Record<string, unknown> = {
      mode: isLightning ? 'random' : isWrong ? 'wrong_review' : 'theme',
      question_count: 10,
    }
    if (!isLightning && !isWrong && categoryParam) {
      body.category = categoryParam.split(',')
    }
    api
      .post<QuizQuestion[]>('/quiz/generate', body)
      .then((qs) => { if (requestCounter.current === requestId) setQuestions(qs) })
      .catch((e: unknown) => {
        if (requestCounter.current === requestId) setLoadErr(e instanceof Error ? e.message : '加载失败')
      })
    return () => {
      if (requestCounter.current === requestId) requestCounter.current++
    }
  }, [isLightning, isWrong, categoryParam, loadAttempt])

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

  /* 闪电测验计时 */
  useEffect(() => {
    if (!isLightning || !questions || finished.current) return
    const t = window.setInterval(() => {
      setRemaining((r) => {
        if (r <= 1) {
          window.clearInterval(t)
          return 0
        }
        return r - 1
      })
    }, 1000)
    return () => window.clearInterval(t)
  }, [isLightning, questions])

  useEffect(() => {
    if (isLightning && remaining === 0 && questions && !finished.current) {
      toast('时间到！自动交卷')
      finish()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remaining])

  const currentAnswer = (): string => {
    if (!q) return ''
    if (isReorder) return reorderWords.join(' ')
    const sel = q.options.find((o) => o.key === selectedKey)
    return sel?.text ?? ''
  }

  const isCorrectNow = (): boolean => {
    if (!q) return false
    if (isReorder) return reorderOk
    const sel = q.options.find((o) => o.key === selectedKey)
    return !!sel?.is_answer
  }

  const submit = () => {
    if (!q || submitted || finished.current || (isReorder ? !reorderDone : !selectedKey)) return
    const ok = isCorrectNow()
    if (!answerAudio.start(ok)) return
    setSubmitted(true)
    if (navigator.vibrate) navigator.vibrate(ok ? 15 : 40)
    if (ok) {
      setCorrectCount((c) => c + 1)
      setStreak((s) => s + 1)
    } else {
      setStreak(0)
    }
    setAnswers((a) => [...a, { question_id: q.question_id, question_type: q.question_type, answer: currentAnswer() }])
  }

  const finish = async () => {
    if (!questions || finished.current) return
    finished.current = true
    answerAudio.cancel()
    stopAudio()
    setSaving(true)
    setSaveError(null)
    try {
      const result = await api.post<QuizResult>('/quiz/submit', { answers })
      navigate('/quiz-result', {
        state: { result, mode: modeParam, category: categoryParam },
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

  /* Web 端回车 = 主按钮：未作答→确认答案，已提交→下一题，交卷失败/时间到→重试交卷 */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || e.metaKey || e.ctrlKey || e.altKey) return
      const target = e.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) return
      if (confirmExit) return
      if (saveError || remaining === 0) {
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
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  })

  if (loadErr)
    return (
      <div className="page page-full focus-page">
        <Navbar title={title} onBack={() => navigate('/practice/quiz')} />
        <ErrorState message={loadErr} onRetry={retryLoad} />
        <button className="btn btn-ghost btn-block" onClick={() => navigate('/practice/quiz')}>返回练习中心</button>
      </div>
    )
  if (questions?.length === 0) return (
    <div className="page page-full focus-page"><Navbar title={title} onBack={() => navigate('/practice/quiz')} />
      <EmptyState title={isWrong ? '暂无错题' : '当前没有可用题目'} desc={isWrong ? '所有错题已完成，继续保持。' : '换个主题再试试。'}
        action={<button className="btn btn-primary" onClick={() => navigate('/practice/quiz')}>返回测验</button>} />
    </div>
  )
  if (!questions || !q || !meta)
    return (
      <div className="page page-full focus-page">
        <Navbar title={title} onBack={() => navigate('/practice/quiz')} />
        {loadCancelled ? (
          <EmptyState
            title="已取消准备"
            desc="还没有开始答题，也没有产生学习记录。"
            action={<div className="quiz-load-actions">
              <button className="btn btn-primary btn-block" onClick={retryLoad}>重新准备</button>
              <button className="btn btn-ghost btn-block" onClick={() => navigate('/practice/quiz')}>返回练习中心</button>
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
    )

  const timerWarn = remaining <= 30
  const mm = String(Math.floor(remaining / 60)).padStart(2, '0')
  const ss = String(remaining % 60).padStart(2, '0')

  return (
    <div className="page page-full focus-page">
      <Navbar title={title} onBack={() => setConfirmExit(true)} />

      <div className="qplay-meta">
        <div className="grow">
          <div className="qplay-meta__head">
            <span className="qplay-meta__label">
              {idx + 1} / {questions.length}
            </span>
            {correctCount > 0 && (
              <span
                key={correctCount}
                className="qplay-meta__label pop-in"
                style={{ color: 'var(--color-success)' }}
              >
                已答对 {correctCount} 题
              </span>
            )}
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
        {isLightning && (
          <span className={`timer-chip${timerWarn ? ' blink' : ''}`}>
            <Timer size={13} />
            {mm}:{ss}
          </span>
        )}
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

        <div className="prompt">{q.prompt}</div>

        {(q.interaction_type === 'choice' || q.interaction_type === 'listening_choice') && (
          <div className="opts">
            {q.options.map((opt) => {
              const isSel = selectedKey === opt.key
              const isAns = submitted && opt.is_answer
              const isWrong = submitted && isSel && !opt.is_answer
              const isDim = submitted && !isSel && !opt.is_answer
              return (
                <button
                  key={opt.key}
                  className={`opt${isSel && !submitted ? ' is-selected' : ''}${isAns ? ' is-correct' : ''}${isWrong ? ' is-wrong' : ''}${isDim ? ' is-dim' : ''}`}
                  disabled={submitted || saving || remaining === 0}
                  onClick={() => setSelectedKey(opt.key)}
                >
                  <span className="opt__key">{opt.key}</span>
                  <span className="opt__text">{opt.text}</span>
                  {isAns && <Check size={16} color="var(--color-success)" />}
                  {isWrong && <X size={16} color="var(--color-error)" />}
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
                  disabled={t.used || submitted || reorderDone || saving || remaining === 0}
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
          <div className={`feedback ${isCorrectNow() ? 'feedback--ok' : 'feedback--bad'}`}>
            <span className="feedback__ic">
              {isCorrectNow() ? <Check size={14} /> : <X size={14} />}
            </span>
            <div>
              <div className="feedback__text">
                {isCorrectNow() ? '回答正确' : '回答错误'}
              </div>
              {!isCorrectNow() && (
                <div className="feedback__sub serif">正确答案：{answerText}</div>
              )}
              {q.explanation && <div className="feedback__sub">{q.explanation}</div>}
              {q.question_type === 'word_phonetic_choice' && q.hint && (
                <div className="feedback__sub">{q.hint}</div>
              )}
            </div>
          </div>
        )}

        {saveError && <div className="save-status save-status--error" role="alert">交卷失败，答案已保留。{saveError}</div>}
        <div className="focus-actions">
        {saveError || remaining === 0 ? <button className="btn btn-primary" disabled={saving} onClick={() => void finish()}>{saving ? '保存中…' : '重试交卷'}</button> : !submitted ? (
          <button
            className="btn btn-primary btn-block btn-lg"
            disabled={isReorder ? !reorderDone : !selectedKey}
            onClick={submit}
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
      </div>
      {confirmExit && <Confirm title="退出本轮测验？" desc="尚未交卷的答案不会保存。" confirmText="退出"
        onCancel={() => setConfirmExit(false)} onConfirm={() => navigate('/practice/quiz')} />}
    </div>
  )
}

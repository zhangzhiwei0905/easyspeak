import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Check, X, Timer, Volume2 } from 'lucide-react'
import { api } from '../lib/api'
import type { QuizQuestion, QuizResult } from '../types/api'
import { speak, sfxCorrect, sfxWrong } from '../lib/audio'
import { shuffle, quizTypeMeta } from '../lib/format'
import Navbar from '../components/Navbar'
import { LoadingDots, ErrorState } from '../components/States'
import { toast } from '../components/Toast'

const LIGHTNING_SECONDS = 180

export default function QuizPlay() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const modeParam = params.get('mode') || 'lightning'
  const categoryParam = params.get('category')

  const [questions, setQuestions] = useState<QuizQuestion[] | null>(null)
  const [loadErr, setLoadErr] = useState<string | null>(null)
  const [idx, setIdx] = useState(0)
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [submitted, setSubmitted] = useState(false)
  const [correctCount, setCorrectCount] = useState(0)
  const [reorderWords, setReorderWords] = useState<string[]>([])
  const [tilePool, setTilePool] = useState<{ text: string; used: boolean }[]>([])
  const [answers, setAnswers] = useState<{ question_id: number; question_type: string; answer: string }[]>([])
  const [remaining, setRemaining] = useState(LIGHTNING_SECONDS)
  const finished = useRef(false)

  const isLightning = modeParam === 'lightning'
  const isWrong = modeParam === 'wrong_review'
  const title = isWrong ? '错题回顾' : isLightning ? '闪电测验' : '主题测验'

  useEffect(() => {
    const body: Record<string, unknown> = {
      mode: isLightning ? 'random' : isWrong ? 'wrong_review' : 'theme',
      question_count: 10,
    }
    if (!isLightning && !isWrong && categoryParam) {
      body.category = categoryParam.split(',')
    }
    api
      .post<QuizQuestion[]>('/quiz/generate', body)
      .then((qs) => setQuestions(qs))
      .catch((e: unknown) => setLoadErr(e instanceof Error ? e.message : '加载失败'))
  }, [isLightning, isWrong, categoryParam])

  const q = questions?.[idx]
  const meta = q ? quizTypeMeta(q.question_type) : null

  const answerText = useMemo(() => q?.accepted_answers[0] ?? '', [q])
  const isReorder = q?.interaction_type === 'reorder'
  const answerWords = answerText.split(' ').filter(Boolean)
  const reorderDone = reorderWords.length === answerWords.length
  const reorderOk =
    reorderDone &&
    reorderWords.join(' ').toLowerCase().replace(/\s+/g, ' ').trim() ===
      answerText.toLowerCase().replace(/\s+/g, ' ').trim()

  // 题目切换时初始化 reorder 词块
  const [readyId, setReadyId] = useState<number | null>(null)
  const qid = q?.question_id ?? null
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
    if (!q) return
    const ok = isCorrectNow()
    setSubmitted(true)
    if (ok) sfxCorrect()
    else sfxWrong()
    if (navigator.vibrate) navigator.vibrate(ok ? 15 : 40)
    if (ok) setCorrectCount((c) => c + 1)
    if (q.interaction_type === 'listening_choice' && q.tts_text) {
      // 听力题提交后朗读原文，帮助校音
      speak(q.tts_text)
    }
    setAnswers((a) => [...a, { question_id: q.question_id, question_type: q.question_type, answer: currentAnswer() }])
  }

  const finish = async () => {
    if (!questions || finished.current) return
    finished.current = true
    try {
      const result = await api.post<QuizResult>('/quiz/submit', { answers })
      navigate('/quiz-result', {
        state: { result, mode: modeParam, category: categoryParam },
        replace: true,
      })
    } catch (e) {
      finished.current = false
      toast(e instanceof Error ? e.message : '交卷失败，请重试')
    }
  }

  const next = () => {
    setSelectedKey(null)
    setSubmitted(false)
    setReorderWords([])
    if (questions && idx + 1 < questions.length) {
      setIdx(idx + 1)
    } else {
      finish()
    }
  }

  if (loadErr)
    return (
      <div className="page page-full">
        <Navbar title={title} />
        <ErrorState message={loadErr} onRetry={() => location.reload()} />
      </div>
    )
  if (!questions || !q || !meta)
    return (
      <div className="page page-full">
        <LoadingDots />
        <div className="hint" style={{ textAlign: 'center', marginTop: -30 }}>
          正在为你整理合适的练习题…
        </div>
      </div>
    )

  const timerWarn = remaining <= 30
  const mm = String(Math.floor(remaining / 60)).padStart(2, '0')
  const ss = String(remaining % 60).padStart(2, '0')

  return (
    <div className="page page-full">
      <Navbar title={title} />

      <div className="qplay-meta">
        <div className="grow">
          <div className="qplay-meta__head">
            <span className="qplay-meta__label">
              {idx + 1} / {questions.length}
            </span>
            {correctCount > 0 && (
              <span className="qplay-meta__label" style={{ color: 'var(--color-success)' }}>
                ✓ {correctCount}
              </span>
            )}
          </div>
          <div className="track">
            <div className="fill" style={{ width: `${((idx + (submitted ? 1 : 0)) / questions.length) * 100}%` }} />
          </div>
        </div>
        {isLightning && (
          <span className={`timer-chip${timerWarn ? ' blink' : ''}`}>
            <Timer size={13} />
            {mm}:{ss}
          </span>
        )}
      </div>

      <div className="quiz-card-main anim-in" key={q.question_id}>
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
              return (
                <button
                  key={opt.key}
                  className={`opt${isSel && !submitted ? ' is-selected' : ''}${isAns ? ' is-correct' : ''}${isWrong ? ' is-wrong' : ''}`}
                  disabled={submitted}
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
                    setTilePool(tilePool.map((t) => (!t.used && t.text === w ? { ...t, used: false } : t)))
                  }}
                >
                  {w}
                </button>
              ))}
              {reorderWords.length === 0 && (
                <span className="hint" style={{ fontSize: 11 }}>点击下方英文单词完成拼接</span>
              )}
            </div>
            <div className="tiles">
              {tilePool.map((t, i) => (
                <button
                  key={i}
                  className="tile"
                  disabled={t.used || submitted}
                  onClick={() => {
                    const nextWords = [...reorderWords, t.text]
                    setReorderWords(nextWords)
                    setTilePool(tilePool.map((x, j) => (j === i ? { ...x, used: true } : x)))
                    if (nextWords.length === answerWords.length) {
                      window.setTimeout(() => {
                        const ok =
                          nextWords.join(' ').toLowerCase().replace(/\s+/g, ' ').trim() ===
                          answerText.toLowerCase().replace(/\s+/g, ' ').trim()
                        setSubmitted(true)
                        if (ok) {
                          sfxCorrect()
                          setCorrectCount((c) => c + 1)
                        } else sfxWrong()
                        setAnswers((a) => [
                          ...a,
                          { question_id: q.question_id, question_type: q.question_type, answer: nextWords.join(' ') },
                        ])
                      }, 250)
                    }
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
                <div className="feedback__sub serif">{answerText}</div>
              )}
            </div>
          </div>
        )}

        {q.question_type === 'word_phonetic_choice' && q.hint && (
          <div className="meaning-hint">
            <span className="hint">中文释义 · </span>
            {q.hint}
          </div>
        )}

        {!submitted ? (
          <button
            className="btn btn-primary btn-block btn-lg"
            disabled={isReorder ? reorderWords.length === 0 : !selectedKey}
            onClick={submit}
          >
            确认答案
          </button>
        ) : (
          <button className="btn btn-primary btn-block btn-lg" onClick={next}>
            {idx + 1 < questions.length ? '下一题' : '查看结果'}
          </button>
        )}
      </div>
    </div>
  )
}

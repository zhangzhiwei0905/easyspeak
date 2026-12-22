import { useEffect, useMemo, useRef, useState } from 'react'
import { Loader2, Sparkles } from 'lucide-react'
import { api } from '../lib/api'
import { prefetchTts, speak, stopAudio } from '../lib/audio'
import { difficultyMeta, type DifficultyTier } from '../lib/difficulty'
import { todayCN } from '../lib/format'
import { flushFunnel, trackFunnel, type FunnelPhase } from '../lib/funnel'
import { readTodaySnapshot } from '../lib/homeCache'
import {
  TRIAL_EXPOSURE_MS,
  TRIAL_PACKS,
  getTrialQuizOptions,
  type TrialStage,
} from '../lib/trialData'
import { useAnswerAudio } from '../hooks/useAnswerAudio'
import type { TodayResponse } from '../types/api'
import AnswerFeedback from './AnswerFeedback'
import SpeakButton from './SpeakButton'

interface SlotToken {
  id: number
  text: string
}

interface TileToken {
  id: number
  text: string
  used: boolean
}

export interface TrialLessonModalProps {
  tier: DifficultyTier
  onClose: () => void
  onStartFormal: (contentId: number | null) => void
}

const STAGE_TITLES: Record<TrialStage, string> = {
  exposure: '1/4 听与看',
  s2: '2/4 选中文意思',
  s3: '3/4 看中文选英文',
  s4: '4/4 词块拼写',
}

const STAGE_PROGRESS: Record<TrialStage, number> = {
  exposure: 0.25,
  s2: 0.5,
  s3: 0.75,
  s4: 1,
}

const STAGE_STEP_NUM: Record<TrialStage, number> = {
  exposure: 1,
  s2: 2,
  s3: 3,
  s4: 4,
}

function toFunnelPhase(stage: TrialStage): FunnelPhase {
  if (stage === 'exposure') return 'exposure'
  if (stage === 's4') return 'recall'
  return 'quiz'
}

export default function TrialLessonModal({
  tier,
  onClose,
  onStartFormal,
}: TrialLessonModalProps) {
  const meta = difficultyMeta(tier)
  const pack = TRIAL_PACKS[meta.tier]
  const totalItems = pack.items.length

  const [screen, setScreen] = useState<'intro' | 'lesson' | 'report'>('intro')
  const [itemIdx, setItemIdx] = useState(0)
  const [stage, setStage] = useState<TrialStage>('exposure')
  const [exposureReady, setExposureReady] = useState(false)
  const [selectedKey, setSelectedKey] = useState<'A' | 'B' | 'C' | 'D' | null>(null)
  const [submitted, setSubmitted] = useState(false)
  const [slots, setSlots] = useState<Array<SlotToken | null>>([])
  const [tiles, setTiles] = useState<TileToken[]>([])
  const [startingFormal, setStartingFormal] = useState(false)

  const offeredRef = useRef(false)
  const startedAtRef = useRef<number | null>(null)
  const mountedRef = useRef(true)
  const backdropRef = useRef<HTMLDivElement>(null)

  const item = pack.items[itemIdx] ?? pack.items[0]
  const ttsTarget = item.ttsText ?? item.phrase
  const answerAudio = useAnswerAudio(
    `${screen}:${itemIdx}:${stage}`,
    screen === 'lesson' ? ttsTarget : '',
  )

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      stopAudio()
    }
  }, [])

  useEffect(() => {
    if (offeredRef.current) return
    offeredRef.current = true
    trackFunnel('trial_offered', {
      learn_type: 'trial',
      item_total: totalItems,
      metadata: { difficulty: meta.tier },
    })
  }, [meta.tier, totalItems])

  useEffect(() => {
    backdropRef.current?.scrollTo({ top: 0 })
  }, [screen, itemIdx, stage])

  useEffect(() => {
    if (screen !== 'lesson' || stage !== 'exposure') return
    setExposureReady(false)
    speak(ttsTarget, 2)
    const timer = window.setTimeout(() => {
      setExposureReady(true)
    }, TRIAL_EXPOSURE_MS)
    return () => {
      window.clearTimeout(timer)
    }
  }, [screen, itemIdx, stage, ttsTarget])

  const quizOptions = useMemo(() => {
    if (stage !== 's2' && stage !== 's3') return []
    return getTrialQuizOptions(item, stage, itemIdx)
  }, [item, stage, itemIdx])

  const enterStage = (nextStage: TrialStage, nextIdx = itemIdx) => {
    stopAudio()
    const targetItem = pack.items[nextIdx] ?? pack.items[0]
    setStage(nextStage)
    setSelectedKey(null)
    setSubmitted(false)
    if (nextStage === 'exposure') {
      setExposureReady(false)
    } else if (nextStage === 's4') {
      setSlots(Array<SlotToken | null>(targetItem.answerTiles.length).fill(null))
      setTiles(targetItem.tiles.map((text, idx) => ({ id: idx, text, used: false })))
    }
  }

  const startTrial = () => {
    pack.items.forEach((it) => prefetchTts(it.ttsText ?? it.phrase, 2))
    startedAtRef.current = Date.now()
    trackFunnel('trial_started', {
      learn_type: 'trial',
      phase: 'exposure',
      item_index: 0,
      item_total: totalItems,
      metadata: { difficulty: meta.tier },
    })
    setItemIdx(0)
    setScreen('lesson')
    enterStage('exposure', 0)
  }

  const skipTrial = (reason: 'top_bar' | 'intro_link' | 'lesson_top') => {
    answerAudio.cancel()
    stopAudio()
    const elapsedSec = startedAtRef.current
      ? Math.max(0, Math.round((Date.now() - startedAtRef.current) / 1000))
      : 0
    trackFunnel('trial_skipped', {
      learn_type: 'trial',
      ...(screen === 'lesson' ? { phase: toFunnelPhase(stage) } : {}),
      item_index: screen === 'lesson' ? itemIdx : 0,
      item_total: totalItems,
      metadata: {
        difficulty: meta.tier,
        reason,
        ...(screen === 'lesson' ? { step: STAGE_STEP_NUM[stage] } : {}),
        elapsed_sec: elapsedSec,
      },
    })
    void flushFunnel()
    onClose()
  }

  const submitQuiz = () => {
    if (!selectedKey || submitted) return
    const correctOpt = quizOptions.find((opt) => opt.isAnswer)
    const ok = selectedKey === correctOpt?.key
    if (!answerAudio.start(ok, ttsTarget)) return
    setSubmitted(true)
  }

  const advanceQuiz = () => {
    if (!submitted) return
    void answerAudio.advance(() => enterStage(stage === 's2' ? 's3' : 's4'))
  }

  const pickTile = (tileId: number) => {
    if (submitted) return
    const emptyIdx = slots.findIndex((slot) => slot === null)
    const picked = tiles.find((tile) => tile.id === tileId)
    if (emptyIdx === -1 || !picked || picked.used) return
    setTiles((prev) => prev.map((tile) => (tile.id === tileId ? { ...tile, used: true } : tile)))
    setSlots((prev) => {
      const next = [...prev]
      next[emptyIdx] = { id: picked.id, text: picked.text }
      return next
    })
  }

  const returnSlot = (slotIdx: number) => {
    if (submitted) return
    const target = slots[slotIdx]
    if (!target) return
    setSlots((prev) => {
      const next = [...prev]
      next[slotIdx] = null
      return next
    })
    setTiles((prev) => prev.map((tile) => (tile.id === target.id ? { ...tile, used: false } : tile)))
  }

  const allSlotsFilled = slots.length > 0 && slots.every((slot) => slot !== null)
  const builtPhrase = slots.map((slot) => slot?.text ?? '').join(' ')
  const expectedPhrase = item.answerTiles.join(' ')
  const spellCorrect = submitted && builtPhrase === expectedPhrase

  const submitSpelling = () => {
    if (!allSlotsFilled || submitted) return
    const ok = builtPhrase === expectedPhrase
    if (!answerAudio.start(ok, ttsTarget)) return
    setSubmitted(true)
  }

  const advanceSpelling = () => {
    if (!submitted) return
    void answerAudio.advance(() => {
      if (itemIdx + 1 < totalItems) {
        const nextIdx = itemIdx + 1
        setItemIdx(nextIdx)
        enterStage('exposure', nextIdx)
        return
      }
      const durationSec = startedAtRef.current
        ? Math.max(0, Math.round((Date.now() - startedAtRef.current) / 1000))
        : 0
      trackFunnel('trial_completed', {
        learn_type: 'trial',
        phase: 'report',
        item_index: totalItems - 1,
        item_total: totalItems,
        metadata: {
          difficulty: meta.tier,
          duration_sec: durationSec,
        },
      })
      void flushFunnel()
      setScreen('report')
    })
  }

  const handleStartFormal = async () => {
    if (startingFormal) return
    setStartingFormal(true)
    let contentId: number | null = null
    try {
      const snap = readTodaySnapshot(todayCN(), meta.tier)
      if (snap?.content?.phrases?.length) {
        contentId = snap.content.id
      } else {
        const todayRes = await api.get<TodayResponse>('/daily/today')
        if (todayRes.content?.phrases?.length) {
          contentId = todayRes.content.id
        }
      }
    } catch {
      contentId = null
    } finally {
      if (mountedRef.current) setStartingFormal(false)
    }
    onStartFormal(contentId)
  }

  const stepPct = ((itemIdx + STAGE_PROGRESS[stage]) / totalItems) * 100
  const correctQuizOpt = quizOptions.find((opt) => opt.isAnswer)

  return (
    <div
      className="trial-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="新手体验课"
    >
      <div className="trial-scroll" ref={backdropRef}>
      <div className="trial-shell">
        {screen === 'intro' && (
          <>
            <div className="trial-topbar">
              <span>新手指引</span>
              <button
                type="button"
                className="trial-skip"
                onClick={() => skipTrial('top_bar')}
              >
                跳过
              </button>
            </div>

            <div className="trial-hero">
              <span className={meta.pillClass}>{meta.badgeText}</span>
              <h1 className="trial-hero__title">先来一节 3 分钟体验课</h1>
              <p className="trial-hero__desc">
                只练 3 个高频表达，快速熟悉听看、测验和拼句流程（不计入正式打卡与复习日程）。
              </p>
              <div className="trial-preview-list">
                {pack.items.map((it) => (
                  <div key={it.id} className="trial-preview-item">
                    <strong>{it.phrase}</strong>
                    <span>{it.meaning}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="trial-actions trial-actions--center">
              <button
                type="button"
                className="btn btn-primary btn-block btn-lg"
                onClick={startTrial}
              >
                开始体验
              </button>
              <button
                type="button"
                className="trial-skip"
                onClick={() => skipTrial('intro_link')}
              >
                跳过，直接进入首页
              </button>
            </div>
          </>
        )}

        {screen === 'lesson' && (
          <>
            <div className="trial-topbar">
              <span>体验课 · {itemIdx + 1}/{totalItems}</span>
              <button
                type="button"
                className="trial-skip"
                onClick={() => skipTrial('lesson_top')}
              >
                跳过
              </button>
            </div>

            <div className="trial-progress">
              <div className="trial-progress__meta">
                <span>{STAGE_TITLES[stage]}</span>
                <span className={meta.pillClass}>{meta.cefr}</span>
              </div>
              <div className="trial-progress__track" aria-hidden>
                <div className="trial-progress__fill" style={{ width: `${stepPct.toFixed(0)}%` }} />
              </div>
            </div>

            {stage === 'exposure' && (
              <>
                <div className="trial-card">
                  <div className="trial-card__head">
                    <div className="trial-card__phrase">{item.phrase}</div>
                    <SpeakButton text={ttsTarget} preload />
                  </div>
                  <div className="trial-card__meaning">{item.meaning}</div>
                  <div className="trial-card__example">{item.example}</div>
                </div>
                <div className="trial-actions">
                  <button
                    type="button"
                    className="btn btn-primary btn-block btn-lg"
                    disabled={!exposureReady}
                    onClick={() => enterStage('s2')}
                  >
                    {exposureReady ? '下一步：快速测验' : '听读中 (0.5s)…'}
                  </button>
                </div>
              </>
            )}

            {(stage === 's2' || stage === 's3') && (
              <>
                <div className="trial-card">
                  <div className="trial-card__tag">
                    {stage === 's2' ? '选择正确的中文意思' : '选择最地道的英文表达'}
                  </div>
                  <div className={stage === 's2' ? 'trial-card__prompt-en' : 'trial-card__prompt-zh'}>
                    {stage === 's2' ? item.phrase : item.s3Prompt}
                  </div>
                  <div className="trial-opt-list">
                    {quizOptions.map((opt) => {
                      const isSel = selectedKey === opt.key
                      const isAnswer = submitted && opt.isAnswer
                      const isWrong = submitted && isSel && !opt.isAnswer
                      const cls = [
                        'opt',
                        isSel && !submitted ? 'is-selected' : '',
                        isAnswer ? 'is-correct' : '',
                        isWrong ? 'is-wrong' : '',
                      ].filter(Boolean).join(' ')
                      return (
                        <button
                          key={opt.key}
                          type="button"
                          className={cls}
                          disabled={submitted}
                          onClick={() => setSelectedKey(opt.key)}
                        >
                          <span className="opt__key">{opt.key}</span>
                          <span className="opt__text">{opt.text}</span>
                        </button>
                      )
                    })}
                  </div>
                  {submitted && correctQuizOpt && (
                    <AnswerFeedback
                      correct={selectedKey === correctQuizOpt.key}
                      title={selectedKey === correctQuizOpt.key ? '回答正确' : '回答错误'}
                    >
                      {selectedKey !== correctQuizOpt.key && (
                        <div className="feedback__sub">
                          正确答案：{correctQuizOpt.key}. {correctQuizOpt.text}
                        </div>
                      )}
                      <div className="feedback__sub">{item.example}</div>
                    </AnswerFeedback>
                  )}
                </div>
                <div className="trial-actions">
                  <button
                    type="button"
                    className={`btn btn-primary btn-block btn-lg${submitted ? ' btn-wiggle' : ''}`}
                    disabled={!selectedKey}
                    onClick={submitted ? advanceQuiz : submitQuiz}
                  >
                    {submitted ? (stage === 's2' ? '继续：语境选词' : '继续：词块拼写') : '确认答案'}
                  </button>
                </div>
              </>
            )}

            {stage === 's4' && (
              <>
                <div className="trial-card">
                  <div className="trial-card__head">
                    <div className="trial-card__tag">拼出表达：{item.meaning}</div>
                    <SpeakButton text={ttsTarget} preload />
                  </div>
                  <div className="slots" aria-label="拼写填空区">
                    {slots.map((slot, idx) => (
                      <button
                        key={idx}
                        type="button"
                        className={`slot${submitted ? (spellCorrect ? ' is-correct' : ' is-wrong') : ''}`}
                        disabled={submitted || !slot}
                        onClick={() => returnSlot(idx)}
                      >
                        {slot ? slot.text : '___'}
                      </button>
                    ))}
                  </div>
                  <div className="tiles" aria-label="候选词块">
                    {tiles.map((tile) => (
                      <button
                        key={tile.id}
                        type="button"
                        className="tile"
                        disabled={tile.used || submitted}
                        onClick={() => pickTile(tile.id)}
                      >
                        {tile.text}
                      </button>
                    ))}
                  </div>
                  {submitted && (
                    <AnswerFeedback
                      correct={spellCorrect}
                      title={spellCorrect ? '✓ 拼写正确！' : `参考答案：${expectedPhrase}`}
                    >
                      <div className="feedback__sub">{item.example}</div>
                    </AnswerFeedback>
                  )}
                </div>
                <div className="trial-actions">
                  <button
                    type="button"
                    className={`btn btn-primary btn-block btn-lg${submitted ? ' btn-wiggle' : ''}`}
                    disabled={!submitted && !allSlotsFilled}
                    onClick={submitted ? advanceSpelling : submitSpelling}
                  >
                    {submitted
                      ? (itemIdx + 1 < totalItems ? '下一条表达' : '完成体验')
                      : '提交拼写'}
                  </button>
                </div>
              </>
            )}
          </>
        )}

        {screen === 'report' && (
          <>
            <div className="trial-topbar">
              <span>体验完成</span>
              <span className={meta.pillClass}>{meta.cefr}</span>
            </div>

            <div className="trial-hero trial-hero--center">
              <div className="trial-hero__icon" aria-hidden>
                <Sparkles size={26} />
              </div>
              <h1 className="trial-hero__title">完成体验！</h1>
              <p className="trial-hero__desc">
                正式课 10 个短语，学完短语课即可完成每日打卡
              </p>
              <div className="trial-report-box">
                已熟悉 <strong>{totalItems} 个</strong> {meta.label}表达，接下来开始今日正式短语课就能完成今日打卡。
              </div>
            </div>

            <div className="trial-actions">
              <button
                type="button"
                className="btn btn-primary btn-block btn-lg"
                disabled={startingFormal}
                onClick={() => void handleStartFormal()}
              >
                {startingFormal ? <Loader2 size={16} className="spin" /> : '开始今日短语课'}
              </button>
              <button
                type="button"
                className="btn btn-outline btn-block"
                disabled={startingFormal}
                onClick={onClose}
              >
                先逛逛
              </button>
            </div>
          </>
        )}
      </div>
      </div>
    </div>
  )
}

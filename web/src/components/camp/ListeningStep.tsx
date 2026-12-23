import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { ArrowRight, Loader2, Pause, Play, Turtle } from 'lucide-react'
import { cleanTtsText, getAudioState, playSfx, subscribeAudio } from '../../lib/audio'
import {
  campApi,
  getApiErrorMessage,
  prefetchCampText,
  prepareCampAudio,
  speakCampText,
  stopCampAudio,
} from '../../lib/camp'
import type { CampListeningItem } from '../../types/api'
import SentenceFavoriteStar from '../SentenceFavoriteStar'

interface ShuffledOption {
  text: string
  isCorrect: boolean
}

function shuffleWithSeed<T>(arr: T[], seed: number): T[] {
  const copy = [...arr]
  let state = seed || 1
  for (let i = copy.length - 1; i > 0; i--) {
    state = (state * 1664525 + 1013904223) >>> 0
    const j = state % (i + 1)
    ;[copy[i], copy[j]] = [copy[j], copy[i]]
  }
  return copy
}

export default function ListeningStep({
  slug = 'travel',
  day,
  stepName,
  items,
  onDone,
}: {
  slug?: string
  day: number
  stepName: 'listen' | 'baseline_listen'
  items: CampListeningItem[]
  onDone: () => void
}) {
  const [shuffleSeed] = useState(() => Math.floor(Math.random() * 0x7fffffff) + 1)
  const [idx, setIdx] = useState(0)
  const [picked, setPicked] = useState<number | null>(null)
  const [slowCount, setSlowCount] = useState(0)
  const [answers, setAnswers] = useState<Array<{ item_id: string; correct: boolean; replays: number }>>([])
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [blockedItemId, setBlockedItemId] = useState<string | null>(null)
  const sfxAbortRef = useRef<AbortController | null>(null)
  const audio = useSyncExternalStore(subscribeAudio, getAudioState)

  const shuffledLists = useMemo<ShuffledOption[][]>(() => {
    const lists = items.map((item, qIdx) => {
      const tagged: ShuffledOption[] = item.options_zh.map((text, origIdx) => ({
        text,
        isCorrect: origIdx === item.answer,
      }))
      const questionSeed = (shuffleSeed ^ ((qIdx + 1) * 2654435761)) >>> 0
      return shuffleWithSeed(tagged, questionSeed)
    })
    if (lists.length >= 2 && lists.every((opts) => opts.length > 1 && opts[0]?.isCorrect)) {
      return lists.map((opts, i) => (i % 2 === 1 ? [opts[1], opts[0], ...opts.slice(2)] : opts))
    }
    return lists
  }, [items, shuffleSeed])

  const q = items[idx]
  const currentId = q?.id ?? ''
  const currentAudioEn = q?.audio_en ?? ''
  const nextAudioEn = items[idx + 1]?.audio_en ?? ''

  useEffect(() => {
    if (!currentAudioEn) return
    speakCampText(currentAudioEn, false, {
      silentAutoplay: true,
      onBlocked: () => setBlockedItemId(currentId),
    })
    if (nextAudioEn) prefetchCampText(nextAudioEn)
    return () => {
      sfxAbortRef.current?.abort()
      sfxAbortRef.current = null
      stopCampAudio()
    }
  }, [currentId, currentAudioEn, nextAudioEn])

  if (!q) return null
  const currentOpts = shuffledLists[idx] ?? []
  const cleanedText = cleanTtsText(q.audio_en)
  const isCurrentAudio = Boolean(cleanedText && audio.text === cleanedText && audio.accent === 2)
  const isSlowRate = Math.abs((audio.playbackRate ?? 1) - 0.72) < 0.05
  const normalLoading = isCurrentAudio && !isSlowRate && audio.loading && !audio.playing
  const normalPlaying = isCurrentAudio && !isSlowRate && audio.playing
  const slowLoading = isCurrentAudio && isSlowRate && audio.loading && !audio.playing
  const slowPlaying = isCurrentAudio && isSlowRate && audio.playing
  const autoplayBlocked = blockedItemId === currentId

  const choose = (optIdx: number) => {
    if (picked !== null) return
    prepareCampAudio()
    stopCampAudio()
    setPicked(optIdx)
    const ok = Boolean(currentOpts[optIdx]?.isCorrect)
    sfxAbortRef.current?.abort()
    const controller = new AbortController()
    sfxAbortRef.current = controller
    void playSfx(ok ? 'correct' : 'wrong', controller.signal)
    if (navigator.vibrate) navigator.vibrate(ok ? 15 : 40)
    setAnswers((prev) => [...prev, { item_id: q.id, correct: ok, replays: slowCount }])
  }

  const next = async () => {
    if (picked === null || submitting) return
    prepareCampAudio()
    sfxAbortRef.current?.abort()
    sfxAbortRef.current = null
    stopCampAudio()
    setError(null)
    if (idx + 1 < items.length) {
      setIdx(idx + 1)
      setPicked(null)
      setSlowCount(0)
      return
    }
    setSubmitting(true)
    try {
      await campApi.submitStep(day, stepName, { items: answers }, slug)
      onDone()
    } catch (caught) {
      setError(getApiErrorMessage(caught, '保存听力结果失败，请重试'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div>
      <div className="hint" style={{ fontSize: 12, marginBottom: 8 }}>
        听对方回复选下一步 · {idx + 1}/{items.length}
      </div>
      <div className="camp-card" style={{ textAlign: 'center' }}>
        <div className="camp-eyebrow">对方说</div>
        <div style={{ fontWeight: 700, fontSize: 16, marginTop: 6 }}>{q.question_zh}</div>
        <div className="camp-listen-controls">
          <div className="camp-listen-action">
            <button
              type="button"
              className={`camp-round-btn${normalPlaying ? ' is-playing' : ''}${normalLoading ? ' is-loading' : ''}`}
              aria-label={normalPlaying ? '暂停正常速度播放' : normalLoading ? '停止加载音频' : '正常速度播放'}
              aria-pressed={normalPlaying}
              onClick={() => {
                setBlockedItemId(null)
                if (normalPlaying || normalLoading) stopCampAudio()
                else speakCampText(q.audio_en, false)
              }}
            >
              {normalLoading
                ? <Loader2 size={26} className="speak-btn__spin" aria-hidden />
                : normalPlaying
                  ? <Pause size={26} aria-hidden />
                  : <Play size={26} aria-hidden />}
            </button>
            <span className="camp-listen-action__label">
              {normalPlaying ? '点击暂停' : normalLoading ? '加载中…' : '原速播放'}
            </span>
          </div>
          <div className="camp-listen-action">
            <button
              type="button"
              className={`camp-round-btn camp-round-btn--white${slowPlaying ? ' is-playing' : ''}${slowLoading ? ' is-loading' : ''}`}
              aria-label={slowPlaying ? '暂停慢速播放' : slowLoading ? '停止加载慢速音频' : '慢速重播'}
              aria-pressed={slowPlaying}
              onClick={() => {
                setBlockedItemId(null)
                if (slowPlaying || slowLoading) {
                  stopCampAudio()
                  return
                }
                setSlowCount((c) => c + 1)
                speakCampText(q.audio_en, true)
              }}
            >
              {slowLoading
                ? <Loader2 size={24} className="speak-btn__spin" aria-hidden />
                : slowPlaying
                  ? <Pause size={24} aria-hidden />
                  : <Turtle size={24} aria-hidden />}
            </button>
            <span className="camp-listen-action__label">
              {slowPlaying ? '点击暂停' : slowLoading ? '加载中…' : '慢速重播'}
            </span>
          </div>
        </div>
        <div className="camp-listen-status hint" role="status" aria-live="polite">
          {normalPlaying || slowPlaying ? (
            <>
              <span className="camp-listen-wave" aria-hidden="true"><i /><i /><i /></span>
              <span>{slowPlaying ? '正在慢速播放 · 点击可暂停' : '正在播放原速音频 · 点击可暂停'}</span>
            </>
          ) : normalLoading || slowLoading ? (
            <span>正在加载音频 · 点击可取消</span>
          ) : autoplayBlocked ? (
            <span>轻触左侧播放按钮开始听题</span>
          ) : slowCount > 0 ? (
            <span>已慢速重播 {slowCount} 次（每次 -2 分）</span>
          ) : (
            <span>已默认播放 · 左侧重播/暂停 · 右侧慢速重播</span>
          )}
        </div>
        {picked !== null && (
          <div className="camp-tip-box camp-tip-box--reply" style={{ marginTop: 12, textAlign: 'left' }}>
            <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
              <div style={{ fontWeight: 700, fontSize: 13, flex: 1, minWidth: 0 }}>“{q.audio_en}”</div>
              <SentenceFavoriteStar
                text={q.audio_en}
                note={q.explain_zh}
                sourceType="camp_listen"
                sourceLabel="打卡营 · 听力原句"
                size={13}
              />
            </div>
            <div className="hint" style={{ fontSize: 12, marginTop: 4 }}>{q.explain_zh}</div>
          </div>
        )}
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 14 }}>
        {currentOpts.map((opt, optIdx) => {
          let cls = 'camp-opt-btn'
          if (picked !== null) {
            if (opt.isCorrect) cls += ' is-correct'
            else if (optIdx === picked) cls += ' is-wrong'
          }
          return (
            <button
              key={optIdx}
              type="button"
              className={cls}
              disabled={picked !== null}
              onClick={() => choose(optIdx)}
            >
              {opt.text}
            </button>
          )
        })}
      </div>

      {error && (
        <div className="camp-tip-box camp-tip-box--warn" role="alert" style={{ marginTop: 10 }}>
          {error}
        </div>
      )}

      {picked !== null && (
        <button
          type="button"
          className="camp-btn camp-btn--primary camp-btn--block"
          style={{ marginTop: 14 }}
          disabled={submitting}
          onClick={() => void next()}
        >
          {idx + 1 < items.length ? '下一题' : '继续下一步'}
          <ArrowRight size={15} />
        </button>
      )}
    </div>
  )
}

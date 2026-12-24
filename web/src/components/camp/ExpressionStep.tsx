import { useEffect, useRef, useState } from 'react'
import { ArrowRight, Loader2, Pause, Turtle, Volume2 } from 'lucide-react'
import { useTtsState } from '../../hooks/useTtsState'
import {
  campApi,
  getApiErrorMessage,
  prefetchCampText,
  prepareCampAudio,
  speakCampText,
  stopCampAudio,
} from '../../lib/camp'
import DoubleClickLookupText from '../DoubleClickLookupText'
import SentenceFavoriteStar from '../SentenceFavoriteStar'
import SpeakButton from '../SpeakButton'
import type { CampExpressionItem } from '../../types/api'

function renderSlotSentence(en: string, activeOption: string | null) {
  const match = /\[\[([^\]]+)\]\]/.exec(en)
  if (!match) {
    return {
      rendered: <DoubleClickLookupText text={en} />,
      plain: en,
    }
  }
  const before = en.slice(0, match.index)
  const token = activeOption ?? match[1]
  const after = en.slice(match.index + match[0].length)
  return {
    rendered: (
      <>
        {before && <DoubleClickLookupText text={before} />}
        <span className="camp-slot">{token}</span>
        {after && <DoubleClickLookupText text={after} />}
      </>
    ),
    plain: `${before}${token}${after}`,
  }
}

function renderSlotZhPlain(zh: string, activeZh: string | null): string {
  const match = /\[\[([^\]]+)\]\]/.exec(zh)
  if (!match) return zh
  const before = zh.slice(0, match.index)
  const token = activeZh ?? match[1]
  const after = zh.slice(match.index + match[0].length)
  return `${before}${token}${after}`
}

function renderSlotZh(zh: string, activeZh: string | null) {
  const match = /\[\[([^\]]+)\]\]/.exec(zh)
  if (!match) {
    return zh
  }
  const before = zh.slice(0, match.index)
  const token = activeZh ?? match[1]
  const after = zh.slice(match.index + match[0].length)
  return (
    <>
      {before}
      <span className="camp-slot-zh">{token}</span>
      {after}
    </>
  )
}

export default function ExpressionStep({
  slug = 'travel',
  day,
  expressions,
  nextListeningAudioEn,
  onDone,
}: {
  slug?: string
  day: number
  expressions: CampExpressionItem[]
  nextListeningAudioEn?: string
  onDone: () => void
}) {
  const [idx, setIdx] = useState(0)
  const [slotChoices, setSlotChoices] = useState<Record<string, string>>({})
  const [viewedIds, setViewedIds] = useState<Set<string>>(() =>
    expressions[0] ? new Set([expressions[0].id]) : new Set(),
  )
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const slotChoicesRef = useRef(slotChoices)
  slotChoicesRef.current = slotChoices

  const item = expressions[idx]
  const currentItemId = item?.id ?? ''
  const currentItemEn = item?.en ?? ''
  const currentDefaultToken = item?.slot?.token ?? null
  const currentExample = item?.example ?? ''
  const currentFirstReply = item?.replies[0]?.en ?? ''
  const nextItem = expressions[idx + 1]
  const nextItemPlain = nextItem
    ? renderSlotSentence(
        nextItem.en,
        nextItem.slot ? (slotChoicesRef.current[nextItem.id] ?? nextItem.slot.token) : null,
      ).plain
    : ''
  const isLastItem = idx === expressions.length - 1
  const exampleTts = useTtsState(currentExample)

  useEffect(() => {
    if (!currentItemId || !currentItemEn) return
    const initialOpt = currentDefaultToken
      ? (slotChoicesRef.current[currentItemId] ?? currentDefaultToken)
      : null
    const initialPlain = renderSlotSentence(currentItemEn, initialOpt).plain
    speakCampText(initialPlain, false, { silentAutoplay: true })
    if (currentExample) prefetchCampText(currentExample)
    if (currentFirstReply) prefetchCampText(currentFirstReply)
    if (nextItemPlain) prefetchCampText(nextItemPlain)
    if (isLastItem && nextListeningAudioEn) prefetchCampText(nextListeningAudioEn)
    return () => {
      stopCampAudio()
    }
  }, [
    currentItemId,
    currentItemEn,
    currentDefaultToken,
    currentExample,
    currentFirstReply,
    nextItemPlain,
    isLastItem,
    nextListeningAudioEn,
  ])

  if (!item) return null

  const activeOpt = item.slot ? (slotChoices[item.id] ?? item.slot.token) : null
  const activeOptIdx = item.slot && activeOpt ? item.slot.options.indexOf(activeOpt) : -1
  const activeOptZh =
    item.slot?.options_zh && activeOptIdx >= 0 ? (item.slot.options_zh[activeOptIdx] ?? null) : null
  const { rendered, plain } = renderSlotSentence(item.en, activeOpt)

  const goNext = async () => {
    setError(null)
    prepareCampAudio()
    if (idx + 1 < expressions.length) {
      const nextIdx = idx + 1
      setIdx(nextIdx)
      setViewedIds((prev) => new Set(prev).add(expressions[nextIdx].id))
      return
    }
    setSubmitting(true)
    try {
      await campApi.submitStep(day, 'learn', { viewed: [...viewedIds] }, slug)
      onDone()
    } catch (caught) {
      setError(getApiErrorMessage(caught, '保存学习进度失败，请重试'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div>
      <div className="hint" style={{ fontSize: 12, marginBottom: 8 }}>
        核心表达卡 {idx + 1}/{expressions.length} · 双击或点选英文词可查词典
      </div>
      <div className="camp-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <span className="camp-eyebrow">{item.function_zh}</span>
          <div className="row" style={{ gap: 10 }}>
            <SentenceFavoriteStar
              text={plain}
              translation={renderSlotZhPlain(item.zh, activeOptZh)}
              note={item.tip_zh}
              sourceType="camp_expression"
              sourceLabel="打卡营 · 核心表达"
              size={14}
            />
            <SpeakButton text={plain} size={16} ariaLabel="正常语速播放" title="正常语速" />
            <SpeakButton
              text={plain}
              size={15}
              playbackRate={0.72}
              idleIcon={<Turtle size={15} aria-hidden />}
              ariaLabel="慢速播放"
              title="慢速播放"
            />
          </div>
        </div>

        <div style={{ fontSize: 20, fontWeight: 800, lineHeight: 1.45 }}>
          {rendered}
        </div>
        <div className="hint" style={{ fontSize: 14 }}>{renderSlotZh(item.zh, activeOptZh)}</div>

        {item.slot && item.slot.options.length > 0 && (
          <div>
            <div className="hint" style={{ fontSize: 12, marginBottom: 6 }}>换个槽位试着说：</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {item.slot.options.map((opt) => (
                <button
                  key={opt}
                  type="button"
                  className={`camp-chip${activeOpt === opt ? ' is-active' : ''}`}
                  onClick={() => {
                    prepareCampAudio()
                    setSlotChoices((prev) => ({ ...prev, [item.id]: opt }))
                    const nextPlain = renderSlotSentence(item.en, opt).plain
                    speakCampText(nextPlain, false)
                  }}
                >
                  {opt}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="camp-tip-box camp-tip-box--reply">
          <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
            <strong style={{ fontSize: 12 }}>场景例句</strong>
            <div className="row" style={{ gap: 10 }}>
              <SentenceFavoriteStar
                text={item.example}
                note={item.function_zh}
                sourceType="camp_expression"
                sourceLabel="打卡营 · 场景例句"
                size={13}
              />
              <button
                type="button"
                className={`text-action${exampleTts.loading ? ' is-loading' : ''}${exampleTts.playing ? ' is-playing' : ''}`}
                style={{ fontSize: 12 }}
                aria-pressed={exampleTts.playing}
                aria-busy={exampleTts.loading}
                onClick={() => {
                  if (exampleTts.playing || exampleTts.loading) stopCampAudio()
                  else speakCampText(item.example)
                }}
              >
                {exampleTts.loading ? (
                  <>
                    <Loader2 size={13} className="speak-btn__spin" aria-hidden /> 加载中…
                  </>
                ) : exampleTts.playing ? (
                  <>
                    <Pause size={13} aria-hidden /> 播放中
                  </>
                ) : (
                  <>
                    <Volume2 size={13} aria-hidden /> 听例句
                  </>
                )}
              </button>
            </div>
          </div>
          <DoubleClickLookupText text={item.example} />
        </div>

        <div className="camp-tip-box camp-tip-box--warn">
          ⚠️ <strong>易错提醒：</strong>{item.tip_zh}
        </div>

        <div className="camp-tip-box camp-tip-box--reply">
          <div style={{ fontWeight: 700, fontSize: 12, marginBottom: 6 }}>👂 对方可能会这样回（重点听力）：</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {item.replies.map((rep, rIdx) => (
              <div key={rIdx} className="row" style={{ gap: 10, alignItems: 'flex-start' }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 600 }}>{rep.en}</div>
                  <div className="hint" style={{ fontSize: 12 }}>{rep.zh}</div>
                </div>
                <div className="row" style={{ gap: 10, flex: 'none' }}>
                  <SentenceFavoriteStar
                    text={rep.en}
                    translation={rep.zh}
                    sourceType="camp_expression"
                    sourceLabel="打卡营 · 高频回应"
                    size={13}
                  />
                  <SpeakButton text={rep.en} size={14} ariaLabel={`播放对方回复 ${rIdx + 1}`} />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {error && (
        <div className="camp-tip-box camp-tip-box--warn" role="alert" style={{ marginTop: 10 }}>
          {error}
        </div>
      )}

      <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
        {idx > 0 && (
          <button
            type="button"
            className="camp-btn camp-btn--ghost"
            onClick={() => {
              prepareCampAudio()
              setIdx(idx - 1)
            }}
          >
            上一张
          </button>
        )}
        <button
          type="button"
          className="camp-btn camp-btn--primary"
          style={{ flex: 1 }}
          disabled={submitting}
          onClick={() => void goNext()}
        >
          {idx + 1 < expressions.length ? '下一张' : '学完了，去听力辨认'}
          <ArrowRight size={15} />
        </button>
      </div>
    </div>
  )
}

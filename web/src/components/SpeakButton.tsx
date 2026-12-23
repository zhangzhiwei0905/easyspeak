import { useEffect, type ReactNode } from 'react'
import { Volume2, Pause, Loader2 } from 'lucide-react'
import { useTtsState } from '../hooks/useTtsState'
import { speak, stopAudio, prefetchTts, type Accent, type TtsSource, type TtsTier } from '../lib/audio'

export default function SpeakButton({
  text,
  accent = 2,
  size = 15,
  source,
  tier,
  preload = false,
  playbackRate = 1,
  idleIcon,
  className,
  ariaLabel,
  title,
}: {
  text: string
  accent?: Accent
  size?: number
  /** 省略 = 后端自动判定（单词→词典源，短语/句子→ElevenLabs）；例句可传 'fish'/'neural' 强制合成 */
  source?: TtsSource
  /** fixed（默认，eleven_v4）| dynamic（AI 动态句，eleven_v4_turbo） */
  tier?: TtsTier
  /** 挂载即预取（当前屏大概率会点的场景）；默认只在悬停时预取 */
  preload?: boolean
  playbackRate?: number
  idleIcon?: ReactNode
  className?: string
  ariaLabel?: string
  title?: string
}) {
  const { loading, playing } = useTtsState(text, { accent, playbackRate })

  useEffect(() => {
    if (preload) prefetchTts(text, accent, source, tier)
  }, [preload, text, accent, source, tier])

  const computedLabel = ariaLabel
    ? (playing ? `暂停${ariaLabel}` : loading ? `${ariaLabel}（加载中）` : ariaLabel)
    : `${playing ? '暂停' : loading ? '加载发音' : '播放'} ${text} 发音`
  const computedTitle = title
    ? (playing ? `暂停${title}` : loading ? `${title}（加载中）` : title)
    : `${playing ? '暂停' : loading ? '加载' : '播放'}发音`

  return (
    <button
      type="button"
      className={`speak-btn${loading ? ' is-loading' : ''}${playing ? ' is-playing' : ''}${className ? ` ${className}` : ''}`}
      aria-label={computedLabel}
      title={computedTitle}
      aria-pressed={playing}
      aria-busy={loading}
      onPointerEnter={() => prefetchTts(text, accent, source, tier)}
      onClick={(e) => {
        e.stopPropagation()
        if (playing || loading) stopAudio()
        else speak(text, accent, source, undefined, playbackRate, tier ? { tier } : undefined)
      }}
    >
      {loading
        ? <Loader2 size={size} className="speak-btn__spin" aria-hidden />
        : playing
          ? <Pause size={size} aria-hidden />
          : (idleIcon ?? <Volume2 size={size} aria-hidden />)}
    </button>
  )
}

/** 听力选择题大号音频按钮（QuizPlay / Review 共用），带加载转圈与播放态切换。 */
export function ListeningAudioButton({ text }: { text: string }) {
  const { loading, playing } = useTtsState(text)
  return (
    <div className="audio-area">
      <button
        type="button"
        className={`audio-btn${loading ? ' is-loading' : ''}${playing ? ' is-playing' : ''}`}
        aria-label={playing ? '暂停发音' : loading ? '加载发音' : '播放发音'}
        aria-pressed={playing}
        aria-busy={loading}
        onClick={() => {
          if (playing || loading) stopAudio()
          else speak(text)
        }}
      >
        {loading
          ? <Loader2 size={24} className="speak-btn__spin" aria-hidden />
          : playing
            ? <Pause size={24} aria-hidden />
            : <Volume2 size={24} aria-hidden />}
      </button>
      <span className="audio-label">
        {loading ? '加载中…' : playing ? '正在播放 · 点击暂停' : '点击重新播放'}
      </span>
    </div>
  )
}

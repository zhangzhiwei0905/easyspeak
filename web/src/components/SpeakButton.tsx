import { useEffect, useSyncExternalStore } from 'react'
import { Volume2, Pause, Loader2 } from 'lucide-react'
import { speak, stopAudio, cleanTtsText, prefetchTts, getAudioState, subscribeAudio, type Accent, type TtsSource, type TtsTier } from '../lib/audio'

export default function SpeakButton({
  text,
  accent = 2,
  size = 15,
  source,
  tier,
  preload = false,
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
}) {
  const audio = useSyncExternalStore(subscribeAudio, getAudioState)
  const mine = audio.text === cleanTtsText(text) && audio.accent === accent
  const loading = mine && audio.loading && !audio.playing
  const playing = mine && audio.playing

  useEffect(() => {
    if (preload) prefetchTts(text, accent, source, tier)
  }, [preload, text, accent, source, tier])

  return (
    <button
      className={`speak-btn${loading ? ' is-loading' : ''}${playing ? ' is-playing' : ''}`}
      aria-label={`${playing ? '暂停' : loading ? '加载发音' : '播放'} ${text} 发音`}
      title={`${playing ? '暂停' : '播放'}发音`}
      aria-pressed={playing}
      onPointerEnter={() => prefetchTts(text, accent, source, tier)}
      onClick={(e) => {
        e.stopPropagation()
        if (playing) stopAudio()
        else speak(text, accent, source, undefined, 1, tier ? { tier } : undefined)
      }}
    >
      {loading ? <Loader2 size={size} className="speak-btn__spin" /> : playing ? <Pause size={size} /> : <Volume2 size={size} />}
    </button>
  )
}

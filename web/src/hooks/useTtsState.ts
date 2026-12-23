import { useSyncExternalStore } from 'react'
import { cleanTtsText, getAudioState, subscribeAudio, type Accent } from '../lib/audio'

/** 订阅某条文本在指定口音/语速下的 TTS 加载与播放状态。 */
export function useTtsState(
  text: string,
  opts?: { accent?: Accent; playbackRate?: number },
): { loading: boolean; playing: boolean; active: boolean } {
  const accent = opts?.accent ?? 2
  const rate = opts?.playbackRate ?? 1
  const audio = useSyncExternalStore(subscribeAudio, getAudioState)
  const cleaned = cleanTtsText(text)
  const mine = Boolean(
    cleaned
    && audio.text === cleaned
    && audio.accent === accent
    && Math.abs((audio.playbackRate ?? 1) - rate) < 0.05,
  )
  const loading = mine && audio.loading && !audio.playing
  const playing = mine && audio.playing
  return { loading, playing, active: loading || playing }
}

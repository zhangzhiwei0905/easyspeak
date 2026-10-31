import { useSyncExternalStore } from 'react'
import { Volume2, Pause } from 'lucide-react'
import { speak, stopAudio, cleanTtsText, getAudioState, subscribeAudio, type Accent } from '../lib/audio'

export default function SpeakButton({
  text,
  accent = 2,
  size = 15,
}: {
  text: string
  accent?: Accent
  size?: number
}) {
  const audio = useSyncExternalStore(subscribeAudio, getAudioState)
  const playing = audio.playing && audio.text === cleanTtsText(text) && audio.accent === accent

  return (
    <button
      className={`speak-btn${playing ? ' is-playing' : ''}`}
      aria-label={`${playing ? '暂停' : '播放'} ${text} 发音`}
      title={`${playing ? '暂停' : '播放'}发音`}
      aria-pressed={playing}
      onClick={(e) => {
        e.stopPropagation()
        if (playing) stopAudio()
        else speak(text, accent)
      }}
    >
      {playing ? <Pause size={size} /> : <Volume2 size={size} />}
    </button>
  )
}

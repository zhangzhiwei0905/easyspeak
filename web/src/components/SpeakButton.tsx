import { useRef, useState } from 'react'
import { Volume2 } from 'lucide-react'
import { speak, type Accent } from '../lib/audio'

export default function SpeakButton({
  text,
  accent = 2,
  size = 15,
}: {
  text: string
  accent?: Accent
  size?: number
}) {
  const [playing, setPlaying] = useState(false)
  const timer = useRef<number | null>(null)

  const play = () => {
    setPlaying(true)
    speak(text, accent)
    if (timer.current) window.clearTimeout(timer.current)
    // 共享音频元素，无法精确监听 ended；用固定时长呈现播放态
    timer.current = window.setTimeout(() => setPlaying(false), 1600)
  }

  return (
    <button
      className={`speak-btn${playing ? ' is-playing' : ''}`}
      aria-label={`播放 ${text} 发音`}
      onClick={(e) => {
        e.stopPropagation()
        play()
      }}
    >
      <Volume2 size={size} />
    </button>
  )
}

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
    const audio = speak(text, accent)
    const done = () => setPlaying(false)
    audio.addEventListener('ended', done)
    audio.addEventListener('error', () => setTimeout(done, 800))
    if (timer.current) window.clearTimeout(timer.current)
    timer.current = window.setTimeout(done, 4000)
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

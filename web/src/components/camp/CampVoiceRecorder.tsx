import { Mic, Square, X } from 'lucide-react'
import type { RecorderState } from '../../hooks/useSpeakingRecorder'

const WAVE_WEIGHTS = [0.5, 0.85, 1, 0.8, 0.45]

export default function CampVoiceRecorder({
  state,
  elapsedMs,
  level,
  slowPermissionHint = false,
  disabled = false,
  variant = 'primary',
  idleLabel,
  idleHint,
  recordingActionLabel,
  recordingHint,
  onStart,
  onStop,
  onCancel,
}: {
  state: RecorderState
  elapsedMs: number
  level: number
  slowPermissionHint?: boolean
  disabled?: boolean
  variant?: 'primary' | 'pink'
  idleLabel: string
  idleHint: string
  recordingActionLabel: string
  recordingHint: string
  onStart: () => void
  onStop: () => void
  onCancel: () => void
}) {
  const isLive = state === 'recording' || state === 'requesting'
  const isStopping = state === 'stopping'
  const btnClass = `camp-round-btn${variant === 'pink' ? ' camp-round-btn--pink' : ''}${isLive ? ' is-recording' : ''}`

  return (
    <div className="camp-voice-recorder">
      <div className="camp-voice-recorder__row">
        <button
          type="button"
          data-voice-capture-start="true"
          className={btnClass}
          aria-label={isLive ? recordingActionLabel : idleLabel}
          disabled={disabled || isStopping}
          onClick={() => {
            if (isLive) onStop()
            else onStart()
          }}
        >
          {isLive ? <Square size={22} fill="currentColor" aria-hidden /> : <Mic size={26} aria-hidden />}
        </button>
        {isLive && (
          <button
            type="button"
            className="camp-voice-cancel"
            onClick={onCancel}
            aria-label="取消录音"
          >
            <X size={14} aria-hidden />
            <span>取消</span>
          </button>
        )}
      </div>

      {isLive ? (
        <div className="camp-voice-recorder__live" role="status" aria-live="polite">
          <span className="camp-voice-wave" aria-hidden="true">
            {WAVE_WEIGHTS.map((weight, i) => {
              const heightPct = Math.round(Math.min(100, Math.max(22, (0.22 + level * 0.95 * weight) * 100)))
              return <i key={i} style={{ height: `${heightPct}%` }} />
            })}
          </span>
          <span className="hint" style={{ fontSize: 12 }}>
            {state === 'requesting' && slowPermissionHint
              ? '请允许麦克风权限…'
              : `录音中 ${(elapsedMs / 1000).toFixed(1)}s · ${recordingHint}`}
          </span>
        </div>
      ) : (
        <span className="hint" style={{ fontSize: 12, textAlign: 'center' }}>
          {idleHint}
        </span>
      )}
    </div>
  )
}

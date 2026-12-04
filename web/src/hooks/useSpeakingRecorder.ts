import { useCallback, useEffect, useRef, useState } from 'react'
import { acquireIOSCaptureAudioSession } from '../lib/audio'

export interface SpeakingRecording {
  blob: Blob
  mimeType: string
  durationMs: number
  clientAttemptId: string
}

type RecorderState = 'idle' | 'requesting' | 'recording' | 'error'

const CANDIDATE_TYPES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/mp4',
  'audio/ogg;codecs=opus',
  'audio/mpeg',
]

function supportedMimeType() {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return ''
  }
  return CANDIDATE_TYPES.find((type) => MediaRecorder.isTypeSupported(type)) ?? ''
}

function recorderError(error: unknown) {
  const name = error instanceof DOMException || error instanceof Error ? error.name : ''
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return '麦克风权限未开启，请在系统设置中允许后重试'
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return '未找到麦克风，请连接麦克风后重试'
  }
  return '无法开始录音，请检查麦克风后重试'
}

export function useSpeakingRecorder({
  onComplete,
  maxDurationMs = 30_000,
}: {
  onComplete: (recording: SpeakingRecording) => void
  maxDurationMs?: number
}) {
  const [state, setState] = useState<RecorderState>('idle')
  const [error, setError] = useState<string | null>(null)
  const [elapsedMs, setElapsedMs] = useState(0)
  const streamRef = useRef<MediaStream | null>(null)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const chunksRef = useRef<Blob[]>([])
  const startedAtRef = useRef(0)
  const autoStopRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const tickRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const discardRef = useRef(false)
  const mountedRef = useRef(true)
  const epochRef = useRef(0)
  const onCompleteRef = useRef(onComplete)
  const captureReleaseRef = useRef<(() => void) | null>(null)

  useEffect(() => {
    onCompleteRef.current = onComplete
  }, [onComplete])

  const clearTimers = useCallback(() => {
    if (autoStopRef.current) clearTimeout(autoStopRef.current)
    if (tickRef.current) clearInterval(tickRef.current)
    autoStopRef.current = null
    tickRef.current = null
  }, [])

  const stopTracks = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop())
    streamRef.current = null
    const release = captureReleaseRef.current
    captureReleaseRef.current = null
    release?.()
  }, [])

  const stop = useCallback(() => {
    clearTimers()
    const recorder = recorderRef.current
    if (recorder && recorder.state !== 'inactive') {
      recorder.stop()
    }
  }, [clearTimers])

  const cancel = useCallback(() => {
    discardRef.current = true
    chunksRef.current = []
    setElapsedMs(0)
    stop()
    stopTracks()
    recorderRef.current = null
    if (mountedRef.current) setState('idle')
  }, [stop, stopTracks])

  const start = useCallback(async () => {
    if (state === 'requesting' || state === 'recording') return
    const epoch = ++epochRef.current
    discardRef.current = false
    chunksRef.current = []
    setError(null)
    setElapsedMs(0)
    setState('requesting')
    captureReleaseRef.current ??= acquireIOSCaptureAudioSession()
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new DOMException('unsupported', 'NotSupportedError')
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      })
      if (!mountedRef.current || epoch !== epochRef.current) {
        stream.getTracks().forEach((track) => track.stop())
        return
      }
      const mimeType = supportedMimeType()
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream)
      streamRef.current = stream
      recorderRef.current = recorder
      startedAtRef.current = performance.now()

      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data)
      }
      recorder.onerror = () => {
        if (!mountedRef.current || epoch !== epochRef.current) return
        clearTimers()
        stopTracks()
        setError('录音失败，请重试')
        setState('error')
      }
      recorder.onstop = () => {
        clearTimers()
        stopTracks()
        const durationMs = Math.max(0, Math.round(performance.now() - startedAtRef.current))
        const chunks = chunksRef.current
        chunksRef.current = []
        recorderRef.current = null
        if (!mountedRef.current || epoch !== epochRef.current) return
        setElapsedMs(0)
        setState('idle')
        if (discardRef.current || chunks.length === 0) return
        const blob = new Blob(chunks, { type: recorder.mimeType || mimeType || 'audio/webm' })
        if (blob.size === 0) {
          setError('没有录到声音，请重试')
          setState('error')
          return
        }
        onCompleteRef.current({
          blob,
          mimeType: blob.type,
          durationMs,
          clientAttemptId: crypto.randomUUID(),
        })
      }

      recorder.start(250)
      setState('recording')
      tickRef.current = setInterval(() => {
        if (!mountedRef.current) return
        setElapsedMs(Math.min(maxDurationMs, Math.round(performance.now() - startedAtRef.current)))
      }, 150)
      autoStopRef.current = setTimeout(() => stop(), maxDurationMs)
    } catch (caught) {
      if (!mountedRef.current || epoch !== epochRef.current) return
      stopTracks()
      setError(recorderError(caught))
      setState('error')
    }
  }, [clearTimers, maxDurationMs, state, stop, stopTracks])

  const dispose = useCallback(() => {
    clearTimers()
    const recorder = recorderRef.current
    if (recorder && recorder.state !== 'inactive') recorder.stop()
    stopTracks()
  }, [clearTimers, stopTracks])

  const invalidatePending = useCallback(() => {
    epochRef.current++
    discardRef.current = true
  }, [])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      invalidatePending()
      dispose()
    }
  }, [dispose, invalidatePending])

  return {
    state,
    error,
    elapsedMs,
    start,
    stop,
    cancel,
    clearError: () => setError(null),
  }
}

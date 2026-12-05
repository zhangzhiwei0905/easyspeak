import { useCallback, useEffect, useRef, useState } from 'react'
import { acquireIOSCaptureAudioSession } from '../lib/audio'

export interface SpeakingRecording {
  blob: Blob
  mimeType: string
  durationMs: number
  clientAttemptId: string
}

type RecorderState = 'idle' | 'requesting' | 'recording' | 'stopping' | 'error'

const CANDIDATE_TYPES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/mp4',
  'audio/ogg;codecs=opus',
  'audio/mpeg',
]

function createClientAttemptId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `${Date.now().toString(16)}-${Math.random().toString(16).slice(2, 10)}`
}

function isRealMediaStream(stream: MediaStream) {
  return (
    typeof MediaStream !== 'undefined'
    && stream instanceof MediaStream
    && typeof stream.getAudioTracks === 'function'
    && stream.getAudioTracks().length > 0
  )
}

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
  const [level, setLevel] = useState(0)
  const streamRef = useRef<MediaStream | null>(null)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const chunksRef = useRef<Blob[]>([])
  const startedAtRef = useRef(0)
  const autoStopRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const tickRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const meterTimerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const readinessTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const chunkCapRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const tailFlushRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const audioCtxRef = useRef<AudioContext | null>(null)
  const sourceNodeRef = useRef<MediaStreamAudioSourceNode | null>(null)
  const analyserRef = useRef<AnalyserNode | null>(null)
  const realStreamRef = useRef(false)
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
    if (meterTimerRef.current) clearInterval(meterTimerRef.current)
    if (readinessTimeoutRef.current) clearTimeout(readinessTimeoutRef.current)
    if (chunkCapRef.current) clearTimeout(chunkCapRef.current)
    if (tailFlushRef.current) clearTimeout(tailFlushRef.current)
    autoStopRef.current = null
    tickRef.current = null
    meterTimerRef.current = null
    readinessTimeoutRef.current = null
    chunkCapRef.current = null
    tailFlushRef.current = null
  }, [])

  const closeAnalyser = useCallback(() => {
    try {
      sourceNodeRef.current?.disconnect()
    } catch {
      /* ignore */
    }
    try {
      analyserRef.current?.disconnect()
    } catch {
      /* ignore */
    }
    const ctx = audioCtxRef.current
    sourceNodeRef.current = null
    analyserRef.current = null
    audioCtxRef.current = null
    if (ctx && ctx.state !== 'closed') {
      void ctx.close().catch(() => {})
    }
  }, [])

  const stopTracks = useCallback(() => {
    closeAnalyser()
    streamRef.current?.getTracks().forEach((track) => track.stop())
    streamRef.current = null
    realStreamRef.current = false
    const release = captureReleaseRef.current
    captureReleaseRef.current = null
    release?.()
  }, [closeAnalyser])

  const stopNow = useCallback(() => {
    clearTimers()
    setLevel(0)
    const recorder = recorderRef.current
    if (recorder && recorder.state !== 'inactive') {
      recorder.stop()
    }
  }, [clearTimers])

  const stop = useCallback(() => {
    const recorder = recorderRef.current
    if (!recorder || recorder.state === 'inactive' || tailFlushRef.current) return
    clearTimers()
    setLevel(0)
    if (realStreamRef.current) {
      setState('stopping')
      tailFlushRef.current = setTimeout(() => {
        tailFlushRef.current = null
        stopNow()
      }, 180)
      return
    }
    stopNow()
  }, [clearTimers, stopNow])

  const cancel = useCallback(() => {
    epochRef.current++
    discardRef.current = true
    chunksRef.current = []
    startedAtRef.current = 0
    setElapsedMs(0)
    setLevel(0)
    stopNow()
    stopTracks()
    recorderRef.current = null
    if (mountedRef.current) setState('idle')
  }, [stopNow, stopTracks])

  const start = useCallback(async () => {
    if (state === 'requesting' || state === 'recording' || state === 'stopping') return
    const epoch = ++epochRef.current
    discardRef.current = false
    chunksRef.current = []
    startedAtRef.current = 0
    setError(null)
    setElapsedMs(0)
    setLevel(0)
    setState('requesting')
    captureReleaseRef.current ??= acquireIOSCaptureAudioSession()
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new DOMException('unsupported', 'NotSupportedError')
      let stream: MediaStream
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        })
      } catch (caught) {
        if (caught instanceof DOMException && caught.name === 'OverconstrainedError') {
          stream = await navigator.mediaDevices.getUserMedia({ audio: true })
        } else {
          throw caught
        }
      }
      if (!mountedRef.current || epoch !== epochRef.current) {
        stream.getTracks().forEach((track) => track.stop())
        return
      }
      const realStream = isRealMediaStream(stream)
      realStreamRef.current = realStream
      const mimeType = supportedMimeType()
      const useTimeslice = !mimeType.includes('mp4')
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream)
      streamRef.current = stream
      recorderRef.current = recorder

      let analyser: AnalyserNode | null = null
      let floatBuf: Float32Array<ArrayBuffer> | null = null
      let byteBuf: Uint8Array<ArrayBuffer> | null = null
      if (realStream && typeof window !== 'undefined') {
        const AudioCtx = window.AudioContext || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
        if (AudioCtx) {
          try {
            const ctx = new AudioCtx()
            audioCtxRef.current = ctx
            void ctx.resume().catch(() => {})
            const source = ctx.createMediaStreamSource(stream)
            const node = ctx.createAnalyser()
            node.fftSize = 256
            node.smoothingTimeConstant = 0.25
            source.connect(node)
            sourceNodeRef.current = source
            analyserRef.current = node
            analyser = node
            floatBuf = new Float32Array(node.fftSize)
            byteBuf = new Uint8Array(node.fftSize)
          } catch {
            closeAnalyser()
          }
        }
      }

      let hasFirstChunk = !useTimeslice
      let audioSignalReady = !analyser
      let recordingEntered = false

      const enterRecording = () => {
        if (recordingEntered || discardRef.current || !mountedRef.current || epoch !== epochRef.current) return
        recordingEntered = true
        if (readinessTimeoutRef.current) {
          clearTimeout(readinessTimeoutRef.current)
          readinessTimeoutRef.current = null
        }
        if (chunkCapRef.current) {
          clearTimeout(chunkCapRef.current)
          chunkCapRef.current = null
        }
        startedAtRef.current = performance.now()
        setElapsedMs(0)
        setState('recording')
        tickRef.current = setInterval(() => {
          if (!mountedRef.current || epoch !== epochRef.current) return
          setElapsedMs(Math.min(maxDurationMs, Math.round(performance.now() - startedAtRef.current)))
        }, 150)
        autoStopRef.current = setTimeout(() => stopNow(), maxDurationMs)
      }

      if (analyser) {
        meterTimerRef.current = setInterval(() => {
          if (!mountedRef.current || epoch !== epochRef.current || !analyser) return
          let peak = 0
          let sumSq = 0
          if (typeof analyser.getFloatTimeDomainData === 'function' && floatBuf) {
            analyser.getFloatTimeDomainData(floatBuf)
            for (let i = 0; i < floatBuf.length; i += 1) {
              const v = floatBuf[i]
              const abs = Math.abs(v)
              if (abs > peak) peak = abs
              sumSq += v * v
            }
          } else if (byteBuf) {
            analyser.getByteTimeDomainData(byteBuf)
            for (let i = 0; i < byteBuf.length; i += 1) {
              const v = (byteBuf[i] - 128) / 128
              const abs = Math.abs(v)
              if (abs > peak) peak = abs
              sumSq += v * v
            }
          }
          const len = floatBuf?.length ?? byteBuf?.length ?? 1
          const rms = Math.sqrt(sumSq / len)
          if (!audioSignalReady && peak > 0.0004) {
            audioSignalReady = true
            if (hasFirstChunk) {
              enterRecording()
            } else if (!chunkCapRef.current) {
              chunkCapRef.current = setTimeout(enterRecording, 400)
            }
          }
          if (recordingEntered) {
            setLevel(Math.min(1, rms * 6))
          }
        }, 50)
      } else if (useTimeslice && !hasFirstChunk) {
        chunkCapRef.current = setTimeout(enterRecording, 400)
      }

      readinessTimeoutRef.current = setTimeout(enterRecording, useTimeslice ? 3000 : 2500)

      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          chunksRef.current.push(event.data)
          if (!hasFirstChunk) {
            hasFirstChunk = true
            if (audioSignalReady) enterRecording()
          }
        }
      }
      recorder.onerror = () => {
        if (!mountedRef.current || epoch !== epochRef.current) return
        clearTimers()
        stopTracks()
        setLevel(0)
        setError('录音失败，请重试')
        setState('error')
      }
      recorder.onstop = () => {
        clearTimers()
        stopTracks()
        const durationMs = startedAtRef.current > 0
          ? Math.max(0, Math.round(performance.now() - startedAtRef.current))
          : 0
        const chunks = chunksRef.current
        chunksRef.current = []
        recorderRef.current = null
        if (!mountedRef.current || epoch !== epochRef.current) return
        setLevel(0)
        setElapsedMs(0)
        if (discardRef.current) {
          setState('idle')
          return
        }
        const blob = new Blob(chunks, { type: recorder.mimeType || mimeType || 'audio/webm' })
        if (chunks.length === 0 || blob.size === 0) {
          setError('没有录到声音，请检查麦克风或稍等就绪后重试')
          setState('error')
          return
        }
        setState('idle')
        onCompleteRef.current({
          blob,
          mimeType: blob.type,
          durationMs,
          clientAttemptId: createClientAttemptId(),
        })
      }

      if (useTimeslice) recorder.start(250)
      else recorder.start()
      if (!useTimeslice && audioSignalReady) {
        enterRecording()
      }
    } catch (caught) {
      if (!mountedRef.current || epoch !== epochRef.current) return
      clearTimers()
      stopTracks()
      setLevel(0)
      setError(recorderError(caught))
      setState('error')
    }
  }, [clearTimers, closeAnalyser, maxDurationMs, state, stopNow, stopTracks])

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
    level,
    start,
    stop,
    cancel,
    clearError: () => setError(null),
  }
}

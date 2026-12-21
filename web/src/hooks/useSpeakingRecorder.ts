import { useCallback, useEffect, useRef, useState } from 'react'
import { acquireIOSCaptureAudioSession } from '../lib/audio'
import { isIOSAudioEnv } from '../lib/nativeAudio'

export interface SpeakingRecording {
  blob: Blob
  mimeType: string
  durationMs: number
  clientAttemptId: string
}

export type RecorderState = 'idle' | 'requesting' | 'recording' | 'stopping' | 'error'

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

function isStreamLive(stream: MediaStream | null): stream is MediaStream {
  if (!stream || typeof stream.getTracks !== 'function') return false
  const tracks = stream.getTracks()
  return tracks.length > 0 && tracks.every((t) => t.readyState === undefined || t.readyState === 'live')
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
  instant = false,
  keepWarm = false,
  warmIdleMs = 90_000,
}: {
  onComplete: (recording: SpeakingRecording) => void
  maxDurationMs?: number
  instant?: boolean
  keepWarm?: boolean
  warmIdleMs?: number
}) {
  const [state, setState] = useState<RecorderState>('idle')
  const [error, setError] = useState<string | null>(null)
  const [elapsedMs, setElapsedMs] = useState(0)
  const [level, setLevel] = useState(0)
  const [slowPermissionHint, setSlowPermissionHint] = useState(false)
  const stateRef = useRef<RecorderState>('idle')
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
  const permissionHintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const warmIdleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const audioCtxRef = useRef<AudioContext | null>(null)
  const sourceNodeRef = useRef<MediaStreamAudioSourceNode | null>(null)
  const analyserRef = useRef<AnalyserNode | null>(null)
  const realStreamRef = useRef(false)
  const discardRef = useRef(false)
  const mountedRef = useRef(true)
  const epochRef = useRef(0)
  const onCompleteRef = useRef(onComplete)
  const captureReleaseRef = useRef<(() => void) | null>(null)
  const releaseStreamRef = useRef<(force?: boolean) => void>(() => {})

  const updateState = useCallback((next: RecorderState) => {
    stateRef.current = next
    setState(next)
  }, [])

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
    if (permissionHintTimerRef.current) clearTimeout(permissionHintTimerRef.current)
    autoStopRef.current = null
    tickRef.current = null
    meterTimerRef.current = null
    readinessTimeoutRef.current = null
    chunkCapRef.current = null
    tailFlushRef.current = null
    permissionHintTimerRef.current = null
  }, [])

  const clearWarmTimer = useCallback(() => {
    if (warmIdleTimerRef.current) {
      clearTimeout(warmIdleTimerRef.current)
      warmIdleTimerRef.current = null
    }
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

  const releaseStream = useCallback((force = false) => {
    clearWarmTimer()
    const stream = streamRef.current
    if (!force && keepWarm && !isIOSAudioEnv() && mountedRef.current && isStreamLive(stream)) {
      stream.getTracks().forEach((track) => {
        if ('enabled' in track) track.enabled = false
      })
      const ctx = audioCtxRef.current
      if (ctx && ctx.state === 'running' && typeof ctx.suspend === 'function') {
        void ctx.suspend().catch(() => {})
      }
      warmIdleTimerRef.current = setTimeout(() => {
        warmIdleTimerRef.current = null
        releaseStreamRef.current(true)
      }, warmIdleMs)
      return
    }
    closeAnalyser()
    stream?.getTracks().forEach((track) => track.stop())
    streamRef.current = null
    realStreamRef.current = false
    const release = captureReleaseRef.current
    captureReleaseRef.current = null
    release?.()
  }, [clearWarmTimer, closeAnalyser, keepWarm, warmIdleMs])

  useEffect(() => {
    releaseStreamRef.current = releaseStream
  }, [releaseStream])

  const releaseWarm = useCallback(() => {
    if (stateRef.current === 'idle' || stateRef.current === 'error') {
      releaseStream(true)
    }
  }, [releaseStream])

  const stopNow = useCallback(() => {
    clearTimers()
    setLevel(0)
    setSlowPermissionHint(false)
    const recorder = recorderRef.current
    if (recorder && recorder.state !== 'inactive') {
      recorder.stop()
    }
  }, [clearTimers])

  const stop = useCallback(() => {
    if (stateRef.current === 'requesting') {
      epochRef.current++
      discardRef.current = true
      clearTimers()
      setSlowPermissionHint(false)
      setLevel(0)
      setElapsedMs(0)
      if (!keepWarm || isIOSAudioEnv()) releaseStream(true)
      else releaseStream(false)
      setError('录音时间太短，请说完再点击结束')
      if (mountedRef.current) updateState('idle')
      return
    }
    const recorder = recorderRef.current
    if (!recorder || recorder.state === 'inactive' || tailFlushRef.current) return
    clearTimers()
    setLevel(0)
    setSlowPermissionHint(false)
    if (realStreamRef.current) {
      updateState('stopping')
      tailFlushRef.current = setTimeout(() => {
        tailFlushRef.current = null
        stopNow()
      }, 180)
      return
    }
    stopNow()
  }, [clearTimers, keepWarm, releaseStream, stopNow, updateState])

  const cancel = useCallback(() => {
    epochRef.current++
    discardRef.current = true
    chunksRef.current = []
    startedAtRef.current = 0
    setElapsedMs(0)
    setLevel(0)
    setSlowPermissionHint(false)
    stopNow()
    releaseStream(false)
    recorderRef.current = null
    if (mountedRef.current) updateState('idle')
  }, [releaseStream, stopNow, updateState])

  const attachAndStartRecorder = useCallback((stream: MediaStream, epoch: number) => {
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
      const existingCtx = audioCtxRef.current
      const existingAnalyser = analyserRef.current
      if (existingCtx && existingCtx.state !== 'closed' && existingAnalyser) {
        void existingCtx.resume().catch(() => {})
        analyser = existingAnalyser
        floatBuf = new Float32Array(existingAnalyser.fftSize)
        byteBuf = new Uint8Array(existingAnalyser.fftSize)
      } else {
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
    }

    let hasFirstChunk = instant || !useTimeslice
    let audioSignalReady = instant || !analyser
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
      updateState('recording')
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
        if (!instant && !audioSignalReady && peak > 0.0004) {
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
    } else if (!instant && useTimeslice && !hasFirstChunk) {
      chunkCapRef.current = setTimeout(enterRecording, 400)
    }

    if (!instant) {
      readinessTimeoutRef.current = setTimeout(enterRecording, useTimeslice ? 3000 : 2500)
    }

    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) {
        chunksRef.current.push(event.data)
        if (!instant && !hasFirstChunk) {
          hasFirstChunk = true
          if (audioSignalReady) enterRecording()
        }
      }
    }
    recorder.onerror = () => {
      if (!mountedRef.current || epoch !== epochRef.current) return
      clearTimers()
      releaseStream(true)
      setLevel(0)
      setSlowPermissionHint(false)
      setError('录音失败，请重试')
      updateState('error')
    }
    recorder.onstop = () => {
      clearTimers()
      releaseStream(false)
      const durationMs = startedAtRef.current > 0
        ? Math.max(0, Math.round(performance.now() - startedAtRef.current))
        : 0
      const chunks = chunksRef.current
      chunksRef.current = []
      recorderRef.current = null
      if (!mountedRef.current || epoch !== epochRef.current) return
      setLevel(0)
      setElapsedMs(0)
      setSlowPermissionHint(false)
      if (discardRef.current) {
        updateState('idle')
        return
      }
      const blob = new Blob(chunks, { type: recorder.mimeType || mimeType || 'audio/webm' })
      if (chunks.length === 0 || blob.size === 0) {
        setError('没有录到声音，请检查麦克风或稍等就绪后重试')
        updateState('error')
        return
      }
      updateState('idle')
      onCompleteRef.current({
        blob,
        mimeType: blob.type,
        durationMs,
        clientAttemptId: createClientAttemptId(),
      })
    }

    if (useTimeslice) recorder.start(250)
    else recorder.start()
    if (instant || (!useTimeslice && audioSignalReady)) {
      enterRecording()
    }
  }, [clearTimers, closeAnalyser, instant, maxDurationMs, releaseStream, stopNow, updateState])

  const start = useCallback(async () => {
    if (stateRef.current === 'requesting' || stateRef.current === 'recording' || stateRef.current === 'stopping') return
    clearWarmTimer()
    const epoch = ++epochRef.current
    discardRef.current = false
    chunksRef.current = []
    startedAtRef.current = 0
    setError(null)
    setElapsedMs(0)
    setLevel(0)
    setSlowPermissionHint(false)

    // Warm reuse path: synchronous start without reopening hardware or getUserMedia.
    if (keepWarm && !isIOSAudioEnv() && isStreamLive(streamRef.current)) {
      const warmStream = streamRef.current
      warmStream.getTracks().forEach((track) => {
        if ('enabled' in track) track.enabled = true
      })
      try {
        attachAndStartRecorder(warmStream, epoch)
        return
      } catch {
        releaseStream(true)
      }
    }

    updateState('requesting')
    if (instant) {
      permissionHintTimerRef.current = setTimeout(() => {
        permissionHintTimerRef.current = null
        if (mountedRef.current && epoch === epochRef.current && stateRef.current === 'requesting') {
          setSlowPermissionHint(true)
        }
      }, 450)
    }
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
      if (permissionHintTimerRef.current) {
        clearTimeout(permissionHintTimerRef.current)
        permissionHintTimerRef.current = null
      }
      setSlowPermissionHint(false)
      if (!mountedRef.current || epoch !== epochRef.current) {
        stream.getTracks().forEach((track) => track.stop())
        return
      }
      attachAndStartRecorder(stream, epoch)
    } catch (caught) {
      if (!mountedRef.current || epoch !== epochRef.current) return
      clearTimers()
      releaseStream(true)
      setLevel(0)
      setSlowPermissionHint(false)
      setError(recorderError(caught))
      updateState('error')
    }
  }, [attachAndStartRecorder, clearTimers, clearWarmTimer, instant, keepWarm, releaseStream, updateState])

  const dispose = useCallback(() => {
    clearTimers()
    const recorder = recorderRef.current
    if (recorder && recorder.state !== 'inactive') recorder.stop()
    releaseStream(true)
  }, [clearTimers, releaseStream])

  const invalidatePending = useCallback(() => {
    epochRef.current++
    discardRef.current = true
  }, [])

  useEffect(() => {
    if (typeof document === 'undefined') return
    const onVisibility = () => {
      if (
        document.visibilityState === 'hidden'
        && (stateRef.current === 'idle' || stateRef.current === 'error')
        && streamRef.current
      ) {
        releaseStream(true)
      }
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [releaseStream])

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
    slowPermissionHint,
    start,
    stop,
    cancel,
    releaseWarm,
    clearError: () => setError(null),
  }
}

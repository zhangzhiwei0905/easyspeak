import { API_BASE } from './api'
import { acquireIOSCaptureAudioSession, refreshIOSCaptureAudioSession } from './audio'
import { ConversationAudioCoordinator, isWrapControlText } from './conversationAudio'
import { isIOSAudioEnv, subscribeIOSAudioSessionRefresh } from './nativeAudio'
import type { AudioDiagnosticsPayload, SessionBootstrap } from '../types/api'
import {
  reportBrowserException,
  type BrowserExceptionCode,
  type BrowserExceptionDetails,
} from './userExceptionReporter'

export type LiveTranslationEvent = {
  item_id: string
  status: 'streaming' | 'ready' | 'failed' | 'too_long'
  text?: string
  error?: string
}

export type VoiceCallbacks = {
  onConnect: () => void
  onDisconnect: (details: { reason: string }) => void
  onError: (message: string, context: unknown) => void
  onMessage: (event: { message: string; source: string; event_id: string | number; final?: boolean }) => void
  onState: (state: { status?: 'connecting' | 'connected' | 'disconnected' | 'error'; isSpeaking?: boolean; isMuted?: boolean }) => void
  onInterrupted?: () => void
  onTranscriptSnapshot?: (lines: { id: string; role: 'user' | 'agent'; text: string }[]) => void
  onReadyMeta?: (meta: { liveTranslation: boolean }) => void
  onTranslation?: (event: LiveTranslationEvent) => void
}

type Playback = { source: AudioBufferSourceNode; start: number; samples: number; responseId: string }

const OUTPUT_SAMPLE_RATE = 24000
const MAX_OUTPUT_FRAME_BYTES = 96000
const MAX_SCHEDULED_OUTPUT_SECONDS = 30
const MAX_PLAYBACK_SOURCES = 1024
const GEMINI_MAX_SOCKET_BUFFERED_BYTES = 192000

function needsContextResume(context: AudioContext): boolean {
  const state = (context as AudioContext & { state?: string }).state
  return state === 'suspended' || state === 'interrupted'
}

async function resumeBounded(context: AudioContext, timeoutMs = 600): Promise<void> {
  if (!needsContextResume(context) && (context as AudioContext & { state?: string }).state === 'running') return
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      context.resume?.(),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs)
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

function playSilentUnlockTick(context: AudioContext): void {
  try {
    const buffer = context.createBuffer(1, 1, 22050)
    const source = context.createBufferSource()
    source.buffer = buffer
    source.connect(context.destination)
    source.start(0)
  } catch {
    /* ignore */
  }
}

export type RelayStartOptions = {
  audioContext?: AudioContext | null
  mediaStream?: Promise<MediaStream> | MediaStream | null
  workletReady?: Promise<void> | null
  onConnectStage?: (stage: 'mic' | 'channel' | 'ready') => void
}

/** Browser-only transport; export the boundary so tests never need a paid provider. */
export class QwenConversation {
  private provider: 'qwen' | 'gemini' | 'gemini_duplex' = 'qwen'
  private generation = 0
  private context: AudioContext | null = null
  private stream: MediaStream | null = null
  private capture: AudioWorkletNode | null = null
  private input: MediaStreamAudioSourceNode | null = null
  private socket: WebSocket | null = null
  private heartbeat: ReturnType<typeof setInterval> | null = null
  private ready = false
  private active = false
  private epoch = 0
  private nextTime = 0
  private playback = new Set<Playback>()
  private played = new Map<string, number>()
  private pendingPlayback = new Map<string, number>()
  private playbackTimer: ReturnType<typeof setTimeout> | null = null
  private muted = false
  private supportsLiveTranslation = false
  private releaseCaptureSession: (() => void) | null = null
  private contextCleanup: (() => void) | null = null
  private coordinator: ConversationAudioCoordinator | null = null
  private savedDiagnostics: AudioDiagnosticsPayload | null = null
  private iosClockChecked = false
  private iosClockTimer: ReturnType<typeof setTimeout> | null = null

  private callbacks: () => VoiceCallbacks

  constructor(callbacks: () => VoiceCallbacks) { this.callbacks = callbacks }

  async start(
    bootstrap: Extract<SessionBootstrap, { provider: 'qwen' | 'gemini' | 'gemini_duplex' }>,
    prewarmed?: AudioContext | null | RelayStartOptions,
  ) {
    const isOptionsObject = Boolean(prewarmed && typeof prewarmed === 'object' && !('createBuffer' in prewarmed))
    const opts: RelayStartOptions = isOptionsObject
      ? (prewarmed as RelayStartOptions)
      : { audioContext: (prewarmed as AudioContext | null | undefined) ?? null }
    const prewarmedContext = opts.audioContext ?? null
    const isGeminiFamily = bootstrap.provider === 'gemini' || bootstrap.provider === 'gemini_duplex'
    this.end(false)
    this.releaseCaptureSession = acquireIOSCaptureAudioSession()
    this.provider = bootstrap.provider
    this.savedDiagnostics = null
    this.coordinator = new ConversationAudioCoordinator(bootstrap.provider)
    const generation = ++this.generation
    this.active = true
    this.callbacks().onState({ status: 'connecting', isSpeaking: false })
    opts.onConnectStage?.('mic')
    let stage: 'context' | 'microphone' | 'worklet' | 'websocket' = 'context'
    try {
      // Reuse a user-gesture pre-warmed AudioContext when available so iOS playback starts unlocked.
      const reusable = Boolean(prewarmedContext && (prewarmedContext as AudioContext & { state?: string }).state !== 'closed')
      if (prewarmedContext && !reusable) {
        void prewarmedContext.close?.().catch(() => {})
      }
      const context = reusable ? prewarmedContext! : new AudioContext()
      this.context = context
      const keepContextResumed = () => {
        if (generation !== this.generation || this.context !== context) return
        if (needsContextResume(context)) {
          void context.resume?.().catch(() => {})
        }
      }
      const onStateChange = () => keepContextResumed()
      const onIOSSessionRefresh = () => {
        if (generation !== this.generation || this.context !== context) return
        refreshIOSCaptureAudioSession()
        keepContextResumed()
        playSilentUnlockTick(context)
      }
      const unsubIOSRefresh = isIOSAudioEnv() ? subscribeIOSAudioSessionRefresh(onIOSSessionRefresh) : null
      context.addEventListener?.('statechange', onStateChange)
      if (typeof window !== 'undefined') {
        window.addEventListener('pointerdown', keepContextResumed, true)
        window.addEventListener('touchstart', keepContextResumed, true)
      }
      this.contextCleanup = () => {
        unsubIOSRefresh?.()
        context.removeEventListener?.('statechange', onStateChange)
        if (typeof window !== 'undefined') {
          window.removeEventListener('pointerdown', keepContextResumed, true)
          window.removeEventListener('touchstart', keepContextResumed, true)
        }
      }
      if (isIOSAudioEnv()) playSilentUnlockTick(context)
      await resumeBounded(context, 600)
      if (generation !== this.generation) return
      stage = 'microphone'
      let stream: MediaStream
      if (opts.mediaStream) {
        try {
          stream = await Promise.resolve(opts.mediaStream)
        } catch {
          try {
            stream = await navigator.mediaDevices.getUserMedia({ audio: {
              channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true,
            } })
          } catch (err) {
            if (err instanceof Error && err.name === 'OverconstrainedError') {
              stream = await navigator.mediaDevices.getUserMedia({ audio: true })
            } else {
              throw err
            }
          }
        }
      } else {
        try {
          stream = await navigator.mediaDevices.getUserMedia({ audio: {
            channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true,
          } })
        } catch (err) {
          if (err instanceof Error && err.name === 'OverconstrainedError') {
            stream = await navigator.mediaDevices.getUserMedia({ audio: true })
          } else {
            throw err
          }
        }
      }
      if (generation !== this.generation) { stream.getTracks().forEach((track) => track.stop()); return }
      this.stream = stream
      if (isIOSAudioEnv()) {
        refreshIOSCaptureAudioSession()
      }
      if (isIOSAudioEnv() || needsContextResume(context) || (context as AudioContext & { state?: string }).state !== 'running') {
        await resumeBounded(context, 600).catch(() => {})
        if (isIOSAudioEnv()) playSilentUnlockTick(context)
      }
      stage = 'worklet'
      if (opts.workletReady) {
        await opts.workletReady
      } else {
        await context.audioWorklet.addModule('/conversation-pcm.js')
      }
      if (generation !== this.generation) return
      const capture = new AudioWorkletNode(context, 'conversation-pcm')
      this.capture = capture
      this.input = context.createMediaStreamSource(stream)
      this.input.connect(capture)
      capture.connect(context.destination) // processor output is silence; capture remains alive during playback
      capture.port.postMessage({ muted: this.muted })
      const base = new URL(API_BASE, window.location.href)
      const url = new URL(bootstrap.connection.path, base.origin)
      url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
      stage = 'websocket'
      opts.onConnectStage?.('channel')
      const socket = new WebSocket(url)
      this.socket = socket
      socket.onopen = () => {
        if (generation !== this.generation) { socket.close(); return }
        socket.send(JSON.stringify({ type: 'authenticate', ticket: bootstrap.connection.ticket }))
        this.heartbeat = setInterval(() => {
          if (generation === this.generation && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'ping' }))
        }, 10000)
      }
      capture.port.onmessage = ({ data }: MessageEvent<ArrayBuffer>) => {
        if (!this.ready || generation !== this.generation || socket.readyState !== WebSocket.OPEN) return
        const maxBuffered = isGeminiFamily ? GEMINI_MAX_SOCKET_BUFFERED_BYTES : 64000
        if (socket.bufferedAmount > maxBuffered) {
          const code = isGeminiFamily ? 'browser.gemini.input_overload' : 'browser.qwen.input_overload'
          this.fail(new Error('Audio input overload'), code, { stage: 'capture', provider: this.provider })
          return
        }
        socket.send(this.filterCaptureFrame(data))
      }
      socket.onmessage = ({ data }) => {
        if (generation !== this.generation) return
        try {
          if (typeof data !== 'string' || data.length > 160000) throw new Error('Invalid relay event')
          const event = JSON.parse(data)
          if (event.type === 'ready') {
            this.ready = true
            this.supportsLiveTranslation = event.live_translation === true
            opts.onConnectStage?.('ready')
            this.callbacks().onReadyMeta?.({ liveTranslation: this.supportsLiveTranslation })
            this.callbacks().onState({ status: 'connected' })
            this.callbacks().onConnect()
          } else if (event.type === 'transcript') {
            if (typeof event.item_id !== 'string' || typeof event.text !== 'string') throw new Error('Invalid transcript')
            if (isWrapControlText(event.text)) return
            const isFinal = Boolean(event.final)
            if (isFinal) {
              if (event.role === 'agent') this.coordinator?.observeAgentText(event.text)
              else this.coordinator?.observeUserText(event.text)
            }
            this.callbacks().onMessage({ message: event.text, source: event.role, event_id: event.item_id, final: isFinal })
          } else if (event.type === 'translation') {
            if (
              typeof event.item_id === 'string'
              && (event.status === 'streaming' || event.status === 'ready' || event.status === 'failed' || event.status === 'too_long')
            ) {
              this.callbacks().onTranslation?.({
                item_id: event.item_id,
                status: event.status,
                text: typeof event.text === 'string' ? event.text : undefined,
                error: typeof event.error === 'string' ? event.error : undefined,
              })
            }
          } else if (event.type === 'interrupted') {
            if (!Number.isInteger(event.epoch) || event.epoch < this.epoch) return
            this.epoch = event.epoch
            this.coordinator?.noteResponseCancelledDuringAi()
            this.clearPlayback(false)
            this.callbacks().onInterrupted?.()
          } else if (event.type === 'audio') {
            if (!this.ready || !Number.isInteger(event.epoch) || event.epoch < this.epoch) return
            if (event.epoch > this.epoch) { this.epoch = event.epoch; this.clearPlayback() }
            this.playAudio(event.audio, event.response_id, event.sample_rate)
          } else if (event.type === 'ended') {
            this.end()
          } else if (event.type === 'error') {
            // The server has already recorded this relay failure with its stable code.
            this.fail(new Error('Realtime relay failed'), undefined)
          }
        } catch (error) {
          const code: BrowserExceptionCode = error instanceof Error && error.message === 'Audio output overload'
            ? (isGeminiFamily ? 'browser.gemini.output_overload' : 'browser.qwen.output_overload')
            : (isGeminiFamily ? 'browser.gemini.invalid_message' : 'browser.qwen.invalid_message')
          this.fail(error, code, { stage: 'message', provider: this.provider })
        }
      }
      socket.onerror = () => {
        if (generation !== this.generation) return
        this.fail(new Error('WebSocket failed'),
          this.ready ? 'browser.websocket.runtime_error' : 'browser.websocket.connect_failed',
          { stage: this.ready ? 'active' : 'connect', websocket_state: socket.readyState })
      }
      socket.onclose = () => {
        if (generation !== this.generation) return
        this.fail(new Error('WebSocket closed'),
          this.ready ? 'browser.websocket.runtime_error' : 'browser.websocket.connect_failed',
          { stage: this.ready ? 'active' : 'connect', websocket_state: socket.readyState })
      }
    } catch (error) {
      if (generation !== this.generation) return
      if (stage === 'microphone') {
        const name = error instanceof Error ? error.name : ''
        const code: BrowserExceptionCode =
          name === 'NotAllowedError' || name === 'SecurityError'
            ? 'browser.microphone.permission_denied'
            : name === 'NotFoundError' || name === 'OverconstrainedError'
              ? 'browser.microphone.not_found'
              : 'browser.microphone.unavailable'
        this.fail(error, code, { stage, error_name: name || undefined })
      } else if (stage === 'worklet') {
        this.fail(error, 'browser.audio.worklet_failed', { stage })
      } else if (stage === 'websocket') {
        this.fail(error, 'browser.websocket.connect_failed', { stage })
      } else {
        this.fail(error, 'browser.audio.context_failed', { stage })
      }
    }
  }

  setMuted(muted: boolean) {
    this.muted = muted
    this.coordinator?.onUserMuteChanged(muted)
    this.capture?.port.postMessage({ muted })
  }

  setTranslationEnabled(enabled: boolean): void {
    if (
      !this.active
      || !this.ready
      || !this.supportsLiveTranslation
      || !this.socket
      || this.socket.readyState !== WebSocket.OPEN
    ) {
      return
    }
    this.socket.send(JSON.stringify({ type: 'translation_pref', enabled: Boolean(enabled) }))
  }

  interrupt(): boolean {
    if (!this.active || !this.socket || this.socket.readyState !== WebSocket.OPEN) {
      this.coordinator?.noteInterruptFallback('socket_not_open')
      return false
    }
    this.clearPlayback(true)
    this.coordinator?.onUserTapInterrupt()
    this.socket.send(JSON.stringify({ type: 'interrupt' }))
    return true
  }

  consumeAudioDiagnostics(durationSeconds: number): AudioDiagnosticsPayload | null {
    if (this.coordinator) {
      this.savedDiagnostics = this.coordinator.buildDiagnostics(durationSeconds)
    }
    const result = this.savedDiagnostics
    this.savedDiagnostics = null
    return result
  }

  private filterCaptureFrame(data: ArrayBuffer): ArrayBuffer {
    if (this.muted) return new ArrayBuffer(data.byteLength)
    if (this.coordinator?.isEchoGated()) {
      this.coordinator.recordBlockedFrameBytes(data.byteLength, 16000)
      return new ArrayBuffer(data.byteLength)
    }
    return data
  }

  private playAudio(encoded: string, responseId: string, rate: number) {
    const context = this.context
    if (!context || rate !== OUTPUT_SAMPLE_RATE || typeof responseId !== 'string' || typeof encoded !== 'string') throw new Error('Invalid audio')
    const startingUtterance = this.playback.size === 0
    if (startingUtterance) {
      this.coordinator?.onAiSpeechStarted()
    } else if (context.currentTime > this.nextTime + 0.04) {
      this.coordinator?.notePlaybackGap()
    }
    if (needsContextResume(context)) {
      void context.resume?.().catch(() => {})
    }
    const bytes = atob(encoded)
    if (bytes.length % 2 || bytes.length > MAX_OUTPUT_FRAME_BYTES) throw new Error('Audio output overload')
    const samples = bytes.length / 2
    if (!samples) return
    const start = Math.max(context.currentTime, this.nextTime)
    // Browser burst headroom is separate from the relay's two-second transport queue.
    // Check both budgets before allocating decoded Float32 PCM or a source node.
    if (start + samples / OUTPUT_SAMPLE_RATE - context.currentTime > MAX_SCHEDULED_OUTPUT_SECONDS
      || this.playback.size >= MAX_PLAYBACK_SOURCES) throw new Error('Audio output overload')
    const buffer = context.createBuffer(1, samples, OUTPUT_SAMPLE_RATE)
    const target = buffer.getChannelData(0)
    for (let i = 0; i < samples; i++) {
      const value = bytes.charCodeAt(i * 2) | (bytes.charCodeAt(i * 2 + 1) << 8)
      target[i] = (value > 32767 ? value - 65536 : value) / 32768
    }
    const source = context.createBufferSource()
    source.buffer = buffer // AudioContext performs output-rate resampling; acknowledgments remain at 24k.
    source.connect(context.destination)
    const playback = { source, start, samples, responseId }
    this.playback.add(playback)
    source.onended = () => {
      if (!this.playback.delete(playback)) return
      this.acknowledge(playback, samples)
      source.disconnect()
      if (!this.playback.size) {
        this.coordinator?.onAiSpeechEnded()
        this.callbacks().onState({ isSpeaking: false })
      }
    }
    source.start(start)
    this.nextTime = start + buffer.duration
    this.callbacks().onState({ isSpeaking: true })
    if (!this.iosClockChecked && isIOSAudioEnv() && typeof (context as AudioContext & { suspend?: unknown }).suspend === 'function') {
      this.iosClockChecked = true
      const baseline = context.currentTime
      const activeGen = this.generation
      this.iosClockTimer = setTimeout(() => {
        this.iosClockTimer = null
        if (activeGen !== this.generation || this.context !== context || !this.playback.size) return
        if (Math.abs(context.currentTime - baseline) >= 1e-4) return
        refreshIOSCaptureAudioSession()
        void context.suspend().then(() => context.resume()).then(() => {
          if (activeGen === this.generation && this.context === context) {
            playSilentUnlockTick(context)
          }
        }).catch(() => {})
      }, 320)
    }
  }

  private acknowledge(playback: Playback, samples: number) {
    const played = (this.played.get(playback.responseId) || 0) + samples
    this.played.set(playback.responseId, played)
    this.pendingPlayback.set(playback.responseId, played)
    this.schedulePlaybackAck()
  }

  private schedulePlaybackAck() {
    if (this.playbackTimer || !this.pendingPlayback.size) return
    const generation = this.generation
    // At most ten advisory controls/second, leaving the relay's 20/s budget
    // available for genuine ping/stop controls even during interruption bursts.
    this.playbackTimer = setTimeout(() => {
      if (generation !== this.generation) return
      this.playbackTimer = null
      const next = this.pendingPlayback.entries().next().value
      if (next && this.socket?.readyState === WebSocket.OPEN) {
        const [responseId, samples] = next
        this.pendingPlayback.delete(responseId)
        this.socket.send(JSON.stringify({ type: 'playback', response_id: responseId, played_samples: samples }))
        this.schedulePlaybackAck()
      }
    }, 100)
  }

  private clearPlayback(preserveGate = false) {
    for (const playback of this.playback) {
      const samples = Math.max(0, Math.min(playback.samples,
        Math.floor(((this.context?.currentTime || 0) - playback.start) * OUTPUT_SAMPLE_RATE)))
      this.acknowledge(playback, samples)
      playback.source.onended = null
      playback.source.stop()
      playback.source.disconnect()
    }
    this.playback.clear()
    this.nextTime = 0
    if (!preserveGate) {
      this.coordinator?.onAiSpeechEnded()
    }
    this.callbacks().onState({ isSpeaking: false })
  }

  private fail(
    error: unknown,
    code?: BrowserExceptionCode,
    details?: BrowserExceptionDetails,
  ) {
    if (code) reportBrowserException(code, {
      ...details,
      error_name: details?.error_name || (error instanceof Error ? error.name : undefined),
    })
    this.end(false)
    this.callbacks().onState({ status: 'error', isSpeaking: false })
    this.callbacks().onError(error instanceof Error ? error.message : 'Realtime connection failed', error)
  }

  end(notify = true) {
    const active = this.active
    this.active = false
    this.generation++
    this.ready = false
    this.supportsLiveTranslation = false
    this.clearPlayback(true)
    if (this.coordinator) {
      this.savedDiagnostics = this.coordinator.buildDiagnostics(0)
      this.coordinator.dispose()
      this.coordinator = null
    }
    if (this.iosClockTimer) clearTimeout(this.iosClockTimer)
    this.iosClockTimer = null
    this.iosClockChecked = false
    // Advisory positions must never delay stop or escape into a subsequent session.
    if (this.playbackTimer) clearTimeout(this.playbackTimer)
    this.playbackTimer = null
    this.pendingPlayback.clear()
    if (this.heartbeat) clearInterval(this.heartbeat)
    this.heartbeat = null
    if (this.socket) {
      this.socket.onclose = this.socket.onerror = this.socket.onmessage = this.socket.onopen = null
      if (this.socket.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify({ type: 'stop' }))
      this.socket.close()
      this.socket = null
    }
    if (this.capture) { this.capture.port.onmessage = null; this.capture.disconnect(); this.capture = null }
    this.input?.disconnect()
    this.input = null
    this.stream?.getTracks().forEach((track) => track.stop())
    this.stream = null
    this.contextCleanup?.()
    this.contextCleanup = null
    void this.context?.close().catch(() => {})
    this.context = null
    this.played.clear()
    this.epoch = 0
    const releaseCapture = this.releaseCaptureSession
    this.releaseCaptureSession = null
    releaseCapture?.()
    if (notify && active) {
      this.callbacks().onState({ status: 'disconnected', isSpeaking: false })
      this.callbacks().onDisconnect({ reason: 'user' })
    }
  }
}

export { QwenConversation as RelayConversation }

import { AgentSession } from '@fishaudio/agent-client'
import type { SessionBootstrap } from '../types/api'
import type { VoiceCallbacks } from './qwenConversation'
import { acquireIOSCaptureAudioSession } from './audio'
import { exceptionFrames, reportBrowserException } from './userExceptionReporter'

/** Official Fish WebRTC boundary. No participant credential is persisted or logged. */
export class FishAudioConversation {
  private session: AgentSession | null = null
  private generation = 0
  private active = false
  private connected = false
  private reconnecting = false
  private muted = false
  private releaseCaptureSession: (() => void) | null = null
  private callbacks: () => VoiceCallbacks

  constructor(callbacks: () => VoiceCallbacks) { this.callbacks = callbacks }

  async start(bootstrap: Extract<SessionBootstrap, { provider: 'fish_audio' }>) {
    this.end(false)
    this.releaseCaptureSession = acquireIOSCaptureAudioSession()
    const generation = ++this.generation
    this.active = true
    this.connected = false
    this.reconnecting = false
    this.muted = false
    this.callbacks().onState({ status: 'connecting', isSpeaking: false, isMuted: false })
    const current = () => this.active && generation === this.generation
    const connect = () => {
      if (!current()) return
      if (this.reconnecting && this.session) {
        this.callbacks().onTranscriptSnapshot?.(this.session.getTranscript().map((line) => ({
          id: line.segmentId,
          role: line.role,
          text: line.text,
        })))
      }
      this.reconnecting = false
      this.callbacks().onState({ status: 'connected', isMuted: this.muted })
      if (!this.connected) {
        this.connected = true
        this.callbacks().onConnect()
      }
    }
    try {
      const session = await AgentSession.start({
        sessionToken: bootstrap.connection.session_token,
        toolEvents: false,
        callbacks: {
          onConnect: connect,
          onStatusChange: (status) => {
            if (!current()) return
            if (status === 'reconnecting') {
              this.reconnecting = true
              this.callbacks().onState({ status: 'connecting', isSpeaking: false })
            } else if (status === 'connected') {
              connect()
            }
          },
          onModeChange: (mode) => {
            if (current()) this.callbacks().onState({ isSpeaking: mode === 'speaking' })
          },
          onUserTranscript: ({ segmentId, text }) => {
            if (current()) this.callbacks().onMessage({ message: text, source: 'user', event_id: segmentId })
          },
          onAgentResponseDelta: ({ segmentId, text }) => {
            if (current()) this.callbacks().onMessage({ message: text, source: 'agent', event_id: segmentId })
          },
          onAgentResponse: ({ segmentId, text }) => {
            if (current()) this.callbacks().onMessage({ message: text, source: 'agent', event_id: segmentId })
          },
          onDisconnect: ({ reason }) => {
            if (!current()) return
            this.active = false
            this.generation++
            this.session = null
            this.callbacks().onState({ status: 'disconnected', isSpeaking: false, isMuted: false })
            this.callbacks().onDisconnect({ reason: reason === 'user_hangup' ? 'user' : reason === 'connection_lost' ? 'error' : reason })
          },
          onError: (error) => {
            if (current()) this.fail(error)
          },
        },
      })
      if (!current()) {
        await session.end()
        return
      }
      this.session = session
      connect()
      try {
        await session.startAudio()
      } catch (error) {
        if (current()) this.fail(error, 'browser.audio.playback_blocked')
      }
    } catch (error) {
      if (current()) this.fail(error)
    }
  }

  setMuted(muted: boolean) {
    this.muted = muted
    this.callbacks().onState({ isMuted: muted })
    const generation = this.generation
    void this.session?.setMicMuted(muted).catch((error: unknown) => {
      if (this.active && generation === this.generation) this.fail(error)
    })
  }

  private fail(error: unknown, code: 'browser.fish_audio.sdk_error' | 'browser.audio.playback_blocked' = 'browser.fish_audio.sdk_error') {
    const fishError = error && typeof error === 'object' && 'code' in error
      ? error as { code?: string }
      : null
    reportBrowserException(code, {
      stage: fishError?.code || 'start',
      provider: 'fish_audio',
      provider_model: 'live3',
      error_name: error instanceof Error ? error.name : undefined,
      frames: exceptionFrames(error),
    })
    this.end(false)
    this.callbacks().onState({ status: 'error', isSpeaking: false, isMuted: false })
    if (fishError?.code === 'mic_permission_denied') {
      const permission = new DOMException('Permission denied', 'NotAllowedError')
      this.callbacks().onError(permission.message, permission)
    } else {
      this.callbacks().onError('Realtime connection failed', error)
    }
  }

  end(notify = true) {
    const active = this.active
    const session = this.session
    this.active = false
    this.connected = false
    this.reconnecting = false
    this.generation++
    this.session = null
    if (session) void session.end().catch(() => {})
    const releaseCapture = this.releaseCaptureSession
    this.releaseCaptureSession = null
    releaseCapture?.()
    this.callbacks().onState({ status: 'disconnected', isSpeaking: false, isMuted: false })
    if (notify && active) this.callbacks().onDisconnect({ reason: 'user' })
  }
}

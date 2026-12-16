import { AgentSession } from '@fishaudio/agent-client'
import type { AudioDiagnosticsPayload, SessionBootstrap } from '../types/api'
import type { VoiceCallbacks } from './qwenConversation'
import { acquireIOSCaptureAudioSession } from './audio'
import { ConversationAudioCoordinator, isWrapControlText } from './conversationAudio'
import { exceptionFrames, reportBrowserException } from './userExceptionReporter'

/** Official Fish WebRTC boundary. No participant credential is persisted or logged. */
export class FishAudioConversation {
  private session: AgentSession | null = null
  private generation = 0
  private active = false
  private connected = false
  private reconnecting = false
  private muted = false
  private appliedMute = false
  private coordinator: ConversationAudioCoordinator | null = null
  private savedDiagnostics: AudioDiagnosticsPayload | null = null
  private releaseCaptureSession: (() => void) | null = null
  private callbacks: () => VoiceCallbacks

  constructor(callbacks: () => VoiceCallbacks) { this.callbacks = callbacks }

  private applyUpstreamMute(effectiveMuted: boolean) {
    if (!this.session || effectiveMuted === this.appliedMute) return
    this.appliedMute = effectiveMuted
    const room = this.session.getRoom?.() as {
      localParticipant?: {
        audioTrackPublications?: Map<string, { track?: { mute?: () => Promise<void> | void; unmute?: () => Promise<void> | void } }>
      }
    } | null
    let handledTrack = false
    if (room?.localParticipant?.audioTrackPublications) {
      for (const pub of room.localParticipant.audioTrackPublications.values()) {
        if (pub.track?.mute && pub.track?.unmute) {
          handledTrack = true
          void Promise.resolve(effectiveMuted ? pub.track.mute() : pub.track.unmute()).catch(() => {})
        }
      }
    }
    if (!handledTrack) {
      const generation = this.generation
      void this.session.setMicMuted(effectiveMuted).catch((error: unknown) => {
        if (this.active && generation === this.generation) this.fail(error)
      })
    }
  }

  async start(bootstrap: Extract<SessionBootstrap, { provider: 'fish_audio' }>) {
    this.end(false)
    this.releaseCaptureSession = acquireIOSCaptureAudioSession()
    const generation = ++this.generation
    this.active = true
    this.connected = false
    this.reconnecting = false
    this.muted = false
    this.appliedMute = false
    this.savedDiagnostics = null
    this.coordinator = new ConversationAudioCoordinator('fish_audio', (closed) => {
      if (this.active && generation === this.generation) {
        this.applyUpstreamMute(this.muted || closed)
      }
    })
    this.callbacks().onState({ status: 'connecting', isSpeaking: false, isMuted: false })
    const current = () => this.active && generation === this.generation
    const connect = () => {
      if (!current()) return
      if (this.reconnecting && this.session) {
        this.callbacks().onTranscriptSnapshot?.(
          this.session.getTranscript()
            .filter((line) => !isWrapControlText(line.text))
            .map((line) => ({
              id: line.segmentId,
              role: line.role,
              text: line.text,
            })),
        )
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
            if (!current()) return
            const speaking = mode === 'speaking'
            this.coordinator?.setAiSpeaking(speaking)
            this.callbacks().onState({ isSpeaking: speaking })
          },
          onUserTranscript: ({ segmentId, text, final }) => {
            if (!current() || isWrapControlText(text)) return
            if (final) this.coordinator?.observeUserText(text)
            this.callbacks().onMessage({ message: text, source: 'user', event_id: segmentId, final: Boolean(final) })
          },
          onAgentResponseDelta: ({ segmentId, text }) => {
            if (!current() || isWrapControlText(text)) return
            this.callbacks().onMessage({ message: text, source: 'agent', event_id: segmentId, final: false })
          },
          onAgentResponse: ({ segmentId, text }) => {
            if (!current() || isWrapControlText(text)) return
            this.coordinator?.observeAgentText(text)
            this.callbacks().onMessage({ message: text, source: 'agent', event_id: segmentId, final: true })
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
    this.coordinator?.onUserMuteChanged(muted)
    this.applyUpstreamMute(muted || (this.coordinator?.isEchoGated() ?? false))
  }

  async interrupt(): Promise<boolean> {
    if (!this.active || !this.session) {
      this.coordinator?.noteInterruptFallback('session_not_ready')
      return false
    }
    try {
      await this.session.interrupt()
      this.coordinator?.onUserTapInterrupt()
      this.applyUpstreamMute(this.muted)
      this.callbacks().onState({ isSpeaking: false })
      this.callbacks().onInterrupted?.()
      return true
    } catch {
      this.coordinator?.noteInterruptFallback('fish_interrupt_failed')
      return false
    }
  }

  async injectWrapCue(instruction: string): Promise<boolean> {
    if (!this.active || !this.session || !instruction.trim()) return false
    try {
      await this.session.sendUserMessage(instruction, { audio: true })
      return true
    } catch {
      return false
    }
  }

  consumeAudioDiagnostics(durationSeconds: number): AudioDiagnosticsPayload | null {
    if (this.coordinator) {
      this.savedDiagnostics = this.coordinator.buildDiagnostics(durationSeconds)
    }
    const result = this.savedDiagnostics
    this.savedDiagnostics = null
    return result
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
    if (this.coordinator) {
      this.savedDiagnostics = this.coordinator.buildDiagnostics(0)
      this.coordinator.dispose()
      this.coordinator = null
    }
    if (session) void session.end().catch(() => {})
    const releaseCapture = this.releaseCaptureSession
    this.releaseCaptureSession = null
    releaseCapture?.()
    this.callbacks().onState({ status: 'disconnected', isSpeaking: false, isMuted: false })
    if (notify && active) this.callbacks().onDisconnect({ reason: 'user' })
  }
}

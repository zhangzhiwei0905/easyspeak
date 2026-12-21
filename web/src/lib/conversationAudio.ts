import { Capacitor } from '@capacitor/core'
import type {
  AudioDiagnosticsPayload,
  AudioGateMode,
  AudioPlatformKind,
  AudioRouteKind,
  ConversationProviderId,
} from '../types/api'
import {
  getNativeAudioRoute,
  getVoiceSessionStats,
  isNativeVoiceAecActive,
  resetVoiceSessionStats,
  subscribeAudioRoute,
  subscribeNativeVoiceAec,
} from './nativeAudio'

export const ECHO_TAIL_MS = 250
export const WRAP_CUE_PREFIX = '[[EASYESPEAK_WRAP_CUE]]'

export function isWrapControlText(text: string): boolean {
  return text.trim().startsWith(WRAP_CUE_PREFIX)
}

export function detectAudioPlatform(): AudioPlatformKind {
  if (Capacitor.isNativePlatform()) {
    const platform = Capacitor.getPlatform()
    if (platform === 'ios') return 'ios_native'
    if (platform === 'android') return 'android_native'
  }
  if (typeof navigator !== 'undefined') {
    const ua = navigator.userAgent || ''
    if (/iPhone|iPad|iPod|Android|Mobile/i.test(ua)) return 'mobile_pwa'
    if (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) return 'mobile_pwa'
  }
  return 'desktop_web'
}

export function deriveGateMode(
  route: AudioRouteKind,
  provider?: ConversationProviderId,
  platform: AudioPlatformKind = detectAudioPlatform(),
  androidVoiceAecActive: boolean = isNativeVoiceAecActive(),
): AudioGateMode {
  if (provider === 'gemini_duplex') return 'full_duplex'
  if (route === 'wired_headset' || route === 'bluetooth_hfp') return 'full_duplex'
  if (provider === 'gemini') {
    if (platform === 'android_native') {
      return androidVoiceAecActive ? 'full_duplex' : 'echo_safe'
    }
    return 'full_duplex'
  }
  return 'echo_safe'
}

function normalizeWords(text: string): string[] {
  return (text.toLowerCase().match(/[a-z]+(?:'[a-z]+)?/g) || []).filter((w) => w.length >= 2)
}

function durationBucket(seconds: number): number {
  const clean = Math.max(0, Math.round(seconds || 0))
  if (clean < 30) return 30
  if (clean < 120) return 120
  if (clean < 300) return 300
  return 600
}

export class ConversationAudioCoordinator {
  readonly audioTraceId: string
  readonly platform: AudioPlatformKind
  readonly provider: ConversationProviderId
  private routeBefore: AudioRouteKind
  private routeAfter: AudioRouteKind
  private voiceAecActive: boolean
  private gateMode: AudioGateMode
  private userMuted = false
  private aiSpeaking = false
  private inTail = false
  private tailTimer: ReturnType<typeof setTimeout> | null = null
  private gateClosed = false
  private aiPlaybackSegments = 0
  private gateCloseCount = 0
  private blockedAudioMs = 0
  private blockedSinceMs: number | null = null
  private serverVadDuringAi = false
  private responseCancelledDuringAi = false
  private userTapInterruptCount = 0
  private interruptFallbackReason: string | null = null
  private playbackGapCount = 0
  private overlapSuspected = false
  private lastAgentWords: string[] = []
  private routeUnsub: (() => void) | null = null
  private voiceAecUnsub: (() => void) | null = null
  private gateListener: ((closed: boolean) => void) | null = null
  private disposed = false

  constructor(provider: ConversationProviderId, onGateChange?: (closed: boolean) => void) {
    this.audioTraceId = typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : `trace-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    this.provider = provider
    this.platform = detectAudioPlatform()
    const initialRoute = getNativeAudioRoute()
    this.routeBefore = initialRoute
    this.routeAfter = initialRoute
    this.voiceAecActive = isNativeVoiceAecActive()
    this.gateMode = deriveGateMode(initialRoute, this.provider, this.platform, this.voiceAecActive)
    this.gateListener = onGateChange ?? null
    resetVoiceSessionStats()
    this.routeUnsub = subscribeAudioRoute((nextRoute) => {
      this.onRouteChanged(nextRoute)
    })
    this.voiceAecUnsub = subscribeNativeVoiceAec((active) => {
      this.onVoiceAecChanged(active)
    })
  }

  getGateMode(): AudioGateMode {
    return this.gateMode
  }

  getRoute(): AudioRouteKind {
    return this.routeAfter
  }

  isEchoGated(): boolean {
    return !this.userMuted && this.gateMode === 'echo_safe' && (this.aiSpeaking || this.inTail)
  }

  isGateClosed(): boolean {
    return this.userMuted || (this.gateMode === 'echo_safe' && (this.aiSpeaking || this.inTail))
  }

  private syncGate(): void {
    if (this.disposed) return
    const nextClosed = this.isGateClosed()
    const prevClosed = this.gateClosed
    if (nextClosed === prevClosed) return
    this.gateClosed = nextClosed
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now()
    if (nextClosed) {
      if (!this.userMuted) {
        this.gateCloseCount += 1
        this.blockedSinceMs = now
      }
    } else if (this.blockedSinceMs !== null) {
      this.blockedAudioMs += Math.max(0, Math.round(now - this.blockedSinceMs))
      this.blockedSinceMs = null
    }
    this.gateListener?.(nextClosed)
  }

  setAiSpeaking(speaking: boolean): void {
    if (speaking) {
      this.onAiSpeechStarted()
    } else {
      this.onAiSpeechEnded()
    }
  }

  onAiSpeechStarted(): void {
    if (this.disposed) return
    if (this.tailTimer) {
      clearTimeout(this.tailTimer)
      this.tailTimer = null
    }
    if (!this.aiSpeaking) {
      this.aiPlaybackSegments += 1
    }
    this.aiSpeaking = true
    this.inTail = false
    this.syncGate()
  }

  onAiSpeechEnded(): void {
    if (this.disposed) return
    this.aiSpeaking = false
    if (this.tailTimer) clearTimeout(this.tailTimer)
    if (this.gateMode === 'echo_safe') {
      this.inTail = true
      this.syncGate()
      this.tailTimer = setTimeout(() => {
        this.tailTimer = null
        this.inTail = false
        this.syncGate()
      }, ECHO_TAIL_MS)
    } else {
      this.inTail = false
      this.syncGate()
    }
  }

  onUserTapInterrupt(): void {
    if (this.disposed) return
    this.userTapInterruptCount += 1
    if (this.tailTimer) {
      clearTimeout(this.tailTimer)
      this.tailTimer = null
    }
    this.aiSpeaking = false
    this.inTail = false
    this.syncGate()
  }

  onUserMuteChanged(muted: boolean): void {
    if (this.disposed) return
    this.userMuted = muted
    if (muted && this.blockedSinceMs !== null) {
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now()
      this.blockedAudioMs += Math.max(0, Math.round(now - this.blockedSinceMs))
      this.blockedSinceMs = null
    }
    this.syncGate()
  }

  onRouteChanged(route: AudioRouteKind): void {
    if (this.disposed) return
    this.routeAfter = route
    this.gateMode = deriveGateMode(route, this.provider, this.platform, this.voiceAecActive)
    if (this.gateMode === 'full_duplex') {
      if (this.tailTimer) {
        clearTimeout(this.tailTimer)
        this.tailTimer = null
      }
      this.inTail = false
    }
    this.syncGate()
  }

  onVoiceAecChanged(active: boolean): void {
    if (this.disposed) return
    this.voiceAecActive = active
    this.gateMode = deriveGateMode(this.routeAfter, this.provider, this.platform, this.voiceAecActive)
    if (this.gateMode === 'full_duplex') {
      if (this.tailTimer) {
        clearTimeout(this.tailTimer)
        this.tailTimer = null
      }
      this.inTail = false
    }
    this.syncGate()
  }

  recordBlockedFrameBytes(byteLength: number, sampleRate = 16000): void {
    if (byteLength <= 0 || this.userMuted) return
    const ms = Math.round((byteLength / 2 / sampleRate) * 1000)
    this.blockedAudioMs += Math.max(1, ms)
  }

  notePlaybackGap(): void {
    this.playbackGapCount += 1
  }

  noteServerVadDuringAi(): void {
    if (this.aiSpeaking || this.inTail) {
      this.serverVadDuringAi = true
    }
  }

  noteResponseCancelledDuringAi(): void {
    if (this.aiSpeaking || this.inTail) {
      this.responseCancelledDuringAi = true
    }
  }

  noteInterruptFallback(reason: string): void {
    this.interruptFallbackReason = reason
  }

  observeAgentText(text: string): void {
    if (!text.trim()) return
    this.lastAgentWords = normalizeWords(text).slice(-40)
  }

  observeUserText(text: string): void {
    if (this.overlapSuspected || !(this.aiSpeaking || this.inTail) || this.lastAgentWords.length < 3) return
    const userWords = normalizeWords(text)
    if (userWords.length < 3) return
    const agentSet = new Set(this.lastAgentWords)
    const matched = userWords.filter((w) => agentSet.has(w)).length
    if (matched >= 3 && matched / userWords.length >= 0.6) {
      this.overlapSuspected = true
    }
  }

  buildDiagnostics(durationSeconds: number): AudioDiagnosticsPayload {
    if (this.blockedSinceMs !== null) {
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now()
      this.blockedAudioMs += Math.max(0, Math.round(now - this.blockedSinceMs))
      this.blockedSinceMs = null
    }
    const stats = getVoiceSessionStats()
    const payload: AudioDiagnosticsPayload = {
      audio_trace_id: this.audioTraceId,
      platform: this.platform,
      provider: this.provider,
      gate_mode: this.gateMode,
      route_before: this.routeBefore,
      route_after: this.routeAfter,
      voice_session_config_count: stats.voiceSessionConfigCount,
      audio_session_refresh_reasons: stats.refreshReasons.slice(0, 16),
      ai_playback_segments: this.aiPlaybackSegments,
      gate_close_count: this.gateCloseCount,
      gate_blocked_audio_ms: Math.min(1_000_000_000, Math.max(0, Math.round(this.blockedAudioMs))),
      server_vad_speech_started_during_ai: this.serverVadDuringAi,
      response_cancelled_during_ai: this.responseCancelledDuringAi,
      user_tap_interrupt_count: this.userTapInterruptCount,
      transcript_overlap_suspected: this.overlapSuspected,
      call_duration_bucket: durationBucket(durationSeconds),
      playback_gap_count: this.playbackGapCount,
    }
    if (this.interruptFallbackReason) {
      payload.interrupt_fallback_reason = this.interruptFallbackReason
    }
    return payload
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    if (this.tailTimer) {
      clearTimeout(this.tailTimer)
      this.tailTimer = null
    }
    this.routeUnsub?.()
    this.routeUnsub = null
    this.voiceAecUnsub?.()
    this.voiceAecUnsub = null
    this.gateListener = null
    this.lastAgentWords = []
  }
}

/** 发音（有道 TTS → 百度兜底）与答对/答错/完成音效
 *
 * - 非 iOS 端（Desktop / Android / 测试环境）：使用 HTMLAudioElement 播放媒体流（Android
 *   核心朗读/听力不受振动/静音模式拦截，并申请音频焦点暂停后台音乐），音效继续遵循静音/振动状态。
 * - iOS 端（Capacitor iOS & iOS Safari）：闲置与音效保持 .ambient（遵循物理静音键、不打断后台音乐）；
 *   核心朗读/听力动态切到 .playback（无视静音键、暂停后台音乐），播完切回 .ambient。
 *   仍优先使用共享 AudioContext + GainNode，并在 Web Audio 不可用时降级到 HTMLAudioElement。
 */

import { Capacitor } from '@capacitor/core'
import { toast } from './toast'
import { API_BASE } from './api'
import { reportBrowserException, type BrowserExceptionDetails } from './userExceptionReporter'
import {
  activatePlaybackAudioSession,
  activateVoiceAudioSession,
  hasNativeMediaVolumeSensor,
  isDeviceMuted,
  isIOSAudioEnv,
  isNativeMediaMuted,
  restoreAmbientAudioSession,
  subscribeIOSAudioSessionRefresh,
  waitForPendingAmbientRestore,
  type PlaybackAudioSessionState,
} from './nativeAudio'

export type Accent = 1 | 2
/** dict = 有道词典源（单词，重音标准）；fish/neural = ElevenLabs 合成（例句/短语） */
export type TtsSource = 'dict' | 'fish' | 'neural'
/** fixed = 课程/训练营固定内容（eleven_v4）；dynamic = AI 生成动态句（eleven_v4_turbo） */
export type TtsTier = 'fixed' | 'dynamic'
interface AudioState { text: string; accent: Accent; playing: boolean; loading: boolean; playbackRate: number }
let audioState: AudioState = { text: '', accent: 2, playing: false, loading: false, playbackRate: 1 }
const audioListeners = new Set<() => void>()
export const getAudioState = () => audioState
export const subscribeAudio = (listener: () => void) => {
  audioListeners.add(listener)
  return () => { audioListeners.delete(listener) }
}
function patchAudio(patch: Partial<AudioState>) {
  audioState = { ...audioState, ...patch }
  audioListeners.forEach((listener) => listener())
}

/** 0 采样的静音 WAV，用于非 iOS 环境的首触解锁 */
const SILENCE_WAV =
  'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA='

/** 音效文件名与语义名不一致（wrong 对应 error.mp3），集中映射 */
const SFX_SRC = {
  correct: '/audio/correct-20261110.mp3',
  wrong: '/audio/error-20261106.mp3',
  completion: '/audio/completion-20261209.mp3',
}

/** 离线响度实测校准（相对 TTS 全音量 1.0，使音效均匀柔和、不压过发音） */
const SFX_CLIP_GAIN: Record<keyof typeof SFX_SRC, number> = {
  correct: 0.22,
  wrong: 1.0,
  completion: 0.38,
}

export function effectiveSfxVolume(name: keyof typeof SFX_SRC): number {
  return isDeviceMuted() ? 0 : SFX_CLIP_GAIN[name]
}

export function effectiveTtsVolume(): number {
  return 1
}

const ZERO_VOLUME_TOAST_COOLDOWN_MS = 15_000
const REPEAT_TAP_WINDOW_MS = 8_000
const REPEAT_TAP_THRESHOLD = 3
let lastZeroVolumeToastAt = 0
let repeatTapHintShown = false
const recentTapTimestamps = new Map<string, number[]>()

function maybeNotifyZeroMediaVolume(mediaMuted: boolean | null): boolean {
  if (mediaMuted === false) {
    lastZeroVolumeToastAt = 0
    return false
  }
  if (mediaMuted === true) {
    const now = Date.now()
    if (now - lastZeroVolumeToastAt >= ZERO_VOLUME_TOAST_COOLDOWN_MS) {
      lastZeroVolumeToastAt = now
      toast('当前媒体音量为 0，请按音量+键调大声音', 3200)
    }
    return true
  }
  return false
}

export function notifyPlaybackAttemptForHints(
  key: string,
  opts: { userInitiated: boolean; silentAutoplay?: boolean; mediaMuted?: boolean | null },
): void {
  const effectiveMediaMuted = opts.mediaMuted !== undefined
    ? opts.mediaMuted
    : (isNativeMediaMuted() ? true : null)
  if (maybeNotifyZeroMediaVolume(effectiveMediaMuted)) return
  if (!opts.userInitiated || opts.silentAutoplay || hasNativeMediaVolumeSensor() || repeatTapHintShown || !key) {
    return
  }
  const now = Date.now()
  const prev = recentTapTimestamps.get(key) ?? []
  const recent = prev.filter((ts) => now - ts <= REPEAT_TAP_WINDOW_MS)
  recent.push(now)
  if (recent.length >= REPEAT_TAP_THRESHOLD) {
    repeatTapHintShown = true
    recentTapTimestamps.clear()
    toast(
      isIOSAudioEnv()
        ? '没听到声音？请检查手机侧边静音开关或按音量+键调大媒体音量'
        : '没听到声音？请检查设备静音设置或调大媒体音量',
      3800,
    )
    return
  }
  recentTapTimestamps.set(key, recent)
}

export function resetAudioHintStateForTests(): void {
  lastZeroVolumeToastAt = 0
  repeatTapHintShown = false
  recentTapTimestamps.clear()
}

let reportedDeviceMuted = false

function getConnectionType(): string {
  if (typeof navigator === 'undefined') return 'unknown'
  const nav = navigator as Navigator & {
    connection?: { effectiveType?: string; type?: string }
  }
  return nav.connection?.effectiveType || nav.connection?.type || 'unknown'
}

function errorHint(error: unknown): string | undefined {
  let message = ''
  if (error instanceof Error) message = error.message
  else if (typeof error === 'string') message = error
  if (!message) return undefined
  const clean = message.replace(/https?:\/\/\S+/gi, '<url>').replace(/[\r\n]+/g, ' ').trim()
  return clean ? clean.slice(0, 80) : undefined
}

function audioDiagnostics(extra?: BrowserExceptionDetails): BrowserExceptionDetails {
  return {
    connection_type: getConnectionType(),
    device_muted: isDeviceMuted(),
    audio_ctx_state: iosAudioCtx ? iosCtxState(iosAudioCtx) : 'none',
    ...extra,
  }
}

function reportMutedOnce(stage: string, audioKind: 'tts' | 'sfx' = 'tts') {
  if (reportedDeviceMuted || !isDeviceMuted()) return
  reportedDeviceMuted = true
  reportBrowserException('browser.audio.device_muted', audioDiagnostics({
    stage,
    audio_kind: audioKind,
  }))
}

function reportPlaybackError(
  error: unknown,
  stage: string,
  audioKind: 'tts' | 'sfx' = 'tts',
  extra?: BrowserExceptionDetails,
) {
  if (error instanceof DOMException && error.name === 'AbortError') return
  const errorName = error instanceof DOMException || error instanceof Error ? error.name : undefined
  const status = typeof error === 'object' && error !== null && 'status' in error
    && typeof (error as { status?: unknown }).status === 'number'
    ? (error as { status: number }).status
    : undefined
  reportBrowserException(
    error instanceof DOMException && error.name === 'NotAllowedError'
      ? 'browser.audio.playback_blocked'
      : 'browser.audio.playback_failed',
    audioDiagnostics({
      stage,
      audio_kind: audioKind,
      error_name: errorName,
      error_hint: errorHint(error),
      ...(status !== undefined ? { api_status: status } : {}),
      ...extra,
    }),
  )
}

/* ===== 共享 TTS ArrayBuffer 缓存（主要供 iOS Web Audio 使用） ===== */
const TTS_BUFFER_CACHE_MAX = 80
const ttsArrayBufferCache = new Map<string, ArrayBuffer>()

function rememberTtsBuffer(url: string, buf: ArrayBuffer) {
  if (ttsArrayBufferCache.has(url)) ttsArrayBufferCache.delete(url)
  ttsArrayBufferCache.set(url, buf)
  while (ttsArrayBufferCache.size > TTS_BUFFER_CACHE_MAX) {
    const oldest = ttsArrayBufferCache.keys().next().value
    if (oldest === undefined) break
    ttsArrayBufferCache.delete(oldest)
  }
}

/* ===== iOS Web Audio 通道（严格遵循硬件静音键） ===== */
type ExtendedAudioContextState = AudioContextState | 'interrupted'

let iosAudioCtx: AudioContext | null = null
let iosTtsGain: GainNode | null = null
let iosTtsSource: AudioBufferSourceNode | null = null
let iosTtsAbort: AbortController | null = null
let iosTtsToken = 0
let iosEventProxyEl: HTMLAudioElement | null = null
let iosFallbackEl: HTMLAudioElement | null = null
let iosFallbackCleanup: (() => void) | null = null
let iosResumePromise: Promise<void> | null = null
let iosLastGestureAt = 0
let iosSfxWarmed = false
let iosWatchdogTimer: number | null = null
let iosSafetyTimer: number | null = null

const iosSfxRawCache = new Map<keyof typeof SFX_SRC, Promise<ArrayBuffer | null>>()
const iosSfxBufferCache = new Map<keyof typeof SFX_SRC, Promise<AudioBuffer | null>>()

let iosCaptureSessionCount = 0
let iosPlaybackSessionCount = 0
let activeIOSPlaybackRelease: (() => void) | null = null

function setIOSNavigatorAmbient() {
  if (typeof navigator === 'undefined' || iosCaptureSessionCount > 0 || iosPlaybackSessionCount > 0) return
  const nav = navigator as Navigator & { audioSession?: { type: string } }
  try {
    if (nav.audioSession && nav.audioSession.type !== 'ambient') {
      nav.audioSession.type = 'ambient'
    }
  } catch {
    /* ignore */
  }
}

function setIOSNavigatorPlayback() {
  if (typeof navigator === 'undefined' || iosCaptureSessionCount > 0) return
  const nav = navigator as Navigator & { audioSession?: { type: string } }
  if (!nav.audioSession) return
  try {
    if (nav.audioSession.type !== 'playback') {
      nav.audioSession.type = 'playback'
    }
  } catch {
    /* ignore */
  }
}

function syncIOSNavigatorSession() {
  if (iosCaptureSessionCount > 0) {
    setIOSNavigatorCapture()
  } else if (iosPlaybackSessionCount > 0) {
    setIOSNavigatorPlayback()
  } else {
    setIOSNavigatorAmbient()
  }
}

export interface PlaybackAudioSessionLease {
  ready: Promise<PlaybackAudioSessionState>
  release: () => void
}

export function acquirePlaybackAudioSession(): PlaybackAudioSessionLease {
  const iosEnv = isIOSAudioEnv()
  if (iosEnv) {
    iosPlaybackSessionCount += 1
    if (iosCaptureSessionCount === 0) {
      setIOSNavigatorPlayback()
    }
  }
  const ready = iosEnv && iosCaptureSessionCount > 0
    ? Promise.resolve({ mediaMuted: null, outputVolume: null, nativeSupported: false })
    : activatePlaybackAudioSession()
  let released = false
  const release = () => {
    if (released) return
    released = true
    if (activeIOSPlaybackRelease === release) {
      activeIOSPlaybackRelease = null
    }
    if (iosEnv) {
      iosPlaybackSessionCount = Math.max(0, iosPlaybackSessionCount - 1)
      if (iosPlaybackSessionCount === 0 && iosCaptureSessionCount === 0) {
        setIOSNavigatorAmbient()
        void restoreAmbientAudioSession({ notifyOthers: false })
      }
    }
  }
  return { ready, release }
}

function setIOSNavigatorCapture() {
  if (typeof navigator === 'undefined') return
  const nav = navigator as Navigator & { audioSession?: { type: string } }
  if (!nav.audioSession) return
  try {
    if (nav.audioSession.type !== 'play-and-record') {
      nav.audioSession.type = 'play-and-record'
    }
  } catch {
    try {
      if (nav.audioSession.type !== 'auto') {
        nav.audioSession.type = 'auto'
      }
    } catch {
      /* ignore */
    }
  }
}

function closeIOSAmbientContextForCapture() {
  const prev = iosAudioCtx
  iosAudioCtx = null
  iosTtsGain = null
  iosResumePromise = null
  iosSfxWarmed = false
  iosSfxBufferCache.clear()
  if (prev && iosCtxState(prev) !== 'closed') {
    try {
      void prev.close().catch(() => {})
    } catch {
      /* ignore */
    }
  }
}

function isAndroidNativeEnv(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android'
}

/**
 * Re-assert iOS/Android voice capture session after getUserMedia or returning from background.
 */
export function refreshIOSCaptureAudioSession(reason = 'session_refresh'): void {
  if (iosCaptureSessionCount > 0 && isIOSAudioEnv()) {
    setIOSNavigatorCapture()
    activateVoiceAudioSession(reason)
  } else if (iosCaptureSessionCount > 0 && isAndroidNativeEnv()) {
    activateVoiceAudioSession(reason)
  }
}

/**
 * WebKit on iOS rejects `navigator.mediaDevices.getUserMedia` with `InvalidStateError`
 * whenever `navigator.audioSession.type` is `'ambient'`. Acquire `'play-and-record'`
 * before opening any voice session or recorder, and restore `'ambient'` on release.
 */
export function acquireIOSCaptureAudioSession(): () => void {
  const wasZero = iosCaptureSessionCount === 0
  iosCaptureSessionCount += 1
  if (wasZero && isIOSAudioEnv()) {
    stopIOSTts(false)
    closeIOSAmbientContextForCapture()
    setIOSNavigatorCapture()
    activateVoiceAudioSession()
  } else if (wasZero && isAndroidNativeEnv()) {
    activateVoiceAudioSession('call_start')
  }
  let released = false
  return () => {
    if (released) return
    released = true
    iosCaptureSessionCount = Math.max(0, iosCaptureSessionCount - 1)
    if (iosCaptureSessionCount === 0 && isIOSAudioEnv()) {
      syncIOSNavigatorSession()
      if (iosPlaybackSessionCount === 0) {
        void restoreAmbientAudioSession({ notifyOthers: true })
      }
    } else if (iosCaptureSessionCount === 0 && isAndroidNativeEnv()) {
      void restoreAmbientAudioSession({ notifyOthers: true })
    }
  }
}

function getIOSEventProxy(): HTMLAudioElement {
  if (!iosEventProxyEl) iosEventProxyEl = new Audio()
  return iosEventProxyEl
}

function isRecentUserGesture(): boolean {
  if (typeof navigator !== 'undefined') {
    const nav = navigator as Navigator & { userActivation?: { isActive?: boolean } }
    if (nav.userActivation?.isActive) return true
  }
  if (typeof window !== 'undefined' && window.event?.isTrusted) return true
  return Date.now() - iosLastGestureAt < 1000
}

function iosCtxState(ctx: AudioContext): ExtendedAudioContextState {
  return ctx.state as ExtendedAudioContextState
}

function playSilentTick(ctx: AudioContext) {
  try {
    const buffer = ctx.createBuffer(1, 1, 22050)
    const src = ctx.createBufferSource()
    src.buffer = buffer
    src.connect(ctx.destination)
    src.start(0)
  } catch {
    /* ignore */
  }
}

function createIOSAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null
  syncIOSNavigatorSession()
  const Ctor = window.AudioContext || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Ctor) return null
  const ctx = new Ctor()
  const gain = ctx.createGain()
  gain.gain.value = effectiveTtsVolume()
  gain.connect(ctx.destination)
  ctx.addEventListener?.('statechange', () => {
    if (iosAudioCtx === ctx && iosCtxState(ctx) === 'closed') {
      iosAudioCtx = null
      iosTtsGain = null
      iosSfxWarmed = false
      iosSfxBufferCache.clear()
    }
  })
  iosAudioCtx = ctx
  iosTtsGain = gain
  return ctx
}

function getIOSAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null
  if (iosAudioCtx && iosCtxState(iosAudioCtx) !== 'closed') {
    return iosAudioCtx
  }
  return createIOSAudioContext()
}

function resetIOSAudioContext(): AudioContext | null {
  const prev = iosAudioCtx
  iosAudioCtx = null
  iosTtsGain = null
  iosResumePromise = null
  iosSfxWarmed = false
  iosSfxBufferCache.clear()
  if (prev && iosCtxState(prev) !== 'closed') {
    try {
      void prev.close().catch(() => {})
    } catch {
      /* ignore */
    }
  }
  return createIOSAudioContext()
}

function kickIOSResume(ctx: AudioContext): Promise<void> {
  if (iosCtxState(ctx) === 'running') return Promise.resolve()
  if (!iosResumePromise) {
    iosResumePromise = Promise.resolve()
      .then(() => ctx.resume())
      .catch(() => {})
      .finally(() => {
        iosResumePromise = null
      })
  }
  return iosResumePromise
}

function unlockIOSAudioContext(fromGesture = false) {
  if (fromGesture) iosLastGestureAt = Date.now()
  let ctx = getIOSAudioContext()
  if (!ctx) return
  if (iosCtxState(ctx) === 'closed') {
    ctx = resetIOSAudioContext()
    if (!ctx) return
  }
  if (iosCtxState(ctx) !== 'running') {
    if (fromGesture) playSilentTick(ctx)
    void kickIOSResume(ctx)
  }
  if (fromGesture && !iosSfxWarmed) {
    iosSfxWarmed = true
    for (const name of ['correct', 'wrong', 'completion'] as const) {
      void loadIOSSfxBuffer(name, ctx)
    }
  }
}

async function ensureIOSAudioRunning(opts: { allowRecreate: boolean; timeoutMs?: number }): Promise<AudioContext | null> {
  let ctx = getIOSAudioContext()
  if (!ctx) return null
  if (iosCtxState(ctx) === 'closed') {
    ctx = resetIOSAudioContext()
    if (!ctx) return null
  }
  if (iosCtxState(ctx) === 'running') return ctx

  const timeoutMs = opts.timeoutMs ?? 600
  await Promise.race([
    kickIOSResume(ctx),
    new Promise<void>((resolve) => window.setTimeout(resolve, timeoutMs)),
  ])
  if (iosCtxState(ctx) === 'running') return ctx

  if (opts.allowRecreate || iosCtxState(ctx) === 'interrupted') {
    ctx = resetIOSAudioContext()
    if (!ctx) return null
    playSilentTick(ctx)
    await Promise.race([
      kickIOSResume(ctx),
      new Promise<void>((resolve) => window.setTimeout(resolve, 500)),
    ])
    if (iosCtxState(ctx) === 'running') return ctx
  }

  return iosCtxState(ctx) === 'running' ? ctx : null
}

async function fetchLocalAudioArrayBuffer(url: string): Promise<ArrayBuffer> {
  const res = await fetch(url)
  // Capacitor iOS WebViewAssetHandler responds to media (.mp3) with URLResponse rather
  // than HTTPURLResponse, yielding status=0 (ok=false) even when bytes succeed.
  if (!res.ok && res.status !== 0) {
    const err = new Error(`HTTP ${res.status}`) as Error & { status?: number }
    err.status = res.status
    throw err
  }
  const buf = await res.arrayBuffer()
  if (buf.byteLength === 0) {
    const err = new Error(`Empty audio response (${res.status})`) as Error & { status?: number }
    err.status = res.status
    throw err
  }
  return buf
}

function decodeAudioDataCompat(ctx: AudioContext, raw: ArrayBuffer): Promise<AudioBuffer> {
  const copy = raw.slice(0)
  return new Promise<AudioBuffer>((resolve, reject) => {
    let settled = false
    const onResolve = (buf: AudioBuffer) => {
      if (!settled) { settled = true; resolve(buf) }
    }
    const onReject = (err: unknown) => {
      if (!settled) { settled = true; reject(err) }
    }
    try {
      const maybePromise = ctx.decodeAudioData(copy, onResolve, onReject)
      if (maybePromise && typeof maybePromise.then === 'function') {
        maybePromise.then(onResolve, onReject)
      }
    } catch (err) {
      onReject(err)
    }
  })
}

function loadIOSSfxRaw(name: keyof typeof SFX_SRC): Promise<ArrayBuffer | null> {
  const cached = iosSfxRawCache.get(name)
  if (cached) return cached
  const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now()
  const promise = fetchLocalAudioArrayBuffer(SFX_SRC[name]).catch((err) => {
    iosSfxRawCache.delete(name)
    const elapsed = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt)
    reportPlaybackError(err, 'ios_sfx_decode', 'sfx', {
      sfx_name: name,
      source_kind: 'local_asset',
      elapsed_ms: elapsed,
    })
    return null
  })
  iosSfxRawCache.set(name, promise)
  return promise
}

function loadIOSSfxBuffer(name: keyof typeof SFX_SRC, targetCtx?: AudioContext): Promise<AudioBuffer | null> {
  const ctx = targetCtx ?? getIOSAudioContext()
  if (!ctx) return Promise.resolve(null)
  const cached = iosSfxBufferCache.get(name)
  if (cached) return cached
  const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now()
  const promise = loadIOSSfxRaw(name)
    .then((raw) => {
      if (!raw) return null
      return decodeAudioDataCompat(ctx, raw)
    })
    .catch((err) => {
      iosSfxBufferCache.delete(name)
      const elapsed = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt)
      reportPlaybackError(err, 'ios_sfx_decode', 'sfx', {
        sfx_name: name,
        source_kind: 'local_asset',
        elapsed_ms: elapsed,
      })
      return null
    })
  iosSfxBufferCache.set(name, promise)
  return promise
}

async function fetchTtsArrayBuffer(url: string, signal?: AbortSignal): Promise<ArrayBuffer> {
  const cached = ttsArrayBufferCache.get(url)
  if (cached) {
    rememberTtsBuffer(url, cached)
    return cached
  }
  const resp = await fetch(url, { signal })
  if (!resp.ok) {
    const err = new Error(`HTTP ${resp.status}`) as Error & { status?: number }
    err.status = resp.status
    throw err
  }
  const buf = await resp.arrayBuffer()
  if (buf.byteLength === 0) throw new Error('Empty TTS response')
  rememberTtsBuffer(url, buf)
  return buf
}

function playIOSSfx(name: keyof typeof SFX_SRC, signal?: AbortSignal, volumeOverride?: number): Promise<void> {
  const vol = volumeOverride ?? effectiveSfxVolume(name)
  if (vol <= 0 || signal?.aborted) {
    if (vol <= 0) reportMutedOnce('ios_sfx', 'sfx')
    return Promise.resolve()
  }
  const userInitiated = isRecentUserGesture()
  unlockIOSAudioContext(userInitiated)

  return new Promise((resolve) => {
    let settled = false
    let source: AudioBufferSourceNode | null = null
    let safetyTimer = 0
    let watchdogTimer = 0
    const finish = () => {
      if (settled) return
      settled = true
      window.clearTimeout(safetyTimer)
      window.clearTimeout(watchdogTimer)
      signal?.removeEventListener('abort', finish)
      if (source) {
        source.onended = null
        try { source.stop() } catch { /* already stopped */ }
        source.disconnect()
      }
      resolve()
    }
    safetyTimer = window.setTimeout(finish, 3000)
    signal?.addEventListener('abort', finish, { once: true })

    void ensureIOSAudioRunning({ allowRecreate: userInitiated, timeoutMs: 500 })
      .then(async (ctx) => {
        if (!ctx || settled || signal?.aborted) {
          finish()
          return
        }
        await waitForPendingAmbientRestore()
        if (settled || signal?.aborted) {
          finish()
          return
        }
        const buffer = await loadIOSSfxBuffer(name, ctx)
        if (settled || signal?.aborted || !buffer) {
          finish()
          return
        }
        const gainValue = volumeOverride ?? effectiveSfxVolume(name)
        if (gainValue <= 0) {
          finish()
          return
        }
        const maxWaitMs = Math.min(3000, Math.max(1200, Math.ceil(buffer.duration * 1000) + 800))
        window.clearTimeout(safetyTimer)
        safetyTimer = window.setTimeout(finish, maxWaitMs)

        const gain = ctx.createGain()
        gain.gain.value = gainValue
        source = ctx.createBufferSource()
        source.buffer = buffer
        source.connect(gain)
        gain.connect(ctx.destination)
        source.onended = finish
        const startClock = ctx.currentTime
        if (buffer.duration > 0.05) {
          watchdogTimer = window.setTimeout(() => {
            if (!settled && Math.abs(ctx.currentTime - startClock) < 1e-4) {
              resetIOSAudioContext()
              finish()
            }
          }, 400)
        }
        try {
          source.start(0)
        } catch (err) {
          reportPlaybackError(err, 'ios_sfx_start', 'sfx', {
            sfx_name: name,
            source_kind: 'local_asset',
          })
          finish()
        }
      })
  })
}

function clearIOSTimers() {
  if (iosWatchdogTimer !== null) {
    window.clearTimeout(iosWatchdogTimer)
    iosWatchdogTimer = null
  }
  if (iosSafetyTimer !== null) {
    window.clearTimeout(iosSafetyTimer)
    iosSafetyTimer = null
  }
}

function stopIOSTts(dispatchEnded = false) {
  iosTtsToken += 1
  iosTtsAbort?.abort()
  iosTtsAbort = null
  clearIOSTimers()
  if (iosTtsSource) {
    const active = iosTtsSource
    iosTtsSource = null
    active.onended = null
    try { active.stop() } catch { /* ignore */ }
    active.disconnect()
  }
  if (iosFallbackCleanup) {
    iosFallbackCleanup()
    iosFallbackCleanup = null
  }
  if (iosFallbackEl && !iosFallbackEl.paused) {
    try { iosFallbackEl.pause() } catch { /* ignore */ }
  }
  if (activeIOSPlaybackRelease) {
    const release = activeIOSPlaybackRelease
    activeIOSPlaybackRelease = null
    release()
  }
  if (dispatchEnded && iosEventProxyEl) {
    iosEventProxyEl.dispatchEvent(new Event('ended'))
  }
}

function normalizePlaybackRate(rate?: number): number {
  return typeof rate === 'number' && Number.isFinite(rate) && rate > 0
    ? Math.min(2, Math.max(0.5, rate))
    : 1
}

function playIOSFallbackEl(
  url: string,
  text: string,
  accent: Accent,
  token: number,
  onFinished?: () => void,
  onError?: () => void,
  showToast = true,
  playbackRate = 1,
  playbackLease?: PlaybackAudioSessionLease,
  silentAutoplay = false,
  hintsNotified = false,
) {
  if (token !== iosTtsToken) {
    playbackLease?.release()
    onFinished?.()
    return
  }
  if (iosFallbackCleanup) {
    iosFallbackCleanup()
    iosFallbackCleanup = null
  }
  if (!iosFallbackEl) iosFallbackEl = new Audio()
  const el = iosFallbackEl
  const rate = normalizePlaybackRate(playbackRate)
  let finished = false
  const cleanup = () => {
    el.removeEventListener('loadedmetadata', onLoadedMetadata)
    el.removeEventListener('playing', onPlaying)
    el.removeEventListener('ended', onEnded)
    el.removeEventListener('error', onErr)
    if (iosFallbackCleanup === cleanup) iosFallbackCleanup = null
  }
  const done = (didError: boolean) => {
    if (finished) return
    finished = true
    clearIOSTimers()
    cleanup()
    playbackLease?.release()
    if (token === iosTtsToken) {
      patchAudio({ playing: false, loading: false })
      if (!didError) iosEventProxyEl?.dispatchEvent(new Event('ended'))
    }
    onFinished?.()
  }
  const onLoadedMetadata = () => {
    el.playbackRate = rate
  }
  const onPlaying = () => {
    if (el.playbackRate !== rate) el.playbackRate = rate
    if (token === iosTtsToken) patchAudio({ text, accent, playing: true, loading: false, playbackRate: rate })
  }
  const onEnded = () => done(false)
  const onErr = () => {
    if (token === iosTtsToken) {
      onError?.()
      reportBrowserException('browser.audio.playback_failed', audioDiagnostics({
        stage: 'ios_tts_fallback_el',
        audio_kind: 'tts',
        source_kind: 'tts_api',
        media_error_code: el.error?.code ?? 0,
        media_network_state: el.networkState,
        media_ready_state: el.readyState,
      }))
      if (showToast) toast('发音播放失败，请重试')
    }
    done(true)
  }

  iosFallbackCleanup = cleanup
  el.pause()
  el.volume = effectiveTtsVolume()
  if ('preservesPitch' in el) el.preservesPitch = true
  el.defaultPlaybackRate = rate
  el.playbackRate = rate
  el.src = url
  el.addEventListener('loadedmetadata', onLoadedMetadata, { once: true })
  el.addEventListener('playing', onPlaying, { once: true })
  el.addEventListener('ended', onEnded, { once: true })
  el.addEventListener('error', onErr, { once: true })
  patchAudio({ text, accent, playing: false, loading: true, playbackRate: rate })
  iosSafetyTimer = window.setTimeout(() => done(false), 15000)

  if (!hintsNotified && playbackLease) {
    void playbackLease.ready.then((info) => {
      notifyPlaybackAttemptForHints(text, {
        userInitiated: !silentAutoplay,
        silentAutoplay,
        mediaMuted: info.mediaMuted,
      })
    })
  } else if (!hintsNotified) {
    notifyPlaybackAttemptForHints(text, {
      userInitiated: !silentAutoplay,
      silentAutoplay,
    })
  }

  el.play().catch((err: unknown) => {
    if (err instanceof DOMException && err.name === 'AbortError') {
      done(true)
      return
    }
    if (token === iosTtsToken) {
      onError?.()
      reportPlaybackError(err, 'ios_tts_fallback_play', 'tts', {
        source_kind: 'tts_api',
        media_error_code: el.error?.code ?? 0,
        media_network_state: el.networkState,
        media_ready_state: el.readyState,
      })
      if (showToast) {
        toast(err instanceof DOMException && err.name === 'NotAllowedError'
          ? '轻触发音按钮开始播放' : '发音播放失败，请重试')
      }
    }
    done(true)
  })
}

async function playIOSTts(
  text: string,
  accent: Accent,
  source: TtsSource | undefined,
  opts: {
    token: number
    abort: AbortController
    userInitiated: boolean
    onFinished?: () => void
    onError?: () => void
    onBlocked?: () => void
    showToast: boolean
    playbackRate?: number
    playbackLease?: PlaybackAudioSessionLease
    silentAutoplay?: boolean
    tier?: TtsTier
  },
): Promise<void> {
  const { token, abort, userInitiated, onFinished, onError, onBlocked, showToast, playbackLease, silentAutoplay, tier } = opts
  const rate = normalizePlaybackRate(opts.playbackRate)
  const t = cleanTtsText(text)
  const url = ttsUrl(text, accent, source, tier)
  if (!t || !url || abort.signal.aborted || token !== iosTtsToken) {
    playbackLease?.release()
    if (token === iosTtsToken) patchAudio({ playing: false, loading: false })
    onFinished?.()
    return
  }

  let raw: ArrayBuffer
  let readyInfo: PlaybackAudioSessionState = { mediaMuted: null, outputVolume: null, nativeSupported: false }
  const fetchStartedAt = typeof performance !== 'undefined' ? performance.now() : Date.now()
  try {
    const fetched = await Promise.all([
      fetchTtsArrayBuffer(url, abort.signal),
      playbackLease ? playbackLease.ready : Promise.resolve(readyInfo),
    ])
    raw = fetched[0]
    readyInfo = fetched[1]
  } catch (err) {
    playbackLease?.release()
    if (token !== iosTtsToken || abort.signal.aborted) {
      onFinished?.()
      return
    }
    onError?.()
    const elapsed = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - fetchStartedAt)
    reportPlaybackError(err, 'ios_tts_fetch', 'tts', {
      source_kind: 'tts_api',
      elapsed_ms: elapsed,
    })
    patchAudio({ playing: false, loading: false })
    if (showToast) toast('发音播放失败，请重试')
    onFinished?.()
    return
  }

  if (token !== iosTtsToken || abort.signal.aborted) {
    playbackLease?.release()
    onFinished?.()
    return
  }

  notifyPlaybackAttemptForHints(t, {
    userInitiated,
    silentAutoplay,
    mediaMuted: readyInfo.mediaMuted,
  })

  const ctx = await ensureIOSAudioRunning({ allowRecreate: userInitiated, timeoutMs: userInitiated ? 700 : 300 })
  if (token !== iosTtsToken || abort.signal.aborted) {
    playbackLease?.release()
    onFinished?.()
    return
  }

  if (!ctx || !iosTtsGain) {
    if (userInitiated) {
      playIOSFallbackEl(url, t, accent, token, onFinished, onError, showToast, rate, playbackLease, silentAutoplay, true)
    } else {
      playbackLease?.release()
      onBlocked?.()
      patchAudio({ playing: false, loading: false })
      onFinished?.()
    }
    return
  }

  let buffer: AudioBuffer
  try {
    buffer = await decodeAudioDataCompat(ctx, raw)
  } catch (err) {
    if (token !== iosTtsToken || abort.signal.aborted) {
      playbackLease?.release()
      onFinished?.()
      return
    }
    if (userInitiated) {
      playIOSFallbackEl(url, t, accent, token, onFinished, onError, showToast, rate, playbackLease, silentAutoplay, true)
      return
    }
    playbackLease?.release()
    onError?.()
    reportPlaybackError(err, 'ios_tts_decode', 'tts', { source_kind: 'tts_api' })
    patchAudio({ playing: false, loading: false })
    if (showToast) toast('发音播放失败，请重试')
    onFinished?.()
    return
  }

  if (token !== iosTtsToken || abort.signal.aborted) {
    playbackLease?.release()
    onFinished?.()
    return
  }

  const vol = effectiveTtsVolume()
  if (!iosTtsGain) {
    playbackLease?.release()
    patchAudio({ playing: false, loading: false })
    iosEventProxyEl?.dispatchEvent(new Event('ended'))
    onFinished?.()
    return
  }

  iosTtsGain.gain.value = vol
  const src = ctx.createBufferSource()
  src.buffer = buffer
  if (src.playbackRate) src.playbackRate.value = rate
  src.connect(iosTtsGain)
  iosTtsSource = src
  patchAudio({ text: t, accent, playing: true, loading: false, playbackRate: rate })

  let completed = false
  const finish = (dispatchEnded: boolean) => {
    if (completed) return
    completed = true
    clearIOSTimers()
    if (iosTtsSource === src) iosTtsSource = null
    src.onended = null
    try { src.disconnect() } catch { /* ignore */ }
    playbackLease?.release()
    if (token === iosTtsToken) {
      patchAudio({ playing: false, loading: false })
      if (dispatchEnded) iosEventProxyEl?.dispatchEvent(new Event('ended'))
    }
    onFinished?.()
  }

  src.onended = () => finish(true)
  const effectiveDuration = buffer.duration / rate
  const safetyMs = Math.min(20000, Math.max(2500, Math.ceil(effectiveDuration * 1000) + 1500))
  iosSafetyTimer = window.setTimeout(() => {
    try { src.stop() } catch { /* ignore */ }
    finish(true)
  }, safetyMs)

  const startClock = ctx.currentTime
  if (buffer.duration > 0.05) {
    iosWatchdogTimer = window.setTimeout(() => {
      if (completed || iosTtsSource !== src || token !== iosTtsToken || abort.signal.aborted) return
      if (Math.abs(ctx.currentTime - startClock) >= 1e-4) return
      // Frozen WebKit AudioContext clock: stop silently, recycle context, and degrade cleanly.
      src.onended = null
      if (iosTtsSource === src) iosTtsSource = null
      try { src.stop() } catch { /* ignore */ }
      try { src.disconnect() } catch { /* ignore */ }
      clearIOSTimers()
      resetIOSAudioContext()
      if (userInitiated) {
        completed = true
        playIOSFallbackEl(url, t, accent, token, onFinished, onError, showToast, rate, playbackLease, silentAutoplay, true)
      } else {
        finish(false)
      }
    }, 400)
  }

  try {
    src.start(0)
  } catch (err) {
    src.onended = null
    clearIOSTimers()
    if (iosTtsSource === src) iosTtsSource = null
    try { src.disconnect() } catch { /* ignore */ }
    if (userInitiated) {
      completed = true
      playIOSFallbackEl(url, t, accent, token, onFinished, onError, showToast, rate, playbackLease, silentAutoplay, true)
      return
    }
    onError?.()
    reportPlaybackError(err, 'ios_tts_start', 'tts', { source_kind: 'tts_api' })
    finish(false)
  }
}

if (typeof document !== 'undefined' && isIOSAudioEnv()) {
  const onIOSGesture = (event?: Event) => {
    iosLastGestureAt = Date.now()
    if (iosCaptureSessionCount > 0) return
    const target = event?.target
    if (target instanceof Element && target.closest('[data-voice-capture-start]')) return
    if (iosAudioCtx && iosCtxState(iosAudioCtx) === 'running' && iosSfxWarmed) return
    unlockIOSAudioContext(true)
  }
  document.addEventListener('touchstart', onIOSGesture, { capture: true, passive: true })
  document.addEventListener('pointerdown', onIOSGesture, { capture: true, passive: true })
  document.addEventListener('click', onIOSGesture, { capture: true, passive: true })

  const onIOSResumeSurface = (reason?: string) => {
    if (iosCaptureSessionCount > 0) {
      refreshIOSCaptureAudioSession(typeof reason === 'string' ? reason : 'app_resume')
      return
    }
    syncIOSNavigatorSession()
    if (iosAudioCtx && iosCtxState(iosAudioCtx) !== 'running' && iosCtxState(iosAudioCtx) !== 'closed') {
      void kickIOSResume(iosAudioCtx)
    }
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') onIOSResumeSurface('visibility_resume')
  })
  if (typeof window !== 'undefined') {
    window.addEventListener('pageshow', () => onIOSResumeSurface('pageshow'))
  }
  subscribeIOSAudioSessionRefresh(onIOSResumeSurface)
}

/* ===== 非 iOS HTMLAudioElement 路径 ===== */
let ttsEl: HTMLAudioElement | null = null
let ttsElUnlocked = false
let activeTtsRate = 1

function getTtsEl(): HTMLAudioElement {
  if (isIOSAudioEnv()) return getIOSEventProxy()
  if (!ttsEl) {
    ttsEl = new Audio()
    ttsEl.preload = 'auto'
    ttsEl.volume = effectiveTtsVolume()
    if ('preservesPitch' in ttsEl) ttsEl.preservesPitch = true
    ttsEl.addEventListener('loadedmetadata', () => {
      if (ttsEl) ttsEl.playbackRate = activeTtsRate
    })
    // playing 前可能有 1-3s 的 Fish 合成等待；loading 由 speak()/stopAudio() 显式管理，
    // 'pause' 事件不碰 loading（旧一次播放的 pause 事件晚到时不能清掉新一次的加载态）
    ttsEl.addEventListener('playing', () => {
      ttsElUnlocked = true
      if (ttsEl && ttsEl.playbackRate !== activeTtsRate) {
        ttsEl.playbackRate = activeTtsRate
      }
      patchAudio({ playing: true, loading: false })
    })
    ttsEl.addEventListener('ended', () => patchAudio({ playing: false, loading: false }))
    ttsEl.addEventListener('pause', () => patchAudio({ playing: false }))
    ttsEl.addEventListener('error', () => {
      patchAudio({ playing: false, loading: false })
      reportBrowserException('browser.audio.playback_failed', audioDiagnostics({
        stage: 'media_element',
        audio_kind: 'tts',
        source_kind: 'tts_api',
        media_error_code: ttsEl?.error?.code ?? 0,
        media_network_state: ttsEl?.networkState ?? 0,
        media_ready_state: ttsEl?.readyState ?? 0,
      }))
      if (audioState.text) toast('发音暂时不可用，请检查网络后重试')
    })
  }
  return ttsEl
}

if (typeof document !== 'undefined' && !isIOSAudioEnv()) {
  const unlockNonIOS = () => {
    if (ttsElUnlocked) {
      document.removeEventListener('click', unlockNonIOS)
      return
    }
    const el = getTtsEl()
    if (!el.src) {
      el.src = SILENCE_WAV
      el.play()
        .then(() => {
          ttsElUnlocked = true
          document.removeEventListener('click', unlockNonIOS)
        })
        .catch(() => {
          if (el.src === SILENCE_WAV) el.removeAttribute('src')
        })
    }
  }
  document.addEventListener('click', unlockNonIOS)
}

/* ===== SFX ===== */

const sfxPool: Record<'correct' | 'wrong', HTMLAudioElement[]> = {
  correct: [],
  wrong: [],
}

function sfx(name: 'correct' | 'wrong') {
  const vol = effectiveSfxVolume(name)
  if (vol <= 0) {
    reportMutedOnce('sfx', 'sfx')
    return
  }
  if (isIOSAudioEnv()) {
    unlockIOSAudioContext(isRecentUserGesture())
    void playIOSSfx(name, undefined, vol)
    return
  }
  const pool = sfxPool[name]
  if (pool.length === 0) {
    for (let i = 0; i < 2; i++) {
      const a = new Audio(SFX_SRC[name])
      a.preload = 'auto'
      pool.push(a)
    }
  }
  const idle = pool.find((a) => a.paused)
  if (idle) {
    idle.volume = vol
    idle.currentTime = 0
    idle.play().catch((error: unknown) => reportPlaybackError(error, 'sfx', 'sfx', {
      sfx_name: name,
      source_kind: 'local_asset',
    }))
  } else {
    const a = new Audio(SFX_SRC[name])
    a.volume = vol
    a.play().catch((error: unknown) => reportPlaybackError(error, 'sfx', 'sfx', {
      sfx_name: name,
      source_kind: 'local_asset',
    }))
  }
}

export const sfxCorrect = () => sfx('correct')
export const sfxWrong = () => sfx('wrong')

/** 顺序播放：等音效真正结束后立即 resolve（ended/error/3s 兜底）。
 * 使用去除多余静音尾巴的音效，让已预备的跟读发音自然衔接、不重叠。 */
export function playSfx(name: keyof typeof SFX_SRC, signal?: AbortSignal): Promise<void> {
  const vol = effectiveSfxVolume(name)
  if (vol <= 0 || signal?.aborted) {
    if (vol <= 0) reportMutedOnce('answer_sfx', 'sfx')
    return Promise.resolve()
  }
  if (isIOSAudioEnv()) {
    return playIOSSfx(name, signal, vol)
  }
  return new Promise((resolve) => {
    if (signal?.aborted) { resolve(); return }
    const a = new Audio(SFX_SRC[name])
    a.volume = vol
    let settled = false
    const finish = () => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      a.removeEventListener('ended', finish)
      a.removeEventListener('error', finish)
      signal?.removeEventListener('abort', finish)
      a.pause()
      resolve()
    }
    const timer = window.setTimeout(finish, 3000)
    a.addEventListener('ended', finish)
    a.addEventListener('error', finish)
    signal?.addEventListener('abort', finish, { once: true })
    a.play().catch((error: unknown) => {
      reportPlaybackError(error, 'answer_sfx', 'sfx', {
        sfx_name: name,
        source_kind: 'local_asset',
      })
      finish()
    })
  })
}

interface CuedTts {
  el: HTMLAudioElement
  text: string
  accent: Accent
  playbackRate: number
}

/** Cue the shared TTS element without starting playback. */
function cueTts(text: string, accent: Accent = 2, source?: TtsSource, playbackRate = 1, tier?: TtsTier): CuedTts | null {
  const el = getTtsEl()
  el.pause()
  const t = cleanTtsText(text)
  if (!t) return null
  const rate = normalizePlaybackRate(playbackRate)
  activeTtsRate = rate
  audioState = { text: t, accent, playing: false, loading: true, playbackRate: rate }
  audioListeners.forEach((listener) => listener())
  el.volume = effectiveTtsVolume()
  if ('preservesPitch' in el) el.preservesPitch = true
  el.defaultPlaybackRate = rate
  el.playbackRate = rate
  el.src = ttsUrl(text, accent, source, tier)
  el.load()
  // 网络挂死兜底：15s 仍未出声就解除 loading，别让按钮永远转圈
  window.setTimeout(() => {
    if (audioState.text === t && audioState.accent === accent && audioState.loading) {
      patchAudio({ loading: false })
    }
  }, 15000)
  return { el, text: t, accent, playbackRate: rate }
}

function playCuedTts(
  cued: CuedTts,
  onError?: () => void,
  opts?: { silentAutoplay?: boolean; onBlocked?: () => void },
): HTMLAudioElement {
  const { el, text: t, accent, playbackRate } = cued
  el.volume = effectiveTtsVolume()
  el.defaultPlaybackRate = playbackRate
  el.playbackRate = playbackRate
  void activatePlaybackAudioSession().then((info) => {
    notifyPlaybackAttemptForHints(t, {
      userInitiated: !opts?.silentAutoplay,
      silentAutoplay: opts?.silentAutoplay,
      mediaMuted: info.mediaMuted,
    })
  })
  el.play().catch((error: unknown) => {
    onError?.()
    reportPlaybackError(error, 'tts_play', 'tts', {
      source_kind: 'tts_api',
      media_error_code: el.error?.code ?? 0,
      media_network_state: el.networkState,
      media_ready_state: el.readyState,
    })
    if (error instanceof DOMException && error.name === 'AbortError') {
      // 被新的播放/暂停打断：清掉本次加载态
      if (audioState.text === t && audioState.accent === accent) patchAudio({ loading: false })
      return
    }
    const blocked = error instanceof DOMException && error.name === 'NotAllowedError'
    if (blocked && opts?.silentAutoplay) {
      opts.onBlocked?.()
      patchAudio({ playing: false, loading: false })
      return
    }
    patchAudio({ playing: false, loading: false })
    toast(blocked ? '轻触发音按钮开始播放' : '发音播放失败，请重试')
  })
  return el
}

export const ANSWER_SFX_OVERLAP_MS = 450

function waitForSfxOverlap(
  sfxPromise: Promise<void>,
  overlapMs: number,
  signal?: AbortSignal,
): Promise<void> {
  if (overlapMs <= 0 || signal?.aborted) return Promise.resolve()
  return new Promise((resolve) => {
    let settled = false
    const done = () => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      signal?.removeEventListener('abort', done)
      resolve()
    }
    const timer = window.setTimeout(done, overlapMs)
    signal?.addEventListener('abort', done, { once: true })
    void sfxPromise.then(done, done)
  })
}

/** A question owns the entire sequence, including cancellation while SFX plays. */
export async function playAnswerAudio(correct: boolean | null, text: string, signal: AbortSignal): Promise<void> {
  if (isIOSAudioEnv()) {
    const userInitiated = isRecentUserGesture()
    unlockIOSAudioContext(userInitiated)
    stopAudio()
    const token = ++iosTtsToken
    const t = cleanTtsText(text)
    const targetUrl = ttsUrl(text, 2)
    const abort = new AbortController()
    iosTtsAbort = abort
    const onExternalAbort = () => {
      abort.abort()
      if (token === iosTtsToken) {
        stopIOSTts(false)
        patchAudio({ playing: false, loading: false })
      }
    }
    signal.addEventListener('abort', onExternalAbort, { once: true })

    // SFX 播放期间并发预热跟读字节；iOS 必须等 .ambient 下的 SFX 完全结束后再切 .playback，
    // 防止静音拨红时答题音效尾音在 .playback 通道中突然外放。
    const rawPrefetch = t && targetUrl
      ? fetchTtsArrayBuffer(targetUrl, abort.signal).catch(() => null)
      : Promise.resolve(null)

    try {
      const sfxPromise = correct !== null ? playSfx(correct ? 'correct' : 'wrong', signal) : Promise.resolve()
      if (correct !== null) await sfxPromise
      await rawPrefetch
      if (signal.aborted || !t || token !== iosTtsToken) {
        if (token === iosTtsToken) patchAudio({ playing: false, loading: false })
        return
      }
      const playbackLease = acquirePlaybackAudioSession()
      activeIOSPlaybackRelease = playbackLease.release
      await new Promise<void>((resolve) => {
        void playIOSTts(text, 2, undefined, {
          token,
          abort,
          userInitiated,
          onFinished: resolve,
          showToast: false,
          playbackLease,
          silentAutoplay: true,
        })
      })
    } finally {
      signal.removeEventListener('abort', onExternalAbort)
    }
    return
  }

  // Register the shared element's gesture unlock before this click bubbles.
  getTtsEl()
  stopAudio()
  // Let the document gesture unlock observe an empty/silent shared element first.
  // The target is cued before SFX reaches the overlap point so pronunciation
  // can start at min(sfxDuration, ANSWER_SFX_OVERLAP_MS) without extra setup delay.
  const preparedTarget = Promise.resolve().then(() => {
    if (signal.aborted || !text.trim()) return null
    return cueTts(text, 2)
  })
  const sfxPromise = correct !== null ? playSfx(correct ? 'correct' : 'wrong', signal) : Promise.resolve()
  if (correct !== null) await waitForSfxOverlap(sfxPromise, ANSWER_SFX_OVERLAP_MS, signal)
  const cued = await preparedTarget
  if (signal.aborted || !cued) {
    patchAudio({ playing: false, loading: false })
    if (!signal.aborted) await sfxPromise
    return
  }
  const ttsPromise = new Promise<void>((resolve) => {
    const { el } = cued
    let settled = false
    let timer: number | undefined
    const finish = () => {
      if (settled) return
      settled = true
      if (timer !== undefined) window.clearTimeout(timer)
      el.removeEventListener('ended', finish)
      el.removeEventListener('error', finish)
      signal.removeEventListener('abort', onAbort)
      resolve()
    }
    const onAbort = () => {
      el.pause()
      finish()
    }
    el.addEventListener('ended', finish, { once: true })
    el.addEventListener('error', finish, { once: true })
    signal.addEventListener('abort', onAbort, { once: true })
    timer = window.setTimeout(() => { stopAudio(); finish() }, 15000)
    // Listen before play(): some mobile engines dispatch error synchronously.
    if (signal.aborted) onAbort()
    else playCuedTts(cued, finish, { silentAutoplay: true })
  })
  await Promise.all([sfxPromise, ttsPromise])
}

/* ===== TTS ===== */

/** 学习文案清理：取 " / " 前半段，仅去尾部省略号（保留陈述句单句号以触发自然降调收尾） */
export function cleanTtsText(text: string): string {
  let t = text.split(' / ')[0].trim()
  t = t.replace(/(?:…|\.{2,})+$/, '')
  return t
}

/** 播放/预取共用的 URL 构造：两边 URL 必须逐字符一致，预取才能命中同一份缓存。
 * fixed 为默认档位，不追加 query 参数，确保与历史预取键及 SW 缓存完全一致。 */
export function ttsUrl(text: string, accent: Accent = 2, source?: TtsSource, tier?: TtsTier): string {
  const t = cleanTtsText(text)
  if (!t) return ''
  return `${API_BASE}/tts?text=${encodeURIComponent(t)}&type=${accent}${source ? `&source=${source}` : ''}${tier === 'dynamic' ? '&tier=dynamic' : ''}`
}

/** 播放单词/短语/例句发音；accent: 1 英式 / 2 美式
 * 走后端 /tts 代理（同源 + 服务器端持久化缓存/换源兜底 + SW 可缓存）。
 * source 省略 = 后端自动判定（单词→词典源，短语/句子→ElevenLabs）；
 * tier 默认 fixed（eleven_v4），AI 动态生成句传 'dynamic'（eleven_v4_turbo）。
 * 点击即进入 loading 态（按钮转圈），真正出声后翻转为 playing。 */
export function speak(
  text: string,
  accent: Accent = 2,
  source?: TtsSource,
  onError?: () => void,
  playbackRate = 1,
  opts?: { silentAutoplay?: boolean; onBlocked?: () => void; tier?: TtsTier },
): HTMLAudioElement {
  const rate = normalizePlaybackRate(playbackRate)
  if (isIOSAudioEnv()) {
    const userInitiated = isRecentUserGesture()
    const proxy = getIOSEventProxy()
    const t = cleanTtsText(text)
    if (!t) {
      stopIOSTts(false)
      patchAudio({ text: t, accent, playing: false, loading: false, playbackRate: rate })
      return proxy
    }
    const playbackLease = acquirePlaybackAudioSession()
    unlockIOSAudioContext(userInitiated)
    stopIOSTts(false)
    activeIOSPlaybackRelease = playbackLease.release
    const token = iosTtsToken
    const abort = new AbortController()
    iosTtsAbort = abort
    patchAudio({ text: t, accent, playing: false, loading: true, playbackRate: rate })
    window.setTimeout(() => {
      if (token === iosTtsToken && audioState.loading) patchAudio({ loading: false })
    }, 15000)
    void playIOSTts(text, accent, source, {
      token,
      abort,
      userInitiated,
      onError,
      onBlocked: opts?.onBlocked,
      showToast: userInitiated && !opts?.silentAutoplay,
      playbackRate: rate,
      playbackLease,
      silentAutoplay: Boolean(opts?.silentAutoplay),
      tier: opts?.tier,
    })
    return proxy
  }
  const cued = cueTts(text, accent, source, rate, opts?.tier)
  return cued ? playCuedTts(cued, onError, opts) : getTtsEl()
}

export function prepareTtsPlayback(): void {
  if (isIOSAudioEnv() && iosCaptureSessionCount === 0) {
    unlockIOSAudioContext(isRecentUserGesture())
  }
}

export function stopAudio() {
  if (isIOSAudioEnv()) {
    stopIOSTts(false)
    patchAudio({ playing: false, loading: false })
    return
  }
  ttsEl?.pause()
  patchAudio({ playing: false, loading: false })
}

/* ===== TTS 预取 =====
 * 每个文本的首次播放要等 Fish 在线合成（1-3s），之后才有服务端 LRU /
 * HTTP 30 天 / SW 三层缓存。预取 = 在用户点击前先 fetch 一次把三层缓存焐热，
 * 点击时 el.src 直接命中缓存，几乎零延迟出声。
 */

const prefetchDone = new Set<string>()
const prefetchInflight = new Map<string, Promise<void>>()
const prefetchQueued = new Set<string>()
const prefetchQueue: Array<() => void> = []
let prefetchActive = 0
const PREFETCH_CONCURRENCY = 2

function pumpPrefetch() {
  while (prefetchActive < PREFETCH_CONCURRENCY && prefetchQueue.length > 0) {
    const task = prefetchQueue.shift()!
    prefetchActive += 1
    task()
  }
}

/** 预取一条发音（fire-and-forget）：同 URL 去重，最多 2 路并发，失败静默 */
export function prefetchTts(text: string, accent: Accent = 2, source?: TtsSource, tier?: TtsTier): void {
  const url = ttsUrl(text, accent, source, tier)
  if (!url || prefetchDone.has(url) || prefetchInflight.has(url) || prefetchQueued.has(url)) return
  const task = () => {
    prefetchQueued.delete(url)
    const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now()
    const promise = fetch(url)
      .then(async (response) => {
        if (response.ok) {
          // Headers alone do not warm the browser media cache on mobile.
          const buf = await response.arrayBuffer()
          if (isIOSAudioEnv()) rememberTtsBuffer(url, buf)
          prefetchDone.add(url)
        } else {
          const elapsed = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt)
          reportBrowserException('browser.audio.prefetch_failed', audioDiagnostics({
            stage: 'prefetch',
            audio_kind: 'tts',
            source_kind: 'tts_api',
            api_status: response.status,
            elapsed_ms: elapsed,
          }))
        }
      })
      .catch((error: unknown) => {
        const elapsed = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt)
        reportBrowserException('browser.audio.prefetch_failed', audioDiagnostics({
          stage: 'prefetch',
          audio_kind: 'tts',
          source_kind: 'tts_api',
          elapsed_ms: elapsed,
          error_hint: errorHint(error),
        }))
      })
      .finally(() => {
        prefetchInflight.delete(url)
        prefetchActive -= 1
        pumpPrefetch()
      })
    prefetchInflight.set(url, promise)
  }
  prefetchQueued.add(url)
  prefetchQueue.push(task)
  pumpPrefetch()
}

/** 发音（有道 TTS → 百度兜底）与答对/答错/完成音效
 *
 * - 非 iOS 端（Desktop / Android / 测试环境）：使用 HTMLAudioElement 并设置 .volume，
 *   保持原有原生媒体时序与预加载行为；通过持续的 click 解锁监听避免移动端自动播放被拦截。
 * - iOS 端（Capacitor iOS & iOS Safari）：优先使用共享 AudioContext + GainNode 播放音效与 TTS
 *   （保持 .ambient 以尊重物理静音开关），正确处理 'interrupted' 状态与卡死时钟恢复，
 *   兼容 Capacitor WebViewAssetHandler 对 .mp3 返回 status=0 的本地加载，并在用户显式点击
 *   且 Web Audio 确实不可用时降级到 HTMLAudioElement 保证有声。
 */

import { toast } from './toast'
import { API_BASE } from './api'
import { reportBrowserException } from './userExceptionReporter'
import { activateVoiceAudioSession, isDeviceMuted, isIOSAudioEnv, restoreAmbientAudioSession, subscribeDeviceMute, subscribeIOSAudioSessionRefresh } from './nativeAudio'

export type Accent = 1 | 2
/** dict = 有道词典源（单词/短语，重音标准）；fish = Fish Audio 合成（例句，带语气） */
export type TtsSource = 'dict' | 'fish'
interface AudioState { text: string; accent: Accent; playing: boolean; loading: boolean }
let audioState: AudioState = { text: '', accent: 2, playing: false, loading: false }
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
  completion: '/audio/completion-20261110.mp3',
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
  return isDeviceMuted() ? 0 : 1
}

function reportPlaybackError(error: unknown, stage: string, audioKind: 'tts' | 'sfx' = 'tts') {
  if (error instanceof DOMException && error.name === 'AbortError') return
  const errorName = error instanceof DOMException || error instanceof Error ? error.name : undefined
  reportBrowserException(
    error instanceof DOMException && error.name === 'NotAllowedError'
      ? 'browser.audio.playback_blocked'
      : 'browser.audio.playback_failed',
    {
      stage,
      audio_kind: audioKind,
      error_name: errorName,
    },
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

function setIOSNavigatorAmbient() {
  if (typeof navigator === 'undefined' || iosCaptureSessionCount > 0) return
  const nav = navigator as Navigator & { audioSession?: { type: string } }
  try {
    if (nav.audioSession && nav.audioSession.type !== 'ambient') {
      nav.audioSession.type = 'ambient'
    }
  } catch {
    /* ignore */
  }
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
  iosSfxBufferCache.clear()
  if (prev && iosCtxState(prev) !== 'closed') {
    try {
      void prev.close().catch(() => {})
    } catch {
      /* ignore */
    }
  }
}

/**
 * Re-assert iOS voice capture session after getUserMedia or returning from Control Center / background.
 */
export function refreshIOSCaptureAudioSession(): void {
  if (iosCaptureSessionCount > 0 && isIOSAudioEnv()) {
    stopIOSTts(false)
    closeIOSAmbientContextForCapture()
    setIOSNavigatorCapture()
    activateVoiceAudioSession()
  }
}

/**
 * WebKit on iOS rejects `navigator.mediaDevices.getUserMedia` with `InvalidStateError`
 * whenever `navigator.audioSession.type` is `'ambient'`. Acquire `'play-and-record'`
 * before opening any voice session or recorder, and restore `'ambient'` on release.
 */
export function acquireIOSCaptureAudioSession(): () => void {
  iosCaptureSessionCount += 1
  if (isIOSAudioEnv()) {
    stopIOSTts(false)
    closeIOSAmbientContextForCapture()
    setIOSNavigatorCapture()
    activateVoiceAudioSession()
  }
  let released = false
  return () => {
    if (released) return
    released = true
    iosCaptureSessionCount = Math.max(0, iosCaptureSessionCount - 1)
    if (iosCaptureSessionCount === 0 && isIOSAudioEnv()) {
      setIOSNavigatorAmbient()
      restoreAmbientAudioSession()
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
  setIOSNavigatorAmbient()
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
    throw new Error(`HTTP ${res.status}`)
  }
  const buf = await res.arrayBuffer()
  if (buf.byteLength === 0) {
    throw new Error(`Empty audio response (${res.status})`)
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
  const promise = fetchLocalAudioArrayBuffer(SFX_SRC[name]).catch((err) => {
    iosSfxRawCache.delete(name)
    reportPlaybackError(err, 'ios_sfx_decode', 'sfx')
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
  const promise = loadIOSSfxRaw(name)
    .then((raw) => {
      if (!raw) return null
      return decodeAudioDataCompat(ctx, raw)
    })
    .catch((err) => {
      iosSfxBufferCache.delete(name)
      reportPlaybackError(err, 'ios_sfx_decode', 'sfx')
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
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`)
  const buf = await resp.arrayBuffer()
  if (buf.byteLength === 0) throw new Error('Empty TTS response')
  rememberTtsBuffer(url, buf)
  return buf
}

function playIOSSfx(name: keyof typeof SFX_SRC, signal?: AbortSignal, volumeOverride?: number): Promise<void> {
  const vol = volumeOverride ?? effectiveSfxVolume(name)
  if (vol <= 0 || signal?.aborted) return Promise.resolve()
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
          reportPlaybackError(err, 'ios_sfx_start', 'sfx')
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
  if (dispatchEnded && iosEventProxyEl) {
    iosEventProxyEl.dispatchEvent(new Event('ended'))
  }
}

function playIOSFallbackEl(
  url: string,
  text: string,
  accent: Accent,
  token: number,
  onFinished?: () => void,
  onError?: () => void,
  showToast = true,
) {
  if (token !== iosTtsToken || effectiveTtsVolume() <= 0) {
    if (token === iosTtsToken) patchAudio({ playing: false, loading: false })
    onFinished?.()
    return
  }
  if (iosFallbackCleanup) {
    iosFallbackCleanup()
    iosFallbackCleanup = null
  }
  if (!iosFallbackEl) iosFallbackEl = new Audio()
  const el = iosFallbackEl
  let finished = false
  const cleanup = () => {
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
    if (token === iosTtsToken) {
      patchAudio({ playing: false, loading: false })
      if (!didError) iosEventProxyEl?.dispatchEvent(new Event('ended'))
    }
    onFinished?.()
  }
  const onPlaying = () => {
    if (token === iosTtsToken) patchAudio({ text, accent, playing: true, loading: false })
  }
  const onEnded = () => done(false)
  const onErr = () => {
    if (token === iosTtsToken) {
      onError?.()
      reportBrowserException('browser.audio.playback_failed', {
        stage: 'ios_tts_fallback_el',
        audio_kind: 'tts',
      })
      if (showToast) toast('发音播放失败，请重试')
    }
    done(true)
  }

  iosFallbackCleanup = cleanup
  el.pause()
  el.volume = effectiveTtsVolume()
  el.src = url
  el.addEventListener('playing', onPlaying, { once: true })
  el.addEventListener('ended', onEnded, { once: true })
  el.addEventListener('error', onErr, { once: true })
  patchAudio({ text, accent, playing: false, loading: true })
  iosSafetyTimer = window.setTimeout(() => done(false), 15000)

  el.play().catch((err: unknown) => {
    if (err instanceof DOMException && err.name === 'AbortError') {
      done(true)
      return
    }
    if (token === iosTtsToken) {
      onError?.()
      reportPlaybackError(err, 'ios_tts_fallback_play', 'tts')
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
    showToast: boolean
  },
): Promise<void> {
  const { token, abort, userInitiated, onFinished, onError, showToast } = opts
  const t = cleanTtsText(text)
  const url = ttsUrl(text, accent, source)
  if (!t || !url || effectiveTtsVolume() <= 0 || abort.signal.aborted || token !== iosTtsToken) {
    if (token === iosTtsToken) patchAudio({ playing: false, loading: false })
    onFinished?.()
    return
  }

  let raw: ArrayBuffer
  try {
    raw = await fetchTtsArrayBuffer(url, abort.signal)
  } catch (err) {
    if (token !== iosTtsToken || abort.signal.aborted) {
      onFinished?.()
      return
    }
    onError?.()
    reportPlaybackError(err, 'ios_tts_fetch', 'tts')
    patchAudio({ playing: false, loading: false })
    if (showToast) toast('发音播放失败，请重试')
    onFinished?.()
    return
  }

  if (token !== iosTtsToken || abort.signal.aborted) {
    onFinished?.()
    return
  }

  const ctx = await ensureIOSAudioRunning({ allowRecreate: userInitiated, timeoutMs: userInitiated ? 700 : 300 })
  if (token !== iosTtsToken || abort.signal.aborted) {
    onFinished?.()
    return
  }

  if (!ctx || !iosTtsGain) {
    if (userInitiated) {
      playIOSFallbackEl(url, t, accent, token, onFinished, onError, showToast)
    } else {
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
      onFinished?.()
      return
    }
    if (userInitiated) {
      playIOSFallbackEl(url, t, accent, token, onFinished, onError, showToast)
      return
    }
    onError?.()
    reportPlaybackError(err, 'ios_tts_decode', 'tts')
    patchAudio({ playing: false, loading: false })
    if (showToast) toast('发音播放失败，请重试')
    onFinished?.()
    return
  }

  if (token !== iosTtsToken || abort.signal.aborted) {
    onFinished?.()
    return
  }

  const vol = effectiveTtsVolume()
  if (vol <= 0 || !iosTtsGain) {
    patchAudio({ playing: false, loading: false })
    iosEventProxyEl?.dispatchEvent(new Event('ended'))
    onFinished?.()
    return
  }

  iosTtsGain.gain.value = vol
  const src = ctx.createBufferSource()
  src.buffer = buffer
  src.connect(iosTtsGain)
  iosTtsSource = src
  patchAudio({ text: t, accent, playing: true, loading: false })

  let completed = false
  const finish = (dispatchEnded: boolean) => {
    if (completed) return
    completed = true
    clearIOSTimers()
    if (iosTtsSource === src) iosTtsSource = null
    src.onended = null
    try { src.disconnect() } catch { /* ignore */ }
    if (token === iosTtsToken) {
      patchAudio({ playing: false, loading: false })
      if (dispatchEnded) iosEventProxyEl?.dispatchEvent(new Event('ended'))
    }
    onFinished?.()
  }

  src.onended = () => finish(true)
  const safetyMs = Math.min(15000, Math.max(2500, Math.ceil(buffer.duration * 1000) + 1500))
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
        playIOSFallbackEl(url, t, accent, token, onFinished, onError, showToast)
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
      playIOSFallbackEl(url, t, accent, token, onFinished, onError, showToast)
      return
    }
    onError?.()
    reportPlaybackError(err, 'ios_tts_start', 'tts')
    finish(false)
  }
}

if (typeof document !== 'undefined' && isIOSAudioEnv()) {
  const onIOSGesture = (event?: Event) => {
    iosLastGestureAt = Date.now()
    if (iosCaptureSessionCount > 0) return
    const target = event?.target
    if (target instanceof Element && target.closest('[data-voice-capture-start]')) return
    if (iosAudioCtx && iosCtxState(iosAudioCtx) === 'running') return
    unlockIOSAudioContext(true)
  }
  document.addEventListener('touchstart', onIOSGesture, { capture: true, passive: true })
  document.addEventListener('pointerdown', onIOSGesture, { capture: true, passive: true })
  document.addEventListener('click', onIOSGesture, { capture: true, passive: true })

  const onIOSResumeSurface = () => {
    if (iosCaptureSessionCount > 0) {
      refreshIOSCaptureAudioSession()
      return
    }
    setIOSNavigatorAmbient()
    if (iosAudioCtx && iosCtxState(iosAudioCtx) !== 'running' && iosCtxState(iosAudioCtx) !== 'closed') {
      void kickIOSResume(iosAudioCtx)
    }
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') onIOSResumeSurface()
  })
  if (typeof window !== 'undefined') {
    window.addEventListener('pageshow', onIOSResumeSurface)
  }
  subscribeIOSAudioSessionRefresh(onIOSResumeSurface)
}

/* ===== 非 iOS HTMLAudioElement 路径 ===== */
let ttsEl: HTMLAudioElement | null = null
let ttsElUnlocked = false

function syncActiveVolumes() {
  const ttsVol = effectiveTtsVolume()
  if (ttsEl) {
    ttsEl.volume = ttsVol
    if (ttsVol <= 0 && !ttsEl.paused) {
      ttsEl.pause()
      patchAudio({ playing: false, loading: false })
    }
  }
  if (iosFallbackEl) {
    iosFallbackEl.volume = ttsVol
    if (ttsVol <= 0 && !iosFallbackEl.paused) {
      iosFallbackEl.pause()
      patchAudio({ playing: false, loading: false })
    }
  }
  if (iosTtsGain) {
    iosTtsGain.gain.value = ttsVol
    if (ttsVol <= 0 && iosTtsSource) {
      stopIOSTts(false)
      patchAudio({ playing: false, loading: false })
    }
  }
}

subscribeDeviceMute(syncActiveVolumes)

function getTtsEl(): HTMLAudioElement {
  if (isIOSAudioEnv()) return getIOSEventProxy()
  if (!ttsEl) {
    ttsEl = new Audio()
    ttsEl.preload = 'auto'
    ttsEl.volume = effectiveTtsVolume()
    // playing 前可能有 1-3s 的 Fish 合成等待；loading 由 speak()/stopAudio() 显式管理，
    // 'pause' 事件不碰 loading（旧一次播放的 pause 事件晚到时不能清掉新一次的加载态）
    ttsEl.addEventListener('playing', () => {
      ttsElUnlocked = true
      patchAudio({ playing: true, loading: false })
    })
    ttsEl.addEventListener('ended', () => patchAudio({ playing: false, loading: false }))
    ttsEl.addEventListener('pause', () => patchAudio({ playing: false }))
    ttsEl.addEventListener('error', () => {
      patchAudio({ playing: false, loading: false })
      reportBrowserException('browser.audio.playback_failed', {
        stage: 'media_element',
        audio_kind: 'tts',
      })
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
  if (vol <= 0) return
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
    idle.play().catch((error: unknown) => reportPlaybackError(error, 'sfx', 'sfx'))
  } else {
    const a = new Audio(SFX_SRC[name])
    a.volume = vol
    a.play().catch((error: unknown) => reportPlaybackError(error, 'sfx', 'sfx'))
  }
}

export const sfxCorrect = () => sfx('correct')
export const sfxWrong = () => sfx('wrong')

/** 顺序播放：等音效真正结束后立即 resolve（ended/error/3s 兜底）。
 * 使用去除多余静音尾巴的音效，让已预备的跟读发音自然衔接、不重叠。 */
export function playSfx(name: keyof typeof SFX_SRC, signal?: AbortSignal): Promise<void> {
  const vol = effectiveSfxVolume(name)
  if (vol <= 0 || signal?.aborted) return Promise.resolve()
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
      reportPlaybackError(error, 'answer_sfx', 'sfx')
      finish()
    })
  })
}

interface CuedTts {
  el: HTMLAudioElement
  text: string
  accent: Accent
}

/** Cue the shared TTS element without starting playback. */
function cueTts(text: string, accent: Accent = 2, source?: TtsSource): CuedTts | null {
  const el = getTtsEl()
  el.pause()
  const t = cleanTtsText(text)
  if (!t) return null
  audioState = { text: t, accent, playing: false, loading: true }
  audioListeners.forEach((listener) => listener())
  el.volume = effectiveTtsVolume()
  el.src = ttsUrl(text, accent, source)
  el.load()
  // 网络挂死兜底：15s 仍未出声就解除 loading，别让按钮永远转圈
  window.setTimeout(() => {
    if (audioState.text === t && audioState.accent === accent && audioState.loading) {
      patchAudio({ loading: false })
    }
  }, 15000)
  return { el, text: t, accent }
}

function playCuedTts(cued: CuedTts, onError?: () => void): HTMLAudioElement {
  const { el, text: t, accent } = cued
  if (effectiveTtsVolume() <= 0) {
    patchAudio({ playing: false, loading: false })
    onError?.()
    return el
  }
  el.volume = effectiveTtsVolume()
  el.play().catch((error: unknown) => {
    onError?.()
    reportPlaybackError(error, 'tts_play', 'tts')
    if (error instanceof DOMException && error.name === 'AbortError') {
      // 被新的播放/暂停打断：清掉本次加载态
      if (audioState.text === t && audioState.accent === accent) patchAudio({ loading: false })
      return
    }
    patchAudio({ playing: false, loading: false })
    toast(error instanceof DOMException && error.name === 'NotAllowedError'
      ? '轻触发音按钮开始播放' : '发音播放失败，请重试')
  })
  return el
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

    // SFX 播放期间并发预热跟读字节，SFX 一结束即可立即解码播放
    const rawPrefetch = t && targetUrl && effectiveTtsVolume() > 0
      ? fetchTtsArrayBuffer(targetUrl, abort.signal).catch(() => null)
      : Promise.resolve(null)

    try {
      if (correct !== null) await playSfx(correct ? 'correct' : 'wrong', signal)
      await rawPrefetch
      if (signal.aborted || !t || token !== iosTtsToken || effectiveTtsVolume() <= 0) {
        if (token === iosTtsToken) patchAudio({ playing: false, loading: false })
        return
      }
      await new Promise<void>((resolve) => {
        void playIOSTts(text, 2, undefined, {
          token,
          abort,
          userInitiated,
          onFinished: resolve,
          showToast: false,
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
  // The target is cued before SFX ends so pronunciation can start without a
  // second network/decode setup delay.
  const preparedTarget = Promise.resolve().then(() => {
    if (signal.aborted || !text.trim() || effectiveTtsVolume() <= 0) return null
    return cueTts(text, 2)
  })
  if (correct !== null) await playSfx(correct ? 'correct' : 'wrong', signal)
  const cued = await preparedTarget
  if (signal.aborted || !cued || effectiveTtsVolume() <= 0) {
    patchAudio({ playing: false, loading: false })
    return
  }
  await new Promise<void>((resolve) => {
    const { el } = cued
    let settled = false
    let timer: number | undefined
    const finish = () => {
      if (settled) return
      settled = true
      if (timer !== undefined) window.clearTimeout(timer)
      el.removeEventListener('ended', finish)
      el.removeEventListener('error', finish)
      signal.removeEventListener('abort', finish)
      resolve()
    }
    el.addEventListener('ended', finish, { once: true })
    el.addEventListener('error', finish, { once: true })
    signal.addEventListener('abort', finish, { once: true })
    timer = window.setTimeout(() => { stopAudio(); finish() }, 15000)
    // Listen before play(): some mobile engines dispatch error synchronously.
    if (signal.aborted) finish()
    else playCuedTts(cued, finish)
  })
}

/* ===== TTS ===== */

/** 学习文案清理：取 " / " 前半段，去尾部省略号 */
export function cleanTtsText(text: string): string {
  let t = text.split(' / ')[0].trim()
  t = t.replace(/[….]+$/, '')
  return t
}

/** 播放/预取共用的 URL 构造：两边 URL 必须逐字符一致，预取才能命中同一份缓存 */
export function ttsUrl(text: string, accent: Accent = 2, source?: TtsSource): string {
  const t = cleanTtsText(text)
  if (!t) return ''
  return `${API_BASE}/tts?text=${encodeURIComponent(t)}&type=${accent}${source ? `&source=${source}` : ''}`
}

/** 播放单词/短语/例句发音；accent: 1 英式 / 2 美式
 * 走后端 /tts 代理（同源 + 服务器端换源兜底 + SW 可缓存）。
 * source 省略 = 后端自动判定（单词→词典源，短语/句子→Fish）；
 * 例句传 'fish' 强制合成（单词例句也想走 TTS）
 * 点击即进入 loading 态（按钮转圈），真正出声后翻转为 playing。 */
export function speak(text: string, accent: Accent = 2, source?: TtsSource, onError?: () => void): HTMLAudioElement {
  if (isIOSAudioEnv()) {
    const userInitiated = isRecentUserGesture()
    unlockIOSAudioContext(userInitiated)
    stopIOSTts(false)
    const proxy = getIOSEventProxy()
    const t = cleanTtsText(text)
    if (!t || effectiveTtsVolume() <= 0) {
      patchAudio({ text: t, accent, playing: false, loading: false })
      return proxy
    }
    const token = iosTtsToken
    const abort = new AbortController()
    iosTtsAbort = abort
    patchAudio({ text: t, accent, playing: false, loading: true })
    window.setTimeout(() => {
      if (token === iosTtsToken && audioState.loading) patchAudio({ loading: false })
    }, 15000)
    void playIOSTts(text, accent, source, {
      token,
      abort,
      userInitiated,
      onError,
      showToast: userInitiated,
    })
    return proxy
  }
  const cued = cueTts(text, accent, source)
  return cued ? playCuedTts(cued, onError) : getTtsEl()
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
export function prefetchTts(text: string, accent: Accent = 2, source?: TtsSource): void {
  const url = ttsUrl(text, accent, source)
  if (!url || prefetchDone.has(url) || prefetchInflight.has(url) || prefetchQueued.has(url)) return
  const task = () => {
    prefetchQueued.delete(url)
    const promise = fetch(url)
      .then(async (response) => {
        if (response.ok) {
          // Headers alone do not warm the browser media cache on mobile.
          const buf = await response.arrayBuffer()
          if (isIOSAudioEnv()) rememberTtsBuffer(url, buf)
          prefetchDone.add(url)
        } else reportBrowserException('browser.audio.prefetch_failed', {
          stage: 'prefetch',
          audio_kind: 'tts',
          api_status: response.status,
        })
      })
      .catch(() => {
        reportBrowserException('browser.audio.prefetch_failed', {
          stage: 'prefetch',
          audio_kind: 'tts',
        })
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

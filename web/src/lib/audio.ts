/** 发音（有道 TTS → 百度兜底）与答对/答错/完成音效
 *
 * - 音量与静音控制：通过 audioSettings.ts 管理全局音量、音效音量、开关与系统静音键跟随。
 * - 非 iOS 端（Desktop / Android / 测试环境）：继续使用 HTMLAudioElement 并设置 .volume，
 *   保持原有原生媒体时序与预加载行为。
 * - iOS 端（Capacitor iOS & iOS Safari）：使用共享 AudioContext + GainNode 播放全部音效与 TTS，
 *   绝不调用 HTMLAudioElement.play()（避免 WebKit 将 AVAudioSession 抬升为 .playback 而无视侧边静音键）。
 */

import { toast } from './toast'
import { API_BASE } from './api'
import { reportBrowserException } from './userExceptionReporter'
import { getAudioSettings, subscribeAudioSettings } from './audioSettings'
import { isDeviceMuted, isIOSAudioEnv, restoreAmbientAudioSession, subscribeDeviceMute } from './nativeAudio'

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

/** 离线响度实测校准系数：correct(-13.6dB/0dB peak)、error(-29.3dB)、completion(-18.0dB) */
const SFX_CLIP_GAIN: Record<keyof typeof SFX_SRC, number> = {
  correct: 0.30,
  wrong: 1.0,
  completion: 0.50,
}

function clampUnit(value: number): number {
  return Math.max(0, Math.min(1, value))
}

export function effectiveSfxVolume(name: keyof typeof SFX_SRC): number {
  const settings = getAudioSettings()
  if (isDeviceMuted() || !settings.sfxEnabled) return 0
  return clampUnit(settings.masterVolume * settings.sfxVolume * SFX_CLIP_GAIN[name])
}

export function effectiveTtsVolume(): number {
  const settings = getAudioSettings()
  if (isDeviceMuted()) return 0
  return clampUnit(settings.masterVolume)
}

function reportPlaybackError(error: unknown, stage: string) {
  if (error instanceof DOMException && error.name === 'AbortError') return
  reportBrowserException(
    error instanceof DOMException && error.name === 'NotAllowedError'
      ? 'browser.audio.playback_blocked'
      : 'browser.audio.playback_failed',
    {
      stage,
      audio_kind: 'tts',
      error_name: error instanceof DOMException ? error.name : undefined,
    },
  )
}

/* ===== 共享 TTS AudioBuffer / ArrayBuffer 缓存（主要供 iOS Web Audio 使用） ===== */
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
let iosAudioCtx: AudioContext | null = null
let iosTtsGain: GainNode | null = null
let iosTtsSource: AudioBufferSourceNode | null = null
let iosTtsAbort: AbortController | null = null
let iosTtsToken = 0
let iosEventProxyEl: HTMLAudioElement | null = null
const iosSfxBufferCache = new Map<keyof typeof SFX_SRC, Promise<AudioBuffer | null>>()

function setIOSNavigatorAmbient() {
  if (typeof navigator === 'undefined') return
  const nav = navigator as Navigator & { audioSession?: { type: string } }
  try {
    if (nav.audioSession && nav.audioSession.type !== 'ambient') {
      nav.audioSession.type = 'ambient'
    }
  } catch {
    /* ignore */
  }
}

function getIOSEventProxy(): HTMLAudioElement {
  if (!iosEventProxyEl) iosEventProxyEl = new Audio()
  return iosEventProxyEl
}

function getIOSAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null
  setIOSNavigatorAmbient()
  if (!iosAudioCtx) {
    const Ctor = window.AudioContext || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Ctor) return null
    iosAudioCtx = new Ctor()
    iosTtsGain = iosAudioCtx.createGain()
    iosTtsGain.gain.value = effectiveTtsVolume()
    iosTtsGain.connect(iosAudioCtx.destination)
  }
  return iosAudioCtx
}

function unlockIOSAudioContext() {
  restoreAmbientAudioSession()
  const ctx = getIOSAudioContext()
  if (!ctx) return
  if (ctx.state === 'suspended') {
    void ctx.resume().catch(() => {})
  }
  for (const name of ['correct', 'wrong', 'completion'] as const) {
    void loadIOSSfxBuffer(name)
  }
}

function loadIOSSfxBuffer(name: keyof typeof SFX_SRC): Promise<AudioBuffer | null> {
  const cached = iosSfxBufferCache.get(name)
  if (cached) return cached
  const ctx = getIOSAudioContext()
  if (!ctx) return Promise.resolve(null)
  const promise = fetch(SFX_SRC[name])
    .then((res) => (res.ok ? res.arrayBuffer() : Promise.reject(new Error(`HTTP ${res.status}`))))
    .then((buf) => ctx.decodeAudioData(buf.slice(0)))
    .catch((err) => {
      iosSfxBufferCache.delete(name)
      reportPlaybackError(err, 'ios_sfx_decode')
      return null
    })
  iosSfxBufferCache.set(name, promise)
  return promise
}

async function fetchTtsArrayBuffer(url: string, signal?: AbortSignal): Promise<ArrayBuffer> {
  const cached = ttsArrayBufferCache.get(url)
  if (cached) {
    // 刷新 LRU
    rememberTtsBuffer(url, cached)
    return cached
  }
  const resp = await fetch(url, { signal })
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`)
  const buf = await resp.arrayBuffer()
  rememberTtsBuffer(url, buf)
  return buf
}

function playIOSSfx(name: keyof typeof SFX_SRC, signal?: AbortSignal, volumeOverride?: number): Promise<void> {
  const vol = volumeOverride ?? effectiveSfxVolume(name)
  if (vol <= 0 || signal?.aborted) return Promise.resolve()
  const ctx = getIOSAudioContext()
  if (!ctx) return Promise.resolve()
  if (ctx.state === 'suspended') {
    void ctx.resume().catch(() => {})
  }
  return new Promise((resolve) => {
    let settled = false
    let source: AudioBufferSourceNode | null = null
    const finish = () => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      signal?.removeEventListener('abort', finish)
      if (source) {
        source.onended = null
        try { source.stop() } catch { /* already stopped */ }
        source.disconnect()
      }
      resolve()
    }
    const timer = window.setTimeout(finish, 3000)
    signal?.addEventListener('abort', finish, { once: true })

    void loadIOSSfxBuffer(name).then((buffer) => {
      if (settled || signal?.aborted || !buffer) {
        finish()
        return
      }
      const gainValue = volumeOverride ?? effectiveSfxVolume(name)
      if (gainValue <= 0) {
        finish()
        return
      }
      const gain = ctx.createGain()
      gain.gain.value = gainValue
      source = ctx.createBufferSource()
      source.buffer = buffer
      source.connect(gain)
      gain.connect(ctx.destination)
      source.onended = finish
      try {
        source.start(0)
      } catch (err) {
        reportPlaybackError(err, 'ios_sfx_start')
        finish()
      }
    })
  })
}

function stopIOSTts(dispatchEnded = false) {
  iosTtsToken += 1
  iosTtsAbort?.abort()
  iosTtsAbort = null
  if (iosTtsSource) {
    const active = iosTtsSource
    iosTtsSource = null
    active.onended = null
    try { active.stop() } catch { /* ignore */ }
    active.disconnect()
  }
  if (dispatchEnded && iosEventProxyEl) {
    iosEventProxyEl.dispatchEvent(new Event('ended'))
  }
}

async function prepareIOSTtsBuffer(
  text: string,
  accent: Accent,
  source: TtsSource | undefined,
  signal: AbortSignal,
): Promise<{ buffer: AudioBuffer; text: string; accent: Accent } | null> {
  const ctx = getIOSAudioContext()
  const t = cleanTtsText(text)
  const url = ttsUrl(text, accent, source)
  if (!ctx || !t || !url) return null
  const raw = await fetchTtsArrayBuffer(url, signal)
  if (signal.aborted) return null
  const buffer = await ctx.decodeAudioData(raw.slice(0))
  if (signal.aborted) return null
  return { buffer, text: t, accent }
}

function startIOSTtsBuffer(
  prepared: { buffer: AudioBuffer; text: string; accent: Accent },
  token: number,
  onFinished?: () => void,
) {
  const ctx = getIOSAudioContext()
  if (!ctx || !iosTtsGain || token !== iosTtsToken) {
    onFinished?.()
    return
  }
  const vol = effectiveTtsVolume()
  if (vol <= 0) {
    patchAudio({ playing: false, loading: false })
    iosEventProxyEl?.dispatchEvent(new Event('ended'))
    onFinished?.()
    return
  }
  if (ctx.state === 'suspended') {
    void ctx.resume().catch(() => {})
  }
  iosTtsGain.gain.value = vol
  const src = ctx.createBufferSource()
  src.buffer = prepared.buffer
  src.connect(iosTtsGain)
  iosTtsSource = src
  patchAudio({ text: prepared.text, accent: prepared.accent, playing: true, loading: false })
  src.onended = () => {
    if (iosTtsSource === src) iosTtsSource = null
    src.disconnect()
    if (token === iosTtsToken) {
      patchAudio({ playing: false, loading: false })
      iosEventProxyEl?.dispatchEvent(new Event('ended'))
    }
    onFinished?.()
  }
  try {
    src.start(0)
  } catch (err) {
    if (iosTtsSource === src) iosTtsSource = null
    reportPlaybackError(err, 'ios_tts_start')
    patchAudio({ playing: false, loading: false })
    onFinished?.()
  }
}

if (typeof document !== 'undefined' && isIOSAudioEnv()) {
  const onFirstGesture = () => {
    document.removeEventListener('touchend', onFirstGesture)
    document.removeEventListener('click', onFirstGesture)
    unlockIOSAudioContext()
  }
  document.addEventListener('touchend', onFirstGesture, { passive: true })
  document.addEventListener('click', onFirstGesture)
}

/* ===== 非 iOS HTMLAudioElement 路径 ===== */
let ttsEl: HTMLAudioElement | null = null

function syncActiveVolumes() {
  const ttsVol = effectiveTtsVolume()
  if (ttsEl) {
    ttsEl.volume = ttsVol
    if (ttsVol <= 0 && !ttsEl.paused) {
      ttsEl.pause()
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

subscribeAudioSettings(syncActiveVolumes)
subscribeDeviceMute(syncActiveVolumes)

function getTtsEl(): HTMLAudioElement {
  if (isIOSAudioEnv()) return getIOSEventProxy()
  if (!ttsEl) {
    ttsEl = new Audio()
    ttsEl.preload = 'auto'
    ttsEl.volume = effectiveTtsVolume()
    // playing 前可能有 1-3s 的 Fish 合成等待；loading 由 speak()/stopAudio() 显式管理，
    // 'pause' 事件不碰 loading（旧一次播放的 pause 事件晚到时不能清掉新一次的加载态）
    ttsEl.addEventListener('playing', () => patchAudio({ playing: true, loading: false }))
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
    const unlock = () => {
      document.removeEventListener('touchend', unlock)
      document.removeEventListener('click', unlock)
      // 必须在真实手势事件内 play 才能解锁
      if (!ttsEl!.src) {
        ttsEl!.src = SILENCE_WAV
        ttsEl!.play().catch(() => { /* The first real play still gets a user-facing retry. */ })
      }
    }
    document.addEventListener('touchend', unlock, { passive: true })
    document.addEventListener('click', unlock)
  }
  return ttsEl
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
    unlockIOSAudioContext()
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
    idle.play().catch((error: unknown) => reportPlaybackError(error, 'sfx'))
  } else {
    const a = new Audio(SFX_SRC[name])
    a.volume = vol
    a.play().catch((error: unknown) => reportPlaybackError(error, 'sfx'))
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
    unlockIOSAudioContext()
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
      reportPlaybackError(error, 'answer_sfx')
      finish()
    })
  })
}

let previewTimer: number | undefined
/** 设置页音量滑块松手后试听提示音（绕过 sfxEnabled 禁用仅当 sfxEnabled=true 时或显式试听）。 */
export function previewSfxVolume() {
  window.clearTimeout(previewTimer)
  previewTimer = window.setTimeout(() => {
    const settings = getAudioSettings()
    if (isDeviceMuted() || !settings.sfxEnabled) return
    const vol = clampUnit(settings.masterVolume * settings.sfxVolume * SFX_CLIP_GAIN.correct)
    if (vol <= 0) return
    if (isIOSAudioEnv()) {
      unlockIOSAudioContext()
      void playIOSSfx('correct', undefined, vol)
      return
    }
    const a = new Audio(SFX_SRC.correct)
    a.volume = vol
    a.play().catch(() => {})
  }, 80)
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
    reportPlaybackError(error, 'tts_play')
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
    unlockIOSAudioContext()
    stopAudio()
    const token = ++iosTtsToken
    const t = cleanTtsText(text)
    const abort = new AbortController()
    iosTtsAbort = abort
    const onExternalAbort = () => abort.abort()
    signal.addEventListener('abort', onExternalAbort, { once: true })

    const preparedPromise = t && effectiveTtsVolume() > 0
      ? prepareIOSTtsBuffer(text, 2, undefined, abort.signal).catch(() => null)
      : Promise.resolve(null)

    if (correct !== null) await playSfx(correct ? 'correct' : 'wrong', signal)
    const prepared = await preparedPromise
    signal.removeEventListener('abort', onExternalAbort)
    if (signal.aborted || !prepared || token !== iosTtsToken || effectiveTtsVolume() <= 0) {
      if (token === iosTtsToken) patchAudio({ playing: false, loading: false })
      return
    }
    await new Promise<void>((resolve) => {
      let settled = false
      const finish = () => {
        if (settled) return
        settled = true
        window.clearTimeout(timer)
        signal.removeEventListener('abort', onAbort)
        resolve()
      }
      const onAbort = () => {
        stopIOSTts(false)
        patchAudio({ playing: false, loading: false })
        finish()
      }
      const timer = window.setTimeout(() => { stopAudio(); finish() }, 15000)
      signal.addEventListener('abort', onAbort, { once: true })
      startIOSTtsBuffer(prepared, token, finish)
    })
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
    unlockIOSAudioContext()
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
    void prepareIOSTtsBuffer(text, accent, source, abort.signal)
      .then((prepared) => {
        if (!prepared || token !== iosTtsToken || abort.signal.aborted) return
        startIOSTtsBuffer(prepared, token)
      })
      .catch((error: unknown) => {
        if (token !== iosTtsToken || abort.signal.aborted) return
        onError?.()
        reportPlaybackError(error, 'ios_tts_fetch')
        patchAudio({ playing: false, loading: false })
        toast('发音播放失败，请重试')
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

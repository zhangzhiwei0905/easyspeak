/** 发音（有道 TTS → 百度兜底）与答对/答错音效
 *
 * iOS Safari 策略：音频播放必须发生在用户手势内。学习流程中的「自动发音」
 * （曝光翻面、答对跟读）不在点击事件内，会被静默拦截。解决方案：
 * 共享一个 Audio 元素，在用户第一次触摸页面时用一段极短静音音频解锁它，
 * 之后对该元素的程序化播放不再受手势限制。
 */

import { toast } from './toast'
import { API_BASE } from './api'
import { reportBrowserException } from './userExceptionReporter'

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

/** 0 采样的静音 WAV，用于 iOS 解锁 */
const SILENCE_WAV =
  'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA='

let ttsEl: HTMLAudioElement | null = null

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

function getTtsEl(): HTMLAudioElement {
  if (!ttsEl) {
    ttsEl = new Audio()
    ttsEl.preload = 'auto'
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

/* ===== SFX（点击手势内触发，无需解锁） ===== */

const sfxPool: Record<'correct' | 'wrong', HTMLAudioElement[]> = {
  correct: [],
  wrong: [],
}

/** 音效文件名与语义名不一致（wrong 对应 error.mp3），集中映射 */
const SFX_SRC = {
  correct: '/audio/correct-20261110.mp3',
  wrong: '/audio/error-20261106.mp3',
  completion: '/audio/completion-20261110.mp3',
}

function sfx(name: 'correct' | 'wrong') {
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
    idle.currentTime = 0
    idle.play().catch((error: unknown) => reportPlaybackError(error, 'sfx'))
  } else {
    const a = new Audio(SFX_SRC[name])
    a.play().catch((error: unknown) => reportPlaybackError(error, 'sfx'))
  }
}

export const sfxCorrect = () => sfx('correct')
export const sfxWrong = () => sfx('wrong')

/** 顺序播放：等音效真正结束后立即 resolve（ended/error/3s 兜底）。
 * 使用去除多余静音尾巴的音效，让已预备的跟读发音自然衔接、不重叠。 */
export function playSfx(name: keyof typeof SFX_SRC, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) { resolve(); return }
    const a = new Audio(SFX_SRC[name])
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
  // Register the shared element's gesture unlock before this click bubbles.
  getTtsEl()
  stopAudio()
  // Let the document gesture unlock observe an empty/silent shared element first.
  // The target is cued before SFX ends so pronunciation can start without a
  // second network/decode setup delay.
  const preparedTarget = Promise.resolve().then(() => {
    if (signal.aborted || !text.trim()) return null
    return cueTts(text, 2)
  })
  if (correct !== null) await playSfx(correct ? 'correct' : 'wrong', signal)
  const cued = await preparedTarget
  if (signal.aborted || !cued) return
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
  const cued = cueTts(text, accent, source)
  return cued ? playCuedTts(cued, onError) : getTtsEl()
}

export function stopAudio() {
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
          await response.arrayBuffer()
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

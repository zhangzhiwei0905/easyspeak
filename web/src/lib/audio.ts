/** 发音（有道 TTS → 百度兜底）与答对/答错音效
 *
 * iOS Safari 策略：音频播放必须发生在用户手势内。学习流程中的「自动发音」
 * （曝光翻面、答对跟读）不在点击事件内，会被静默拦截。解决方案：
 * 共享一个 Audio 元素，在用户第一次触摸页面时用一段极短静音音频解锁它，
 * 之后对该元素的程序化播放不再受手势限制。
 */

import { toast } from './toast'
import { API_BASE } from './api'

export type Accent = 1 | 2
interface AudioState { text: string; accent: Accent; playing: boolean }
let audioState: AudioState = { text: '', accent: 2, playing: false }
const audioListeners = new Set<() => void>()
export const getAudioState = () => audioState
export const subscribeAudio = (listener: () => void) => {
  audioListeners.add(listener)
  return () => { audioListeners.delete(listener) }
}
function updateAudio(playing: boolean) {
  audioState = { ...audioState, playing }
  audioListeners.forEach((listener) => listener())
}

/** 0 采样的静音 WAV，用于 iOS 解锁 */
const SILENCE_WAV =
  'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA='

let ttsEl: HTMLAudioElement | null = null

function getTtsEl(): HTMLAudioElement {
  if (!ttsEl) {
    ttsEl = new Audio()
    ttsEl.preload = 'auto'
    ttsEl.addEventListener('playing', () => updateAudio(true))
    ttsEl.addEventListener('ended', () => updateAudio(false))
    ttsEl.addEventListener('pause', () => updateAudio(false))
    ttsEl.addEventListener('error', () => {
      updateAudio(false)
      if (audioState.text) toast('发音暂时不可用，请检查网络后重试')
    })
    const unlock = () => {
      document.removeEventListener('touchend', unlock)
      document.removeEventListener('click', unlock)
      // 必须在真实手势事件内 play 才能解锁
      if (!ttsEl!.src) {
        ttsEl!.src = SILENCE_WAV
        ttsEl!.play().catch(() => {})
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

function sfx(name: 'correct' | 'wrong') {
  const pool = sfxPool[name]
  if (pool.length === 0) {
    for (let i = 0; i < 2; i++) {
      const a = new Audio(`/audio/${name}.wav`)
      a.preload = 'auto'
      pool.push(a)
    }
  }
  const idle = pool.find((a) => a.paused)
  if (idle) {
    idle.currentTime = 0
    idle.play().catch(() => {})
  } else {
    const a = new Audio(`/audio/${name}.wav`)
    a.play().catch(() => {})
  }
}

export const sfxCorrect = () => sfx('correct')
export const sfxWrong = () => sfx('wrong')

/* ===== TTS ===== */

/** 学习文案清理：取 " / " 前半段，去尾部省略号 */
export function cleanTtsText(text: string): string {
  let t = text.split(' / ')[0].trim()
  t = t.replace(/[….]+$/, '')
  return t
}

/** 播放单词/短语发音；accent: 1 英式 / 2 美式
 * 走后端 /tts 代理（同源 + 服务器端换源兜底 + SW 可缓存） */
export function speak(text: string, accent: Accent = 2): HTMLAudioElement {
  const el = getTtsEl()
  el.pause()
  const t = cleanTtsText(text)
  if (!t) return el
  audioState = { text: t, accent, playing: false }
  updateAudio(false)
  el.src = `${API_BASE}/tts?text=${encodeURIComponent(t)}&type=${accent}`
  el.play().catch((error: unknown) => {
    updateAudio(false)
    if (error instanceof DOMException && error.name === 'AbortError') return
    toast(error instanceof DOMException && error.name === 'NotAllowedError'
      ? '轻触发音按钮开始播放' : '发音播放失败，请重试')
  })
  return el
}

export function stopAudio() {
  ttsEl?.pause()
}

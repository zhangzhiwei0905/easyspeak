/** 发音（有道 TTS → 百度兜底）与答对/答错音效
 *
 * iOS Safari 策略：音频播放必须发生在用户手势内。学习流程中的「自动发音」
 * （曝光翻面、答对跟读）不在点击事件内，会被静默拦截。解决方案：
 * 共享一个 Audio 元素，在用户第一次触摸页面时用一段极短静音音频解锁它，
 * 之后对该元素的程序化播放不再受手势限制。
 */

export type Accent = 1 | 2

/** 0 采样的静音 WAV，用于 iOS 解锁 */
const SILENCE_WAV =
  'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA='

let ttsEl: HTMLAudioElement | null = null

function getTtsEl(): HTMLAudioElement {
  if (!ttsEl) {
    ttsEl = new Audio()
    ttsEl.preload = 'auto'
    const unlock = () => {
      document.removeEventListener('touchend', unlock)
      document.removeEventListener('click', unlock)
      // 必须在真实手势事件内 play 才能解锁
      ttsEl!.src = SILENCE_WAV
      ttsEl!.play().catch(() => {})
    }
    document.addEventListener('touchend', unlock, { passive: true })
    document.addEventListener('click', unlock)
  }
  return ttsEl
}

/* ===== SFX（点击手势内触发，无需解锁） ===== */

let sfxPool: Record<'correct' | 'wrong', HTMLAudioElement[]> = {
  correct: [],
  wrong: [],
}

function sfx(name: 'correct' | 'wrong') {
  let pool = sfxPool[name]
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

/** 播放单词/短语发音；accent: 1 英式 / 2 美式 */
export function speak(text: string, accent: Accent = 2): HTMLAudioElement {
  const el = getTtsEl()
  el.pause()
  const t = cleanTtsText(text)
  if (!t) return el

  const youdao = `https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(t)}&type=${accent}`
  const baidu = `https://fanyi.baidu.com/gettts?lan=en&text=${encodeURIComponent(t)}&spd=2&source=web`

  // 兜底：换源后用同一元素重试（新元素在异步回调里会被 iOS 拦截）
  let triedFallback = false
  el.onerror = () => {
    if (triedFallback) return
    triedFallback = true
    el.src = baidu
    el.play().catch(() => {})
  }
  el.src = youdao
  el.play().catch(() => {})
  return el
}

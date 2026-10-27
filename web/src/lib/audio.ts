/** 发音（有道 TTS → 百度兜底）与答对/答错音效 */

export type Accent = 1 | 2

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

let lastAudio: HTMLAudioElement | null = null

/** 学习文案清理：取 " / " 前半段，去尾部省略号 */
export function cleanTtsText(text: string): string {
  let t = text.split(' / ')[0].trim()
  t = t.replace(/[….]+$/, '')
  return t
}

/** 播放单词/短语发音；accent: 1 英式 / 2 美式 */
export function speak(text: string, accent: Accent = 2): HTMLAudioElement {
  if (lastAudio) {
    lastAudio.pause()
    lastAudio = null
  }
  const t = cleanTtsText(text)
  const audio = new Audio(
    `https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(t)}&type=${accent}`,
  )
  audio.onerror = () => {
    const fallback = new Audio(
      `https://fanyi.baidu.com/gettts?lan=en&text=${encodeURIComponent(t)}&spd=2&source=web`,
    )
    fallback.play().catch(() => {})
    lastAudio = fallback
  }
  audio.play().catch(() => {})
  lastAudio = audio
  return audio
}

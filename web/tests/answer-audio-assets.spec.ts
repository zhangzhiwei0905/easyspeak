import { test, expect } from '@playwright/test'
import { choice, mockApp } from './fixtures'

/** Audible, deterministic TTS substitute. Never call an upstream speech service. */
function narrationWav() {
  const rate = 24000
  const samples = Math.round(rate * 0.24)
  const wav = Buffer.alloc(44 + samples * 2)
  wav.write('RIFF', 0)
  wav.writeUInt32LE(wav.length - 8, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(rate, 24)
  wav.writeUInt32LE(rate * 2, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(samples * 2, 40)
  for (let i = 0; i < samples; i++) {
    const fade = Math.min(1, i / 240, (samples - 1 - i) / 240)
    wav.writeInt16LE(Math.round(8000 * fade * Math.sin(2 * Math.PI * 440 * i / rate)), 44 + i * 2)
  }
  return wav
}

test('decoded feedback assets retain their body without a long quiet ending', async ({ page }) => {
  await mockApp(page)
  await page.goto('/quiz-play?mode=theme&category=life')
  const measured = await page.evaluate(async () => {
    const context = new AudioContext()
    try {
      const result: Record<string, { duration: number; quietTail: number; peak: number }> = {}
      for (const file of ['correct.mp3', 'correct-20261110.mp3', 'error-20261106.mp3']) {
        const response = await fetch(`/audio/${file}`)
        if (!response.ok) throw new Error(`Missing feedback audio: ${file}`)
        const audio = await context.decodeAudioData(await response.arrayBuffer())
        let peak = 0
        let quietRun = 0
        let longestQuietRun = 0
        const channels = Array.from({ length: audio.numberOfChannels }, (_, channel) => audio.getChannelData(channel))
        for (let i = 0; i < audio.length; i++) {
          const amplitude = Math.max(...channels.map((pcm) => Math.abs(pcm[i])))
          peak = Math.max(peak, amplitude)
          quietRun = i > audio.length / 2 && amplitude <= 0.01 ? quietRun + 1 : 0
          longestQuietRun = Math.max(longestQuietRun, quietRun)
        }
        result[file] = {
          duration: audio.duration,
          // Longest quiet run in the ending: a brief codec click must not hide
          // a several-hundred-millisecond silence before that click.
          quietTail: longestQuietRun / audio.sampleRate,
          peak,
        }
      }
      return result
    } finally {
      await context.close()
    }
  })
  console.info('Decoded SFX measurements', JSON.stringify(measured))
  const original = measured['correct.mp3']
  const correct = measured['correct-20261110.mp3']
  const wrong = measured['error-20261106.mp3']
  expect(original.duration).toBeGreaterThan(1.25)
  expect(original.quietTail).toBeGreaterThan(0.25)
  expect(correct.duration).toBeGreaterThan(0.95)
  expect(correct.duration).toBeLessThan(1.02)
  expect(original.duration - correct.duration).toBeGreaterThan(0.3)
  expect(correct.quietTail).toBeLessThan(0.1)
  expect(correct.peak).toBeGreaterThan(0.1)
  expect(wrong.duration).toBeLessThan(0.36)
  expect(wrong.quietTail).toBeLessThan(0.1)
})

for (const correct of [true, false]) {
  for (const target of ['barista', 'For here or to go?']) {
    test(`real ${correct ? 'correct' : 'wrong'} SFX immediately hands off to ${target}`, async ({ page }) => {
      await mockApp(page)
      await page.route('**/api/v1/tts?*', (route) => route.fulfill({ contentType: 'audio/wav', body: narrationWav() }))
      await page.route('**/api/v1/quiz/generate', (route) => route.fulfill({ json: [
        { ...choice, tts_text: target }, { ...choice, question_id: 2 },
      ] }))
      await page.addInitScript(() => {
        const marks: { src: string; event: string; time: number; readyState: number }[] = []
        Object.assign(window, { realAudioMarks: marks })
        const originalPlay = HTMLMediaElement.prototype.play
        const originalLoad = HTMLMediaElement.prototype.load
        HTMLMediaElement.prototype.load = function () {
          marks.push({ src: this.src, event: 'load', time: performance.now(), readyState: this.readyState })
          originalLoad.call(this)
        }
        HTMLMediaElement.prototype.play = function () {
          const src = this.src
          if (src.includes('/audio/') || src.includes('/tts?')) {
            marks.push({ src, event: 'play', time: performance.now(), readyState: this.readyState })
            for (const event of ['playing', 'ended', 'error']) {
              this.addEventListener(event, () => {
                marks.push({ src, event, time: performance.now(), readyState: this.readyState })
              }, { once: true, capture: true })
            }
          }
          return originalPlay.call(this)
        }
      })
      await page.goto('/quiz-play?mode=theme&category=life')
      await expect(page.locator('.qplay-meta')).toContainText('1 / 2')
      await page.locator('.opt').nth(correct ? 0 : 1).click()
      await page.getByRole('button', { name: '确认答案', exact: true }).click()
      const sound = correct ? '/audio/correct-20261110.mp3' : '/audio/error-20261106.mp3'
      await expect.poll(async () => {
        const current = await page.evaluate(() =>
          (window as typeof window & { realAudioMarks: { src: string; event: string }[] }).realAudioMarks)
        return (
          current.some((mark) => mark.src.endsWith(sound) && mark.event === 'ended')
          && current.some((mark) => mark.src.includes('/tts?') && mark.event === 'ended')
        )
      }).toBe(true)
      const next = page.getByRole('button', { name: '下一题', exact: true })
      await next.evaluate((button: HTMLButtonElement) => { button.click(); button.click() })
      await expect(page.locator('.qplay-meta')).toContainText('2 / 2')
      const marks = await page.evaluate(() =>
        (window as typeof window & { realAudioMarks: { src: string; event: string; time: number; readyState: number }[] }).realAudioMarks)
      const sfxPlay = marks.find((mark) => mark.src.endsWith(sound) && mark.event === 'play')
      const sfxEnd = marks.find((mark) => mark.src.endsWith(sound) && mark.event === 'ended')
      expect(sfxPlay).toBeTruthy()
      expect(sfxEnd, 'real MP3 must end successfully, not use the timeout fallback').toBeTruthy()
      const pronunciation = marks.filter((mark) => mark.src.includes('/tts?') && mark.event === 'play')
      expect(pronunciation).toHaveLength(1)
      expect(new URL(pronunciation[0].src).searchParams.get('text')).toBe(target)
      expect(pronunciation[0].readyState).toBeGreaterThanOrEqual(3)
      const cued = marks.find((mark) => mark.src === pronunciation[0].src && mark.event === 'load')!
      const audible = marks.find((mark) => mark.src === pronunciation[0].src && mark.event === 'playing')!
      expect(cued.time).toBeLessThan(pronunciation[0].time)
      if (correct) {
        expect(pronunciation[0].time - sfxPlay!.time).toBeGreaterThanOrEqual(350)
        expect(pronunciation[0].time - sfxPlay!.time).toBeLessThan(850)
        expect(pronunciation[0].time).toBeLessThan(sfxEnd!.time)
        expect(audible.time - pronunciation[0].time).toBeLessThan(150)
      } else {
        expect(pronunciation[0].time).toBeGreaterThanOrEqual(sfxEnd!.time)
        expect(pronunciation[0].time - sfxEnd!.time).toBeLessThan(100)
        expect(audible.time - sfxEnd!.time).toBeLessThan(150)
      }
      expect(marks.some((mark) => mark.src === pronunciation[0].src && mark.event === 'ended')).toBe(true)
      expect(marks.filter((mark) => mark.event === 'error')).toHaveLength(0)
      console.info('Native audio handoff', JSON.stringify({
        correct,
        target,
        sfxOverlapMs: pronunciation[0].time - sfxPlay!.time,
        playingLagMs: audible.time - pronunciation[0].time,
      }))
    })
  }
}

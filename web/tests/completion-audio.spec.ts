import { test, expect, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { choice, mockApp, review } from './fixtures'

const completion = '/audio/completion-20261209.mp3'
type Mark = { src: string; event: string; time: number }
type CompletionMode = 'normal' | 'denied' | 'error' | 'stalled' | 'native'

async function trackMedia(page: Page, mode: CompletionMode = 'normal') {
  await page.addInitScript(({ completion, mode }) => {
    const marks: Mark[] = []
    Object.assign(window, { completionMarks: marks })
    const timers = new WeakMap<HTMLMediaElement, number>()
    const nativePlay = HTMLMediaElement.prototype.play
    const nativePause = HTMLMediaElement.prototype.pause
    HTMLMediaElement.prototype.play = function () {
      const src = this.src
      marks.push({ src, event: 'play', time: performance.now() })
      const isCompletion = src.endsWith(completion)
      if (isCompletion && mode === 'native') {
        this.addEventListener('ended', () => marks.push({ src, event: 'ended', time: performance.now() }), { once: true, capture: true })
        return nativePlay.call(this)
      }
      if (isCompletion && mode === 'denied') return Promise.reject(new DOMException('blocked', 'NotAllowedError'))
      if (isCompletion && mode === 'stalled') return new Promise<void>(() => {})
      clearTimeout(timers.get(this))
      this.dispatchEvent(new Event('playing'))
      timers.set(this, window.setTimeout(() => {
        const event = isCompletion && mode === 'error' ? 'error' : 'ended'
        marks.push({ src, event, time: performance.now() })
        this.dispatchEvent(new Event(event))
      }, isCompletion ? 900 : src.includes('/tts?') ? 180 : 60))
      return Promise.resolve()
    }
    HTMLMediaElement.prototype.pause = function () {
      marks.push({ src: this.src, event: 'pause', time: performance.now() })
      clearTimeout(timers.get(this))
      nativePause.call(this)
    }
  }, { completion, mode })
}

const marks = (page: Page) => page.evaluate(() =>
  (window as typeof window & { completionMarks: Mark[] }).completionMarks)
const completionPlays = async (page: Page) => (await marks(page)).filter((m) => m.src.endsWith(completion) && m.event === 'play')

async function answerChoice(page: Page, label: string) {
  await page.locator('.opt').filter({ hasText: '咖啡师' }).click()
  await page.getByRole('button', { name: label, exact: true }).click()
}

async function finishLearning(page: Page) {
  await page.getByRole('button', { name: '继续', exact: true }).click()
  for (let stage = 0; stage < 2; stage++) {
    await page.locator('.opt').filter({ hasText: '咖啡师' }).click()
    await page.locator('.focus-actions button').click()
    await page.locator('.focus-actions button').click()
  }
  const beforeReveal = (await marks(page)).filter((m) => m.src.includes('/tts?') && m.event === 'ended').length
  await page.getByRole('button', { name: '揭示答案', exact: true }).click()
  await expect.poll(async () =>
    (await marks(page)).filter((m) => m.src.includes('/tts?') && m.event === 'ended').length
  ).toBeGreaterThan(beforeReveal)
  await page.getByRole('button', { name: '记住了', exact: true }).evaluate((button: HTMLButtonElement) => { button.click(); button.click() })
}

async function startQuiz(page: Page) {
  await page.route('**/api/v1/quiz/generate', (route) => route.fulfill({ json: [choice] }))
  await page.goto('/quiz-play?mode=theme')
  await answerChoice(page, '确认答案')
  await expect.poll(async () => {
    const m = await marks(page)
    return (
      m.some((item) => item.src.endsWith('/audio/correct-20261110.mp3') && item.event === 'ended')
      && m.some((item) => item.src.includes('/tts?') && item.event === 'ended')
    )
  }).toBe(true)
  await page.getByRole('button', { name: '查看结果', exact: true }).evaluate((button: HTMLButtonElement) => { button.click(); button.click() })
}

async function startReview(page: Page) {
  await page.goto('/practice/review')
  await page.getByRole('button', { name: '开始复习', exact: true }).click()
  const beforeSubmit = (await marks(page)).filter((m) => m.src.includes('/tts?') && m.event === 'ended').length
  await answerChoice(page, '提交答案')
  await expect.poll(async () =>
    (await marks(page)).filter((m) => m.src.includes('/tts?') && m.event === 'ended').length
  ).toBeGreaterThan(beforeSubmit)
  await page.getByRole('button', { name: '继续', exact: true }).evaluate((button: HTMLButtonElement) => { button.click(); button.click() })
}

for (const endpoint of ['progress', 'report']) {
  test(`Learn completion waits for both acknowledgements and ${endpoint} retry, never reload/render`, async ({ page }) => {
    const calls = await mockApp(page)
    await trackMedia(page)
    let attempts = 0
    await page.route(`**/api/v1/learn/${endpoint}`, (route) => {
      attempts++
      return attempts === 1 ? route.fulfill({ status: 503, json: { detail: 'not saved' } }) : route.fulfill({ json: { ok: true } })
    })
    await page.goto('/learn/1/word')
    await finishLearning(page)
    await expect(page.getByText('学习记录保存失败', { exact: false })).toBeVisible()
    expect(await completionPlays(page)).toHaveLength(0)
    await page.getByRole('button', { name: '重试', exact: true }).click()
    await expect(page.getByText('学习记录已保存', { exact: true })).toBeVisible()
    await expect.poll(() => completionPlays(page).then((plays) => plays.length)).toBe(1)
    const events = await marks(page)
    const lastNarrationEnd = events.filter((m) => m.src.includes('/tts?') && m.event === 'ended').at(-1)!
    expect(lastNarrationEnd.time).toBeLessThanOrEqual((await completionPlays(page))[0].time)
    // Report animation updates and viewport re-renders cannot emit another completion.
    await page.setViewportSize({ width: 390, height: 844 })
    await page.waitForTimeout(1100)
    expect(await completionPlays(page)).toHaveLength(1)
    expect(attempts).toBe(2)
    if (endpoint === 'report') expect(calls.filter((call) => call.path === '/learn/progress')).toHaveLength(1)
    await page.reload()
    await page.waitForTimeout(250)
    expect(await completionPlays(page)).toHaveLength(0)
  })
}

test('Review saves each item but sounds only after the final saved answer and narration', async ({ page }) => {
  await mockApp(page)
  await trackMedia(page)
  await page.route('**/api/v1/review/due*', (route) => route.fulfill({ json: { items: [review, { ...review, id: 2 }] } }))
  let saves = 0
  await page.route('**/api/v1/review/complete', (route) => {
    saves++
    return saves === 2 ? route.fulfill({ status: 503, json: { detail: 'not saved' } }) : route.fulfill({ json: { updated: 1 } })
  })
  await startReview(page)
  await expect(page.getByRole('button', { name: '提交答案', exact: true })).toBeVisible()
  expect(saves).toBe(1)
  expect(await completionPlays(page)).toHaveLength(0)
  const beforeSubmit = (await marks(page)).filter((m) => m.src.includes('/tts?') && m.event === 'ended').length
  await answerChoice(page, '提交答案')
  await expect.poll(async () =>
    (await marks(page)).filter((m) => m.src.includes('/tts?') && m.event === 'ended').length
  ).toBeGreaterThan(beforeSubmit)
  await page.getByRole('button', { name: '继续', exact: true }).click()
  await expect(page.getByText('保存失败，答案已保留，请重试', { exact: true })).toBeVisible()
  expect(await completionPlays(page)).toHaveLength(0)
  await page.getByRole('button', { name: '重试保存', exact: true }).click()
  await expect(page.getByText('复习完成！', { exact: true })).toBeVisible()
  expect(await completionPlays(page)).toHaveLength(1)
  const events = await marks(page)
  expect(events.filter((m) => m.src.includes('/tts?') && m.event === 'ended').at(-1)!.time)
    .toBeLessThanOrEqual((await completionPlays(page))[0].time)
  await page.waitForTimeout(1100)
  expect(await completionPlays(page)).toHaveLength(1)
})

test('Review cancels on summary exit and new rounds get a new once-only owner', async ({ page }) => {
  await mockApp(page)
  await trackMedia(page, 'stalled')
  await startReview(page)
  await expect(page.getByText('复习完成！', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '再来一轮', exact: true }).click()
  await expect(page.getByRole('button', { name: '提交答案', exact: true })).toBeVisible()
  expect((await marks(page)).filter((m) => m.src.endsWith(completion) && m.event === 'pause')).toHaveLength(1)
  await answerChoice(page, '提交答案')
  await page.getByRole('button', { name: '继续', exact: true }).click()
  await expect(page.getByText('复习完成！', { exact: true })).toBeVisible()
  expect(await completionPlays(page)).toHaveLength(2)
  await page.getByRole('button', { name: '返回', exact: true }).click()
  await expect(page.getByRole('button', { name: '开始复习', exact: true })).toBeVisible()
  expect((await marks(page)).filter((m) => m.src.endsWith(completion) && m.event === 'pause')).toHaveLength(2)
})

test('Quiz owns saved completion before route handoff; no history/reload playback', async ({ page }) => {
  const calls = await mockApp(page)
  await trackMedia(page)
  await startQuiz(page)
  await expect.poll(() => completionPlays(page).then((plays) => plays.length)).toBe(1)
  await expect(page).toHaveURL(/quiz-play/)
  const pending = await marks(page)
  const sfxEnd = pending.find((m) => m.src.endsWith('/audio/correct-20261110.mp3') && m.event === 'ended')!
  const ttsPlay = pending.find((m) => m.src.includes('/tts?') && m.event === 'play')!
  const ttsEnd = pending.find((m) => m.src.includes('/tts?') && m.event === 'ended')!
  expect(ttsPlay.time).toBeGreaterThanOrEqual(sfxEnd.time)
  expect((await completionPlays(page))[0].time).toBeGreaterThanOrEqual(ttsEnd.time)
  await expect(page).toHaveURL(/quiz-result/)
  const events = await marks(page)
  expect(events.some((m) => m.src.endsWith(completion) && m.event === 'ended')).toBe(true)
  expect(calls.filter((call) => call.path === '/quiz/submit')).toHaveLength(1)
  await page.setViewportSize({ width: 390, height: 844 })
  expect(await completionPlays(page)).toHaveLength(1)
  await page.reload()
  await expect(page.locator('.result-hero')).toBeVisible()
  expect(await completionPlays(page)).toHaveLength(0)
  await page.goBack()
  await page.goForward()
  expect(await completionPlays(page)).toHaveLength(0)
})

test('Quiz failed submit is quiet; successful retry emits one completion without replaying narration', async ({ page }) => {
  await mockApp(page)
  await trackMedia(page)
  let saves = 0
  await page.route('**/api/v1/quiz/submit', (route) => {
    saves++
    return saves === 1 ? route.fulfill({ status: 503, json: { detail: 'not saved' } }) : route.fulfill({ json: { total: 1, correct: 1, accuracy: 100, details: [] } })
  })
  await startQuiz(page)
  await expect(page.getByRole('button', { name: '重试交卷', exact: true })).toBeVisible()
  expect(await completionPlays(page)).toHaveLength(0)
  await page.getByRole('button', { name: '重试交卷', exact: true }).click()
  await expect(page).toHaveURL(/quiz-result/)
  expect(saves).toBe(2)
  expect(await completionPlays(page)).toHaveLength(1)
  expect((await marks(page)).filter((m) => m.src.includes('/tts?') && m.event === 'play')).toHaveLength(1)
})

for (const mode of ['denied', 'error', 'stalled'] as const) {
  test(`completion ${mode} is bounded and fail-open, never replays on result`, async ({ page }) => {
    await mockApp(page)
    await trackMedia(page, mode)
    await startQuiz(page)
    await expect(page).toHaveURL(/quiz-result/, { timeout: 5000 })
    expect(await completionPlays(page)).toHaveLength(1)
    expect((await marks(page)).filter((m) => m.src.endsWith(completion) && m.event === 'pause')).toHaveLength(1)
  })
}

test('exit during Quiz completion cancels media and prevents its late navigation', async ({ page }) => {
  await mockApp(page)
  await trackMedia(page, 'stalled')
  await startQuiz(page)
  await expect.poll(() => completionPlays(page).then((plays) => plays.length)).toBe(1)
  await page.locator('.navbar__back').click()
  await page.getByRole('button', { name: '退出', exact: true }).click()
  await expect(page).toHaveURL(/practice\/quiz/)
  await page.waitForTimeout(3200)
  await expect(page).toHaveURL(/practice\/quiz/)
  expect((await marks(page)).filter((m) => m.src.endsWith(completion) && m.event === 'pause')).toHaveLength(1)
})

for (const flow of ['quiz', 'learn', 'review'] as const) {
  test(`${flow} late save acknowledgement after exit cannot play completion`, async ({ page }) => {
    await mockApp(page)
    await trackMedia(page)
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    let requested = false
    const endpoint = flow === 'quiz' ? '/quiz/submit' : flow === 'learn' ? '/learn/report' : '/review/complete'
    await page.route(`**/api/v1${endpoint}`, async (route) => {
      requested = true
      await gate
      await route.fulfill({ json: { total: 1, correct: 1, accuracy: 100, details: [], ok: true, updated: 1 } })
    })
    if (flow === 'quiz') await startQuiz(page)
    else if (flow === 'learn') { await page.goto('/learn/1/word'); await finishLearning(page) }
    else await startReview(page)
    await expect.poll(() => requested).toBe(true)
    // A real SPA route change unmounts the owner without resetting the marks.
    await page.evaluate(() => { history.pushState({}, '', '/practice/quiz'); dispatchEvent(new PopStateEvent('popstate')) })
    await expect(page.getByRole('button', { name: /闪电测验/ })).toBeVisible()
    release()
    await page.waitForTimeout(350)
    expect(await completionPlays(page)).toHaveLength(0)
    await expect(page).toHaveURL(/practice\/quiz/)
  })
}

test('real completion MP3 decodes, plays to ended, and retains legacy asset URLs', async ({ page }) => {
  await mockApp(page)
  await trackMedia(page, 'native')
  await startReview(page)
  await expect.poll(async () => (await marks(page)).some((m) => m.src.endsWith(completion) && m.event === 'ended')).toBe(true)
  const decoded = await page.evaluate(async (completion) => {
    const context = new AudioContext()
    try {
      const response = await fetch(completion)
      const bytes = await response.arrayBuffer()
      const audio = await context.decodeAudioData(bytes.slice(0))
      const channels = Array.from({ length: audio.numberOfChannels }, (_, channel) => audio.getChannelData(channel))
      let peak = 0
      let lastAboveSilence = 0
      for (let i = 0; i < audio.length; i++) {
        const amplitude = Math.max(...channels.map((channel) => Math.abs(channel[i])))
        peak = Math.max(peak, amplitude)
        if (amplitude > 0.001) lastAboveSilence = i
      }
      const legacy = await Promise.all(['correct.mp3', 'correct-20261110.mp3', 'error.mp3', 'error-20261106.mp3', 'completion-20261110.mp3'].map(async (file) => (await fetch(`/audio/${file}`)).status))
      return { duration: audio.duration, peak, quietTail: audio.duration - lastAboveSilence / audio.sampleRate, legacy }
    } finally { await context.close() }
  }, completion)
  expect(decoded.duration).toBeGreaterThanOrEqual(1.36)
  expect(decoded.duration).toBeLessThanOrEqual(1.43)
  expect(decoded.peak).toBeGreaterThan(0.1)
  expect(decoded.quietTail).toBeLessThan(0.16)
  expect(decoded.legacy).toEqual([200, 200, 200, 200, 200])
})

test('completion asset checksum and transformation match secret-free provenance and explicit precache', async () => {
  const provenance = JSON.parse(await readFile('../design/achievement-redesign/completion-sfx-demo-20261209/v3/provenance/v3-01-morning-triumph.json', 'utf8'))
  const raw = await readFile('../design/achievement-redesign/completion-sfx-demo-20261209/v3/raw/v3-01-morning-triumph.mp3')
  const asset = await readFile(`public${completion}`)
  expect(createHash('sha256').update(raw).digest('hex')).toBe(provenance.sha256)
  expect(createHash('sha256').update(asset).digest('hex')).toBe(provenance.processing.sha256)
  expect(provenance.processing.decoded_duration_seconds).toBe(1.379)
  expect(provenance.request.model_id).toBe('eleven_text_to_sound_v3')
  expect(provenance.request.loop).toBe(false)
  const config = await readFile('vite.config.ts', 'utf8')
  for (const file of ['audio/completion-20261209.mp3', 'audio/completion-20261110.mp3', 'audio/correct.mp3', 'audio/correct-20261110.mp3', 'audio/error.mp3', 'audio/error-20261106.mp3']) expect(config).toContain(`'${file}'`)
})

test('clicking Continue early during answer audio cancels SFX/TTS and plays completion once', async ({ page }) => {
  await mockApp(page)
  await trackMedia(page, 'stalled')
  await page.route('**/api/v1/quiz/generate', (route) => route.fulfill({ json: [choice] }))
  await page.goto('/quiz-play?mode=theme')
  await answerChoice(page, '确认答案')
  await expect.poll(async () => (await marks(page)).some((m) => m.src.endsWith('/audio/correct-20261110.mp3') && m.event === 'play')).toBe(true)
  await page.getByRole('button', { name: '查看结果', exact: true }).click()
  await expect(page).toHaveURL(/quiz-result/, { timeout: 5000 })
  expect(await completionPlays(page)).toHaveLength(1)
  expect((await marks(page)).some((m) => m.event === 'pause')).toBe(true)
})

test('Learn check-in and Review play the exact same completion SFX asset', async ({ page }) => {
  await mockApp(page)
  await trackMedia(page)
  await page.goto('/learn/1/phrase')
  await finishLearning(page)
  await expect(page.getByText('今日打卡完成', { exact: true })).toBeVisible()
  await expect.poll(() => completionPlays(page).then((plays) => plays.length)).toBe(1)
  const learnPlay = (await completionPlays(page))[0]

  await startReview(page)
  await expect(page.getByText('复习完成！', { exact: true })).toBeVisible()
  await expect.poll(() => completionPlays(page).then((plays) => plays.length)).toBe(1)
  const reviewPlay = (await completionPlays(page))[0]

  expect(new URL(learnPlay.src).pathname).toBe(completion)
  expect(new URL(reviewPlay.src).pathname).toBe(completion)
  expect(reviewPlay.src).toBe(learnPlay.src)
})

import { test, expect, type Page } from '@playwright/test'
import { choice, mockApp, content } from './fixtures'
import { formatDateTime } from '../src/lib/format'

async function mockMedia(page: Page) {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.addInitScript(() => {
    const marks: { src: string; event: string; time: number }[] = []
    Object.assign(window, { mediaMarks: marks })
    const timers = new WeakMap<HTMLMediaElement, number>()
    const nativeLoad = HTMLMediaElement.prototype.load
    HTMLMediaElement.prototype.load = function () {
      marks.push({ src: this.src, event: 'load', time: performance.now() })
      nativeLoad.call(this)
    }
    HTMLMediaElement.prototype.play = function () {
      const src = this.src
      marks.push({ src, event: 'play', time: performance.now() })
      if ((window as typeof window & { rejectTts?: boolean }).rejectTts && src.includes('/tts?')) {
        return Promise.reject(new DOMException('blocked', 'NotAllowedError'))
      }
      if ((window as typeof window & { eventErrorTts?: boolean }).eventErrorTts && src.includes('/tts?')) {
        this.dispatchEvent(new Event('error'))
        return Promise.resolve()
      }
      const stallText = (window as typeof window & { stallTtsText?: string }).stallTtsText
      if (((window as typeof window & { stallTts?: boolean }).stallTts && src.includes('/tts?'))
        || (stallText && new URL(src).searchParams.get('text') === stallText)) {
        return new Promise<void>(() => {})
      }
      const old = timers.get(this)
      if (old) clearTimeout(old)
      this.dispatchEvent(new Event('playing'))
      timers.set(this, window.setTimeout(() => {
        marks.push({ src, event: 'ended', time: performance.now() })
        this.dispatchEvent(new Event('ended'))
      }, src.includes('/tts?') ? ((window as typeof window & { ttsDurationMs?: number }).ttsDurationMs ?? 700) : 200))
      return Promise.resolve()
    }
    HTMLMediaElement.prototype.pause = function () {
      clearTimeout(timers.get(this))
      this.dispatchEvent(new Event('pause'))
    }
  })
}

const mediaMarks = (page: Page) => page.evaluate(() =>
  (window as typeof window & { mediaMarks: { src: string; event: string; time: number }[] }).mediaMarks)

for (const correct of [true, false]) {
  test(`quiz ${correct ? 'correct' : 'wrong'} feedback plays SFX then cued TTS and single-advances`, async ({ page }) => {
    await mockApp(page)
    await mockMedia(page)
    await page.goto('/quiz-play?mode=theme&category=life')
    await expect(page.locator('.qplay-meta')).toContainText('1 / 2')
    await page.locator('.opt').nth(correct ? 0 : 1).click()
    await page.getByRole('button', { name: '确认答案', exact: true }).click()
    await expect.poll(async () => (await mediaMarks(page))
      .some((m) => m.event === 'ended' && m.src.includes('/tts?'))).toBe(true)
    const next = page.getByRole('button', { name: '下一题', exact: true })
    await next.evaluate((button: HTMLButtonElement) => { button.click(); button.click() })
    await expect(page.locator('.qplay-meta')).toContainText('2 / 2')
    const marks = await mediaMarks(page)
    const sfx = marks.find((m) => m.event === 'play' && m.src.includes(correct ? 'correct-20261110.mp3' : 'error-20261106.mp3'))!
    const sfxEnd = marks.find((m) => m.event === 'ended' && m.src === sfx.src)!
    const pronunciation = marks.filter((m) => m.event === 'play' && m.src.includes('/tts?'))
    expect(pronunciation).toHaveLength(1)
    expect(pronunciation[0].src).toContain('text=barista')
    const preparedPronunciation = marks.find((m) => m.event === 'load' && m.src === pronunciation[0].src)
    expect(preparedPronunciation).toBeTruthy()
    expect(preparedPronunciation!.time).toBeLessThan(sfxEnd.time)
    expect(pronunciation[0].time).toBeGreaterThanOrEqual(sfxEnd.time)
    expect(pronunciation[0].time - sfxEnd.time).toBeLessThan(100)
    expect(marks.some((m) => m.src === pronunciation[0].src && m.event === 'ended')).toBe(true)
    await expect(page.getByText('已答对 1 题')).toHaveCount(0)
  })
}

test('audio rejection releases queued Continue and exit cancels queued narration', async ({ page }) => {
  await mockApp(page)
  await mockMedia(page)
  await page.route('**/api/v1/quiz/generate', (route) => route.fulfill({ json: [choice, { ...choice, question_id: 2 }] }))
  await page.goto('/quiz-play?mode=theme&category=life')
  await page.evaluate(() => Object.assign(window, { rejectTts: true }))
  await page.locator('.opt').first().click()
  await page.getByRole('button', { name: '确认答案', exact: true }).click()
  await page.getByRole('button', { name: '下一题', exact: true }).click()
  await expect(page.locator('.qplay-meta')).toContainText('2 / 2')

  await page.goto('/quiz-play?mode=theme&category=life')
  await expect(page.locator('.qplay-meta')).toContainText('2 / 2') // durable activity resumes, rather than silently starting again
  await page.locator('.opt').first().click()
  await page.getByRole('button', { name: '确认答案', exact: true }).click()
  await page.locator('.navbar__back').click()
  await page.getByRole('button', { name: '退出', exact: true }).click()
  const before = (await mediaMarks(page)).length
  await expect(page).toHaveURL(/practice\/quiz/)
  await page.waitForTimeout(400)
  expect((await mediaMarks(page)).length).toBe(before)
})

test('synchronous media error releases queued Continue without reload', async ({ page }) => {
  await mockApp(page)
  await mockMedia(page)
  await page.route('**/api/v1/quiz/generate', (route) => route.fulfill({ json: [choice, { ...choice, question_id: 2 }] }))
  await page.goto('/quiz-play?mode=theme&category=life')
  await page.evaluate(() => Object.assign(window, { eventErrorTts: true }))
  await page.locator('.opt').first().click()
  await page.getByRole('button', { name: '确认答案', exact: true }).click()
  await page.getByRole('button', { name: '下一题', exact: true }).click()
  await expect(page.locator('.qplay-meta')).toContainText('2 / 2')
})

test('stalled answer audio is cancelled by Continue and advances immediately once', async ({ page }) => {
  await mockApp(page)
  await mockMedia(page)
  await page.route('**/api/v1/quiz/generate', (route) => route.fulfill({ json: [choice, { ...choice, question_id: 2 }] }))
  await page.addInitScript(() => Object.assign(window, { stallTts: true }))
  await page.goto('/quiz-play?mode=theme&category=life')
  await page.locator('.opt').first().click()
  await page.getByRole('button', { name: '确认答案', exact: true }).click()
  await expect.poll(async () => (await mediaMarks(page))
    .some((m) => m.event === 'ended' && m.src.includes('correct-20261110.mp3'))).toBe(true)
  const clickedAt = Date.now()
  const next = page.getByRole('button', { name: '下一题', exact: true })
  await next.evaluate((button: HTMLButtonElement) => { button.click(); button.click() })
  await expect(page.locator('.qplay-meta')).toContainText('2 / 2')
  expect(Date.now() - clickedAt).toBeLessThan(2000)
})

test('exposure plays the matching example once after a 700ms pause following target pronunciation', async ({ page }) => {
  await mockApp(page)
  await mockMedia(page)
  await page.goto('/learn/1/word')
  await expect.poll(async () => (await mediaMarks(page)).filter((mark) =>
    mark.event === 'play' && mark.src.includes('/tts?')).length).toBe(2)
  await page.waitForTimeout(750)
  const marks = await mediaMarks(page)
  const plays = marks.filter((mark) => mark.event === 'play' && mark.src.includes('/tts?'))
  const targetEnd = marks.find((mark) => mark.event === 'ended' && mark.src === plays[0].src)!
  expect(plays).toHaveLength(2)
  expect(new URL(plays[0].src).searchParams.get('text')).toBe('barista')
  expect(new URL(plays[1].src).searchParams.get('text')).toBe('The barista remembers my order')
  expect(new URL(plays[1].src).searchParams.get('source')).toBe('fish')
  expect(plays[1].time - targetEnd.time).toBeGreaterThanOrEqual(550)
})

test('cancelling exposure during the 700ms pause prevents delayed example playback', async ({ page }) => {
  await mockApp(page)
  await page.addInitScript(() => Object.assign(window, { ttsDurationMs: 2200 }))
  await mockMedia(page)
  await page.route('**/api/v1/learn/session', (route) => {
    const quiz = { question: '选择正确释义', options: choice.options, answer: 'A' }
    const first = { ...content.words[0], type: 'word', stage2_quiz: quiz, stage3_quiz: quiz }
    const second = { ...content.words[1], type: 'word', example: null, stage2_quiz: quiz, stage3_quiz: quiz }
    return route.fulfill({ json: {
      session_id: 'cancel-delay', learn_type: 'word', theme_zh: content.theme_zh, theme_en: content.theme_en,
      total_items: 2, batch_size: 2, items: [first, second],
    } })
  })
  await page.goto('/learn/1/word')
  // 继续 enables at 500ms; barista ends at 2200ms and schedules example for 2900ms.
  // Poll every 50ms so click lands immediately inside the [2200ms, 2900ms] gap.
  await expect.poll(
    async () => (await mediaMarks(page)).some((mark) => mark.event === 'ended' && mark.src.includes('barista')),
    { intervals: [50] },
  ).toBe(true)
  await page.getByRole('button', { name: '继续', exact: true }).click()
  await expect(page.locator('.learn-card__en')).toHaveText('espresso')
  await page.waitForTimeout(900)
  const plays = (await mediaMarks(page)).filter((mark) => mark.event === 'play' && mark.src.includes('/tts?'))
  expect(plays.map((mark) => new URL(mark.src).searchParams.get('text'))).toEqual(['barista', 'espresso'])
})

test('manual example playback does not retrigger the exposure chain', async ({ page }) => {
  await mockApp(page)
  await mockMedia(page)
  await page.goto('/learn/1/word')
  await page.getByRole('button', { name: '播放 The barista remembers my order. 发音', exact: true }).click()
  await page.waitForTimeout(1600)
  const plays = (await mediaMarks(page)).filter((mark) => mark.event === 'play' && mark.src.includes('/tts?'))
  expect(plays.map((mark) => new URL(mark.src).searchParams.get('text'))).toEqual([
    'barista', 'The barista remembers my order',
  ])
})

test('changing exposure items cannot chain the previous example', async ({ page }) => {
  await mockApp(page)
  await mockMedia(page)
  await page.route('**/api/v1/learn/session', (route) => {
    const quiz = { question: '选择正确释义', options: choice.options, answer: 'A' }
    const first = { ...content.words[0], type: 'word', stage2_quiz: quiz, stage3_quiz: quiz }
    const second = {
      ...content.words[1], type: 'word', example: 'An espresso starts my morning.',
      stage2_quiz: quiz, stage3_quiz: quiz,
    }
    return route.fulfill({ json: {
      session_id: 'two-items-audio', learn_type: 'word', theme_zh: content.theme_zh, theme_en: content.theme_en,
      total_items: 2, batch_size: 2, items: [first, second],
    } })
  })
  await page.addInitScript(() => Object.assign(window, { stallTtsText: 'barista' }))
  await page.goto('/learn/1/word')
  await page.getByRole('button', { name: '继续', exact: true }).click()
  await expect(page.locator('.learn-card__en')).toHaveText('espresso')
  await expect.poll(async () => (await mediaMarks(page)).filter((mark) =>
    mark.event === 'play' && mark.src.includes('/tts?')).length).toBe(3)
  await page.waitForTimeout(750)
  const plays = (await mediaMarks(page)).filter((mark) => mark.event === 'play' && mark.src.includes('/tts?'))
  expect(plays.map((mark) => new URL(mark.src).searchParams.get('text'))).toEqual([
    'barista', 'espresso', 'An espresso starts my morning',
  ])
})

test('phonetic definition is shown once inside submitted feedback', async ({ page }) => {
  await mockApp(page)
  await mockMedia(page)
  await page.route('**/api/v1/quiz/generate', (route) => route.fulfill({ json: [{
    ...choice, question_type: 'word_phonetic_choice', prompt: '/bəˈriːstə/ 对应哪个单词？',
    options: [{ key: 'A', text: 'barista', is_answer: true }, { key: 'B', text: 'barrier' }],
    hint: '咖啡师', explanation: null, accepted_answers: ['barista'],
  }] }))
  await page.goto('/quiz-play?mode=theme&category=life')
  await expect(page.getByText('咖啡师', { exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'A barista' }).click()
  await page.getByRole('button', { name: '确认答案', exact: true }).click()
  await expect(page.locator('.feedback')).toContainText('咖啡师')
  await expect(page.getByText('咖啡师', { exact: true })).toHaveCount(1)
})

test('spelling pronunciation hint leaves the answer unchanged', async ({ page }) => {
  await mockApp(page, { wordStage4: true })
  await mockMedia(page)
  await page.goto('/learn/1/word')
  await page.locator('.focus-actions button').click()
  for (let stage = 0; stage < 2; stage++) {
    await page.locator('.opt').first().click()
    await page.locator('.focus-actions button').click()
    await page.locator('.focus-actions button').click()
  }
  await expect(page.getByText('拼出这个单词')).toBeVisible()
  await page.getByRole('button', { name: '播放 barista 发音' }).click()
  await expect(page.locator('.slot.is-filled')).toHaveCount(0)
  await expect(page.getByRole('button', { name: '确认答案', exact: true })).toBeDisabled()
  await expect(page.locator('.feedback')).toHaveCount(0)
})

test('dictionary favorite synchronizes the course-word star and survives reload', async ({ page }) => {
  await mockApp(page)
  let saved = false
  await page.route('**/api/v1/favorites/ids', (route) => route.fulfill({ json: {
    phrases: [], words: [], dict_words: saved ? ['barista'] : [], word_forms: saved ? ['barista'] : [],
  } }))
  await page.route('**/api/v1/favorites/dict?*', (route) => {
    saved = true
    return route.fulfill({ json: { ok: true, favorited: true } })
  })
  await page.route('**/api/v1/favorites/word/1', (route) => {
    saved = false
    return route.fulfill({ json: { ok: true, favorited: false } })
  })
  await page.route('**/api/v1/daily/content/1', (route) => route.fulfill({ json: {
    ...content, phrases: [{ ...content.phrases[0], examples: [{ en: 'The barista remembers my order.', cn: '咖啡师记得我点的饮品。' }] }],
  } }))
  await page.goto('/detail/1?tab=word')
  const word = page.locator('.word-row').filter({ has: page.getByRole('button', { name: 'barista', exact: true }) }).first()
  await expect(word.locator('.fav-star')).toHaveAttribute('aria-pressed', 'false')
  await page.getByRole('button', { name: '口语表达 · 1' }).click()
  await page.locator('.phrase-card').first().getByRole('button', { name: '展开', exact: true }).click()
  await page.locator('.word-lookup').filter({ hasText: /^barista$/ }).first().click()
  await page.getByRole('dialog', { name: '词典 barista' }).getByRole('button', { name: '加入生词本' }).click()
  await page.getByRole('button', { name: '关闭词典' }).click()
  await page.getByRole('button', { name: '单词 · 16' }).click()
  await expect(word.locator('.fav-star')).toHaveAttribute('aria-pressed', 'true')
  await page.reload()
  await expect(word.locator('.fav-star')).toHaveAttribute('aria-pressed', 'true')
  await word.locator('.fav-star').click()
  await expect(word.locator('.fav-star')).toHaveAttribute('aria-pressed', 'false')
})

for (const width of [360, 390, 768, 1024, 1440, 1920]) {
  test(`feedback icon and definitions remain aligned at ${width}px`, async ({ page }, testInfo) => {
    await mockApp(page)
    await mockMedia(page)
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/quiz-play?mode=theme&category=life')
    await page.locator('.opt').nth(1).click()
    await page.getByRole('button', { name: '确认答案', exact: true }).click()
    const layout = await page.locator('.feedback').evaluate((el) => {
      const icon = el.querySelector('.feedback__ic')!.getBoundingClientRect()
      const title = el.querySelector('.feedback__text')!.getBoundingClientRect()
      const options = el.closest('.quiz-card-main')?.querySelector('.opts')?.getBoundingClientRect()
      const feedback = el.getBoundingClientRect()
      const actionBar = document.querySelector('.focus-actions')?.getBoundingClientRect()
      return {
        gap: title.left - icon.right,
        align: getComputedStyle(el).textAlign,
        position: getComputedStyle(el).position,
        optionGap: options ? feedback.top - options.bottom : -1,
        actionGap: actionBar ? actionBar.top - feedback.bottom : -1,
      }
    })
    expect(layout.gap).toBeGreaterThanOrEqual(8)
    expect(layout.gap).toBeLessThanOrEqual(12)
    expect(layout.align).toBe('left')
    expect(layout.position).toBe('relative')
    expect(layout.optionGap).toBeGreaterThanOrEqual(8)
    expect(layout.actionGap).toBeGreaterThanOrEqual(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.screenshot({ path: testInfo.outputPath(`feedback-${width}.png`), animations: 'disabled' })
  })
}

test('Shanghai timestamps explicitly convert UTC and tolerate legacy values', () => {
  expect(formatDateTime('2026-11-06T16:00:00Z')).toBe('2026-11-07 00:00:00')
  expect(formatDateTime('2026-11-06T16:00:00')).toBe('2026-11-07 00:00:00')
  expect(formatDateTime('2026-11-07T00:00:00+08:00')).toBe('2026-11-07 00:00:00')
  expect(formatDateTime(null)).toBe('-')
  expect(formatDateTime('invalid')).toBe('-')
})

for (const width of [360, 390, 768, 1440]) {
  for (const theme of ['light', 'dark']) {
    test(`mastery controls follow the page style at ${width}px in ${theme}`, async ({ page }, testInfo) => {
      await mockApp(page)
      await mockMedia(page)
      await page.setViewportSize({ width, height: 900 })
      await page.addInitScript((value) => localStorage.setItem('easyspeak_theme', value), theme)
      await page.goto('/learn/1/word')
      await page.locator('.focus-actions button').click()
      for (let stage = 0; stage < 2; stage++) {
        await page.locator('.opt').first().click()
        await page.locator('.focus-actions button').click()
        await page.locator('.focus-actions button').click()
      }
      const reveal = page.getByRole('button', { name: '揭示答案' })
      await expect(reveal).toBeVisible()
      const beforeReveal = (await mediaMarks(page)).length
      await reveal.click()
      await expect.poll(async () => (await mediaMarks(page)).slice(beforeReveal)
        .some((mark) => mark.event === 'ended' && mark.src.includes('/tts?'))).toBe(true)
      for (const label of ['还没记住', '记住了']) {
        const button = page.getByRole('button', { name: label, exact: true })
        await expect(button).toBeVisible()
        expect(await button.evaluate((el) => getComputedStyle(el).borderTopWidth)).toBe('2px')
      }
      const masteryLayout = await page.locator('.mastery-btns').evaluate((el) => {
        const buttons = [...el.querySelectorAll('button')].map((button) => button.getBoundingClientRect())
        const container = el.getBoundingClientRect()
        return {
          columns: getComputedStyle(el).gridTemplateColumns.split(' ').length,
          widthDelta: Math.abs(buttons[0].width - buttons[1].width),
          centerDelta: Math.abs((buttons[0].left + buttons[1].right) / 2 - (container.left + container.right) / 2),
        }
      })
      expect(masteryLayout.columns).toBe(2)
      expect(masteryLayout.widthDelta).toBeLessThanOrEqual(1)
      expect(masteryLayout.centerDelta).toBeLessThanOrEqual(1)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      await page.screenshot({ path: testInfo.outputPath(`mastery-${width}-${theme}.png`), animations: 'disabled' })
      await page.getByRole('button', { name: '记住了', exact: true }).evaluate((button: HTMLButtonElement) => { button.click(); button.click() })
      await expect(page.getByText('今日打卡完成', { exact: true })).toBeVisible()
      const narration = (await mediaMarks(page)).slice(beforeReveal)
      expect(narration.filter((mark) => mark.event === 'play' && mark.src.includes('/tts?'))).toHaveLength(1)
      expect(narration.some((mark) => mark.event === 'ended' && mark.src.includes('/tts?'))).toBe(true)
      // Recall remains narration-only; the saved report owns a separate completion.
      expect(narration.some((mark) => mark.src.includes('/audio/') && !mark.src.endsWith('/audio/completion-20261209.mp3'))).toBe(false)
      const completions = narration.filter((mark) => mark.event === 'play' && mark.src.endsWith('/audio/completion-20261209.mp3'))
      expect(completions).toHaveLength(1)
      expect(completions[0].time).toBeGreaterThanOrEqual(narration.find((mark) => mark.event === 'ended' && mark.src.includes('/tts?'))!.time)
    })
  }
}

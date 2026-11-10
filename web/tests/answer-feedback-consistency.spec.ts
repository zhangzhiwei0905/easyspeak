import { test, expect, type Page } from '@playwright/test'
import { choice, mockApp, reorder, review } from './fixtures'

async function controlledMedia(page: Page) {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.addInitScript(() => {
    const playing: HTMLMediaElement[] = []
    Object.assign(window, { answerMedia: playing, answerPlays: [] as string[] })
    HTMLMediaElement.prototype.play = function () {
      playing.push(this)
      ;(window as typeof window & { answerPlays: string[] }).answerPlays.push(this.src)
      this.dispatchEvent(new Event('playing'))
      return Promise.resolve()
    }
    HTMLMediaElement.prototype.pause = function () { this.dispatchEvent(new Event('pause')) }
  })
}

async function endAudio(page: Page) {
  // SFX and target narration are separate promises. Release each explicitly.
  for (let i = 0; i < 2; i++) {
    await page.waitForTimeout(30)
    await page.evaluate(() => {
      const media = (window as typeof window & { answerMedia: HTMLMediaElement[] }).answerMedia
      media.splice(0).forEach((element) => element.dispatchEvent(new Event('ended')))
    })
  }
}

async function bodyEnter(page: Page, extra: Record<string, unknown> = {}) {
  await page.evaluate((properties) => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...properties }))
  }, extra)
}

const types = ['phrase_meaning_choice', 'word_phonetic_choice', 'word_meaning_choice', 'meaning_to_word_choice',
  'word_context_choice', 'phrase_fill_input', 'phrase_listening_choice', 'meaning_to_phrase_choice', 'phrase_reorder']

for (const questionType of types) {
  for (const correct of [true, false]) {
    test(`${questionType}: ${correct ? 'correct' : 'wrong'} feedback shows canonical meaning only after submit`, async ({ page }) => {
      await mockApp(page)
      await controlledMedia(page)
      const isReorder = questionType === 'phrase_reorder'
      const question = { ...(isReorder ? reorder : choice), question_type: questionType,
        meaning: '目标词条释义', explanation: '独立用法解释',
        // Meaning must not be reconstructed from the correct option or a random distractor.
        ...(isReorder ? {} : { options: [{ key: 'A', text: 'target', is_answer: true }, { key: 'B', text: 'distractor', is_answer: false }] }) }
      await page.route('**/api/v1/quiz/generate', (route) => route.fulfill({ json: [question] }))
      await page.goto('/quiz-play?mode=theme&category=life')
      await expect(page.getByText('目标词条释义', { exact: true })).toHaveCount(0)
      if (isReorder) {
        const tiles = correct ? ['For', 'here', 'or', 'to', 'go?'] : ['here', 'For', 'or', 'to', 'go?']
        for (const tile of tiles) await page.locator('.tile').filter({ hasText: new RegExp(`^${tile.replace('?', '\\?')}$`) }).click()
      } else await page.locator('.opt').nth(correct ? 0 : 1).click()
      await bodyEnter(page)
      await expect(page.locator('.feedback')).toContainText(correct ? '回答正确' : '回答错误')
      await expect(page.locator('.feedback').getByText('目标词条释义', { exact: true })).toHaveCount(1)
      await expect(page.locator('.feedback')).toContainText('独立用法解释')
      await expect(page.locator('.qplay-meta')).not.toContainText('已答对')
    })
  }
}

test('QuizPlay guards IME/repeat/modifiers/editable/dialog and queues one Enter until narration ends', async ({ page }) => {
  await mockApp(page)
  await controlledMedia(page)
  await page.goto('/quiz-play?mode=theme&category=life')
  await page.locator('.opt').first().click()
  for (const extra of [{ isComposing: true }, { keyCode: 229 }, { repeat: true }, { ctrlKey: true }, { shiftKey: true }, { altKey: true }, { metaKey: true }]) {
    await bodyEnter(page, extra)
    await expect(page.locator('.feedback')).toHaveCount(0)
  }
  await page.evaluate(() => {
    for (const tag of ['input', 'textarea', 'select', 'div']) {
      const element = document.createElement(tag)
      if (tag === 'div') element.contentEditable = 'true'
      document.body.append(element)
      element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
      element.remove()
    }
  })
  await expect(page.locator('.feedback')).toHaveCount(0)
  await page.locator('.navbar__back').click()
  await bodyEnter(page)
  await expect(page.locator('.feedback')).toHaveCount(0)
  await page.getByRole('button', { name: '取消', exact: true }).click()
  // Focused option Enter is a native selection, not an answer submission.
  await page.locator('.opt').first().focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('.feedback')).toHaveCount(0)
  await bodyEnter(page)
  await expect(page.locator('.feedback')).toBeVisible()
  await bodyEnter(page)
  await bodyEnter(page)
  await expect(page.locator('.qplay-meta')).toContainText('1 / 2')
  await endAudio(page)
  await expect(page.locator('.qplay-meta')).toContainText('2 / 2')
  await expect(page.locator('.feedback')).toHaveCount(0)
  const plays = await page.evaluate(() => (window as typeof window & { answerPlays: string[] }).answerPlays)
  expect(plays.filter((src) => src.includes('/tts?'))).toHaveLength(1)
})

test('old QuizPlay payload has safe phonetic hint fallback without duplicate meaning', async ({ page }) => {
  await mockApp(page)
  await controlledMedia(page)
  await page.route('**/api/v1/quiz/generate', (route) => route.fulfill({ json: [{ ...choice,
    question_type: 'word_phonetic_choice', prompt: '/b/ 对应哪个词？',
    options: [{ key: 'A', text: 'barista', is_answer: true }], hint: '咖啡师', explanation: '咖啡师' }] }))
  await page.goto('/quiz-play?mode=theme')
  await expect(page.getByText('咖啡师', { exact: true })).toHaveCount(0)
  await page.locator('.opt').click()
  await bodyEnter(page)
  await expect(page.locator('.feedback').getByText('咖啡师', { exact: true })).toHaveCount(1)
})

for (const correct of [true, false]) {
  test(`Review ${correct ? 'correct' : 'wrong'} Enter preserves narration and old item meaning fallback`, async ({ page }) => {
    const calls = await mockApp(page)
    await controlledMedia(page)
    await page.route('**/api/v1/review/due', (route) => route.fulfill({ json: { items: [{ ...review,
      meaning: '复习目标释义', review_quizzes: [{ ...choice, prompt: '选择单词', options: [
        { key: 'A', text: 'barista', is_answer: true }, { key: 'B', text: 'other', is_answer: false }] }] }] } }))
    await page.goto('/practice/review')
    await page.getByRole('button', { name: /开始复习/ }).click()
    await expect(page.getByText('复习目标释义', { exact: true })).toHaveCount(0)
    await page.locator('.opt').nth(correct ? 0 : 1).click()
    await bodyEnter(page, { isComposing: true })
    await bodyEnter(page, { repeat: true })
    await expect(page.locator('.feedback')).toHaveCount(0)
    await bodyEnter(page)
    await expect(page.locator('.feedback')).toContainText('复习目标释义')
    await bodyEnter(page)
    await bodyEnter(page)
    expect(calls.filter((call) => call.path === '/review/complete')).toHaveLength(0)
    await endAudio(page)
    await expect.poll(() => calls.filter((call) => call.path === '/review/complete').length).toBe(1)
    await expect(page.locator('.feedback')).toHaveCount(0)
  })
}

async function reachRecall(page: Page) {
  await page.goto('/learn/1/word')
  await expect(page.locator('.focus-actions button')).toBeEnabled()
  await bodyEnter(page)
  for (let stage = 0; stage < 2; stage++) {
    await page.locator('.opt').first().click()
    await bodyEnter(page)
    await expect(page.locator('.feedback')).toContainText('咖啡师')
    await bodyEnter(page)
    await endAudio(page)
  }
}

for (const spelling of ['word', 'phrase']) {
  for (const correct of [true, false]) {
    test(`LearnSession ${spelling} spelling ${correct ? 'correct' : 'wrong'} feedback Enter queues one continuation`, async ({ page }) => {
      const calls = await mockApp(page, { wordStage4: true, phraseStage4: true })
      await controlledMedia(page)
      if (spelling === 'word') await reachRecall(page)
      else {
        await page.goto('/learn/1/phrase')
        await expect(page.locator('.focus-actions button')).toBeEnabled()
        await bodyEnter(page)
        for (let stage = 0; stage < 2; stage++) {
          await page.locator('.opt').first().click()
          await bodyEnter(page)
          await expect(page.locator('.feedback')).toContainText('堂食还是带走？')
          await bodyEnter(page)
          await endAudio(page)
        }
      }
      await expect(page.getByText(spelling === 'word' ? '拼出这个单词' : '拼出这个短语')).toBeVisible()
      if (!correct) await page.getByRole('button', { name: '跳过', exact: true }).click()
      else if (spelling === 'word') {
        await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur() })
        await page.keyboard.type('barista')
        await bodyEnter(page, { isComposing: true })
        await bodyEnter(page, { repeat: true })
        await expect(page.locator('.feedback')).toHaveCount(0)
        await bodyEnter(page)
      } else {
        for (const tile of ['For', 'here', 'or', 'to', 'go?']) await page.getByRole('button', { name: tile, exact: true }).click()
        await bodyEnter(page)
      }
      await expect(page.locator('.feedback')).toContainText(spelling === 'word' ? '咖啡师' : '堂食还是带走？')
      // Focused native Continue must not also run the window handler.
      const button = page.getByRole('button', { name: '继续', exact: true })
      await button.focus()
      await page.keyboard.press('Enter')
      await bodyEnter(page)
      expect(calls.filter((call) => call.path === '/learn/progress')).toHaveLength(0)
      await endAudio(page)
      await expect.poll(() => calls.filter((call) => call.path === '/learn/progress').length).toBe(1)
      await expect.poll(() => calls.filter((call) => call.path === '/learn/report').length).toBe(1)
    })
  }
}

for (const [label, mastery] of [['忘了', 0], ['模糊', 1], ['记住了', 3], ['牢固', 4]] as const) {
  test(`self-recall Enter reveals but requires explicit ${mastery} rating`, async ({ page }) => {
    const calls = await mockApp(page)
    await controlledMedia(page)
    await reachRecall(page)
    await expect(page.getByRole('button', { name: '揭示答案' })).toBeVisible()
    await bodyEnter(page)
    await expect(page.locator('.mastery-btns')).toContainText('牢固')
    await expect(page.locator('.learn-card__zh')).toContainText('咖啡师')
    await bodyEnter(page)
    await bodyEnter(page)
    expect(calls.filter((call) => call.path === '/learn/progress')).toHaveLength(0)
    await page.getByRole('button', { name: label, exact: true }).focus()
    await page.keyboard.press('Enter')
    expect(calls.filter((call) => call.path === '/learn/progress')).toHaveLength(0)
    await endAudio(page)
    await expect.poll(() => calls.filter((call) => call.path === '/learn/progress').length).toBe(1)
    const progress = calls.find((call) => call.path === '/learn/progress')!.body as { items: { mastery: number }[] }
    expect(progress.items[0].mastery).toBe(mastery)
  })
}

test('QuizPlay keeps question progress and current streak without cumulative correct count', async ({ page }) => {
  await mockApp(page)
  await controlledMedia(page)
  await page.route('**/api/v1/quiz/generate', (route) => route.fulfill({ json: [choice, { ...choice, question_id: 2 }, { ...choice, question_id: 3 }] }))
  await page.goto('/quiz-play?mode=theme')
  for (let index = 0; index < 2; index++) {
    await page.locator('.opt').first().click()
    await bodyEnter(page)
    if (index === 0) {
      await bodyEnter(page)
      await endAudio(page)
      await expect(page.locator('.qplay-meta')).toContainText('2 / 3')
    }
  }
  await expect(page.locator('.streak-chip')).toHaveText('连对 x2')
  await expect(page.locator('.qplay-meta')).not.toContainText('已答对')
})

test('Review reorder uses canonical quiz meaning over item fallback and native Enter is single-step', async ({ page }) => {
  const calls = await mockApp(page)
  await controlledMedia(page)
  await page.route('**/api/v1/review/due', (route) => route.fulfill({ json: { items: [{ ...review,
    meaning: '不应展示的旧释义', review_quizzes: [{ ...reorder, meaning: '题目目标释义' }] }] } }))
  await page.goto('/practice/review')
  await page.getByRole('button', { name: /开始复习/ }).click()
  for (const tile of ['For', 'here', 'or', 'to', 'go?']) await page.getByRole('button', { name: tile, exact: true }).click()
  await page.locator('.navbar__back').click()
  await bodyEnter(page)
  await expect(page.locator('.feedback')).toHaveCount(0)
  await page.getByRole('button', { name: '取消', exact: true }).click()
  await page.getByRole('button', { name: '提交答案', exact: true }).focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('.feedback')).toContainText('题目目标释义')
  await expect(page.locator('.feedback')).not.toContainText('不应展示的旧释义')
  await endAudio(page)
  expect(calls.filter((call) => call.path === '/review/complete')).toHaveLength(0)
  await bodyEnter(page)
  await expect.poll(() => calls.filter((call) => call.path === '/review/complete').length).toBe(1)
})

test('LearnSession wrong choice feedback keeps meaning and guards dialog/editable Enter', async ({ page }) => {
  await mockApp(page)
  await controlledMedia(page)
  await page.goto('/learn/1/word')
  await expect(page.locator('.focus-actions button')).toBeEnabled()
  await bodyEnter(page)
  await page.locator('.opt').nth(1).click()
  await page.locator('.navbar__back').click()
  await bodyEnter(page)
  await expect(page.locator('.feedback')).toHaveCount(0)
  await page.getByRole('button', { name: '取消', exact: true }).click()
  await page.evaluate(() => {
    const input = document.createElement('input')
    document.body.append(input)
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    input.remove()
  })
  await expect(page.locator('.feedback')).toHaveCount(0)
  await bodyEnter(page)
  await expect(page.locator('.feedback')).toContainText('回答错误')
  await expect(page.locator('.feedback').getByText('咖啡师', { exact: true })).toHaveCount(1)
})

test('legacy QuizPlay without any meaning does not fabricate a meaning line', async ({ page }) => {
  await mockApp(page)
  await controlledMedia(page)
  await page.route('**/api/v1/quiz/generate', (route) => route.fulfill({ json: [{ ...choice,
    prompt: '选择单词', explanation: undefined, options: [{ key: 'A', text: 'barista', is_answer: true }] }] }))
  await page.goto('/quiz-play?mode=theme')
  await page.locator('.opt').click()
  await bodyEnter(page)
  await expect(page.locator('.feedback')).toContainText('回答正确')
  await expect(page.locator('.feedback__sub')).toHaveCount(0)
})

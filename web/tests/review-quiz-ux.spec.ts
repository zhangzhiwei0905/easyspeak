import { expect, test, type Page } from '@playwright/test'
import { choice, content, mockApp, phrases, review, words } from './fixtures'

async function installInstantMedia(page: Page) {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.addInitScript(() => {
    HTMLMediaElement.prototype.play = function () {
      this.dispatchEvent(new Event('playing'))
      window.setTimeout(() => this.dispatchEvent(new Event('ended')), 15)
      return Promise.resolve()
    }
    HTMLMediaElement.prototype.pause = function () {
      this.dispatchEvent(new Event('pause'))
    }
  })
}

async function selectSubstring(page: Page, selector: string, word: string) {
  const el = page.locator(selector).first()
  await expect(el).toBeVisible()
  await el.evaluate((node, target) => {
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT)
    let current = walker.nextNode() as Text | null
    while (current) {
      const idx = current.textContent?.indexOf(target) ?? -1
      if (idx !== -1) {
        const range = document.createRange()
        range.setStart(current, idx)
        range.setEnd(current, idx + target.length)
        const sel = window.getSelection()!
        sel.removeAllRanges()
        sel.addRange(range)
        return
      }
      current = walker.nextNode() as Text | null
    }
    throw new Error(`Could not find "${target}" in ${node.textContent}`)
  }, word)
  await el.dispatchEvent('mouseup', { bubbles: true, detail: 1 })
}

test('Review supports double-click lookup on prompt, post-submit English options, and feedback, plus double-click submit', async ({ page }) => {
  await installInstantMedia(page)
  await mockApp(page)
  const completed: Array<Record<string, unknown>> = []
  await page.route('**/api/v1/review/due?*', (route) => {
    const activityId = new URL(route.request().url()).searchParams.get('activity_id')!
    return route.fulfill({
      json: {
        memory_activity: { version: 2, source: 'review', activity_id: activityId },
        total: 1,
        items: [{
          ...review,
          id: 1,
          item_type: 'phrase',
          text: 'check-in counter',
          meaning: '值机柜台',
          review_quizzes: [{
            question_id: 1,
            question_type: 'meaning_to_phrase_choice',
            interaction_type: 'choice',
            prompt: 'Which English phrase means barista?',
            options: [
              { key: 'A', text: 'check-in counter', is_answer: true },
              { key: 'B', text: 'boarding pass', is_answer: false },
              { key: 'C', text: 'coffee bean', is_answer: false },
              { key: 'D', text: 'luggage rack', is_answer: false },
            ],
            accepted_answers: ['check-in counter'],
            meaning: '值机柜台',
            explanation: 'Use barista when ordering espresso drinks.',
            tts_text: 'check-in counter',
            check_id: 'phrase:1:0',
            memory_activity: { version: 2, source: 'review', activity_id: activityId },
          }],
        }],
      },
    })
  })
  await page.route('**/api/v1/review/complete', (route) => {
    completed.push(route.request().postDataJSON())
    return route.fulfill({ json: { updated: 1 } })
  })

  await page.goto('/practice/review')
  await page.getByRole('button', { name: '开始复习', exact: true }).click()

  // Single-word drag selection on prompt opens floating bubble on desktop
  await selectSubstring(page, '.quiz-card-main .prompt .double-click-lookup', 'barista')
  const bubble = page.getByRole('button', { name: '查询释义 barista', exact: true })
  await expect(bubble).toBeVisible()
  await bubble.click()
  await expect(page.getByRole('dialog', { name: '词典 barista', exact: true })).toBeVisible()
  await page.getByRole('button', { name: '关闭词典', exact: true }).click()

  // Double-clicking an unsubmitted option selects and submits immediately
  const optA = page.locator('.opt').first()
  await optA.dblclick()
  await expect(page.getByRole('button', { name: '继续', exact: true })).toBeVisible()
  await expect(page.locator('.feedback')).toContainText('答对了')

  // Submitted English option is no longer disabled button and supports lookup
  await expect(page.locator('.opt.is-submitted').nth(1)).toBeVisible()
  await selectSubstring(page, '.opt.is-submitted:nth-child(2) .double-click-lookup', 'boarding')
  const optBubble = page.getByRole('button', { name: '查询释义 boarding', exact: true })
  await expect(optBubble).toBeVisible()
  await optBubble.click()
  await expect(page.getByRole('dialog', { name: '词典 boarding', exact: true })).toBeVisible()
  await page.getByRole('button', { name: '关闭词典', exact: true }).click()

  // Post-submit explanation feedback also supports lookup
  await selectSubstring(page, '.feedback .double-click-lookup:has-text("espresso")', 'espresso')
  await expect(page.getByRole('button', { name: '查询释义 espresso', exact: true })).toBeVisible()

  await page.getByRole('button', { name: '继续', exact: true }).click()
  await expect(page.getByText('复习完成！', { exact: true })).toBeVisible()
  expect(completed).toHaveLength(1)

  // Summary detail card also supports lookup
  await page.getByRole('tab', { name: /全部题目/ }).click()
  await selectSubstring(page, '.wrong-item__prompt .double-click-lookup', 'barista')
  await expect(page.getByRole('button', { name: '查询释义 barista', exact: true })).toBeVisible()
})

test('Review 已掌握 · 30天 skips with 5s undo, flushes on exit, and handles skipping the sole item cleanly', async ({ page }) => {
  await installInstantMedia(page)
  await mockApp(page)
  const completed: Array<Record<string, unknown>> = []
  let dueItems = [
    {
      ...review,
      id: 1,
      item_type: 'word',
      text: 'barista',
      review_quizzes: [{ ...choice, question_id: 1, prompt: 'barista meaning?', check_id: 'word:1:0' }],
    },
    {
      ...review,
      id: 2,
      item_type: 'word',
      text: 'espresso',
      review_quizzes: [{ ...choice, question_id: 2, prompt: 'espresso meaning?', check_id: 'word:2:0' }],
    },
  ]

  await page.route('**/api/v1/review/due?*', (route) => {
    const activityId = new URL(route.request().url()).searchParams.get('activity_id')!
    const ctx = { version: 2, source: 'review', activity_id: activityId }
    return route.fulfill({
      json: {
        memory_activity: ctx,
        total: dueItems.length,
        items: dueItems.map((it) => ({
          ...it,
          review_quizzes: it.review_quizzes.map((q) => ({ ...q, memory_activity: ctx })),
        })),
      },
    })
  })
  await page.route('**/api/v1/review/complete', (route) => {
    completed.push(route.request().postDataJSON())
    return route.fulfill({ json: { updated: 1 } })
  })

  await page.goto('/practice/review')
  await page.getByRole('button', { name: '开始复习', exact: true }).click()

  const firstPrompt = await page.locator('.quiz-card-main .prompt').textContent()
  const firstId = firstPrompt?.startsWith('barista') ? 1 : 2
  const firstText = firstId === 1 ? 'barista' : 'espresso'

  // Click skip -> advances immediately, no network write yet, undo toast visible
  await page.getByRole('button', { name: '已掌握 · 30天', exact: true }).click()
  await expect(page.locator('.learn-undo-toast')).toContainText(firstText)
  expect(completed).toHaveLength(0)

  // Undo restores item without sending any request
  await page.getByRole('button', { name: '撤销', exact: true }).click()
  await expect(page.locator('.learn-undo-toast')).toHaveCount(0)
  await expect(page.locator('.quiz-card-main .prompt')).toHaveText(firstPrompt!)
  expect(completed).toHaveLength(0)

  // Skip again and exit -> flushes pending skip to /review/complete
  await page.getByRole('button', { name: '已掌握 · 30天', exact: true }).click()
  await expect(page.locator('.learn-undo-toast')).toContainText(firstText)
  await page.getByRole('button', { name: '退出复习', exact: true }).click()
  await page.getByRole('button', { name: '退出', exact: true }).click()

  await expect.poll(() => completed.length).toBe(1)
  expect(completed[0].mastered_30d).toBe(true)
  expect(completed[0].item_id).toBe(firstId)
  const mem = completed[0].memory as { items: Array<{ mastered_30d?: boolean; answers?: unknown[] }> }
  expect(mem.items[0].mastered_30d).toBe(true)
  expect(mem.items[0].answers).toEqual([])

  // Single-item round skipped completely shows clean summary (100%, not 0%)
  dueItems = [dueItems[0]]
  await page.getByRole('button', { name: '开始复习', exact: true }).click()
  await page.getByRole('button', { name: '已掌握 · 30天', exact: true }).click()
  await expect(page.getByText('复习完成！', { exact: true })).toBeVisible()
  await expect(page.getByText('全部已掌握', { exact: true })).toBeVisible()
  await expect(page.getByText('本轮直接掌握 1 项，约 30 天后再复习')).toBeVisible()
  await expect(page.locator('.quiz-kpi-cell').first()).toContainText('跳过掌握')
})

test('LearnSession stage 2/3 and QuizPlay support desktop double-click submit and post-submit lookup', async ({ page }) => {
  await installInstantMedia(page)
  await mockApp(page)
  await page.route('**/api/v1/learn/session', (route) => route.fulfill({
    json: {
      session_id: 'dbl-learn',
      learn_type: 'phrase',
      theme_zh: content.theme_zh,
      theme_en: content.theme_en,
      total_items: 1,
      batch_size: 1,
      items: [{
        ...phrases[0],
        type: 'phrase',
        example_en: phrases[0].examples[0].en,
        example_cn: phrases[0].examples[0].cn,
        stage2_quiz: {
          question: 'Pick the phrase for barista',
          options: [
            { key: 'A', text: 'for here' },
            { key: 'B', text: 'to go' },
          ],
          answer: 'A',
          hint: 'Use espresso when ordering coffee.',
        },
        stage3_quiz: {
          question: 'Context choice',
          options: [
            { key: 'A', text: 'for here' },
            { key: 'B', text: 'to go' },
          ],
          answer: 'A',
        },
      }],
    },
  }))

  await page.goto('/learn/1/phrase')
  await page.getByRole('button', { name: '继续', exact: true }).click()
  await expect(page.locator('.learn-stage-tag')).toHaveText('第二阶段 · 理解')

  await page.locator('.opt').first().dblclick()
  await expect(page.getByRole('button', { name: '继续', exact: true })).toBeVisible()
  await selectSubstring(page, '.opt.is-submitted:nth-child(2) .double-click-lookup', 'go')
  await expect(page.getByRole('button', { name: '查询释义 go', exact: true })).toBeVisible()

  // QuizPlay double-click submit & post-submit lookup
  await page.route('**/api/v1/quiz/generate', (route) => route.fulfill({
    json: [{
      question_id: 1,
      question_type: 'meaning_to_word_choice',
      interaction_type: 'choice',
      prompt: 'Which word matches barista?',
      options: [
        { key: 'A', text: words[0].word, is_answer: true },
        { key: 'B', text: 'espresso', is_answer: false },
      ],
      accepted_answers: [words[0].word],
      item_type: 'word',
      tts_text: words[0].word,
      meaning: '咖啡师',
      explanation: 'Try a double espresso.',
    }],
  }))

  await page.goto('/quiz-play?mode=random&count=10')
  await expect(page.locator('.quiz-card-main .prompt')).toContainText('barista')
  await page.locator('.opt').first().dblclick()
  await expect(page.getByRole('button', { name: '查看结果', exact: true })).toBeVisible()
  await selectSubstring(page, '.opt.is-submitted:nth-child(2) .double-click-lookup', 'espresso')
  await expect(page.getByRole('button', { name: '查询释义 espresso', exact: true })).toBeVisible()
})

test('Review overview calms large backlogs, persists 15/20/30 batch selection, and has no overflow', async ({ page }) => {
  await installInstantMedia(page)
  await mockApp(page)
  const limits: Array<string | null> = []
  await page.route('**/api/v1/review/overview?*', (route) => route.fulfill({
    json: {
      policy_mode: 'active',
      due_count: 214,
      recommended_batch_size: 20,
      daily_target: 20,
      today_review_count: 5,
      calendar_dates: [],
      memory: {
        total: 300, unlearned: 20, consolidating: 214, mastered: 86,
        mastered_words: 50, mastered_phrases: 36, due: 214, overdue: 180,
        pending_error: 10, legacy_pending: 0, correction_today: 2,
        checked_today: 5, passed_today: 4, review_excluded: 0,
      },
      review_schedule: [
        { interval_days: 1, count: 40 },
        { interval_days: 3, count: 60 },
        { interval_days: 7, count: 50 },
        { interval_days: 15, count: 64 },
        { interval_days: 30, count: 86 },
      ],
      memory_summary: { forgetting_count: 0, consolidating_count: 214, mastered_count: 86, new_count: 20 },
    },
  }))
  await page.route('**/api/v1/review/due?*', (route) => {
    limits.push(new URL(route.request().url()).searchParams.get('limit'))
    return route.fulfill({ json: { items: [], total: 214 } })
  })

  for (const width of [360, 1440]) {
    for (const theme of ['light', 'dark'] as const) {
      await page.setViewportSize({ width, height: 844 })
      await page.addInitScript((t) => localStorage.setItem('easyspeak_theme', t), theme)
      await page.goto('/practice/review')
      await expect(page.locator('.practice-start')).toContainText('本轮建议复习')
      await expect(page.locator('.practice-start')).toContainText('20项')
      await expect(page.locator('.practice-start')).toContainText('今日已复习 5 项')
      await expect(page.locator('.practice-start')).toContainText('全部待复习还剩 214 项')
      await expect(page.locator('.practice-start')).not.toContainText('/20')
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true)
    }
  }

  await page.getByRole('radio', { name: '15 题', exact: true }).click()
  await expect(page.locator('.practice-start')).toContainText('15项')
  await page.getByRole('button', { name: '开始复习', exact: true }).click()
  await expect.poll(() => limits[0]).toBe('15')
})

test('Review overview shows reviewed count >20 without /20 and remaining due count when no backlog', async ({ page }) => {
  await installInstantMedia(page)
  await mockApp(page)
  await page.route('**/api/v1/review/overview?*', (route) => route.fulfill({
    json: {
      policy_mode: 'active',
      due_count: 12,
      recommended_batch_size: 20,
      daily_target: 20,
      today_review_count: 50,
      calendar_dates: [],
      memory: {
        total: 300, unlearned: 20, consolidating: 12, mastered: 268,
        mastered_words: 150, mastered_phrases: 118, due: 12, overdue: 0,
        pending_error: 2, legacy_pending: 0, correction_today: 1,
        checked_today: 50, passed_today: 48, review_excluded: 0,
      },
      review_schedule: [],
      memory_summary: { forgetting_count: 0, consolidating_count: 12, mastered_count: 268, new_count: 20 },
    },
  }))

  await page.goto('/practice/review')
  await expect(page.locator('.practice-start')).toContainText('今日待复习')
  await expect(page.locator('.practice-start')).toContainText('12项')
  await expect(page.locator('.practice-start')).toContainText('今日已复习 50 项')
  await expect(page.locator('.practice-start')).toContainText('全部待复习还剩 12 项')
  await expect(page.locator('.practice-start')).not.toContainText('50/20')
  await expect(page.locator('.practice-start')).not.toContainText('/20')
})

test.describe('mobile coarse pointer skips double-click submit', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test('double tapping option on mobile does not auto-submit', async ({ page }) => {
    await installInstantMedia(page)
    await mockApp(page)
    await page.route('**/api/v1/review/due?*', (route) => route.fulfill({
      json: { items: [{ ...review, review_quizzes: [choice] }], total: 1 },
    }))
    await page.goto('/practice/review')
    await page.getByRole('button', { name: '开始复习', exact: true }).click()
    await page.locator('.opt').first().dblclick()
    await expect(page.getByRole('button', { name: '提交答案', exact: true })).toBeVisible()
    await expect(page.locator('.feedback')).toHaveCount(0)
  })
})

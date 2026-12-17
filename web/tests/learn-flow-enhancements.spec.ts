import { expect, test, type Page } from '@playwright/test'
import { choice, content, mockApp, phrases, words } from './fixtures'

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

test('completing phrases checks in immediately and clicking 继续学单词（可选） enters word Stage 1 without looping', async ({ page }) => {
  await installInstantMedia(page)
  await mockApp(page)

  let reportCalls = 0
  await page.route('**/api/v1/learn/session', async (route) => {
    const body = route.request().postDataJSON() as { learn_type: 'phrase' | 'word' }
    const item = body.learn_type === 'word'
      ? { ...words[0], type: 'word' }
      : { ...phrases[0], type: 'phrase', example_en: phrases[0].examples[0].en, example_cn: phrases[0].examples[0].cn }
    return route.fulfill({ json: {
      session_id: `sess-${body.learn_type}`,
      learn_type: body.learn_type,
      theme_zh: content.theme_zh,
      theme_en: content.theme_en,
      total_items: 1,
      batch_size: 1,
      already_completed: false,
      other_type_completed: false,
      items: [{
        ...item,
        stage2_quiz: { question: '选择正确释义', options: choice.options, answer: 'A' },
        stage3_quiz: { question: '语境选择', options: choice.options, answer: 'A' },
      }],
    } })
  })
  await page.route('**/api/v1/learn/report', async (route) => {
    reportCalls++
    const body = route.request().postDataJSON() as { learn_type: string }
    const dailyCompleted = body.learn_type === 'word'
    const checkedIn = body.learn_type === 'phrase' || dailyCompleted
    return route.fulfill({ json: {
      study_streak: checkedIn ? 1 : 0,
      total_study_days: 1,
      daily_completed: dailyCompleted,
      message: '已保存',
      check_in: checkedIn
        ? { checked_in: true, streak_day: 1, reward_seconds: 300, next_reward_seconds: 360, reward_days: 7 }
        : null,
    } })
  })

  await page.goto('/learn/1/phrase')
  await expect(page.locator('.learn-card__en')).toHaveText(phrases[0].phrase)
  await page.getByRole('button', { name: '继续', exact: true }).click()

  // Stage 2 & Stage 3
  for (let i = 0; i < 2; i++) {
    await page.locator('.opt').first().click()
    await page.getByRole('button', { name: '确认', exact: true }).click()
    await page.getByRole('button', { name: '继续', exact: true }).click()
  }

  // Stage 4 self-recall
  await page.getByRole('button', { name: '揭示答案', exact: true }).click()
  await page.getByRole('button', { name: '记住了', exact: true }).click()

  await expect(page.getByText('今日打卡完成', { exact: true })).toBeVisible()
  const nextWordBtn = page.getByRole('button', { name: /继续学单词（可选）/ })
  await expect(nextWordBtn).toBeVisible()
  await nextWordBtn.click()

  await expect(page).toHaveURL(/\/learn\/1\/word$/)
  await expect(page.locator('.learn-stage-tag')).toHaveText('第一阶段 · 听与看')
  await expect(page.locator('.learn-card__en')).toHaveText('barista')
  await expect(page.getByText('继续短语打卡')).toHaveCount(0)
  await expect(page.getByText('今天已学完短语')).toHaveCount(0)
  expect(reportCalls).toBe(1)
})

test('alreadyDone fallback offers direct shortcut to the remaining learn type', async ({ page }) => {
  await installInstantMedia(page)
  await mockApp(page)
  await page.route('**/api/v1/learn/session', async (route) => {
    const body = route.request().postDataJSON() as { learn_type: 'phrase' | 'word' }
    const isPhrase = body.learn_type === 'phrase'
    const item = isPhrase
      ? { ...phrases[0], type: 'phrase', example_en: phrases[0].examples[0].en, example_cn: phrases[0].examples[0].cn }
      : { ...words[0], type: 'word' }
    return route.fulfill({ json: {
      session_id: `sess-${body.learn_type}`,
      learn_type: body.learn_type,
      theme_zh: content.theme_zh,
      theme_en: content.theme_en,
      total_items: 1,
      batch_size: 1,
      already_completed: isPhrase,
      other_type_completed: false,
      items: [{
        ...item,
        stage2_quiz: { question: '选择正确释义', options: choice.options, answer: 'A' },
        stage3_quiz: { question: '语境选择', options: choice.options, answer: 'A' },
      }],
    } })
  })

  await page.goto('/learn/1/phrase')
  await expect(page.getByText('今天已学完短语')).toBeVisible()
  await page.getByRole('button', { name: '去学单词', exact: true }).click()
  await expect(page).toHaveURL(/\/learn\/1\/word$/)
  await expect(page.locator('.learn-card__en')).toHaveText('barista')
})

test('marking items as 已掌握 skips remaining tests, supports undo, and restores from Review', async ({ page }) => {
  await installInstantMedia(page)
  await mockApp(page)

  let submittedProgress: { items: Array<{ item_id: number; mastery: number; known?: boolean }> } | null = null
  let excludedRequests = 0
  let restoredPayload: { item_type: string; item_id: number } | null = null
  let excludedItems = [
    { item_type: 'word', item_id: 1, text: 'barista', meaning: '咖啡师' },
    { item_type: 'word', item_id: 2, text: 'espresso', meaning: '浓缩咖啡' },
  ]

  await page.route('**/api/v1/learn/session', (route) => route.fulfill({ json: {
    session_id: 'known-sess',
    learn_type: 'word',
    theme_zh: content.theme_zh,
    theme_en: content.theme_en,
    total_items: 2,
    batch_size: 2,
    items: [words[0], words[1]].map((w) => ({
      ...w,
      type: 'word',
      stage2_quiz: { question: '选择正确释义', options: choice.options, answer: 'A' },
      stage3_quiz: { question: '语境选择', options: choice.options, answer: 'A' },
    })),
  } }))
  await page.route('**/api/v1/learn/progress', (route) => {
    submittedProgress = route.request().postDataJSON() as typeof submittedProgress
    return route.fulfill({ json: { created: 2, updated: 2 } })
  })
  await page.route('**/api/v1/review/overview?*', (route) => route.fulfill({ json: {
    due_count: 0,
    excluded_count: excludedItems.length,
    today_review_count: 0,
    calendar_dates: [],
    memory_summary: { forgetting_count: 0, consolidating_count: 0, mastered_count: excludedItems.length, new_count: 0 },
  } }))
  await page.route('**/api/v1/review/excluded', (route) => {
    excludedRequests++
    return route.fulfill({ json: { items: excludedItems, total: excludedItems.length } })
  })
  await page.route('**/api/v1/review/restore', (route) => {
    restoredPayload = route.request().postDataJSON() as typeof restoredPayload
    excludedItems = excludedItems.filter((it) => !(it.item_type === restoredPayload?.item_type && it.item_id === restoredPayload?.item_id))
    return route.fulfill({ json: { restored: true, ...restoredPayload } })
  })

  await page.goto('/learn/1/word')
  await expect(page.locator('.learn-card__en')).toHaveText('barista')

  // Mark barista known -> advances to espresso and offers undo
  await page.getByRole('button', { name: '已掌握', exact: true }).click()
  await expect(page.locator('.learn-card__en')).toHaveText('espresso')
  await expect(page.locator('.learn-undo-toast')).toContainText('barista')

  // Undo restores barista
  await page.getByRole('button', { name: '撤销', exact: true }).click()
  await expect(page.locator('.learn-card__en')).toHaveText('barista')
  await expect(page.locator('.learn-undo-toast')).toHaveCount(0)

  // Mark barista known again, then finish espresso by marking it known in Stage 2
  await page.getByRole('button', { name: '已掌握', exact: true }).click()
  await expect(page.locator('.learn-card__en')).toHaveText('espresso')
  await page.getByRole('button', { name: '继续', exact: true }).click()
  await expect(page.locator('.learn-stage-tag')).toHaveText('第二阶段 · 理解')
  await page.getByRole('button', { name: '已掌握', exact: true }).click()

  await expect(page.getByText('学习记录已保存')).toBeVisible()
  await expect(page.locator('.learn-result-summary')).toContainText('已掌握2项')
  expect(submittedProgress?.items).toEqual([
    { item_id: 1, item_type: 'word', mastery: 5, known: true },
    { item_id: 2, item_type: 'word', mastery: 5, known: true },
  ])

  // Visit Review: excluded list is NOT fetched on load, only when clicking 管理
  await page.goto('/practice/review')
  await expect(page.locator('.mem-row')).toHaveCount(2)
  expect(excludedRequests).toBe(0)
  await page.getByRole('button', { name: /已标记免复习（2 项）/ }).click()
  expect(excludedRequests).toBe(1)
  const dialog = page.getByRole('dialog', { name: '已标记免复习内容' })
  await expect(dialog).toContainText('barista')
  await dialog.getByRole('button', { name: '恢复复习' }).first().click()
  expect(restoredPayload).toEqual({ item_type: 'word', item_id: 1 })
  await expect(dialog).not.toContainText('barista')
  await expect(dialog).toContainText('espresso')
})

test('web shows App download modal with Android APK & iOS TestFlight links, hidden in native shell', async ({ page }) => {
  await mockApp(page)
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 })
    await page.goto('/')
    const btn = page.getByRole('button', { name: '下载 App', exact: true }).first()
    await expect(btn).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBeTruthy()
    await btn.click()
    const modal = page.getByRole('dialog', { name: '在手机上使用 EasySpeak' })
    await expect(modal).toBeVisible()
    await expect(modal.locator('a[href$="easyspeak-latest.apk"]')).toBeVisible()
    await expect(modal.locator('a[href="https://testflight.apple.com/join/Cn6PTJf7"]')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(modal).toHaveCount(0)
  }

  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/settings')
  await expect(page.getByRole('button', { name: /下载移动端 App/ })).toBeVisible()

  // Native Capacitor shell hides all download entry points
  await page.addInitScript(() => {
    const win = window as typeof window & {
      webkit?: { messageHandlers?: { bridge?: Record<string, unknown> } }
      Capacitor?: Record<string, unknown>
    }
    win.webkit = { messageHandlers: { bridge: {} } }
    win.Capacitor = {
      PluginHeaders: [{ name: 'App', methods: [{ name: 'getInfo', rtype: 'promise' }] }],
      nativePromise: async () => ({ version: '0.28.3', build: '9' }),
      nativeCallback: () => 'cb',
    }
  })
  await page.goto('/')
  await expect(page.getByRole('button', { name: '下载 App' })).toHaveCount(0)
  await page.goto('/settings')
  await expect(page.getByRole('button', { name: /下载移动端 App/ })).toHaveCount(0)
})

test('late-night window before 04:00 keeps yesterday learnable and 04:00-09:00 wait card offers shortcuts', async ({ page }) => {
  // 02:30 Shanghai on Nov 7 -> business date is Nov 6
  await page.clock.install({ time: new Date('2026-11-06T18:30:00Z') })
  await page.clock.pauseAt(new Date('2026-11-06T18:30:00Z'))
  await mockApp(page)
  await page.route('**/api/v1/daily/today', (route) => route.fulfill({ json: {
    content: { ...content, date: '2026-11-06' },
    progress: { phrases_total: 8, phrases_learned: 0, words_total: 16, words_learned: 0 },
    review: { due_count: 3 },
    tomorrow: null,
    availability: 'available',
    release_at: '2026-11-06T01:00:00Z',
    business_date: '2026-11-06',
    checkin_deadline_at: '2026-11-06T20:00:00Z',
  } }))
  await page.goto('/')
  await expect(page.getByLabel('当前日期')).toContainText('11月6日')
  await expect(page.getByText('深夜打卡时段 · 04:00 前完成将计入当日打卡')).toBeVisible()
  await expect(page.getByRole('button', { name: '开始学习', exact: true })).toBeVisible()

  // 06:30 Shanghai on Nov 7 -> business date is Nov 7, before 09:00 release with weekly check-in, preview, and shortcuts
  await page.clock.setFixedTime(new Date('2026-11-06T22:30:00Z'))
  await page.route('**/api/v1/daily/today', (route) => route.fulfill({ json: {
    content: null,
    progress: { phrases_total: 0, phrases_learned: 0, words_total: 0, words_learned: 0 },
    review: { due_count: 5 },
    tomorrow: null,
    today_preview: {
      theme_zh: '咖啡馆与寒暄',
      theme_en: 'Coffee & Small Talk',
      category_zh: '生活场景',
      difficulty: 'intermediate',
      cefr_level: 'B1-B2',
    },
    availability: 'before_release',
    release_at: '2026-11-07T01:00:00Z',
    business_date: '2026-11-07',
    previous_content: {
      id: 1,
      date: '2026-11-06',
      theme_zh: '咖啡馆与寒暄',
      theme_en: 'Coffee & Small Talk',
      category_zh: '生活场景',
    },
  } }))
  await page.goto('/')
  await expect(page.getByRole('region', { name: '本周学习打卡' })).toBeVisible()
  const lock = page.locator('.daily-lock')
  await expect(lock).toContainText('今日内容将在 09:00 推送')
  await expect(lock).toContainText('今日主题预览')
  await expect(lock).toContainText('咖啡馆与寒暄')
  await expect(lock).toContainText('Coffee & Small Talk')
  await expect(lock.getByRole('button', { name: '回顾昨日「咖啡馆与寒暄」' })).toBeVisible()
  await expect(lock.getByRole('button', { name: '去复习（5 项）' })).toBeVisible()
  await lock.getByRole('button', { name: '去复习（5 项）' }).click()
  await expect(page).toHaveURL(/\/practice\/review$/)
})

test('resumes cross-device word draft from /daily/today and /learn/draft and clears it on report', async ({ page }) => {
  await installInstantMedia(page)
  await mockApp(page)

  let deleteDraftCalls = 0
  const wordItem = {
    ...words[0],
    type: 'word',
    stage2_quiz: { question: '选择正确释义', options: choice.options, answer: 'A' },
    stage3_quiz: { question: '语境选择', options: choice.options, answer: 'A' },
  }
  const remoteDraft = {
    version: 2,
    session: {
      session_id: 'sess-word-remote',
      learn_type: 'word',
      theme_zh: content.theme_zh,
      theme_en: content.theme_en,
      total_items: 1,
      batch_size: 1,
      already_completed: false,
      other_type_completed: true,
      items: [wordItem],
    },
    phase: 'quiz',
    exposureIndex: 0,
    quizQueue: [{ item: wordItem, stage: 2 }],
    quizIndex: 0,
    retryQueue: [],
    attemptState: {},
    recallOrder: [words[0].id],
    recallIndex: 0,
    masteryResults: {},
    knownIds: [],
    memoryDraft: {
      context: { version: 2, activity_id: 'remote-word-act', source: 'learn' },
      items: {},
    },
    savedAt: Date.now(),
    startTime: Date.now() - 10_000,
  }

  await page.route('**/api/v1/daily/today*', (route) => route.fulfill({ json: {
    content,
    progress: {
      phrases_total: 8,
      phrases_learned: 8,
      words_total: 16,
      words_learned: 0,
      active_draft_type: 'word',
      active_draft_updated_at: 1733660000000,
    },
    review: { due_count: 12 },
    tomorrow: { theme_zh: '城市漫步', theme_en: 'A Walk in the City', category_zh: '旅行出行' },
    availability: 'available',
    release_at: '2026-11-06T01:00:00Z',
  } }))
  await page.route('**/api/v1/learn/draft*', (route) => {
    const method = route.request().method()
    if (method === 'GET') {
      return route.fulfill({ json: { draft: remoteDraft, saved_at_ms: remoteDraft.savedAt, already_completed: false } })
    }
    if (method === 'DELETE') {
      deleteDraftCalls++
      return route.fulfill({ json: { status: 'ok' } })
    }
    return route.fulfill({ json: { status: 'ok', saved_at_ms: remoteDraft.savedAt } })
  })

  await page.goto('/')
  const resumeBtn = page.getByRole('button', { name: '继续上次学习' })
  await expect(resumeBtn).toBeVisible()
  await resumeBtn.click()
  await expect(page).toHaveURL(/\/learn\/1\/word$/)

  // Should resume directly in Stage 2 quiz and hydrate remote memoryDraft
  await expect(page.locator('.learn-stage-tag')).toHaveText('第二阶段 · 理解')
  await expect(page.getByText('选择正确释义')).toBeVisible()
  const hydrated = await page.evaluate(
    () => Object.entries(localStorage).find(([k]) => k.endsWith('memory:remote-word-act'))?.[1] ?? null,
  )
  expect(hydrated).toContain('remote-word-act')

  await page.locator('.opt').first().click()
  await page.getByRole('button', { name: '确认', exact: true }).click()
  await page.getByRole('button', { name: '继续', exact: true }).click()

  // Complete Stage 4 self-recall -> report deletes server draft
  await page.getByRole('button', { name: '揭示答案', exact: true }).click()
  await page.getByRole('button', { name: '记住了', exact: true }).click()

  await expect(page.getByText('学习记录已保存')).toBeVisible()
  await expect.poll(() => deleteDraftCalls).toBeGreaterThanOrEqual(1)
})

test('clicking 已掌握 advances cleanly to the next word without sticky focus or cascading marks', async ({ page }) => {
  await installInstantMedia(page)
  await mockApp(page)

  await page.route('**/api/v1/learn/session', (route) => route.fulfill({ json: {
    session_id: 'known-sticky-sess',
    learn_type: 'word',
    theme_zh: content.theme_zh,
    theme_en: content.theme_en,
    total_items: 2,
    batch_size: 2,
    items: [words[0], words[1]].map((w) => ({
      ...w,
      type: 'word',
      stage2_quiz: { question: '选择正确释义', options: choice.options, answer: 'A' },
      stage3_quiz: { question: '语境选择', options: choice.options, answer: 'A' },
    })),
  } }))

  await page.goto('/learn/1/word')
  await expect(page.locator('.learn-card__en')).toHaveText('barista')

  const firstKnownBtn = await page.locator('.learn-known-btn').elementHandle()
  await page.locator('.learn-known-btn').click()

  await expect(page.locator('.learn-card__en')).toHaveText('espresso')
  await expect(page.locator('.learn-undo-toast')).toContainText('barista')
  await expect(page.locator('.learn-known-btn')).toBeVisible()

  await expect.poll(() => page.evaluate((el) => !el?.isConnected, firstKnownBtn)).toBe(true)
  const knownStillFocused = await page.evaluate(
    () => document.activeElement?.classList.contains('learn-known-btn') ?? false,
  )
  expect(knownStillFocused).toBe(false)
})

function makeWordLearnItems(options: { firstStage4?: boolean; secondStage4?: boolean } = {}) {
  const stage4For = (word: string, meaning: string) => ({
    type: 'letter_select' as const,
    prompt: meaning,
    word_tiles: [...word],
    correct_phrase: word,
  })
  return [words[0], words[1]].map((w, idx) => {
    const includeStage4 = idx === 0 ? options.firstStage4 : options.secondStage4
    return {
      ...w,
      type: 'word' as const,
      stage2_quiz: { question: `${w.word} 释义`, options: choice.options, answer: 'A' },
      stage3_quiz: { question: `${w.word} 语境`, options: choice.options, answer: 'A' },
      ...(includeStage4 ? { stage4_quiz: stage4For(w.word, w.meaning) } : {}),
    }
  })
}

async function mockRecallDraft(page: Page, items: ReturnType<typeof makeWordLearnItems>) {
  const attemptPassed = {
    stage2Passed: true,
    stage3Passed: true,
    stage2First: true,
    stage3First: true,
    enteredRetry: false,
  }
  const recallDraft = {
    version: 2,
    session: {
      session_id: 'sess-recall-known-regression',
      learn_type: 'word',
      theme_zh: content.theme_zh,
      theme_en: content.theme_en,
      total_items: items.length,
      batch_size: items.length,
      already_completed: false,
      other_type_completed: true,
      items,
    },
    phase: 'recall',
    exposureIndex: 0,
    quizQueue: [],
    quizIndex: 0,
    retryQueue: [],
    attemptState: Object.fromEntries(items.map((it) => [it.id, attemptPassed])),
    recallOrder: items.map((it) => it.id),
    recallIndex: 0,
    masteryResults: {},
    knownIds: [],
    savedAt: Date.now(),
    startTime: Date.now() - 10_000,
  }
  await page.route('**/api/v1/learn/draft*', (route) => {
    const method = route.request().method()
    if (method === 'GET') {
      return route.fulfill({ json: { draft: recallDraft, saved_at_ms: recallDraft.savedAt, already_completed: false } })
    }
    return route.fulfill({ json: { status: 'ok', saved_at_ms: recallDraft.savedAt } })
  })
}

test('marking 已掌握 after submitting a quiz question keeps 确认 and 继续 responsive on the next item', async ({ page }) => {
  await installInstantMedia(page)
  await mockApp(page)
  const items = makeWordLearnItems()

  await page.route('**/api/v1/learn/session', (route) => route.fulfill({ json: {
    session_id: 'quiz-known-post-submit',
    learn_type: 'word',
    theme_zh: content.theme_zh,
    theme_en: content.theme_en,
    total_items: items.length,
    batch_size: items.length,
    items,
  } }))

  await page.goto('/learn/1/word')
  await expect(page.locator('.learn-card__en')).toHaveText('barista')
  await page.getByRole('button', { name: '继续', exact: true }).click()
  await expect(page.locator('.learn-card__en')).toHaveText('espresso')
  await page.getByRole('button', { name: '继续', exact: true }).click()

  // Stage 2 item 1: submit answer (starts answerAudio), then mark 已掌握
  await expect(page.locator('.learn-stage-tag')).toHaveText('第二阶段 · 理解')
  await expect(page.locator('.prompt')).toHaveText('barista 释义')
  await page.locator('.opt').first().click()
  await page.getByRole('button', { name: '确认', exact: true }).click()
  await expect(page.getByText('回答正确')).toBeVisible()
  await expect(page.getByRole('button', { name: '继续', exact: true })).toBeVisible()

  await page.getByRole('button', { name: '已掌握', exact: true }).click()

  // Item 2 replaces item 1 at quizIndex=0; 确认 and 继续 must remain responsive
  await expect(page.locator('.prompt')).toHaveText('espresso 释义')
  await page.locator('.opt').first().click()
  await page.getByRole('button', { name: '确认', exact: true }).click()
  await expect(page.getByText('回答正确')).toBeVisible()
  const continueBtn = page.getByRole('button', { name: '继续', exact: true })
  await expect(continueBtn).toBeVisible()
  await continueBtn.click()

  await expect(page.locator('.learn-stage-tag')).toHaveText('第三阶段 · 运用')
  await expect(page.locator('.prompt')).toHaveText('espresso 语境')
})

test('undoing 已掌握 after submitting the replacement quiz question keeps 确认 and 继续 responsive', async ({ page }) => {
  await installInstantMedia(page)
  await mockApp(page)
  const items = makeWordLearnItems()

  await page.route('**/api/v1/learn/session', (route) => route.fulfill({ json: {
    session_id: 'quiz-known-undo-submit',
    learn_type: 'word',
    theme_zh: content.theme_zh,
    theme_en: content.theme_en,
    total_items: items.length,
    batch_size: items.length,
    items,
  } }))

  await page.goto('/learn/1/word')
  await expect(page.locator('.learn-card__en')).toHaveText('barista')
  await page.getByRole('button', { name: '继续', exact: true }).click()
  await expect(page.locator('.learn-card__en')).toHaveText('espresso')
  await page.getByRole('button', { name: '继续', exact: true }).click()

  // Mark item 1 known -> moves in-place at quizIndex=0 to item 2 -> submit item 2 -> undo back to item 1
  await expect(page.locator('.prompt')).toHaveText('barista 释义')
  await page.getByRole('button', { name: '已掌握', exact: true }).click()
  await expect(page.locator('.prompt')).toHaveText('espresso 释义')
  await page.locator('.opt').first().click()
  await page.getByRole('button', { name: '确认', exact: true }).click()
  await expect(page.getByText('回答正确')).toBeVisible()

  await page.getByRole('button', { name: '撤销', exact: true }).click()
  await expect(page.locator('.prompt')).toHaveText('barista 释义')
  await page.locator('.opt').first().click()
  await page.getByRole('button', { name: '确认', exact: true }).click()
  await expect(page.getByText('回答正确')).toBeVisible()
  const continueBtn = page.getByRole('button', { name: '继续', exact: true })
  await expect(continueBtn).toBeVisible()
  await continueBtn.click()

  await expect(page.locator('.prompt')).toHaveText('espresso 释义')
})

test('marking 已掌握 after skipping recall spelling keeps 确认答案 and 继续 responsive on the next item', async ({ page }) => {
  await installInstantMedia(page)
  await mockApp(page)
  await mockRecallDraft(page, makeWordLearnItems({ firstStage4: true, secondStage4: true }))

  await page.goto('/learn/1/word')
  await expect(page.locator('.learn-card .learn-stage-tag')).toHaveText('拼出这个单词')
  await expect(page.locator('.learn-card__zh')).toHaveText('咖啡师')

  await page.getByRole('button', { name: '跳过', exact: true }).click()
  await expect(page.getByRole('button', { name: '继续', exact: true })).toBeVisible()
  await page.getByRole('button', { name: '已掌握', exact: true }).click()

  await expect(page.locator('.learn-card .learn-stage-tag')).toHaveText('拼出这个单词')
  await expect(page.locator('.learn-card__zh')).toHaveText('浓缩咖啡')
  for (const ch of 'espresso') {
    await page.keyboard.press(ch)
  }
  await page.getByRole('button', { name: '确认答案', exact: true }).click()
  await expect(page.getByText('拼写正确')).toBeVisible()
  const continueBtn = page.getByRole('button', { name: '继续', exact: true })
  await expect(continueBtn).toBeVisible()
  await continueBtn.click()

  await expect(page.getByText('学习记录已保存')).toBeVisible()
})

test('marking 已掌握 after revealing self-recall keeps 确认答案 and 继续 responsive on the next spelling item', async ({ page }) => {
  await installInstantMedia(page)
  await mockApp(page)
  await mockRecallDraft(page, makeWordLearnItems({ firstStage4: false, secondStage4: true }))

  await page.goto('/learn/1/word')
  await expect(page.locator('.learn-card .learn-stage-tag')).toHaveText('用英语怎么说？')
  await expect(page.locator('.learn-card__zh')).toHaveText('咖啡师')

  await page.getByRole('button', { name: '揭示答案', exact: true }).click()
  await expect(page.getByRole('button', { name: '记住了', exact: true })).toBeVisible()
  await page.getByRole('button', { name: '已掌握', exact: true }).click()

  await expect(page.locator('.learn-card .learn-stage-tag')).toHaveText('拼出这个单词')
  await expect(page.locator('.learn-card__zh')).toHaveText('浓缩咖啡')
  for (const ch of 'espresso') {
    await page.keyboard.press(ch)
  }
  await page.getByRole('button', { name: '确认答案', exact: true }).click()
  await expect(page.getByText('拼写正确')).toBeVisible()
  const continueBtn = page.getByRole('button', { name: '继续', exact: true })
  await expect(continueBtn).toBeVisible()
  await continueBtn.click()

  await expect(page.getByText('学习记录已保存')).toBeVisible()
})

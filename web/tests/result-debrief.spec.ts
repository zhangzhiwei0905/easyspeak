import { expect, test, type Page } from '@playwright/test'
import { content, mockApp, phrases } from './fixtures'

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

async function assertNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)
  expect(overflow).toBe(false)
}

test('QuizResult renders 2-col desktop & 1-col mobile breakdown, filters, audio, and achievement progress', async ({ page }) => {
  await installInstantMedia(page)
  await mockApp(page)

  const quizQuestions = [
    {
      question_id: 1,
      question_type: 'phrase_meaning_choice',
      interaction_type: 'choice',
      prompt: '"For here or to go?" 是什么意思？',
      options: [
        { key: 'A', text: '堂食还是带走？', is_answer: true },
        { key: 'B', text: '可以续杯吗？', is_answer: false },
      ],
      accepted_answers: ['堂食还是带走？'],
      hint: '点餐时常被问到是否外带。',
      explanation: 'for here 指堂食，to go 指外带。',
      meaning: '堂食还是带走？',
      item_type: 'phrase',
      tts_text: 'For here or to go?',
    },
    {
      question_id: 1,
      question_type: 'word_meaning_choice',
      interaction_type: 'choice',
      prompt: 'barista 是什么意思？',
      options: [
        { key: 'A', text: '咖啡师', is_answer: true },
        { key: 'B', text: '服务员', is_answer: false },
      ],
      accepted_answers: ['咖啡师'],
      hint: 'The barista remembers my order.',
      explanation: 'barista 源于意大利语，专指在吧台制作意式咖啡的咖啡师。',
      meaning: 'n. 咖啡师',
      item_type: 'word',
      tts_text: 'barista',
    },
    {
      question_id: 8,
      question_type: 'word_phonetic_choice',
      interaction_type: 'choice',
      prompt: '/rɪˈsiːt/ 对应哪个单词？',
      options: [
        { key: 'A', text: 'recipe', is_answer: false },
        { key: 'B', text: 'receipt', is_answer: true },
      ],
      accepted_answers: ['receipt'],
      hint: '收据，注意 p 不发音',
      explanation: 'receipt 读作 /rɪˈsiːt/，recipe 读作 /ˈresəpi/。',
      meaning: 'n. 收据',
      item_type: 'word',
      tts_text: 'receipt',
    },
  ]

  await page.route('**/api/v1/quiz/generate', (route) => route.fulfill({ json: quizQuestions }))
  await page.route('**/api/v1/quiz/submit', (route) => route.fulfill({
    json: {
      total: 3,
      correct: 2,
      accuracy: 67,
      details: [
        {
          question_id: 1,
          question_type: 'phrase_meaning_choice',
          prompt: quizQuestions[0].prompt,
          user_answer: '堂食还是带走？',
          correct_answer: '堂食还是带走？',
          correct: true,
          hint: quizQuestions[0].hint,
          tts_text: 'For here or to go?',
          meaning: '堂食还是带走？',
          explanation: quizQuestions[0].explanation,
        },
        {
          question_id: 1,
          question_type: 'word_meaning_choice',
          prompt: quizQuestions[1].prompt,
          user_answer: '咖啡师',
          correct_answer: '咖啡师',
          correct: true,
          hint: quizQuestions[1].hint,
          tts_text: 'barista',
          meaning: 'n. 咖啡师',
          explanation: quizQuestions[1].explanation,
        },
        {
          question_id: 8,
          question_type: 'word_phonetic_choice',
          prompt: quizQuestions[2].prompt,
          user_answer: 'recipe',
          correct_answer: 'receipt',
          correct: false,
          hint: quizQuestions[2].hint,
          tts_text: 'receipt',
          meaning: 'n. 收据',
          explanation: quizQuestions[2].explanation,
        },
      ],
      achievement_feedback: {
        newly_unlocked: [],
        daily_completed: false,
        active_streak_days: 5,
      },
    },
  }))
  await page.route('**/api/v1/user/achievements', (route) => route.fulfill({
    json: {
      achievements: [
        {
          id: 'quiz_100',
          name: '心中有数',
          desc: '累计答题 100 道',
          category: 'quiz',
          category_zh: '答题练习',
          icon: '',
          unlocked: false,
          unlocked_at: null,
          progress: 94,
          target: 100,
          suffix: '题',
        },
        {
          id: 'quiz_accuracy',
          name: '认真又准确',
          desc: '正确率 ≥ 80%',
          category: 'quiz_accuracy',
          category_zh: '正确率里程碑',
          icon: '',
          unlocked: false,
          unlocked_at: null,
          progress: 78,
          target: 80,
          suffix: '%',
        },
      ],
    },
  }))

  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/quiz-play?mode=random&count=10')

  for (let i = 0; i < 3; i++) {
    await page.locator('.opt').first().click()
    await page.getByRole('button', { name: '确认答案', exact: true }).click()
    await page.locator('.focus-actions button').click()
  }

  await expect(page).toHaveURL(/\/quiz-result/)
  await expect(page.locator('.result-hero')).toBeVisible()
  await expect(page.locator('.quiz-kpi-grid')).toContainText('x2')
  await expect(page.getByRole('button', { name: '再来一轮', exact: true })).toHaveCount(1)
  await expect(page.getByRole('button', { name: '错题再练 (1)', exact: true })).toBeVisible()
  await expect(page.locator('.quiz-ach-progress-card')).toContainText('心中有数')

  const summaryCard = page.getByRole('region', { name: '本次答题详细总结' })
  await expect(summaryCard).toContainText('短语掌握')
  await expect(summaryCard).toContainText('单词掌握')
  await expect(summaryCard).toContainText('单词音标')

  // Default tab shows only wrong items (1 item)
  const detailsCard = page.getByRole('region', { name: '答题明细' })
  await expect(detailsCard.locator('.quiz-detail-item')).toHaveCount(1)
  await detailsCard.getByRole('button', { name: '展开辨析与例句' }).click()
  await expect(detailsCard).toContainText('receipt 读作 /rɪˈsiːt/')

  // Switch to all items (3 items) and filter by type
  await detailsCard.getByRole('tab', { name: '全部题目 (3)' }).click()
  await expect(detailsCard.locator('.quiz-detail-item')).toHaveCount(3)
  await detailsCard.getByRole('button', { name: '短语英选中', exact: true }).click()
  await expect(detailsCard.locator('.quiz-detail-item')).toHaveCount(1)
  await expect(detailsCard).toContainText('For here or to go?')

  // Verify outer section wrappers are borderless while left summary hero stays elevated
  const sectionBoxes = await page.evaluate(() =>
    ['.quiz-ach-progress-card', '.quiz-summary-card', '.quiz-details-card'].map((selector) => {
      const el = document.querySelector(selector)
      const cs = el ? getComputedStyle(el) : null
      return {
        selector,
        backgroundColor: cs?.backgroundColor,
        borderLeftWidth: cs?.borderLeftWidth,
        borderRightWidth: cs?.borderRightWidth,
        borderBottomWidth: cs?.borderBottomWidth,
        borderRadius: cs?.borderRadius,
        boxShadow: cs?.boxShadow,
      }
    }),
  )
  for (const box of sectionBoxes) {
    expect(box.backgroundColor).toBe('rgba(0, 0, 0, 0)')
    expect(box.borderLeftWidth).toBe('0px')
    expect(box.borderRightWidth).toBe('0px')
    expect(box.borderBottomWidth).toBe('0px')
    expect(box.borderRadius).toBe('0px')
    expect(box.boxShadow).toBe('none')
  }
  const heroBorder = await page.locator('.quiz-result-hero').evaluate((el) => getComputedStyle(el).borderTopWidth)
  expect(heroBorder).toBe('2px')

  // Verify 2-column layout on Web and 1-column no-overflow on Mobile light/dark
  const webColumns = await page.locator('.quiz-result-layout').evaluate((el) =>
    getComputedStyle(el).gridTemplateColumns.split(' ').filter(Boolean).length,
  )
  expect(webColumns).toBe(2)
  await assertNoHorizontalOverflow(page)

  for (const theme of ['light', 'dark']) {
    await page.evaluate((value) => { document.documentElement.dataset.theme = value }, theme)
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 844 })
      await assertNoHorizontalOverflow(page)
    }
  }

  // Test 错题再练 navigation
  await page.getByRole('button', { name: '错题再练 (1)', exact: true }).click()
  await expect(page).toHaveURL(/\/quiz-play\?mode=wrong_review/)
})

test('LearnSession check-in debrief handles collapsed weak list, speaker isolation, and 30s drill without extra API writes', async ({ page }) => {
  await installInstantMedia(page)
  await mockApp(page)

  let progressCalls = 0
  let reportCalls = 0
  let reviewCompleteCalls = 0
  await page.route('**/api/v1/learn/session', (route) => route.fulfill({
    json: {
      session_id: 'debrief-phrase-sess',
      learn_type: 'phrase',
      theme_zh: content.theme_zh,
      theme_en: content.theme_en,
      total_items: 2,
      batch_size: 2,
      items: [phrases[0], phrases[2]].map((p, index) => ({
        ...p,
        type: 'phrase',
        example_en: p.examples[0].en,
        example_cn: p.examples[0].cn,
        stage2_quiz: {
          question: index === 0 ? '“For here or to go?” 是什么意思？' : '“Could I get a refill?” 是什么意思？',
          options: [
            { key: 'A', text: p.meaning },
            { key: 'B', text: '请帮我结账' },
          ],
          answer: 'A',
          hint: '点单场景常用句。',
        },
        stage3_quiz: {
          question: index === 0 ? '店员问你堂食还是打包时应选？' : '喝完咖啡想续杯怎么说？',
          options: [
            { key: 'A', text: p.phrase },
            { key: 'B', text: 'Keep the change.' },
          ],
          answer: 'A',
          hint: '结合具体对话场景记忆更牢。',
        },
      })),
    },
  }))
  await page.route('**/api/v1/learn/progress', (route) => {
    progressCalls += 1
    return route.fulfill({ json: { ok: true, achievement_feedback: { newly_unlocked: [], daily_completed: true, active_streak_days: 7 } } })
  })
  await page.route('**/api/v1/learn/report', (route) => {
    reportCalls += 1
    return route.fulfill({
      json: {
        study_streak: 7,
        total_study_days: 24,
        daily_completed: true,
        message: '已保存',
        check_in: { checked_in: true, streak_day: 7, reward_seconds: 900, next_reward_seconds: 300, reward_days: 7 },
      },
    })
  })
  await page.route('**/api/v1/review/complete', (route) => {
    reviewCompleteCalls += 1
    return route.fulfill({ json: { ok: true } })
  })

  await page.goto('/learn/1/phrase')
  // Stage 1: exposure x2
  await page.getByRole('button', { name: '继续', exact: true }).click()
  await page.getByRole('button', { name: '继续', exact: true }).click()

  // Stage 2/3: intentionally miss first Stage 2 question once so phrases[0] becomes weak
  let missedOnce = false
  for (let safety = 0; safety < 10; safety++) {
    const prompt = await page.locator('.learn-stage-tag').first().innerText()
    if (prompt.includes('回忆')) break
    if (!missedOnce && prompt.includes('理解')) {
      missedOnce = true
      await page.locator('.opt').nth(1).click()
    } else {
      await page.locator('.opt').first().click()
    }
    await page.getByRole('button', { name: '确认', exact: true }).click()
    await page.getByRole('button', { name: '继续', exact: true }).click()
  }

  // Stage 4: remember both items cleanly
  for (let i = 0; i < 2; i++) {
    await page.getByRole('button', { name: '揭示答案', exact: true }).click()
    await page.getByRole('button', { name: '记住了', exact: true }).click()
  }

  await expect(page.getByText('今日打卡完成', { exact: true })).toBeVisible()
  await expect(page.locator('.result-hero')).not.toContainText('%')
  const weakCard = page.getByRole('region', { name: '本课卡壳表达' })
  await expect(weakCard).toContainText('本课卡壳（1）')
  await expect(weakCard).toContainText('点击展开辨析')

  // Starts collapsed
  const rowToggle = weakCard.locator('.learn-weak-row__toggle')
  await expect(rowToggle).toHaveAttribute('aria-expanded', 'false')
  await expect(weakCard.locator('.learn-weak-row__detail')).toHaveCount(0)

  // Clicking speaker button must not toggle row collapse
  await weakCard.locator('.learn-weak-row__head .speak-btn').click()
  await expect(rowToggle).toHaveAttribute('aria-expanded', 'false')
  await expect(weakCard.locator('.learn-weak-row__detail')).toHaveCount(0)

  // Clicking row expands explanation and example
  await rowToggle.click()
  await expect(rowToggle).toHaveAttribute('aria-expanded', 'true')
  await expect(weakCard.locator('.learn-weak-row__detail')).toContainText('辨析：')
  await expect(weakCard.locator('.learn-weak-row__detail')).toContainText('例句：')

  // Launch 30s drill modal and complete without extra save writes
  const drillTrigger = page.getByRole('button', { name: '趁热巩固这 1 个词（30秒）' })
  await expect(drillTrigger).toBeVisible()
  await drillTrigger.click()

  const dialog = page.locator('.learn-drill-dialog')
  await expect(dialog).toBeVisible()
  await dialog.locator('.opt').first().click()
  await dialog.getByRole('button', { name: '确认答案', exact: true }).click()
  await expect(dialog.locator('.learn-drill-feedback.is-ok')).toBeVisible()
  await dialog.getByRole('button', { name: '完成本轮巩固', exact: true }).click()

  await expect(dialog).toHaveCount(0)
  await expect(weakCard).toContainText('✓ 已趁热巩固')
  await expect(page.getByRole('button', { name: '练今日场景实战', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '再巩固一遍', exact: true })).toBeVisible()
  expect(progressCalls).toBe(1)
  expect(reportCalls).toBe(1)
  expect(reviewCompleteCalls).toBe(0)

  for (const theme of ['light', 'dark']) {
    await page.evaluate((value) => { document.documentElement.dataset.theme = value }, theme)
    for (const width of [360, 390, 1440]) {
      await page.setViewportSize({ width, height: 844 })
      await assertNoHorizontalOverflow(page)
    }
  }
})

test('LearnSession zero-weak and wordOnly debrief flows follow simplified actions', async ({ page }) => {
  await installInstantMedia(page)
  await mockApp(page)

  // Part 1: zero-weak phrase check-in shows mint banner
  await page.goto('/learn/1/phrase')
  await page.getByRole('button', { name: '继续', exact: true }).click()
  for (let i = 0; i < 2; i++) {
    await page.locator('.opt').first().click()
    await page.getByRole('button', { name: '确认', exact: true }).click()
    await page.getByRole('button', { name: '继续', exact: true }).click()
  }
  await page.getByRole('button', { name: '揭示答案', exact: true }).click()
  await page.getByRole('button', { name: '记住了', exact: true }).click()

  await expect(page.getByText('本课全部一次稳稳拿下，没有卡壳表达！')).toBeVisible()
  await expect(page.locator('.learn-weak-card')).toHaveCount(0)

  // Part 2: wordOnly (daily_completed: false) with 1 weak word
  await page.route('**/api/v1/learn/report', (route) => route.fulfill({
    json: { study_streak: 2, total_study_days: 5, daily_completed: false, message: '已保存' },
  }))
  await page.route('**/api/v1/learn/progress', (route) => route.fulfill({
    json: { ok: true, achievement_feedback: { newly_unlocked: [], daily_completed: false, active_streak_days: 2 } },
  }))

  await page.goto('/learn/1/word')
  await page.getByRole('button', { name: '继续', exact: true }).click()
  // Pass Stage 2 & Stage 3, then mark forgot in Stage 4 to mark item weak
  for (let i = 0; i < 2; i++) {
    await page.locator('.opt').first().click()
    await page.getByRole('button', { name: '确认', exact: true }).click()
    await page.getByRole('button', { name: '继续', exact: true }).click()
  }
  await page.getByRole('button', { name: '揭示答案', exact: true }).click()
  await page.getByRole('button', { name: '还没记住', exact: true }).click()

  await expect(page.getByText('单词学习完成', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '继续短语打卡', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '趁热巩固 1 词（30秒）', exact: true })).toBeVisible()
  await expect(page.getByText('回忆卡壳')).toBeVisible()

  await page.getByRole('button', { name: '趁热巩固 1 词（30秒）', exact: true }).click()
  const dialog = page.locator('.learn-drill-dialog')
  await dialog.locator('.opt').first().click()
  await dialog.getByRole('button', { name: '确认答案', exact: true }).click()
  await dialog.getByRole('button', { name: '完成本轮巩固', exact: true }).click()
  await expect(page.getByRole('button', { name: '趁热巩固 1 词（30秒）', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '继续短语打卡', exact: true })).toBeVisible()
})

test('Review completion reuses shared result board with full analysis and wrong-item review', async ({ page }) => {
  await installInstantMedia(page)
  await mockApp(page)

  const completeBodies: Array<Record<string, unknown>> = []
  await page.route('**/api/v1/review/due*', (route) => {
    const id = new URL(route.request().url()).searchParams.get('activity_id') || 'review-debrief'
    const ctx = { version: 2, source: 'review', activity_id: id }
    return route.fulfill({
      json: {
        memory_activity: ctx,
        total: 3,
        items: [
          {
            id: 1,
            item_type: 'phrase',
            text: 'For here or to go?',
            phonetic: null,
            meaning: '堂食还是带走？',
            explanation: 'for here 指堂食，to go 指外带。',
            examples: ['For here or to go?'],
            source: '场景编写',
            part_of_speech: null,
            next_review_at: null,
            review_quizzes: [{
              question_id: 1,
              question_type: 'phrase_meaning_choice',
              interaction_type: 'choice',
              prompt: '"For here or to go?" 是什么意思？',
              options: [
                { key: 'A', text: '堂食还是带走？', is_answer: true },
                { key: 'B', text: '可以续杯吗？', is_answer: false },
              ],
              accepted_answers: ['堂食还是带走？'],
              hint: '点餐常见询问',
              explanation: 'for here 指堂食，to go 指外带。',
              meaning: '堂食还是带走？',
              item_type: 'phrase',
              tts_text: 'For here or to go?',
              check_id: 'phrase:1:0',
              memory_activity: ctx,
            }],
          },
          {
            id: 1,
            item_type: 'word',
            text: 'barista',
            phonetic: '/bəˈriːstə/',
            meaning: 'n. 咖啡师',
            explanation: 'barista 源于意大利语，专指在吧台制作意式咖啡的咖啡师。',
            examples: ['The barista remembers my order.'],
            source: null,
            part_of_speech: 'n.',
            next_review_at: null,
            review_quizzes: [{
              question_id: 1,
              question_type: 'word_meaning_choice',
              interaction_type: 'choice',
              prompt: 'barista 是什么意思？',
              options: [
                { key: 'A', text: 'n. 咖啡师', is_answer: true },
                { key: 'B', text: 'n. 服务员', is_answer: false },
              ],
              accepted_answers: ['n. 咖啡师'],
              hint: 'The barista remembers my order.',
              explanation: 'barista 源于意大利语，专指在吧台制作意式咖啡的咖啡师。',
              meaning: 'n. 咖啡师',
              item_type: 'word',
              tts_text: 'barista',
              check_id: 'word:1:0',
              memory_activity: ctx,
            }],
          },
          {
            id: 8,
            item_type: 'word',
            text: 'receipt',
            phonetic: '/rɪˈsiːt/',
            meaning: 'n. 收据',
            explanation: 'receipt 读作 /rɪˈsiːt/，注意 p 不发音。',
            examples: ['Can I have a receipt?'],
            source: null,
            part_of_speech: 'n.',
            next_review_at: null,
            review_quizzes: [{
              question_id: 8,
              question_type: 'word_phonetic_choice',
              interaction_type: 'choice',
              prompt: '/rɪˈsiːt/ 对应哪个单词？',
              options: [
                { key: 'A', text: 'recipe', is_answer: false },
                { key: 'B', text: 'receipt', is_answer: true },
              ],
              accepted_answers: ['receipt'],
              hint: '收据，注意 p 不发音',
              explanation: 'receipt 读作 /rɪˈsiːt/，注意 p 不发音。',
              meaning: 'n. 收据',
              item_type: 'word',
              tts_text: 'receipt',
              check_id: 'word:8:0',
              memory_activity: ctx,
            }],
          },
        ],
      },
    })
  })
  await page.route('**/api/v1/memory/checkpoint', (route) =>
    route.fulfill({ json: { memory_results: [{ receipt_id: 91 }] } }),
  )
  await page.route('**/api/v1/review/complete', (route) => {
    completeBodies.push(route.request().postDataJSON() as Record<string, unknown>)
    return route.fulfill({ json: { updated: 1 } })
  })

  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/practice/review')
  await page.getByRole('button', { name: '开始复习', exact: true }).click()

  for (let i = 0; i < 3; i++) {
    await expect(page.getByText(`第 ${i + 1} / 3 题`)).toBeVisible()
    const prompt = (await page.locator('.quiz-card-main .prompt').textContent()) ?? ''
    if (prompt.includes('/rɪˈsiːt/')) {
      await page.locator('.opt').filter({ hasText: 'recipe' }).click()
    } else {
      await page.locator('.opt').first().click()
    }
    await page.getByRole('button', { name: '提交答案', exact: true }).click()
    await page.getByRole('button', { name: '继续', exact: true }).click()
  }

  await expect(page.getByText('复习完成！', { exact: true })).toBeVisible()
  expect(completeBodies).toHaveLength(3)
  expect(completeBodies.every((body) => typeof body.question_type === 'string' && body.question_type.length > 0)).toBe(true)

  await expect(page.locator('.result-hero__pct')).toContainText('67%')
  await expect(page.locator('.quiz-kpi-grid')).toContainText('2/3')
  await expect(page.locator('.quiz-kpi-grid')).toContainText('1')

  const summaryCard = page.getByRole('region', { name: '本次复习详细总结' })
  await expect(summaryCard).toContainText('短语复习')
  await expect(summaryCard).toContainText('单词复习')
  await expect(summaryCard).toContainText('复习诊断：')

  const detailsCard = page.getByRole('region', { name: '答题明细' })
  await expect(detailsCard.getByRole('tab', { name: '只看错题 (1)' })).toHaveAttribute('aria-selected', 'true')
  await expect(detailsCard.locator('.quiz-detail-item')).toHaveCount(1)
  await expect(detailsCard).toContainText('recipe')
  await expect(detailsCard).toContainText('receipt')
  await detailsCard.getByRole('button', { name: '展开辨析与例句' }).click()
  await expect(detailsCard).toContainText('receipt 读作 /rɪˈsiːt/')

  await detailsCard.getByRole('tab', { name: '全部题目 (3)' }).click()
  await expect(detailsCard.locator('.quiz-detail-item')).toHaveCount(3)
  await detailsCard.getByRole('button', { name: '短语英选中', exact: true }).click()
  await expect(detailsCard.locator('.quiz-detail-item')).toHaveCount(1)

  const webColumns = await page.locator('.quiz-result-layout').evaluate((el) =>
    getComputedStyle(el).gridTemplateColumns.split(' ').filter(Boolean).length,
  )
  expect(webColumns).toBe(2)

  for (const theme of ['light', 'dark']) {
    await page.evaluate((value) => { document.documentElement.dataset.theme = value }, theme)
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 844 })
      await assertNoHorizontalOverflow(page)
    }
  }
})

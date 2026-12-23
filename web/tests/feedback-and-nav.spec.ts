import { test, expect } from '@playwright/test'
import { mockApp } from './fixtures'

test('feedback supports image upload, admin multi-turn reply notification, and quota reward', async ({ page }) => {
  await mockApp(page)
  const tinyPng = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  )

  let unreadCount = 1
  const feedbackThread = {
    id: 88,
    content: '复习页面的提示语希望更清晰',
    image_urls: ['/api/v1/feedback/images/fb_00000000000000000000000000000001.webp'],
    status: 'pending',
    reward_seconds: 0,
    admin_note: null as string | null,
    messages: [
      {
        id: 1,
        sender_role: 'admin',
        content: '能具体说说哪一句提示不够清晰吗？',
        image_urls: [],
        created_at: '2026-12-04T03:05:00Z',
      },
    ],
    user_unread_count: 1,
    admin_unread_count: 0,
    last_sender_role: 'admin',
    last_message_at: '2026-12-04T03:05:00Z',
    created_at: '2026-12-04T03:00:00Z',
    reviewed_at: null,
  }

  await page.route('**/api/v1/feedback/images/fb_*', (route) =>
    route.fulfill({ contentType: 'image/png', body: tinyPng }),
  )
  await page.route('**/api/v1/feedback/images', (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    return route.fulfill({
      status: 201,
      json: {
        filename: 'fb_00000000000000000000000000000002.webp',
        url: '/api/v1/feedback/images/fb_00000000000000000000000000000002.webp',
      },
    })
  })
  await page.route('**/api/v1/feedback/unread', (route) =>
    route.fulfill({
      json: unreadCount > 0
        ? {
            unread_count: unreadCount,
            unread_threads: 1,
            latest_feedback_id: 88,
            latest_status: 'pending',
            latest_reward_seconds: 0,
            latest_preview: '能具体说说哪一句提示不够清晰吗？',
            latest_at: '2026-12-04T03:05:00Z',
          }
        : {
            unread_count: 0,
            unread_threads: 0,
            latest_feedback_id: null,
            latest_status: null,
            latest_reward_seconds: 0,
            latest_preview: null,
            latest_at: null,
          },
    }),
  )
  await page.route('**/api/v1/feedback/mine', (route) =>
    route.fulfill({
      json: {
        items: [{ ...feedbackThread, user_unread_count: unreadCount }],
        reward_minutes: 10,
        unread_count: unreadCount,
      },
    }),
  )
  await page.route('**/api/v1/feedback/88/read', (route) => {
    unreadCount = 0
    feedbackThread.user_unread_count = 0
    return route.fulfill({ json: { ok: true, unread_count: 0 } })
  })
  await page.route('**/api/v1/feedback/88/messages', async (route) => {
    const body = route.request().postDataJSON() as { content: string; image_paths?: string[] }
    const msg = {
      id: 2,
      sender_role: 'user',
      content: body.content,
      image_urls: (body.image_paths ?? []).map((f) => `/api/v1/feedback/images/${f}`),
      created_at: '2026-12-04T03:10:00Z',
    }
    feedbackThread.messages.push(msg)
    feedbackThread.admin_unread_count = 1
    feedbackThread.last_sender_role = 'user'
    return route.fulfill({ status: 201, json: feedbackThread })
  })

  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')

  // Opening the app shows the reply banner and unread dot on the 我的 tab
  const banner = page.locator('.feedback-reply-banner')
  await expect(banner).toBeVisible()
  await expect(banner).toContainText('管理员回复了你的反馈')
  await expect(banner).toContainText('能具体说说哪一句提示不够清晰吗')
  await expect(page.locator('.tabbar__unread-dot')).toHaveText('1')

  // Profile gear also shows exact unread feedback count before opening Settings
  await page.getByRole('link', { name: '我的' }).click()
  await expect(page.locator('.icon-button__dot')).toHaveText('1')

  // Clicking the banner opens Settings -> feedback dialog -> auto-expands & marks read
  await banner.getByRole('button', { name: /管理员回复/ }).click()
  const dialog = page.getByRole('dialog', { name: '意见反馈' })
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText('能具体说说哪一句提示不够清晰吗？')

  // Upload a follow-up screenshot & send user follow-up message
  const fileInputs = dialog.locator('input[type="file"]')
  await fileInputs.nth(1).setInputFiles({
    name: 'screenshot.png',
    mimeType: 'image/png',
    buffer: tinyPng,
  })
  await expect(dialog.getByRole('button', { name: '图片 (1/3)' })).toBeVisible()
  await dialog.getByPlaceholder('继续回复或补充说明...').fill('主要是完成后的总结文案有点长')
  await dialog.getByRole('button', { name: '发送回复' }).click()

  await expect(dialog).toContainText('主要是完成后的总结文案有点长')
})

test('top-level tabs are independent and back returns to active tab directly', async ({ page }) => {
  await mockApp(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  await expect(page.locator('.push-card')).toBeVisible()

  const initialLen = await page.evaluate(() => window.history.length)

  // Switch across all top-level tabs and practice sub-tabs
  await page.getByRole('link', { name: '内容库' }).click()
  await expect(page).toHaveURL(/\/library$/)
  await page.getByRole('link', { name: '练习' }).click()
  await expect(page).toHaveURL(/\/practice\/review$/)
  await page.getByRole('link', { name: '测验练习' }).click()
  await expect(page).toHaveURL(/\/practice\/quiz$/)
  await page.getByRole('link', { name: '收藏夹' }).click()
  await expect(page).toHaveURL(/\/vocab$/)
  await page.getByRole('button', { name: '单词', exact: true }).click()
  await expect(page).toHaveURL(/\/vocab\?type=word/)
  await page.getByRole('link', { name: '我的' }).click()
  await expect(page).toHaveURL(/\/profile$/)

  // History stack did not grow from tab switching
  const afterTabsLen = await page.evaluate(() => window.history.length)
  expect(afterTabsLen).toBe(initialLen)

  // Open secondary page Settings, then click Back -> returns straight to Profile (not old tabs)
  await page.getByRole('button', { name: '打开设置' }).click()
  await expect(page).toHaveURL(/\/settings$/)
  await page.getByRole('button', { name: '返回' }).click()
  await expect(page).toHaveURL(/\/profile$/)
})

test('admin back exits cleanly without looping through settings or bloating history', async ({ page }) => {
  await mockApp(page)
  await page.route('**/api/v1/admin/**', (route) => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/users/new-summary')) return route.fulfill({ json: { new_count: 0 } })
    if (path.endsWith('/feedback/summary')) return route.fulfill({ json: { pending_count: 0, unread_admin_count: 0 } })
    if (path.endsWith('/autofill')) return route.fulfill({ json: { enabled: true, running: false, runway_days: 7, missing_count: 0, last_run: null, last_result: null } })
    if (path.endsWith('/generate/issues')) return route.fulfill({ json: { items: [], total: 0, page: 1, pages: 1, size: 1, failed_count: 0, running_count: 0 } })
    if (path.endsWith('/content/categories')) return route.fulfill({ json: [{ key: 'life', label: '生活场景' }] })
    if (path.endsWith('/content/library/days')) return route.fulfill({ json: { items: [], total: 0, total_items: 0, page: 1, size: 10, pages: 1 } })
    return route.fulfill({ json: { items: [], total: 0, page: 1 } })
  })

  // 1) Unauthenticated key gate: Back goes to app root '/'
  await page.goto('/admin')
  await expect(page.locator('.admin-keygate')).toBeVisible()
  await page.getByRole('button', { name: '返回应用' }).click()
  await expect(page).toHaveURL(/\/$/)

  // 2) Authenticated Admin: filter/view changes replace URL without inflating history,
  //    and Back exits to '/' without leaving '/admin' behind '/settings'
  await page.addInitScript(() => localStorage.setItem('easyspeak_admin_key', 'nav-test-key'))
  await page.goto('/admin')
  const startLen = await page.evaluate(() => window.history.length)
  await page.getByRole('tab', { name: '内容库', exact: true }).click()
  await expect(page).toHaveURL(/\/admin\?view=library/)
  await page.getByLabel('大主题', { exact: true }).selectOption('life')
  await expect(page).toHaveURL(/lib_category=life/)
  expect(await page.evaluate(() => window.history.length)).toBe(startLen)

  await page.getByRole('button', { name: '返回应用' }).click()
  await expect(page).toHaveURL(/\/$/)
  expect(await page.evaluate(() => (window.history.state as { idx?: number } | null)?.idx)).toBe(0)

  // 3) Navigating to Profile -> Settings -> Back always returns to Profile, never back to Admin
  await page.getByRole('link', { name: '我的' }).click()
  await expect(page).toHaveURL(/\/profile$/)
  await page.getByRole('button', { name: '打开设置' }).click()
  await expect(page).toHaveURL(/\/settings$/)
  await page.getByRole('button', { name: '返回' }).click()
  await expect(page).toHaveURL(/\/profile$/)

  // 4) Clicking tab button matching immediate previous entry pops instead of duplicating
  await page.getByRole('button', { name: '打开设置' }).click()
  await expect(page).toHaveURL(/\/settings$/)
  await page.getByRole('link', { name: '我的' }).click()
  await expect(page).toHaveURL(/\/profile$/)
  expect(await page.evaluate(() => (window.history.state as { idx?: number } | null)?.idx)).toBe(0)
})

test('learn completion conversation transition replaces learn route and returns cleanly to today', async ({ page }) => {
  await mockApp(page)
  await page.route('**/api/v1/conversation/providers', (route) => route.fulfill({
    json: { available: true, default_provider: 'elevenlabs', providers: ['elevenlabs'], history_view: 'unified' },
  }))
  await page.goto('/')
  await page.getByRole('button', { name: /继续学习|开始学习/ }).click()
  await expect(page).toHaveURL(/\/learn\/1\/phrase$/)
  await page.getByRole('button', { name: '已掌握', exact: true }).click()
  await expect(page.getByText('今日打卡完成')).toBeVisible()

  await page.getByRole('button', { name: /练今日场景实战/ }).click()
  await expect(page).toHaveURL(/\/conversation\?mode=topic&contentId=1/)
  await expect(page.getByRole('heading', { name: '口语对话' })).toBeVisible()
  await page.getByRole('button', { name: '返回', exact: true }).click()
  await expect(page).toHaveURL(/\/$/)
  expect(await page.evaluate(() => (window.history.state as { idx?: number } | null)?.idx)).toBe(0)

  // Starting learn again and exiting via report '返回今日' pops cleanly back to '/'
  await page.getByRole('button', { name: /继续学习|开始学习/ }).click()
  await expect(page).toHaveURL(/\/learn\/1\/word$/)
  await page.getByRole('button', { name: '已掌握', exact: true }).click()
  await expect(page.getByRole('button', { name: '返回今日' })).toBeEnabled()
  await page.getByRole('button', { name: '返回今日' }).click()
  await expect(page).toHaveURL(/\/$/)
  expect(await page.evaluate(() => (window.history.state as { idx?: number } | null)?.idx)).toBe(0)
})

test('quiz cancel, replay rounds, and result exit pop back cleanly to quiz center', async ({ page }) => {
  await mockApp(page)
  await page.goto('/practice/quiz')
  await page.getByRole('button', { name: /随机出题/ }).click()
  await expect(page).toHaveURL(/\/quiz-play\?mode=random&count=10/)
  await expect(page.locator('.timer-chip')).toHaveCount(0)

  await page.locator('.opt').filter({ hasText: '咖啡师' }).click()
  await page.getByRole('button', { name: '确认答案' }).click()
  await page.getByRole('button', { name: '下一题' }).click()
  for (const word of ['For', 'here', 'or', 'to', 'go?']) {
    await page.locator('.tiles').getByRole('button', { name: word, exact: true }).click()
  }
  await page.getByRole('button', { name: '确认答案' }).click()
  await page.getByRole('button', { name: '查看结果' }).click()
  await expect(page).toHaveURL(/\/quiz-result/)

  // Replay round preserves 'from' so cancelling or returning from round 2 still pops cleanly
  await page.getByRole('button', { name: '再来一轮' }).click()
  await expect(page).toHaveURL(/\/quiz-play\?mode=random&count=10/)
  await expect(page.locator('.qplay-meta')).toBeVisible()
  await expect(page.locator('.timer-chip')).toHaveCount(0)
  await page.getByRole('button', { name: '返回', exact: true }).click()
  await expect(page.getByText('退出后当前进度不会保留，下次开始将重新随机出题。')).toBeVisible()
  await page.getByRole('dialog').getByRole('button', { name: '退出', exact: true }).click()
  await expect(page).toHaveURL(/\/practice\/quiz$/)
  expect(await page.evaluate(() => (window.history.state as { idx?: number } | null)?.idx)).toBe(0)
})

test('random quiz supports 10/20/50 count selection and starts a fresh set after exiting mid-quiz', async ({ page }) => {
  await mockApp(page)
  const generatedPayloads: Array<{ mode?: string; question_count?: number; activity_id?: string }> = []
  const byActivity = new Map<string, number>()
  let round = 0
  await page.route('**/api/v1/quiz/generate', (route) => {
    const body = route.request().postDataJSON() as { mode?: string; question_count?: number; activity_id?: string }
    generatedPayloads.push(body)
    const activityKey = body.activity_id ?? `anon-${generatedPayloads.length}`
    let currentRound = byActivity.get(activityKey)
    if (!currentRound) {
      round += 1
      currentRound = round
      byActivity.set(activityKey, currentRound)
    }
    return route.fulfill({
      json: [
        {
          question_id: currentRound * 100 + 1,
          question_type: 'word_meaning_choice',
          interaction_type: 'choice',
          prompt: `round-${currentRound}-prompt-1`,
          options: [
            { key: 'A', text: '咖啡师', is_answer: true },
            { key: 'B', text: '服务员', is_answer: false },
          ],
          accepted_answers: ['咖啡师'],
          item_type: 'word',
          tts_text: 'barista',
          check_id: `quiz:0`,
          memory_activity: { version: 2, source: 'quiz', activity_id: body.activity_id },
        },
        {
          question_id: currentRound * 100 + 2,
          question_type: 'word_meaning_choice',
          interaction_type: 'choice',
          prompt: `round-${currentRound}-prompt-2`,
          options: [
            { key: 'A', text: '堂食', is_answer: true },
            { key: 'B', text: '打包', is_answer: false },
          ],
          accepted_answers: ['堂食'],
          item_type: 'word',
          tts_text: 'for here',
          check_id: `quiz:1`,
          memory_activity: { version: 2, source: 'quiz', activity_id: body.activity_id },
        },
      ],
    })
  })

  await page.goto('/practice/quiz')
  await expect(page.getByRole('radio', { name: '10 题' })).toHaveAttribute('aria-checked', 'true')
  await page.getByRole('radio', { name: '20 题' }).click()
  await expect(page.getByRole('radio', { name: '20 题' })).toHaveAttribute('aria-checked', 'true')
  await expect(page.locator('.quiz-card--random')).toContainText('20 道混合题')

  await page.getByRole('button', { name: /随机出题/ }).click()
  await expect(page).toHaveURL(/\/quiz-play\?mode=random&count=20/)
  await expect(page.locator('.quiz-card-main .prompt')).toHaveText('round-1-prompt-1')
  await expect(page.locator('.timer-chip')).toHaveCount(0)

  // Answer Q1 and exit mid-quiz
  await page.locator('.opt').first().click()
  await page.getByRole('button', { name: '确认答案' }).click()
  await page.getByRole('button', { name: '返回', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: '退出', exact: true }).click()
  await expect(page).toHaveURL(/\/practice\/quiz$/)

  // Start again with 50 题 -> must fetch a brand-new activity_id & question set
  await page.getByRole('radio', { name: '50 题' }).click()
  await page.getByRole('button', { name: /随机出题/ }).click()
  await expect(page).toHaveURL(/\/quiz-play\?mode=random&count=50/)
  await expect(page.locator('.quiz-card-main .prompt')).toHaveText('round-2-prompt-1')

  expect(round).toBe(2)
  expect(byActivity.size).toBe(2)
  const firstPayload = generatedPayloads.find((p) => p.question_count === 20)
  const secondPayload = generatedPayloads.find((p) => p.question_count === 50)
  expect(firstPayload).toBeDefined()
  expect(secondPayload).toBeDefined()
  expect(firstPayload!.activity_id).not.toBe(secondPayload!.activity_id)
})

test('deleting conversation history detail pops back so one click returns to conversation', async ({ page }) => {
  await mockApp(page)
  let deleted = false
  await page.route('**/api/v1/conversation/providers', (route) => route.fulfill({
    json: { available: true, default_provider: 'elevenlabs', providers: ['elevenlabs'], history_view: 'unified' },
  }))
  await page.route('**/api/v1/conversation/history**', (route) => {
    const url = new URL(route.request().url())
    if (url.pathname.endsWith('/sess-1')) {
      if (route.request().method() === 'DELETE') {
        deleted = true
        return route.fulfill({ json: { deleted: true } })
      }
      return route.fulfill({
        json: {
          session_id: 'sess-1',
          mode: 'free',
          scenario: null,
          started_at: '2026-12-01T10:00:00Z',
          ended_at: '2026-12-01T10:01:00Z',
          duration_seconds: 60,
          transcript_status: 'ready',
          message_count: 1,
          messages: [{ sequence: 0, role: 'user', text: 'Hello!', interrupted: false }],
        },
      })
    }
    const items = deleted ? [] : [{
      session_id: 'sess-1',
      mode: 'free',
      scenario: null,
      started_at: '2026-12-01T10:00:00Z',
      ended_at: '2026-12-01T10:01:00Z',
      duration_seconds: 60,
      transcript_status: 'ready',
      message_count: 1,
    }]
    return route.fulfill({ json: { items, total: items.length, page: 1, size: 20, pages: 1 } })
  })

  await page.goto('/conversation')
  await page.getByRole('button', { name: '对话历史' }).click()
  await expect(page).toHaveURL(/\/conversation\/history$/)
  await page.getByRole('link', { name: /1 条对话/ }).click()
  await expect(page).toHaveURL(/\/conversation\/history\/sess-1$/)

  page.once('dialog', (dialog) => dialog.accept())
  await page.getByRole('button', { name: '删除这条复盘记录' }).click()
  await expect(page).toHaveURL(/\/conversation\/history$/)
  await page.getByRole('button', { name: '返回口语对话' }).click()
  await expect(page).toHaveURL(/\/conversation$/)
  expect(await page.evaluate(() => (window.history.state as { idx?: number } | null)?.idx)).toBe(0)
})

test('vocab mobile back button and in-settings feedback banner keep history minimal', async ({ page }) => {
  await mockApp(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.route('**/api/v1/feedback/unread', (route) => route.fulfill({
    json: {
      unread_count: 1,
      unread_threads: 1,
      latest_feedback_id: 88,
      latest_status: 'pending',
      latest_reward_seconds: 0,
      latest_preview: '收到你的建议',
      latest_at: '2026-12-04T03:05:00Z',
    },
  }))
  await page.route('**/api/v1/feedback/mine', (route) => route.fulfill({
    json: {
      items: [{
        id: 88, content: '建议', image_urls: [], status: 'pending', reward_seconds: 0,
        admin_note: null, messages: [], user_unread_count: 1, admin_unread_count: 0,
        last_sender_role: 'admin', last_message_at: '2026-12-04T03:05:00Z',
        created_at: '2026-12-04T03:00:00Z', reviewed_at: null,
      }],
      reward_minutes: 10,
      unread_count: 1,
    },
  }))
  await page.route('**/api/v1/feedback/88/read', (route) => route.fulfill({ json: { ok: true, unread_count: 0 } }))

  // Vocab mobile detail '返回收藏夹' pops idx cleanly back to 0
  await page.goto('/vocab?type=word')
  await page.getByRole('button', { name: '查看 barista' }).click()
  await expect(page).toHaveURL(/item=w1/)
  expect(await page.evaluate(() => (window.history.state as { idx?: number } | null)?.idx)).toBe(1)
  await page.getByRole('button', { name: '返回收藏夹' }).click()
  await expect(page).toHaveURL(/\/vocab\?type=word$/)
  expect(await page.evaluate(() => (window.history.state as { idx?: number } | null)?.idx)).toBe(0)

  // Feedback banner clicked while already on /settings replaces rather than pushing duplicate /settings
  await page.goto('/profile')
  await page.getByRole('button', { name: '打开设置' }).click()
  await expect(page).toHaveURL(/\/settings$/)
  await page.locator('.feedback-reply-banner__main').click()
  const dialog = page.getByRole('dialog', { name: '意见反馈' })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: '关闭', exact: true }).click()
  await page.getByRole('button', { name: '返回', exact: true }).click()
  await expect(page).toHaveURL(/\/profile$/)
})

test('feedback reply banner respects top safe-area inset and never overflows mobile viewport', async ({ page }) => {
  await mockApp(page)
  await page.route('**/api/v1/feedback/unread', (route) => route.fulfill({
    json: {
      unread_count: 2,
      unread_threads: 1,
      latest_feedback_id: 91,
      latest_status: 'accepted',
      latest_reward_seconds: 600,
      latest_preview: '感谢你的细致建议，我们已经在最新版本中优化了这一体验并为你发放了对话额度',
      latest_at: '2026-12-17T04:00:00Z',
    },
  }))

  await page.setViewportSize({ width: 390, height: 844 })
  for (const path of ['/', '/settings']) {
    await page.goto(path)
    await page.evaluate(() => document.documentElement.style.setProperty('--sat', '59px'))
    const banner = page.locator('.feedback-reply-banner')
    await expect(banner).toBeVisible()
    await expect(banner).toContainText('反馈已采纳 · 获赠 10 分钟对话额度')

    const box = await banner.boundingBox()
    expect(box).not.toBeNull()
    expect(box!.y).toBeGreaterThanOrEqual(65)
    expect(box!.x).toBeGreaterThanOrEqual(12)
    expect(box!.x + box!.width).toBeLessThanOrEqual(378)

    const metrics = await page.evaluate(() => {
      const bannerEl = document.querySelector('.feedback-reply-banner')
      const pageEl = document.querySelector('.app-main > .page')
      const firstChild = pageEl?.firstElementChild ?? pageEl
      const bRect = bannerEl?.getBoundingClientRect()
      const cRect = firstChild?.getBoundingClientRect()
      return {
        scrollWidth: document.documentElement.scrollWidth,
        gap: bRect && cRect ? cRect.top - bRect.bottom : 999,
      }
    })
    expect(metrics.scrollWidth).toBeLessThanOrEqual(390)
    expect(metrics.gap).toBeLessThan(48)
  }
})

test('feedback sheet prevents mobile zoom, locks background scroll during input, and restores Settings cleanly', async ({ page }) => {
  await mockApp(page)
  await page.route('**/api/v1/feedback/mine', (route) => route.fulfill({
    json: {
      items: [{
        id: 77,
        content: '想在反馈弹窗里确认跟进回复输入体验',
        image_urls: [],
        status: 'pending',
        reward_seconds: 0,
        admin_note: null,
        messages: [{
          id: 1,
          sender_role: 'admin',
          content: '收到，可以补充下具体场景吗？',
          image_urls: [],
          created_at: '2026-12-17T04:10:00Z',
        }],
        user_unread_count: 0,
        admin_unread_count: 0,
        last_sender_role: 'admin',
        last_message_at: '2026-12-17T04:10:00Z',
        created_at: '2026-12-17T04:00:00Z',
        reviewed_at: null,
      }],
      reward_minutes: 10,
      unread_count: 0,
    },
  }))

  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/settings')
  await expect(page.getByRole('button', { name: '退出登录' })).toBeVisible()

  const initialMetrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    scrollHeight: document.documentElement.scrollHeight,
    scrollY: window.scrollY,
  }))
  expect(initialMetrics.scrollWidth).toBeLessThanOrEqual(390)
  expect(initialMetrics.scrollY).toBe(0)

  await page.getByRole('button', { name: /意见反馈/ }).click()
  const dialog = page.getByRole('dialog', { name: '意见反馈' })
  await expect(dialog).toBeVisible()

  const openState = await page.evaluate(() => {
    const mask = document.querySelector('.sheet-mask--feedback')
    const draftTextarea = document.querySelector('.feedback-sheet__textarea')
    return {
      portaledToBody: mask?.parentElement === document.body,
      bodyPosition: document.body.style.position,
      bodyOverflow: document.body.style.overflow,
      draftFontSize: draftTextarea ? Number.parseFloat(getComputedStyle(draftTextarea).fontSize) : 0,
    }
  })
  expect(openState.portaledToBody).toBe(true)
  expect(openState.bodyPosition).toBe('fixed')
  expect(openState.bodyOverflow).toBe('hidden')
  expect(openState.draftFontSize).toBeGreaterThanOrEqual(16)

  await dialog.locator('.feedback-sheet__item-trigger').click()
  const replyTextarea = dialog.getByPlaceholder('继续回复或补充说明...')
  await expect(replyTextarea).toBeVisible()
  const replyFontSize = await replyTextarea.evaluate((el) => Number.parseFloat(getComputedStyle(el).fontSize))
  expect(replyFontSize).toBeGreaterThanOrEqual(16)

  const draftTextarea = dialog.getByPlaceholder(/请描述你遇到的问题或改进建议/)
  await draftTextarea.focus()
  await draftTextarea.fill('测试输入后恢复滚动状态')
  await draftTextarea.evaluate((el) => (el as HTMLTextAreaElement).blur())

  await dialog.getByRole('button', { name: '关闭', exact: true }).click()
  await expect(dialog).toBeHidden()

  const closedState = await page.evaluate(() => ({
    bodyPosition: document.body.style.position,
    bodyOverflow: document.body.style.overflow,
    htmlOverflow: document.documentElement.style.overflow,
    scrollX: window.scrollX,
    scrollY: window.scrollY,
    scrollWidth: document.documentElement.scrollWidth,
    scrollHeight: document.documentElement.scrollHeight,
  }))
  expect(closedState.bodyPosition).toBe('')
  expect(closedState.bodyOverflow).toBe('')
  expect(closedState.htmlOverflow).toBe('')
  expect(closedState.scrollX).toBe(0)
  expect(closedState.scrollY).toBe(0)
  expect(closedState.scrollWidth).toBeLessThanOrEqual(390)
  expect(closedState.scrollHeight).toBe(initialMetrics.scrollHeight)
})


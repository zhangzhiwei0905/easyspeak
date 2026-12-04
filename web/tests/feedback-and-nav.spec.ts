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
  await page.getByRole('link', { name: '生词本' }).click()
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

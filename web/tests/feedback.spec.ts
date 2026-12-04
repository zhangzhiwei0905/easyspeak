import { test, expect } from '@playwright/test'
import { mockApp } from './fixtures'

test('settings simplifies footer and lets user submit and inspect feedback', async ({ page }) => {
  await mockApp(page)
  const items: Array<Record<string, unknown>> = []
  await page.route('**/api/v1/feedback/mine', (route) => route.fulfill({
    json: { items, reward_minutes: 10 },
  }))
  await page.route('**/api/v1/feedback', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    const body = route.request().postDataJSON() as { content: string }
    const created = {
      id: 101,
      content: body.content,
      image_urls: [],
      status: 'pending',
      reward_seconds: 0,
      admin_note: null,
      messages: [],
      user_unread_count: 0,
      admin_unread_count: 1,
      last_sender_role: 'user',
      last_message_at: '2026-11-27T03:00:00Z',
      created_at: '2026-11-27T03:00:00Z',
      reviewed_at: null,
    }
    items.unshift(created)
    await route.fulfill({ status: 201, json: created })
  })

  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/settings')

  const footer = page.locator('.version-info')
  await expect(footer).toHaveText(/EasySpeak\s*Made for English Learners/)
  await expect(footer).not.toContainText('构建')

  await page.getByRole('button', { name: /意见反馈/ }).click()
  const dialog = page.getByRole('dialog', { name: '意见反馈' })
  await expect(dialog).toBeVisible()
  await dialog.locator('textarea').fill('希望口语练习支持单句慢速跟读功能')
  await dialog.getByRole('button', { name: '提交反馈' }).click()

  await expect(dialog).toContainText('希望口语练习支持单句慢速跟读功能')
  await expect(dialog).toContainText('待处理')
})

test('admin feedback panel lists pending feedback and accepts it for +10 minutes', async ({ page }) => {
  await mockApp(page)
  await page.addInitScript(() => localStorage.setItem('easyspeak_admin_key', 'test-key'))
  let feedbackItem = {
    id: 7,
    openid: 'sms:13800138000',
    account_type: 'sms',
    account_label: 'sms:138****8000',
    phone: '13800138000',
    content: '建议在复习页增加按掌握程度筛选',
    image_urls: [] as string[],
    status: 'pending',
    reward_seconds: 0,
    admin_note: null as string | null,
    messages: [] as Array<Record<string, unknown>>,
    user_unread_count: 0,
    admin_unread_count: 1,
    last_sender_role: 'user',
    last_message_at: '2026-11-27T03:00:00Z',
    created_at: '2026-11-27T03:00:00Z',
    reviewed_at: null as string | null,
  }

  await page.route('**/api/v1/admin/feedback?**', (route) => {
    const url = new URL(route.request().url())
    const status = url.searchParams.get('status') ?? 'all'
    const matched = status === 'all' || feedbackItem.status === status ? [feedbackItem] : []
    return route.fulfill({
      json: {
        items: matched,
        total: matched.length,
        pending_count: feedbackItem.status === 'pending' ? 1 : 0,
        unread_admin_count: feedbackItem.admin_unread_count > 0 ? 1 : 0,
        page: 1,
        page_size: 20,
        reward_minutes: 10,
      },
    })
  })
  await page.route('**/api/v1/admin/feedback/7/accept', async (route) => {
    const body = (route.request().postDataJSON() ?? {}) as { note?: string; reward_minutes?: number }
    const added = (body.reward_minutes ?? 10) * 60
    feedbackItem = {
      ...feedbackItem,
      status: 'accepted',
      reward_seconds: added,
      admin_note: body.note ?? null,
      user_unread_count: 1,
      admin_unread_count: 0,
      reviewed_at: '2026-11-27T03:05:00Z',
    }
    await route.fulfill({
      json: { item: feedbackItem, added_seconds: added, balance_seconds: 900 + added },
    })
  })
  await page.route('**/api/v1/admin/users?**', (route) => route.fulfill({
    json: { items: [], total: 0, page: 1, page_size: 20 },
  }))

  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/admin')
  await page.getByRole('tab', { name: '用户管理' }).click()
  await page.getByRole('tab', { name: '用户反馈' }).click()

  const panel = page.getByRole('region', { name: '用户反馈' })
  await expect(panel).toContainText('13800138000')
  await expect(panel).toContainText('建议在复习页增加按掌握程度筛选')

  await panel.getByPlaceholder(/结单备注/).fill('好建议，下周排期支持')
  await panel.getByRole('button', { name: /采纳并赠送 10 分钟/ }).click()

  await panel.getByRole('tab', { name: '已采纳' }).click()
  await expect(panel).toContainText('已采纳 · +10 分钟')
  await expect(panel).toContainText('好建议，下周排期支持')
})

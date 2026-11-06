import { test, expect } from '@playwright/test'
import { mockApp } from './fixtures'

/** 后台「用户记录」：注册用户 + 使用情况聚合表。 */

const usersPayload = {
  total: 2,
  items: [
    {
      openid: 'sms:181****8678', nickname: '', created_at: '2026-11-02T10:00:00',
      study_streak: 3, total_study_days: 5, last_study_date: '2026-11-03',
      learned_items: 10, avg_mastery: 4, learn_sessions: 1, learn_seconds: 551,
      last_learn_at: '2026-11-03T06:38:01', quiz_answers: 8, last_quiz_at: null,
      review_count: 3, achievements: 2,
    },
    {
      openid: 'web_owner', nickname: '', created_at: '2026-10-27T08:00:00',
      study_streak: 0, total_study_days: 0, last_study_date: null,
      learned_items: 0, avg_mastery: null, learn_sessions: 0, learn_seconds: 0,
      last_learn_at: null, quiz_answers: 0, last_quiz_at: null,
      review_count: 0, achievements: 0,
    },
  ],
}

test('admin users tab lists registered users with usage stats', async ({ page }) => {
  await mockApp(page)
  await page.addInitScript(() => localStorage.setItem('easyspeak_admin_key', 'test-key'))
  await page.route('**/api/v1/admin/users', (route) => route.fulfill({ json: usersPayload }))

  await page.goto('/admin')
  await page.getByRole('tab', { name: '用户记录' }).click()

  await expect(page.getByText('共 2 位')).toBeVisible()
  const rows = page.locator('.admin-users__table tbody tr')
  await expect(rows).toHaveCount(2)

  const active = rows.first()
  await expect(active).toContainText('sms:181****8678')
  await expect(active).toContainText('2026-11-02 18:00:00')
  await expect(active).toContainText('2026-11-03')
  await expect(active).toContainText('9 分 11 秒')

  // 未使用的账号占位显示 —，不显示 0 值堆积
  const idle = rows.nth(1)
  await expect(idle).toContainText('web_owner')
  await expect(idle.locator('td').nth(4)).toHaveText('—')
})

test('admin users tab handles empty list', async ({ page }) => {
  await mockApp(page)
  await page.addInitScript(() => localStorage.setItem('easyspeak_admin_key', 'test-key'))
  await page.route('**/api/v1/admin/users', (route) => route.fulfill({ json: { total: 0, items: [] } }))

  await page.goto('/admin')
  await page.getByRole('tab', { name: '用户记录' }).click()
  await expect(page.getByText('还没有注册用户')).toBeVisible()
})

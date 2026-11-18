import { test, expect } from '@playwright/test'
import { mockApp } from './fixtures'

/** 后台「用户记录」：注册用户 + 使用情况聚合表。 */

const usersPayload = {
  total: 2,
  items: [
    {
      user_id: 'sms:18162628678', openid: 'sms:181****8678', phone: '18162628678',
      account_type: 'sms', account_label: 'sms:181****8678', balance_seconds: 1234,
      nickname: '', created_at: '2026-11-02T10:00:00',
      study_streak: 3, total_study_days: 5, last_study_date: '2026-11-03',
      learned_items: 10, avg_mastery: 4, learn_sessions: 1, learn_seconds: 551,
      last_learn_at: '2026-11-03T06:38:01', quiz_answers: 8, last_quiz_at: null,
      review_count: 3, achievements: 2,
    },
    {
      user_id: 'web_owner', openid: 'web_owner', phone: null,
      account_type: 'web', account_label: 'web_owner', balance_seconds: 0,
      nickname: '', created_at: '2026-10-27T08:00:00',
      study_streak: 0, total_study_days: 0, last_study_date: null,
      learned_items: 0, avg_mastery: null, learn_sessions: 0, learn_seconds: 0,
      last_learn_at: null, quiz_answers: 0, last_quiz_at: null,
      review_count: 0, achievements: 0,
    },
  ],
}

test('admin conversation policy saves enabled providers and a ready enabled default together', async ({ page }) => {
  await mockApp(page)
  await page.addInitScript(() => localStorage.setItem('easyspeak_admin_key', 'test-key'))
  let policy = { provider: 'elevenlabs', enabled_providers: ['elevenlabs'] }
  const saved: typeof policy[] = []
  await page.route('**/api/v1/admin/conversation/config', (route) => {
    if (route.request().method() === 'PUT') {
      policy = route.request().postDataJSON()
      saved.push(policy)
    }
    return route.fulfill({ json: { ...policy, source: 'database', providers: {
      elevenlabs: { ready: true }, qwen: { ready: true }, fish_audio: { ready: false },
    } } })
  })
  await page.goto('/admin')
  await page.getByRole('tab', { name: '系统设置' }).click()
  const panel = page.getByRole('region', { name: '语音对话供应商' })
  const provider = panel.getByRole('combobox', { name: '默认语音供应商' })
  const save = panel.getByRole('button', { name: '保存语音供应商' })
  await expect(panel.getByRole('checkbox', { name: '启用 Fish Audio' })).toBeDisabled()
  await panel.getByRole('checkbox', { name: '启用 Qwen' }).check()
  await save.click()
  await expect(panel.getByRole('status')).toContainText('已保存')
  expect(saved).toEqual([{ provider: 'elevenlabs', enabled_providers: ['elevenlabs', 'qwen'] }])
  await panel.getByRole('checkbox', { name: '启用 ElevenLabs' }).uncheck()
  await expect(save).toBeDisabled()
  await provider.selectOption('qwen')
  await save.click()
  await expect(provider).toHaveValue('qwen')
  expect(saved).toEqual([
    { provider: 'elevenlabs', enabled_providers: ['elevenlabs', 'qwen'] },
    { provider: 'qwen', enabled_providers: ['qwen'] },
  ])
})

test('admin users tab lists registered users with usage stats', async ({ page }) => {
  await mockApp(page)
  await page.addInitScript(() => localStorage.setItem('easyspeak_admin_key', 'test-key'))
  await page.route('**/api/v1/admin/users', (route) => route.fulfill({ json: usersPayload }))

  await page.goto('/admin')
  await expect(page.locator('.admin-tabs--primary').getByRole('tab')).toHaveText([
    '内容管理',
    '用户管理',
    '系统设置',
  ])
  await page.getByRole('tab', { name: '用户管理' }).click()
  await page.getByRole('tab', { name: '用户记录' }).click()

  await expect(page.getByText('共 2 位')).toBeVisible()
  const rows = page.locator('.admin-users__table tbody tr')
  await expect(rows).toHaveCount(2)

  const active = rows.first()
  await expect(active).toContainText('18162628678')
  await expect(active).toContainText('短信账号')
  await expect(active).toContainText('20 分 34 秒')
  await expect(active).toContainText('2026-11-02 18:00:00')
  await expect(active).toContainText('2026-11-03')
  await expect(active).toContainText('9 分 11 秒')

  // 未使用的账号占位显示 —，不显示 0 值堆积
  const idle = rows.nth(1)
  await expect(idle).toContainText('web_owner')
  await expect(idle.locator('td').nth(2)).toHaveText('0 分 0 秒')
  await expect(idle.locator('td').nth(5)).toHaveText('—')
})

test('admin users tab handles empty list', async ({ page }) => {
  await mockApp(page)
  await page.addInitScript(() => localStorage.setItem('easyspeak_admin_key', 'test-key'))
  await page.route('**/api/v1/admin/users', (route) => route.fulfill({ json: { total: 0, items: [] } }))

  await page.goto('/admin')
  await page.getByRole('tab', { name: '用户管理' }).click()
  await page.getByRole('tab', { name: '用户记录' }).click()
  await expect(page.getByText('还没有注册用户')).toBeVisible()
})

test('admin can cancel or permanently delete a test user', async ({ page }) => {
  await mockApp(page)
  await page.addInitScript(() => localStorage.setItem('easyspeak_admin_key', 'test-key'))
  let deleteUrl = ''
  let deleted = false
  let listCalls = 0
  await page.route('**/api/v1/admin/users**', (route) => {
    if (route.request().method() === 'DELETE') {
      deleteUrl = route.request().url()
      deleted = true
      return route.fulfill({
        json: { status: 'ok', user_id: 'sms:18162628678', deleted_rows: 6, redeem_links_cleared: 1 },
      })
    }
    listCalls += 1
    return route.fulfill({
      json: deleted
        ? { total: 1, items: [usersPayload.items[1]] }
        : usersPayload,
    })
  })

  await page.goto('/admin')
  await page.getByRole('tab', { name: '用户管理' }).click()
  await page.getByRole('tab', { name: '用户记录' }).click()
  const rows = page.locator('.admin-users__table tbody tr')
  await rows.first().getByRole('button', { name: /删除用户/ }).click()
  await expect(page.getByRole('dialog')).toContainText('18162628678')
  await page.getByRole('button', { name: '取消' }).click()
  expect(deleteUrl).toBe('')

  await rows.first().getByRole('button', { name: /删除用户/ }).click()
  await page.getByRole('button', { name: '永久删除' }).click()

  await expect.poll(() => deleteUrl).not.toBe('')
  expect(decodeURIComponent(new URL(deleteUrl).pathname)).toBe('/api/v1/admin/users/sms:18162628678')
  await expect(page.getByText('已删除用户 18162628678')).toBeVisible()
  await expect.poll(() => listCalls).toBeGreaterThan(1)
  await expect(rows).toHaveCount(1)
})

test('admin user deletion surfaces an active conversation conflict', async ({ page }) => {
  await mockApp(page)
  await page.addInitScript(() => localStorage.setItem('easyspeak_admin_key', 'test-key'))
  await page.route('**/api/v1/admin/users**', (route) => {
    if (route.request().method() === 'DELETE') {
      return route.fulfill({
        status: 409,
        json: { detail: '该用户有进行中的 AI 对话，请先结束对话后再删除' },
      })
    }
    return route.fulfill({ json: usersPayload })
  })

  await page.goto('/admin')
  await page.getByRole('tab', { name: '用户管理' }).click()
  await page.getByRole('tab', { name: '用户记录' }).click()
  await page.locator('.admin-users__table tbody tr').first().getByRole('button', { name: /删除用户/ }).click()
  await page.getByRole('button', { name: '永久删除' }).click()

  await expect(page.getByText('该用户有进行中的 AI 对话，请先结束对话后再删除')).toBeVisible()
  await expect(page.locator('.admin-users__table tbody tr')).toHaveCount(2)
})

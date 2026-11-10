import { test, expect } from '@playwright/test'
import { mockApp } from './fixtures'

/** 后台「兑换码」：生成表单 → 明文结果（仅一次）→ 脱敏历史列表 */

const historyPayload = {
  total: 2,
  items: [
    {
      code_masked: 'ES-****-BBBB', delete_ref: 'BBBB-0123456789abcdef0123456789abcdef',
      minutes: 30, batch: 'beta1',
      used_by: 'sms:181****8678', used_at: '2026-11-08T02:00:00', created_at: '2026-11-07T02:00:00',
    },
    {
      code_masked: 'ES-****-DDDD', delete_ref: 'DDDD-fedcba9876543210fedcba9876543210',
      minutes: 30, batch: 'beta1',
      used_by: null, used_at: null, created_at: '2026-11-07T02:00:00',
    },
  ],
}

test('admin redeem tab lists history and generates codes once', async ({ page }) => {
  await mockApp(page)
  await page.addInitScript(() => localStorage.setItem('easyspeak_admin_key', 'test-key'))
  let created: unknown = null
  await page.route('**/api/v1/admin/redeem-codes**', (route) => {
    if (route.request().method() === 'POST') {
      created = route.request().postDataJSON()
      return route.fulfill({
        json: {
          codes: [
            { code: 'ES-AAAA-BBBB', minutes: 30, batch: 'beta1' },
            { code: 'ES-CCCC-DDDD', minutes: 30, batch: 'beta1' },
          ],
        },
      })
    }
    const url = new URL(route.request().url())
    expect(url.searchParams.get('page')).toBe('1')
    expect(url.searchParams.get('size')).toBe('20')
    return route.fulfill({ json: historyPayload })
  })

  await page.goto('/admin')
  await page.getByRole('tab', { name: '用户管理' }).click()
  await page.getByRole('tab', { name: '兑换码' }).click()

  // 历史列表：脱敏码 / 分钟 / 批次 / 使用者 / 使用时间（上海时区）
  const rows = page.locator('.admin-redeem__table tbody tr')
  await expect(rows).toHaveCount(2)
  await expect(rows.nth(0)).toContainText('ES-****-BBBB')
  await expect(rows.nth(0)).toContainText('sms:181****8678')
  await expect(rows.nth(0)).toContainText('2026-11-08 10:00:00')
  await expect(rows.nth(1).locator('td').nth(3)).toHaveText('—')
  await expect(rows.nth(1).locator('td').nth(4)).toHaveText('—')
  await expect(rows.nth(0).getByRole('button', { name: '已使用，不可删除' })).toBeDisabled()
  await expect(rows.nth(1).getByRole('button', { name: /删除兑换码/ })).toBeEnabled()
  await expect(page.getByText('共 2 个')).toBeVisible()

  // 生成：表单 → POST body → 明文码列表
  await page.getByLabel(/数量/).fill('2')
  await page.getByLabel(/每码分钟/).fill('30')
  await page.getByLabel(/批次备注/).fill('beta1')
  await page.getByRole('button', { name: '生成兑换码' }).click()
  await expect(page.locator('.admin-redeem__codes')).toContainText('ES-AAAA-BBBB')
  await expect(page.locator('.admin-redeem__codes')).toContainText('ES-CCCC-DDDD')
  await expect(page.getByRole('button', { name: /复制全部/ })).toBeVisible()
  expect(created).toEqual({ count: 2, minutes: 30, batch: 'beta1' })
})

test('admin redeem form validates ranges without posting', async ({ page }) => {
  await mockApp(page)
  await page.addInitScript(() => localStorage.setItem('easyspeak_admin_key', 'test-key'))
  let posted = false
  await page.route('**/api/v1/admin/redeem-codes**', (route) => {
    if (route.request().method() === 'POST') {
      posted = true
      return route.fulfill({ json: { codes: [] } })
    }
    return route.fulfill({ json: { total: 0, items: [] } })
  })

  await page.goto('/admin')
  await page.getByRole('tab', { name: '用户管理' }).click()
  await page.getByRole('tab', { name: '兑换码' }).click()
  await expect(page.getByText('还没有生成过兑换码')).toBeVisible()

  await page.getByLabel(/数量/).fill('300')
  await page.getByRole('button', { name: '生成兑换码' }).click()
  await expect(page.locator('.admin-inline-error')).toHaveText('数量需为 1-200 的整数')

  await page.getByLabel(/数量/).fill('5')
  await page.getByLabel(/每码分钟/).fill('900')
  await page.getByRole('button', { name: '生成兑换码' }).click()
  await expect(page.locator('.admin-inline-error')).toHaveText('每码分钟需为 1-600 的整数')
  expect(posted).toBe(false)
})

test('admin can delete an unused redeem code and stay on a valid page', async ({ page }) => {
  await mockApp(page)
  await page.addInitScript(() => localStorage.setItem('easyspeak_admin_key', 'test-key'))
  const requestedPages: string[] = []
  let deleted = false
  let deleteUrl = ''
  await page.route('**/api/v1/admin/redeem-codes**', (route) => {
    if (route.request().method() === 'DELETE') {
      deleteUrl = route.request().url()
      deleted = true
      return route.fulfill({ json: { status: 'ok', delete_ref: historyPayload.items[1].delete_ref } })
    }
    const requestedPage = new URL(route.request().url()).searchParams.get('page') ?? '1'
    requestedPages.push(requestedPage)
    const total = deleted ? 20 : 21
    return route.fulfill({
      json: deleted
        ? { total, items: [historyPayload.items[0]] }
        : requestedPage === '2'
          ? { total, items: [historyPayload.items[1]] }
          : { total, items: [historyPayload.items[0]] },
    })
  })

  await page.goto('/admin')
  await page.getByRole('tab', { name: '用户管理' }).click()
  await page.getByRole('tab', { name: '兑换码' }).click()
  await page.getByRole('button', { name: '下一页' }).click()
  await expect.poll(() => requestedPages).toContain('2')

  const row = page.locator('.admin-redeem__table tbody tr').first()
  await row.getByRole('button', { name: /删除兑换码/ }).click()
  await expect(page.getByRole('dialog')).toContainText('ES-****-DDDD')
  await page.getByRole('button', { name: '删除', exact: true }).click()

  await expect.poll(() => deleteUrl).not.toBe('')
  expect(decodeURIComponent(new URL(deleteUrl).pathname)).toContain(
    '/api/v1/admin/redeem-codes/DDDD-fedcba9876543210fedcba9876543210',
  )
  await expect(page.getByText('兑换码已删除')).toBeVisible()
  await expect.poll(() => requestedPages.at(-1)).toBe('1')
  await expect(page.getByText('1 / 1')).toBeVisible()
})

test('admin redeem deletion surfaces a protected-code conflict', async ({ page }) => {
  await mockApp(page)
  await page.addInitScript(() => localStorage.setItem('easyspeak_admin_key', 'test-key'))
  await page.route('**/api/v1/admin/redeem-codes**', (route) => {
    if (route.request().method() === 'DELETE') {
      return route.fulfill({ status: 409, json: { detail: '已使用的兑换码不可删除' } })
    }
    return route.fulfill({ json: historyPayload })
  })

  await page.goto('/admin')
  await page.getByRole('tab', { name: '用户管理' }).click()
  await page.getByRole('tab', { name: '兑换码' }).click()
  const row = page.locator('.admin-redeem__table tbody tr').nth(1)
  await row.getByRole('button', { name: /删除兑换码/ }).click()
  await page.getByRole('button', { name: '删除', exact: true }).click()

  await expect(page.getByText('已使用的兑换码不可删除')).toBeVisible()
  await expect(page.locator('.admin-redeem__table tbody tr')).toHaveCount(2)
})

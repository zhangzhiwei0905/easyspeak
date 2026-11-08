import { test, expect } from '@playwright/test'
import { mockApp } from './fixtures'

/** /recharge：余额、套餐静态展示、兑换码（成功/失败/限频）、流水映射与响应式 */

const quotaPayload = {
  balance_seconds: 750, gifted_seconds: 900, consumed_seconds: 150, gift_minutes: 15,
  transactions: [
    { id: 4, kind: 'adjust', amount_seconds: 5, balance_after: 755, note: '对账修正', created_at: '2026-11-08T03:00:00' },
    { id: 3, kind: 'consume', amount_seconds: -150, balance_after: 750, note: null, created_at: '2026-11-07T10:20:00' },
    { id: 2, kind: 'redeem', amount_seconds: 1800, balance_after: 900, note: 'ES-****-ABCD', created_at: '2026-11-05T01:00:00' },
    { id: 1, kind: 'grant', amount_seconds: 900, balance_after: 900, note: '内测赠送', created_at: '2026-11-01T00:00:00' },
  ],
}

test('recharge page shows balance, packages and mapped transactions', async ({ page }) => {
  await mockApp(page)
  await page.route('**/api/v1/quota/me', (route) => route.fulfill({ json: quotaPayload }))
  await page.goto('/recharge')
  await expect(page.getByTestId('recharge-balance')).toHaveText('12:30')

  // 三档静态套餐 + 客服购买说明，第一期无支付按钮
  await expect(page.locator('.recharge-package')).toHaveCount(3)
  await expect(page.locator('.recharge-package').nth(0)).toContainText('体验包 · 30 分钟')
  await expect(page.locator('.recharge-package').nth(0)).toContainText('¥18')
  await expect(page.locator('.recharge-package').nth(1)).toContainText('标准包 · 100 分钟')
  await expect(page.locator('.recharge-package').nth(1)).toContainText('¥55')
  await expect(page.locator('.recharge-package').nth(2)).toContainText('畅学包 · 300 分钟')
  await expect(page.locator('.recharge-package').nth(2)).toContainText('¥148')
  await expect(page.locator('.recharge-package__buy')).toHaveCount(3)
  await expect(page.locator('.recharge-package__buy').first()).toHaveText('联系客服购买')
  await expect(page.getByRole('button', { name: /立即购买|去支付/ })).toHaveCount(0)

  // 流水 kind 中文映射 + 带符号金额 + 上海时区时间（naive UTC → +8）
  const rows = page.locator('.recharge-txn')
  await expect(rows).toHaveCount(4)
  await expect(rows.nth(0).locator('.recharge-txn__kind')).toHaveText('对账修正')
  await expect(rows.nth(0).locator('.recharge-txn__amount')).toHaveText('+0:05')
  await expect(rows.nth(1).locator('.recharge-txn__kind')).toHaveText('对话消耗')
  await expect(rows.nth(1).locator('.recharge-txn__amount')).toHaveText('-2:30')
  await expect(rows.nth(1).locator('.recharge-txn__amount')).toHaveClass(/is-negative/)
  await expect(rows.nth(2).locator('.recharge-txn__kind')).toHaveText('兑换码充值')
  await expect(rows.nth(2).locator('.recharge-txn__amount')).toHaveText('+30:00')
  await expect(rows.nth(2).locator('.recharge-txn__time')).toHaveText('2026-11-05 09:00')
  await expect(rows.nth(3).locator('.recharge-txn__kind')).toHaveText('内测赠送')

  await expect(page.locator('.recharge-fine-print')).toContainText('额度按实际通话分钟扣减，通话挂断即停止计费')
})

test('redeem success toasts and refreshes the balance', async ({ page }) => {
  await mockApp(page)
  // 兑换成功后 /quota/me 返回新余额（StrictMode 下 effect 双跑，不能按调用次数计数）
  let redeemed = false
  await page.route('**/api/v1/quota/me', (route) =>
    route.fulfill({ json: redeemed ? { ...quotaPayload, balance_seconds: 2550 } : quotaPayload }))
  let redeemBody: unknown = null
  await page.route('**/api/v1/quota/redeem', (route) => {
    redeemBody = route.request().postDataJSON()
    redeemed = true
    return route.fulfill({ json: { balance_seconds: 2550, added_seconds: 1800 } })
  })
  await page.goto('/recharge')
  await expect(page.getByTestId('recharge-balance')).toHaveText('12:30')
  await page.getByRole('textbox', { name: '兑换码' }).fill('es-abcd-1234')
  await page.getByRole('button', { name: /兑换/ }).click()
  await expect(page.locator('.toast')).toHaveText('兑换成功，已到账 30 分钟')
  await expect(page.getByTestId('recharge-balance')).toHaveText('42:30')
  // 输入统一转大写后提交
  expect(redeemBody).toEqual({ code: 'ES-ABCD-1234' })
})

test('redeem failure shows the backend message inline', async ({ page }) => {
  await mockApp(page)
  await page.route('**/api/v1/quota/redeem', (route) =>
    route.fulfill({ status: 400, json: { detail: '兑换码无效或已被使用' } }))
  await page.goto('/recharge')
  await page.getByRole('textbox', { name: '兑换码' }).fill('ES-BAD-CODE')
  await page.getByRole('button', { name: /兑换/ }).click()
  await expect(page.locator('.recharge-redeem__error')).toHaveText('兑换码无效或已被使用')
  await expect(page.locator('.toast')).toHaveCount(0)
})

test('redeem rate limit shows a friendly retry message', async ({ page }) => {
  await mockApp(page)
  await page.route('**/api/v1/quota/redeem', (route) =>
    route.fulfill({ status: 429, json: { detail: 'Too Many Requests' } }))
  await page.goto('/recharge')
  await page.getByRole('textbox', { name: '兑换码' }).fill('ES-AAAA-BBBB')
  await page.getByRole('button', { name: /兑换/ }).click()
  await expect(page.locator('.recharge-redeem__error')).toHaveText('操作过于频繁，请稍后再试')
})

for (const width of [360, 1920]) {
  test(`recharge page fits at ${width}px without horizontal overflow`, async ({ page }) => {
    await mockApp(page)
    await page.route('**/api/v1/quota/me', (route) => route.fulfill({ json: quotaPayload }))
    await page.setViewportSize({ width, height: 900 })
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto('/recharge')
    await expect(page.getByTestId('recharge-balance')).toBeVisible()
    await expect(page.locator('.recharge-txn')).toHaveCount(4)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true)
    await page.screenshot({ path: `test-results/recharge-${width}.png`, animations: 'disabled', fullPage: true })
    expect(errors).toEqual([])
  })
}

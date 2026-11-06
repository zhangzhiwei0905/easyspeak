/** 2026-11-06 四项 UX 修复的回归：生词本默认选中、登录门拦截、例句浮层展开。 */
import { expect, test } from '@playwright/test'
import { mockApp, phrases } from './fixtures'

test.describe('vocab book has no default selection', () => {
  test('entering /vocab keeps the list unselected and shows an empty detail placeholder', async ({ page }) => {
    await mockApp(page)
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/vocab')
    await expect(page.locator('.vocab-list-row').first()).toBeVisible()
    await expect(page.locator('.vocab-list-row.is-selected')).toHaveCount(0)
    await expect(page.locator('.vocab-detail-empty')).toBeVisible()
    await expect(page.locator('.vocab-detail-pane')).not.toContainText(phrases[0].phrase)

    // 点击第一行后才出现选中态与详情
    await page.getByRole('button', { name: `查看 ${phrases[0].phrase}` }).click()
    await expect(page.locator('.vocab-list-row.is-selected')).toHaveCount(1)
    await expect(page.locator('.vocab-detail-pane')).toContainText(phrases[0].phrase)
    await expect(page.locator('.vocab-detail-empty')).toHaveCount(0)
  })

  test('?item= deep link still selects the entry', async ({ page }) => {
    await mockApp(page)
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/vocab?type=phrase&item=p1')
    await expect(page.locator('.vocab-list-row.is-selected')).toHaveCount(1)
    await expect(page.locator('.vocab-detail-pane')).toContainText(phrases[0].phrase)
  })
})

test.describe('login gate intercepts unauthenticated visits', () => {
  test('visiting /library without a token shows the login gate', async ({ page }) => {
    await mockApp(page, { auth: false })
    await page.goto('/library')
    await expect(page.locator('.gate')).toBeVisible()
    await expect(page.getByRole('textbox', { name: '手机号' })).toBeVisible()
  })

  test('an expired token is validated at boot and reopens the gate', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('easyspeak_token', 'expired-token')
    })
    await page.route('**/api/v1/**', async (route) => {
      const path = new URL(route.request().url()).pathname.replace('/api/v1', '')
      if (path === '/auth/me') return route.fulfill({ status: 401, json: { detail: 'Invalid or expired token' } })
      if (path === '/daily/categories') return route.fulfill({ json: [{ key: 'life', label: '生活场景' }] })
      if (path === '/daily/list') return route.fulfill({ json: { items: [], total: 0, pages: 1, page: 1, size: 20 } })
      return route.fulfill({ status: 404, json: { detail: 'nope' } })
    })
    await page.goto('/library')
    await expect(page.locator('.gate')).toBeVisible({ timeout: 5000 })
  })

  test('/admin stays reachable without user login via its own key gate', async ({ page }) => {
    await mockApp(page, { auth: false })
    await page.goto('/admin')
    await expect(page.locator('.gate')).toHaveCount(0)
    await expect(page.locator('.admin-keygate')).toBeVisible()
    await expect(page.getByPlaceholder('ADMIN_API_KEY')).toBeVisible()
  })
})

test.describe('expanded examples overlay instead of shifting grid siblings', () => {
  test('desktop two-column phrase grid keeps the sibling card still', async ({ page }) => {
    await mockApp(page)
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/detail/1')
    const first = page.locator('.detail-phrases .vocabulary-card').first()
    const second = page.locator('.detail-phrases .vocabulary-card').nth(1)
    await expect(first).toBeVisible()
    await expect(second).toBeVisible()
    const before = await second.boundingBox()

    await page.locator('.detail-phrases .phrase-card__en').first().click()
    await expect(first).toHaveClass(/is-expanded/)
    await expect(first.locator('.vocabulary-card__example-list')).toBeVisible()

    const after = await second.boundingBox()
    expect(after?.y).toBe(before?.y)
    expect(after?.height).toBe(before?.height)
    const position = await first.locator('.vocabulary-card__example-list').evaluate(
      (node) => getComputedStyle(node).position)
    expect(position).toBe('absolute')
  })

  test('mobile single-column keeps in-flow expansion', async ({ page }) => {
    await mockApp(page)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/detail/1')
    const first = page.locator('.detail-phrases .vocabulary-card').first()
    await page.locator('.detail-phrases .phrase-card__en').first().click()
    await expect(first).toHaveClass(/is-expanded/)
    const position = await first.locator('.vocabulary-card__example-list').evaluate(
      (node) => getComputedStyle(node).position)
    expect(position).toBe('static')
  })
})

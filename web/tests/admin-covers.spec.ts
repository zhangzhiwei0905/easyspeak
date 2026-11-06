/** 后台「封面素材」页：大类默认图与每日封面的预览/操作。 */
import { test, expect } from '@playwright/test'
import { mockApp } from './fixtures'

const coversPayload = {
  categories: [
    { key: 'life', label: '生活场景', ready: true, source: 'oss', url: '/api/v1/daily/category-image/life' },
    { key: 'travel', label: '旅行出行', ready: false, source: null, url: null },
  ],
  days: [
    {
      date: '2026-11-06', theme_zh: '餐厅用餐', theme_en: 'Dining Out',
      category: 'life', category_zh: '生活场景', publication_state: 'published',
      has_cover: true, image_url: '/api/v1/daily/image/55/abc.webp',
      effective_url: '/api/v1/daily/image/55/abc.webp',
    },
    {
      date: '2026-11-07', theme_zh: '酒店入住', theme_en: 'Hotel Check-in',
      category: 'travel', category_zh: '旅行出行', publication_state: 'approved',
      has_cover: false, image_url: null, effective_url: '/api/v1/daily/category-image/travel',
    },
  ],
}

test('admin covers tab previews category assets and daily covers, images open full size', async ({ page }) => {
  await mockApp(page)
  await page.addInitScript(() => localStorage.setItem('easyspeak_admin_key', 'test-key'))
  const applied: string[] = []
  await page.route('**/api/v1/admin/covers', (route) => route.fulfill({ json: coversPayload }))
  await page.route('**/api/v1/admin/content/day/*/image/category', (route) => {
    applied.push(route.request().url())
    return route.fulfill({ json: { status: 'ok', image_url: '/api/v1/daily/image/56/def.webp' } })
  })

  await page.goto('/admin')
  await page.getByRole('tab', { name: '封面素材' }).click()

  const cards = page.locator('.admin-cover-card')
  await expect(cards).toHaveCount(2)
  const ready = cards.first().locator('a.admin-cover-card__media')
  await expect(ready).toHaveAttribute('target', '_blank')
  await expect(ready).toHaveAttribute('href', '/api/v1/daily/category-image/life')
  await expect(cards.nth(1).locator('.admin-cover-card__media.is-empty')).toContainText('未生成')

  const rows = page.locator('.admin-cover-row')
  await expect(rows).toHaveCount(2)
  const firstCover = rows.first().locator('a.admin-cover-row__media')
  await expect(firstCover).toHaveAttribute('target', '_blank')
  await expect(rows.first()).toContainText('专属封面')
  await expect(rows.nth(1)).toContainText('大类默认')
  await expect(rows.first().getByRole('button', { name: /套用大类默认/ })).toHaveCount(0)

  await rows.nth(1).getByRole('button', { name: /套用大类默认/ }).click()
  await expect.poll(() => applied.length).toBeGreaterThan(0)
  expect(applied[0]).toContain('/admin/content/day/2026-11-07/image/category')
})

test('admin covers tab can apply category defaults in bulk', async ({ page }) => {
  await mockApp(page)
  await page.addInitScript(() => localStorage.setItem('easyspeak_admin_key', 'test-key'))
  let bulkCalls = 0
  await page.route('**/api/v1/admin/covers', (route) => route.fulfill({ json: coversPayload }))
  await page.route('**/api/v1/admin/covers/apply-category-defaults', (route) => {
    bulkCalls += 1
    return route.fulfill({ json: { status: 'ok', total: 3, applied: 3, skipped: 0, failed: 0 } })
  })

  await page.goto('/admin')
  await page.getByRole('tab', { name: '封面素材' }).click()
  await page.getByRole('button', { name: /为无封面的已发布内容套用默认图/ }).click()
  await expect.poll(() => bulkCalls).toBe(1)
})
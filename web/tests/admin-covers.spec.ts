/** 后台「封面素材」页：大类默认图与每日封面的预览/操作。 */
import { test, expect } from '@playwright/test'
import { mockApp } from './fixtures'

const coverPng = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aO1QAAAAASUVORK5CYII=',
  'base64',
)

const coversPayload = {
  categories: [
    { key: 'life', label: '生活场景', ready: true, status: 'ready', source: 'oss', url: '/api/v1/daily/category-image/life' },
    { key: 'travel', label: '旅行出行', ready: null, status: 'loading', source: null, url: '/api/v1/daily/category-image/travel' },
    { key: 'work', label: '职场办公', ready: false, status: 'missing', source: null, url: null },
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

test('admin covers tab renders loading categories and previews images without navigating', async ({ page }) => {
  await mockApp(page)
  await page.addInitScript(() => localStorage.setItem('easyspeak_admin_key', 'test-key'))
  const applied: string[] = []
  await page.route('**/api/v1/admin/covers', (route) => route.fulfill({ json: coversPayload }))
  await page.route('**/api/v1/daily/category-image/**', async (route) => {
    if (route.request().url().includes('/category-image/travel')) {
      await new Promise((resolve) => setTimeout(resolve, 800))
      return route.fulfill({ status: 404, json: { detail: 'not generated' } })
    }
    return route.fulfill({ status: 200, contentType: 'image/png', body: coverPng })
  })
  await page.route('**/api/v1/daily/image/**', (route) => (
    route.fulfill({ status: 200, contentType: 'image/png', body: coverPng })
  ))
  await page.route('**/api/v1/admin/content/day/*/image/category', (route) => {
    applied.push(route.request().url())
    return route.fulfill({ json: { status: 'ok', image_url: '/api/v1/daily/image/56/def.webp' } })
  })

  await page.goto('/admin')
  await page.getByRole('tab', { name: '内容管理' }).click()
  await page.getByRole('tab', { name: '封面素材' }).click()

  const cards = page.locator('.admin-cover-card')
  await expect(cards).toHaveCount(3)
  const ready = cards.first().getByRole('button', { name: '查看生活场景默认封面大图' })
  await expect(ready.locator('img')).toHaveAttribute('src', '/api/v1/daily/category-image/life')
  await expect(cards.nth(1)).toContainText('加载中')
  await expect(cards.nth(2).locator('.admin-cover-card__media.is-empty')).toContainText('未生成')

  const rows = page.locator('.admin-cover-row')
  await expect(rows).toHaveCount(2)
  const firstCover = rows.first().getByRole('button', { name: '查看餐厅用餐封面大图' })
  await expect(rows.first()).toContainText('专属封面')
  await expect(rows.nth(1)).toContainText('大类默认')
  await expect(rows.first().getByRole('button', { name: /套用大类默认/ })).toHaveCount(0)

  const routeBeforePreview = page.url()
  await ready.click()
  const dialog = page.getByRole('dialog', { name: '生活场景默认封面' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('img', { name: '生活场景 默认封面' })).toHaveAttribute(
    'src', '/api/v1/daily/category-image/life',
  )
  await expect(dialog.getByRole('button', { name: '关闭封面预览' })).toBeFocused()
  expect(page.url()).toBe(routeBeforePreview)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(ready).toBeFocused()

  await firstCover.click()
  const dailyDialog = page.getByRole('dialog', { name: '餐厅用餐 · 2026-11-06' })
  await expect(dailyDialog).toBeVisible()
  expect(page.url()).toBe(routeBeforePreview)
  await dailyDialog.getByRole('button', { name: '关闭封面预览' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(firstCover).toBeFocused()

  await firstCover.click()
  await page.mouse.click(5, 5)
  await expect(page.getByRole('dialog')).toHaveCount(0)

  await rows.nth(1).getByRole('button', { name: /套用大类默认/ }).click()
  await expect.poll(() => applied.length).toBeGreaterThan(0)
  expect(applied[0]).toContain('/admin/content/day/2026-11-07/image/category')
  await expect(cards.nth(1)).toContainText('缺失')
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
  await page.getByRole('tab', { name: '内容管理' }).click()
  await page.getByRole('tab', { name: '封面素材' }).click()
  await page.getByRole('button', { name: /为无封面的已发布内容套用默认图/ }).click()
  await expect.poll(() => bulkCalls).toBe(1)
})

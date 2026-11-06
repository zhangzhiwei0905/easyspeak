import { test, expect } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { mockApp } from './fixtures'

const screenshots = path.resolve(process.env.EASYSPEAK_SCREENSHOT_DIR ?? '../design/achievement-redesign/screenshots')
test.beforeAll(() => mkdir(screenshots, { recursive: true }).then(() => undefined))

test('demo completes a day locally and keeps all actions away from the real API', async ({ page }) => {
  const apiRequests: string[] = []
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith('/api/')) apiRequests.push(request.url())
  })
  await page.goto('/achievement-demo.html')
  await expect(page.getByRole('button', { name: '第 6 天', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('heading', { name: '再来一次，就是一整周' })).toBeVisible()
  await page.getByRole('button', { name: '完成一次练习', exact: true }).click()
  await expect(page.getByRole('status')).toContainText('一周的自己')
  await expect(page.locator('.profile-achievement.is-unlocked').filter({ hasText: '一周的自己' })).toHaveCount(1)
  await expect(page.getByRole('button', { name: '今日已完成', exact: true })).toBeDisabled()
  await page.getByRole('button', { name: '预览解锁反馈', exact: true }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.getByRole('button', { name: '关闭解锁反馈', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.getByRole('button', { name: '重置当前体验', exact: true }).click()
  await expect(page.getByRole('button', { name: '完成一次练习', exact: true })).toBeEnabled()
  expect(apiRequests).toEqual([])
})

test('first learning and comeback are gentle and past awards remain collected in the proposal', async ({ page }) => {
  await page.goto('/achievement-demo.html')
  await page.getByRole('button', { name: '第一次学习', exact: true }).click()
  await expect(page.locator('.profile-achievement.is-unlocked')).toHaveCount(0)
  await page.getByRole('button', { name: '完成一次练习', exact: true }).click()
  await expect(page.locator('.profile-achievement.is-unlocked').filter({ hasText: '故事开始了' })).toHaveCount(1)
  await page.getByRole('button', { name: '久别归来', exact: true }).click()
  await expect(page.getByRole('heading', { name: '之前的努力，一点都没少' })).toBeVisible()
  await page.getByRole('button', { name: '全部成就', exact: true }).click()
  await expect(page.locator('.profile-achievement.is-unlocked').filter({ hasText: '一周的自己' })).toHaveCount(1)
  await page.getByRole('button', { name: '完成一次练习', exact: true }).click()
  await expect(page.locator('.profile-achievement.is-unlocked').filter({ hasText: '欢迎回来' })).toHaveCount(1)
  await expect(page.locator('.profile-achievement.is-unlocked').filter({ hasText: '一周的自己' })).toHaveCount(1)
})

test('extra demo practice does not duplicate days or grant unrelated mastery', async ({ page }) => {
  await page.goto('/achievement-demo.html')
  await page.getByRole('button', { name: '全部成就', exact: true }).click()
  const words = page.getByRole('progressbar', { name: '口袋里的词库 进度', exact: true })
  await expect(words).toHaveAttribute('aria-valuenow', '36')
  await page.getByRole('button', { name: '完成一次练习', exact: true }).click()
  await expect(page.locator('.achievement-streak__value strong')).toHaveText('7')
  await page.getByRole('button', { name: '继续练习', exact: true }).click()
  await expect(page.getByRole('status')).toContainText('第 2 轮')
  await expect(words).toHaveAttribute('aria-valuenow', '36')
  await expect(page.locator('.achievement-streak__value strong')).toHaveText('7')
})

test('previewing a later streak award only recommends a higher milestone', async ({ page }) => {
  await page.goto('/achievement-demo.html')
  await page.getByRole('button', { name: '预览解锁反馈', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('预览成就').selectOption('streak_14')
  await expect(dialog.getByRole('heading', { name: '渐渐成了习惯', exact: true })).toBeVisible()
  await expect(dialog.locator('.achievement-unlock__next')).toContainText('每天都算数')
  await expect(dialog.locator('.achievement-unlock__next')).not.toContainText('一周的自己')
})

test('summary errors do not show a false zero or prevent the wall', async ({ page }) => {
  await mockApp(page)
  await page.route('**/api/v1/review/progress/summary', (route) => route.fulfill({
    status: 503, json: { detail: '学习统计暂不可用' },
  }))
  await page.goto('/profile')
  await expect(page.getByText('学习统计暂不可用', { exact: true })).toBeVisible()
  await expect(page.getByTestId('profile-streak')).toHaveCount(0)
  await page.goto('/achievement-wall')
  await expect(page.getByRole('button', { name: '查看持续一周', exact: true })).toBeEnabled()
  await expect(page.locator('.wall-tile')).toHaveCount(2)
})

test('full accuracy progress is not misrepresented as a completed award', async ({ page }) => {
  await mockApp(page)
  await page.route('**/api/v1/user/achievements', (route) => route.fulfill({ json: {
    achievements: [{
      id: 'quiz_accuracy', name: '精准答题', desc: '答题正确率至少 80%，且累计答题至少 20 道',
      category: 'quiz', category_zh: '答题高手', icon: '', unlocked: false,
      unlocked_at: null, progress: 80, target: 80, suffix: '%',
    }],
  } }))
  await page.goto('/achievement-wall')
  const item = page.locator('.wall-tile')
  await expect(item).not.toHaveClass(/is-unlocked/)
  await item.getByRole('button', { name: '查看精准答题', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('20')
  await expect(dialog).not.toContainText('已完成')
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
})

test('empty and all-collected catalogs stay usable', async ({ page }) => {
  await mockApp(page)
  await page.route('**/api/v1/user/achievements', (route) => route.fulfill({ json: { achievements: [] } }))
  await page.goto('/achievement-wall')
  await expect(page.getByText('还没有成就记录', { exact: true })).toBeVisible()
  await expect(page.locator('.wall-tile')).toHaveCount(0)
  await page.unroute('**/api/v1/user/achievements')
  await page.route('**/api/v1/user/achievements', (route) => route.fulfill({ json: { achievements: [{
    id: 'first_learn', name: '故事开始了', desc: '完成首次学习', category: 'learning',
    category_zh: '学习成长', icon: '', unlocked: true, unlocked_at: null, progress: 1, target: 1,
  }] } }))
  await page.reload()
  await expect(page.locator('.wall-tile.is-unlocked')).toHaveCount(1)
  await expect(page.getByRole('button', { name: '查看故事开始了', exact: true })).toBeEnabled()
})

for (const width of [360, 390, 768, 1024, 1440, 1920]) {
  test(`achievement demo and dialog are readable at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width < 768 ? 640 : 1000 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto('/achievement-demo.html')
    for (const image of await page.locator('img').all()) {
      await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBeTruthy()
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBeTruthy()
    await page.screenshot({ path: path.join(screenshots, `demo-${width}.png`), fullPage: true, animations: 'disabled' })
    await page.getByRole('button', { name: '预览解锁反馈', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    const bounds = await dialog.boundingBox()
    expect(bounds!.width).toBeLessThanOrEqual(width)
    expect(bounds!.y).toBeGreaterThanOrEqual(0)
    const close = page.getByRole('button', { name: '关闭解锁反馈', exact: true })
    await expect(close).toBeInViewport()
    await expect(dialog.locator('.confetti i')).toHaveCount(0)
    await page.screenshot({ path: path.join(screenshots, `unlock-${width}.png`), animations: 'disabled' })
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    expect(errors).toEqual([])
  })
}

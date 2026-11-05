import { test, expect } from '@playwright/test'
import { content, mockApp, phrases } from './fixtures'

test('vocabulary IME commits once, supports another composition, clearing and tab changes', async ({ page }) => {
  await mockApp(page)
  await page.goto('/vocab?type=word')
  const input = page.getByRole('textbox', { name: '搜索收藏的内容' })
  for (const [initial, committed] of [['', '咖啡'], ['咖啡', '咖啡师']]) {
    await input.fill(initial)
    await input.dispatchEvent('compositionstart', { bubbles: true, data: '' })
    await input.fill(committed)
    expect(new URL(page.url()).searchParams.get('q') || '').toBe(initial)
    await input.dispatchEvent('compositionend', { bubbles: true, data: committed })
    await expect(input).toHaveValue(committed)
    await expect.poll(() => new URL(page.url()).searchParams.get('q')).toBe(committed)
  }
  await expect(page.getByRole('button', { name: '查看 barista' })).toBeVisible()
  await page.getByRole('button', { name: '清空搜索', exact: true }).click()
  await expect(input).toHaveValue('')
  await input.fill('serendipity')
  await expect(page.getByRole('button', { name: '查看 serendipity' })).toBeVisible()
  await page.getByRole('button', { name: '口语表达', exact: true }).click()
  await expect(input).toHaveValue('')
  await input.fill('no-such-phrase')
  await page.getByRole('button', { name: '清空搜索', exact: true }).last().click()
  await expect(input).toHaveValue('')
  await expect(page.locator('.vocab-list-row')).toHaveCount(8)
})

test('library search supports English, Chinese composition, history, clear and result navigation', async ({ page }) => {
  const calls = await mockApp(page)
  await page.goto('/library')
  await page.getByRole('button', { name: /搜索短语/ }).click()
  const input = page.getByRole('textbox', { name: '搜索短语、单词或主题' })
  await input.fill('coffee')
  await input.press('Enter')
  await expect(page.locator('.search-result-item')).toBeVisible()
  await page.getByRole('button', { name: '清空', exact: true }).first().click()
  await expect(page.locator('.search-result-item')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'coffee', exact: true })).toBeVisible()
  await input.dispatchEvent('compositionstart', { bubbles: true, data: 'ka' })
  await input.fill('咖啡')
  const previousCalls = calls.filter((call) => call.path === '/daily/search').length
  await input.press('Enter')
  expect(calls.filter((call) => call.path === '/daily/search')).toHaveLength(previousCalls)
  await input.dispatchEvent('compositionend', { bubbles: true, data: '咖啡' })
  await input.press('Enter')
  await expect(page.locator('.search-result-item')).toBeVisible()
  expect(await input.inputValue()).toBe('咖啡')
  await page.locator('.search-result-item').click()
  await expect(page).toHaveURL('/detail/1')
})

test('clearing a pending global search discards its late response', async ({ page }) => {
  await mockApp(page)
  let release!: () => void
  const held = new Promise<void>((resolve) => { release = resolve })
  await page.route('**/api/v1/daily/search?**', async (route) => {
    await held
    await route.fulfill({ json: { query: 'coffee', themes: [], words: [], phrases: [phrases[0]] } })
  })
  await page.goto('/search')
  const input = page.getByRole('textbox', { name: '搜索短语、单词或主题' })
  await input.fill('coffee')
  const requested = page.waitForRequest('**/api/v1/daily/search?**')
  await input.press('Enter')
  await requested
  await page.getByRole('button', { name: '清空', exact: true }).first().click()
  const received = page.waitForResponse('**/api/v1/daily/search?**')
  release()
  await received
  await expect(input).toHaveValue('')
  await expect(page.locator('.search-result-item')).toHaveCount(0)
})

test('invalid history and unavailable history storage do not break search', async ({ page }) => {
  await mockApp(page)
  await page.addInitScript(() => {
    localStorage.setItem('easyspeak_search_history', '{"bad":"data"}')
    const original = Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) {
      if (key === 'easyspeak_search_history') throw new DOMException('Unavailable', 'QuotaExceededError')
      return original.call(this, key, value)
    }
  })
  await page.goto('/search')
  const input = page.getByRole('textbox', { name: '搜索短语、单词或主题' })
  await input.fill('coffee')
  await input.press('Enter')
  await expect(page.locator('.search-result-item')).toBeVisible()
})

test('generated images render and broken generated images fall back without layout shift', async ({ page }) => {
  await mockApp(page)
  const url = '/api/v1/daily/image/1/' + 'a'.repeat(64) + '.png'
  await page.route('**/api/v1/daily/content/1', (route) => route.fulfill({ json: { ...content, image_url: url } }))
  await page.route('**/api/v1/daily/image/**', (route) => route.fulfill({ status: 404 }))
  await page.goto('/detail/1')
  const image = page.locator('.theme-cover')
  await expect(image).toHaveAttribute('src', '/images/scene-cafe.jpg')
  await expect.poll(() => image.evaluate((node: HTMLImageElement) => node.naturalWidth)).toBeGreaterThan(0)
  await page.unroute('**/api/v1/daily/image/**')
  await page.route('**/api/v1/daily/image/**', async (route) => {
    const asset = await page.request.get('/images/scene-city.jpg')
    await route.fulfill({ body: await asset.body(), contentType: 'image/jpeg' })
  })
  await page.reload()
  await expect(page.locator('.theme-cover')).toHaveAttribute('src', url)
  await expect.poll(() => page.locator('.theme-cover').evaluate((node: HTMLImageElement) => node.naturalWidth)).toBeGreaterThan(0)
})

test.describe('touch dictionary', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test('expanded phrase words work with tap, switch cleanly, and fit the screen', async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await mockApp(page)
    await page.goto('/detail/1')
    const card = page.locator('.phrase-card').first()
    await expect(card.locator('.word-lookup')).toHaveCount(0)
    await card.getByRole('button', { name: '展开', exact: true }).tap()
    await card.locator('.word-lookup').filter({ hasText: /^For$/ }).first().tap()
    await expect(page.getByRole('dialog', { name: '词典 for', exact: true })).toBeVisible()
    await page.getByRole('button', { name: '关闭词典' }).tap()
    await card.locator('.word-lookup').filter({ hasText: /^here$/ }).first().tap()
    const dialog = page.getByRole('dialog', { name: '词典 here', exact: true })
    await expect(dialog).toBeVisible()
    const favorite = dialog.getByRole('button', { name: '加入生词本' })
    await favorite.tap()
    await expect(dialog.getByRole('button', { name: '已在生词本' })).toBeVisible()
    const box = await dialog.boundingBox()
    expect(box?.x).toBeGreaterThanOrEqual(0)
    expect((box?.x || 0) + (box?.width || 0)).toBeLessThanOrEqual(390)
    await page.screenshot({ path: 'test-results/touch-dictionary-390.png', animations: 'disabled' })
    await page.getByRole('button', { name: '关闭词典' }).tap()
    await card.getByRole('button', { name: '收起', exact: true }).tap()
    await expect(card.locator('.word-lookup')).toHaveCount(0)
    await expect(page.getByRole('dialog')).toHaveCount(0)
    expect(errors).toEqual([])
  })
})

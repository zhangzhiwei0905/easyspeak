import { test, expect } from '@playwright/test'
import { APP_CHANGELOG, LATEST_CHANGELOG } from '../src/lib/changelog'
import { mockApp } from './fixtures'

test('current release notes include the deployed learning quality changes', () => {
  expect(APP_CHANGELOG[0]).toBe(LATEST_CHANGELOG)
  for (const change of ['输入法搜索重复', '单击查词与收藏', '学习流程不再触发查词', '口语转写']) {
    expect(LATEST_CHANGELOG.summary).toContain(change)
  }
  expect(new Set(APP_CHANGELOG.map((entry) => entry.version)).size).toBe(APP_CHANGELOG.length)
})

for (const width of [390, 1440]) {
  test(`Settings shows current release version, date and complete notes at ${width}px`, async ({ page }) => {
    await mockApp(page)
    await page.route('**/api/v1/health', (route) => route.fulfill({
      json: { status: 'ok', version: LATEST_CHANGELOG.version },
    }))
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/settings')
    const latest = page.locator('.changelog-item').first()
    await expect(page.getByText('更新日志', { exact: true })).toBeVisible()
    await expect(latest.locator('.changelog-item__ver')).toHaveText(`v${LATEST_CHANGELOG.version}`)
    await expect(latest.locator('.changelog-item__date')).toHaveText(LATEST_CHANGELOG.date)
    await expect(latest.locator('.changelog-item__summary')).toHaveText(LATEST_CHANGELOG.summary)
    await expect(page.locator('.version-info')).toContainText(`后端 v${LATEST_CHANGELOG.version}`)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true)
  })
}

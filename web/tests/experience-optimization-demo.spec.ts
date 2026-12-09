import { expect, test } from '@playwright/test'

for (const width of [360, 390, 768, 1024, 1440, 1920]) {
  for (const theme of ['light', 'dark']) {
    test(`optimization demo at ${width}px in ${theme}`, async ({ page }, testInfo) => {
      const apiRequests: string[] = []
      page.on('request', request => {
        if (request.url().includes('/api/')) apiRequests.push(request.url())
      })
      await page.setViewportSize({ width, height: 900 })
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.goto('/experience-optimization-demo.html')
      await page.getByRole('button', { name: theme === 'light' ? '浅色' : '深色', exact: true }).click()
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
      await expect(page.locator('.comparison-pane--after .demo-award-reveal')).toBeVisible()
      await expect(page.locator('.comparison-pane--after .demo-celebration-art__badge img')).toHaveAttribute('src', /banana3-20261209/)
      await expect(page.locator('.comparison-pane--after .demo-celebration-art__badge img')).toHaveAttribute('src', /learning-1\.webp/)
      await page.screenshot({ path: testInfo.outputPath(`celebration-${theme}-${width}.png`), fullPage: true })

      await page.locator('.comparison-pane--after').getByRole('button', { name: '收好这枚足迹' }).click()
      await expect(page.locator('.comparison-pane--after .demo-collected')).toContainText('已加入成就收藏')
      await page.getByRole('button', { name: '重播动画' }).click()
      await expect(page.locator('.comparison-pane--after .demo-award-reveal')).toBeVisible()
      await page.getByRole('button', { name: '连续 3 天', exact: true }).click()
      await expect(page.locator('.comparison-pane--after .demo-award-reveal__copy h2')).toHaveText('三天的小约定')
      await expect(page.locator('.comparison-pane--after .demo-celebration-art__badge img')).toHaveAttribute('src', /streak-3\.webp/)
      await page.getByRole('button', { name: '掌握 10 词', exact: true }).click()
      await expect(page.locator('.comparison-pane--after .demo-celebration-art__badge img')).toHaveAttribute('src', /word-10\.webp/)

      await page.getByRole('button', { name: '加载与弱网' }).click()
      await expect(page.locator('.comparison-pane--after .demo-network-copy')).toBeVisible()
      await page.getByRole('button', { name: '加载失败', exact: true }).click()
      await page.locator('.comparison-pane--after').getByRole('button', { name: '重新准备' }).click()
      await expect(page.locator('.comparison-pane--after .demo-ready')).toBeVisible()
      await page.getByRole('button', { name: 'App 离线', exact: true }).click()
      await expect(page.locator('.comparison-pane--after .demo-new-offline')).toContainText('本机学习草稿仍保留')

      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true)
      expect(apiRequests).toEqual([])
      expect(await page.evaluate(() => localStorage.length)).toBe(0)
    })
  }
}

test('mobile can switch between before and after', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/experience-optimization-demo.html')
  await expect(page.locator('.comparison-pane--before')).toBeHidden()
  await expect(page.locator('.comparison-pane--after')).toBeVisible()
  await page.getByRole('button', { name: '优化前', exact: true }).click()
  await expect(page.locator('.comparison-pane--before')).toBeVisible()
  await expect(page.locator('.comparison-pane--after')).toBeHidden()
  await page.getByRole('button', { name: '优化后', exact: true }).click()
  await expect(page.locator('.comparison-pane--after')).toBeVisible()
})

test('celebration respects reduced motion', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/experience-optimization-demo.html')
  await expect(page.locator('.demo-celebration-art__badge')).toHaveCSS('animation-name', 'none')
  await expect(page.locator('.comparison-pane--after .demo-checkmark')).toHaveCSS('animation-name', 'none')
  await expect(page.locator('.demo-particle').first()).toBeHidden()
})

test('celebration plays once and settles without continuous motion', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/experience-optimization-demo.html')
  const badge = page.locator('.comparison-pane--after .demo-celebration-art__badge')
  await expect(badge).toHaveCSS('animation-name', 'demo-achievement-arrive')
  await page.waitForTimeout(1800)
  expect(await badge.evaluate(element => element.getAnimations().every(animation => animation.playState === 'finished'))).toBe(true)
  await expect(badge).toBeVisible()
  await expect(page.locator('.comparison-pane--after .demo-award-reveal__copy')).toHaveCSS('opacity', '1')
})

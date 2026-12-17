import { expect, test } from '@playwright/test'

for (const width of [360, 390, 768, 1024, 1440, 1920]) {
  for (const theme of ['light', 'dark']) {
    test(`isolated experience demo at ${width}px in ${theme}`, async ({ page }, testInfo) => {
      const requests: string[] = []
      page.on('request', request => {
        if (request.url().includes('/api/')) requests.push(request.url())
      })
      await page.setViewportSize({ width, height: 900 })
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.goto('/learning-experience-demo.html')
      await page.getByRole('button', { name: theme === 'light' ? '浅色' : '深色', exact: true }).click()
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
      await page.getByRole('button', { name: '09:00 前', exact: true }).click()
      await expect(page.locator('.daily-lock')).toContainText('09:00 推送')
      await expect(page.locator('.daily-lock')).toContainText('今日主题预览')
      await page.screenshot({ path: testInfo.outputPath(`locked-${theme}-${width}.png`) })
      await page.getByRole('button', { name: '词汇详情', exact: true }).click()
      await expect(page.locator('.preview-details .vocabulary-card')).toHaveCount(2)
      await expect(page.locator('.vocab-example')).toHaveCount(0)
      await expect(page.locator('.vocabulary-card__usage')).toHaveCount(2)
      for (const toggle of await page.locator('.preview-details .vocabulary-card__toggle').all()) {
        await expect(toggle).toHaveAttribute('aria-expanded', 'false')
      }
      await page.screenshot({ path: testInfo.outputPath(`details-collapsed-${theme}-${width}.png`), fullPage: true })
      for (const toggle of await page.locator('.preview-details .vocabulary-card__toggle').all()) await toggle.click()
      await expect(page.locator('.vocab-example')).toHaveCount(2)
      await page.screenshot({ path: testInfo.outputPath(`details-${theme}-${width}.png`), fullPage: true })
      await page.getByRole('button', { name: 'AI 对话', exact: true }).click()
      for (let i = 0; i < 10; i++) await page.getByRole('button', { name: '模拟下一轮' }).click()
      await expect(page.locator('.conversation-line--user')).toHaveCount(12)
      const scroll = await page.locator('.conversation-transcript').evaluate(el => ({
        distance: el.scrollHeight - el.clientHeight - el.scrollTop,
        overflow: getComputedStyle(el).overflowY,
      }))
      expect(scroll.distance).toBeLessThan(2)
      expect(scroll.overflow).toBe('auto')
      expect(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 1)).toBe(true)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true)
      await page.screenshot({ path: testInfo.outputPath(`chat-${theme}-${width}.png`) })
      expect(requests).toEqual([])
      expect(await page.evaluate(() => localStorage.getItem('easyspeak_theme'))).toBeNull()
    })
  }
}

import { expect, test } from '@playwright/test'
import { mockApp } from './fixtures'

test.describe('Playful Geometric demo', () => {
  test('switches views and completes a local learning answer without API calls', async ({ page, baseURL }) => {
    const apiRequests: string[] = []
    const origin = new URL(baseURL ?? 'http://127.0.0.1:5174').origin
    await page.addInitScript(() => {
      localStorage.setItem('easyspeak_token', 'isolated-demo-sentinel')
      localStorage.setItem('easyspeak_learn_draft_sentinel', 'preserve-me')
    })
    page.on('request', (request) => {
      if (request.url().includes('/api/') || new URL(request.url()).origin !== origin) apiRequests.push(request.url())
    })

    await page.goto('/playful-demo.html')
    await expect(page.getByRole('heading', { name: '今日学习' })).toBeVisible()
    await page.getByRole('button', { name: '继续上次学习' }).click()
    await expect(page.getByRole('heading', { name: 'For here or to go?' })).toBeVisible()

    await page.getByRole('button', { name: /继续 · 进入/ }).click()
    await expect(page.getByRole('button', { name: '确认答案' })).toBeDisabled()
    await page.getByRole('button', { name: /堂食还是带走/ }).click()
    await expect(page.getByText('答对了，表达很自然。')).toHaveCount(0)
    await page.getByRole('button', { name: '确认答案' }).click()
    await expect(page.getByText('答对了，表达很自然。')).toBeVisible()
    await page.getByRole('button', { name: '继续', exact: true }).click()
    await expect(page.getByText('又熟悉了一句表达。')).toBeVisible()
    await expect(page.getByText('本轮示例完成')).toBeVisible()
    expect(await page.evaluate(() => localStorage.getItem('easyspeak_token'))).toBe('isolated-demo-sentinel')
    expect(await page.evaluate(() => localStorage.getItem('easyspeak_learn_draft_sentinel'))).toBe('preserve-me')
    expect(apiRequests).toEqual([])
  })

  test('wrong answer retains correction and reset works', async ({ page }) => {
    await page.goto('/playful-demo.html')
    await page.getByRole('button', { name: '继续上次学习' }).click()
    await page.getByRole('button', { name: /继续 · 进入/ }).click()
    await page.getByRole('button', { name: /我已经吃完了/ }).click()
    await page.getByRole('button', { name: '确认答案' }).click()
    await expect(page.getByRole('status')).toContainText('正确答案：堂食还是带走？')
    await expect(page.getByRole('button', { name: /堂食还是带走/ })).toBeDisabled()
    await page.getByRole('button', { name: '继续', exact: true }).click()
    await expect(page.getByRole('heading', { name: '下一次，再试一遍。' })).toBeVisible()
    await page.getByRole('button', { name: '再看一次表达' }).click()
    await expect(page.getByRole('heading', { name: 'For here or to go?', exact: true })).toBeVisible()
  })

  test('preview dialogs restore focus and voice preview never requests a microphone', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
        value: () => { throw new Error('Demo must not request microphone') },
      })
    })
    await page.goto('/playful-demo.html')
    await page.getByRole('button', { name: '查看主题' }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByRole('button', { name: '查看主题' })).toBeFocused()
    await page.getByRole('button', { name: '练习中心', exact: true }).click()
    await page.getByRole('button', { name: /口语对话/ }).click()
    await expect(page.getByRole('dialog')).toContainText('不会连接 AI')
    await page.getByRole('button', { name: '关闭', exact: true }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })

  test('keyboard, local favorite, speed and reduced motion', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto('/playful-demo.html')
    await page.getByRole('button', { name: '继续上次学习' }).focus()
    await page.keyboard.press('Enter')
    await page.getByRole('button', { name: '收藏表达', exact: true }).click()
    await expect(page.getByRole('button', { name: '取消收藏表达' })).toHaveAttribute('aria-pressed', 'true')
    await page.getByRole('button', { name: '切换语速' }).click()
    await expect(page.getByRole('button', { name: '切换语速' })).toHaveAttribute('aria-pressed', 'true')
    const styles = await page.getByRole('button', { name: /继续 · 进入/ }).evaluate((button) => ({
      transition: getComputedStyle(button).transitionDuration,
      outline: getComputedStyle(button).outlineStyle,
    }))
    expect(styles.transition).toBe('0s')
    await page.getByRole('button', { name: /继续 · 进入/ }).focus()
    await expect(page.getByRole('button', { name: /继续 · 进入/ })).toBeFocused()
  })

  test('real application uses approved tokens without importing demo modules', async ({ page }) => {
    await mockApp(page)
    await page.goto('/')
    await expect(page.getByRole('heading', { name: '今日学习' })).toBeVisible()
    expect(await page.locator('.playful-app').count()).toBe(0)
    const resources = await page.evaluate(() => performance.getEntriesByType('resource').map((item) => item.name))
    expect(resources.filter((name) => name.includes('/src/demo/playful/') || name.includes('/playful-demo/'))).toEqual([])
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--color-primary').trim())).toBe('#6434df')
  })

  for (const width of [360, 390, 768, 1024, 1440, 1920]) {
    test(`all views and feedback fit at ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 })
      await page.emulateMedia({ reducedMotion: 'reduce' })
      const errors: string[] = []
      page.on('pageerror', (error) => errors.push(error.message))
      page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()) })
      await page.goto('/playful-demo.html')
      await page.evaluate(() => document.fonts.ready)
      expect(await page.locator('.playful-theme-image img').evaluate((image) => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
      for (const font of ['PlayfulGeometricDisplay', 'PlayfulGeometricReading']) {
        expect(await page.evaluate((name) => document.fonts.check(`16px ${name}`), font)).toBe(true)
      }
      const snapshot = async (name: string) => {
        expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false)
        const clipped = await page.locator('button:visible').evaluateAll((buttons) => buttons
          .filter((button) => button.scrollWidth > button.clientWidth + 2)
          .map((button) => button.textContent))
        expect(clipped).toEqual([])
        await page.screenshot({ path: testInfo.outputPath(`${name}-${width}.png`), fullPage: true })
      }
      await snapshot('today')
      const action = await page.getByRole('button', { name: '继续上次学习' }).boundingBox()
      expect(action!.y + action!.height).toBeLessThan(820)
      await page.getByRole('button', { name: '前一天' }).click()
      await expect(page.getByText('11月4日 周三 · 历史内容')).toBeVisible()
      await expect(page.getByRole('button', { name: '继续上次学习' })).toHaveCount(0)
      await page.getByRole('button', { name: '后一天' }).click()
      await page.getByRole('button', { name: '继续上次学习' }).click()
      await expect(page.locator('.playful-rail')).toHaveCount(0)
      await expect(page.locator('.playful-mobile-nav')).toHaveCount(0)
      await snapshot('learning')
      await page.getByRole('button', { name: /继续 · 进入/ }).click()
      await snapshot('quiz')
      await page.getByRole('button', { name: /堂食还是带走/ }).click()
      await page.getByRole('button', { name: '确认答案' }).click()
      await snapshot('feedback')
      await page.getByRole('button', { name: '继续', exact: true }).click()
      await snapshot('completion')
      await page.getByRole('button', { name: '去练习中心' }).click()
      await expect(page.getByText('本周目标')).toBeVisible()
      await expect(page.locator('.playful-stat-grid > div').nth(3).getByText('/ 50 题')).toBeVisible()
      await snapshot('practice')
      await page.getByRole('button', { name: '测验练习', exact: true }).click()
      await expect(page.locator('.playful-due-sheet')).toHaveCount(0)
      expect(errors).toEqual([])
    })
  }
})

import { expect, test } from '@playwright/test'
import { mockApp } from './fixtures'

const widths = [360, 390, 768, 1024, 1440, 1920]
const routes = [
  ['today', '/'], ['library', '/library'], ['review', '/practice/review'],
  ['quiz-hub', '/practice/quiz'], ['vocab', '/vocab?type=word'], ['profile', '/profile'],
  ['wall', '/achievement-wall'], ['detail', '/detail/1'], ['words', '/words/1'],
  ['settings', '/settings'], ['search', '/search'], ['conversation', '/conversation'],
  ['learning', '/learn/1/phrase'], ['quiz', '/quiz-play?mode=lightning'],
] as const

for (const width of widths) {
  for (const theme of ['light', 'dark'] as const) {
    test(`application style fits ${width}px in ${theme}`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 })
      await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: theme })
      await mockApp(page)
      await page.addInitScript((preference) => localStorage.setItem('easyspeak_theme', preference), theme)
      const errors: string[] = []
      page.on('pageerror', (error) => errors.push(error.message))
      for (const [label, route] of routes) {
        await page.goto(route)
        await expect(page.locator('.skeleton')).toHaveCount(0)
        await expect(page.locator('.page')).toBeVisible()
        await page.evaluate(() => document.fonts.ready)
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), label).toBe(true)
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
        const palette = await page.evaluate(() => {
          const styles = getComputedStyle(document.documentElement)
          return {
            primary: styles.getPropertyValue('--color-primary').trim(),
            outline: styles.getPropertyValue('--color-outline').trim(),
            face: document.fonts.check('16px PlayfulGeometricDisplay'),
          }
        })
        expect(palette.primary).toBe(theme === 'light' ? '#6434df' : '#c6aeff')
        expect(palette.outline).toBe(theme === 'light' ? '#252b3a' : '#514a5f')
        expect(palette.face).toBe(true)
        const clipped = await page.locator('button:visible, a.tabbar__item:visible').evaluateAll((elements) =>
          elements.filter((element) => !!element.textContent?.trim() && element.clientWidth > 0 && element.scrollWidth > element.clientWidth + 2)
            .map((element) => element.textContent?.trim()))
        expect(clipped, label).toEqual([])
        if (route === '/practice/quiz') {
          const goal = page.locator('.quiz-sum__goal')
          await expect(goal).toContainText('本周目标')
          await expect(goal).toContainText('30/50')
          expect((await goal.boundingBox())!.width).toBeGreaterThan(120)
        }
        if (label === 'learning') {
          await expect(page.locator('.tabbar')).toHaveCount(0)
          const card = page.locator('.learn-card')
          expect(await card.evaluate((element) => getComputedStyle(element).transform)).toBe('none')
          await expect(page.locator('.focus-actions')).toBeVisible()
        }
        if (label === 'conversation') {
          await expect(page.getByRole('button', { name: '开始对话' })).toBeVisible()
        }
        if (width === 390 || width === 1440 || ['today', 'learning', 'quiz-hub'].includes(label)) {
          for (const image of await page.locator('img:visible').all()) {
            await image.scrollIntoViewIfNeeded()
            await expect.poll(() => image.evaluate((node: HTMLImageElement) => node.complete && node.naturalWidth > 0)).toBe(true)
          }
          await page.evaluate(() => scrollTo(0, 0))
          await page.screenshot({ path: testInfo.outputPath(`${label}-${theme}-${width}.png`), fullPage: true, animations: 'disabled' })
        }
      }
      expect(errors).toEqual([])
    })
  }
}

test('shared colors and primary button text stay legible in both appearances', async ({ page }) => {
  await mockApp(page)
  for (const theme of ['light', 'dark']) {
    await page.goto('/settings')
    await page.getByRole('radio', { name: theme === 'light' ? '浅色' : '深色', exact: true }).click()
    await page.goto('/')
    await expect(page.locator('.push-card__btn').first()).toBeVisible()
    const ratios = await page.evaluate(() => {
      const rgb = (color: string) => (color.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number)
      const luminance = (color: string) => rgb(color).map((value) => {
        const channel = value / 255
        return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
      }).reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0)
      const contrast = (foreground: string, background: string) => {
        const l1 = luminance(foreground)
        const l2 = luminance(background)
        return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
      }
      const body = getComputedStyle(document.body)
      const button = getComputedStyle(document.querySelector('.push-card__btn')!)
      return [contrast(body.color, body.backgroundColor), contrast(button.color, button.backgroundColor)]
    })
    ratios.forEach((ratio) => expect(ratio).toBeGreaterThan(4.5))
  }
})

test('all library categories stay keyboard accessible without pushing content below the fold', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 844 })
  await mockApp(page)
  const labels = ['生活场景', '旅行出行', '职场商务', '社交关系', '购物消费', '医疗健康', '学习教育', '电话邮件', '紧急情况', '文化娱乐']
  await page.route('**/api/v1/daily/categories', (route) =>
    route.fulfill({ json: labels.map((label, index) => ({ key: `category-${index}`, label })) }))
  await page.goto('/library')
  const last = page.getByRole('button', { name: '文化娱乐', exact: true })
  await last.focus()
  await page.keyboard.press('Enter')
  await expect(last).toHaveAttribute('aria-pressed', 'true')
  const strip = await page.locator('.library-page > .chips').boundingBox()
  expect(strip!.height).toBeLessThan(80)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true)
})

test('SMS gate uses the same theme and preserves input validation', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 360, height: 844 })
  await mockApp(page, { auth: false })
  await page.goto('/')
  await expect(page.getByRole('button', { name: '获取验证码' })).toBeDisabled()
  await page.getByRole('textbox', { name: '手机号' }).fill('13800138000')
  await expect(page.getByRole('button', { name: '获取验证码' })).toBeEnabled()
  await page.getByRole('textbox', { name: '手机号' }).focus()
  const outline = await page.getByRole('textbox', { name: '手机号' }).evaluate((input) => getComputedStyle(input).borderColor)
  expect(outline).not.toBe('transparent')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true)
  await page.screenshot({ path: testInfo.outputPath('login-light-360.png') })
})

import { expect, test } from '@playwright/test'
import { mockApp } from './fixtures'

for (const width of [360, 390, 768, 1024, 1440, 1920]) {
  for (const theme of ['light', 'dark']) {
    test(`phrase and word cards share the same structure at ${width}px in ${theme}`, async ({ page }, testInfo) => {
      await mockApp(page)
      await page.setViewportSize({ width, height: 900 })
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.addInitScript(value => localStorage.setItem('easyspeak_theme', value), theme)
      await page.goto('/detail/1')
      const phrase = page.locator('.phrase-card').first()
      await expect(phrase.locator('.vocabulary-card__usage')).toBeVisible()
      await expect(phrase.locator('.vocab-example')).toHaveCount(0)
      const outerStyle = await phrase.evaluate(el => {
        const css = getComputedStyle(el)
        return { border: css.border, padding: css.padding, radius: css.borderRadius, background: css.backgroundColor }
      })
      expect(outerStyle.border).toMatch(/^2px solid/)
      await phrase.getByRole('button', { name: '展开', exact: true }).click()
      await expect(phrase.locator('.vocab-example')).toBeVisible()
      await phrase.getByRole('button', { name: '收起', exact: true }).click()
      await expect(phrase.locator('.vocab-example')).toHaveCount(0)
      await expect(phrase.locator('.vocabulary-card__usage')).toBeVisible()

      await page.getByRole('button', { name: '单词 · 16', exact: true }).click()
      const word = page.locator('.word-row').first()
      await expect(word.locator('.vocabulary-card__usage')).toContainText('源自意大利语')
      await expect(word.locator('.vocab-example')).toHaveCount(0)
      const wordStyle = await word.evaluate(el => {
        const css = getComputedStyle(el)
        return { border: css.border, padding: css.padding, radius: css.borderRadius, background: css.backgroundColor }
      })
      expect(wordStyle).toEqual(outerStyle)
      const sections = await word.locator(':scope > *').evaluateAll(elements =>
        elements.map(el => el.className.split(' ')[0]))
      expect(sections).toEqual([
        'vocabulary-card__head', 'vocabulary-card__meaning',
        'vocabulary-card__usage', 'vocabulary-card__examples',
      ])
      await word.getByRole('button', { name: '展开 barista', exact: true }).click()
      await expect(word.locator('.vocab-example')).toBeVisible()
      await word.getByRole('button', { name: '收起 barista', exact: true }).click()
      await expect(word.locator('.vocab-example')).toHaveCount(0)
      await expect(word.locator('.vocabulary-card__usage')).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true)
      await page.screenshot({ path: testInfo.outputPath(`word-card-${width}-${theme}.png`), animations: 'disabled' })

      await page.goto('/vocab?type=word&item=w1')
      const detail = page.locator('.vocab-detail-pane .word-row')
      await expect(detail).toBeVisible()
      await expect(detail.locator('.vocabulary-card__usage')).toBeVisible()
      await expect(detail.locator('.vocab-example')).toHaveCount(0)
      const border = await detail.evaluate(el => getComputedStyle(el).borderTopWidth)
      expect(border).toBe('2px')
    })
  }
}

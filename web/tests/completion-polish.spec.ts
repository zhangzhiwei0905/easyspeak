import { test, expect, type Page } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { mockApp } from './fixtures'

const awards = [
  { id: 'first_learn', name: '翻开第一页', desc: '完成首次学习', category: 'learning', category_zh: '学习成长', progress: 1, target: 1, suffix: '次' },
  { id: 'word_10', name: '拾起新词', desc: '掌握10个单词', category: 'word', category_zh: '单词积累', progress: 10, target: 10, suffix: '词' },
  { id: 'phrase_10', name: '说出新表达', desc: '掌握10个短语，每一次开口都是新的积累', category: 'phrase', category_zh: '短语积累', progress: 10, target: 10, suffix: '句' },
  { id: 'streak_3', name: '连续三日', desc: '连续学习3天', category: 'streak', category_zh: '坚持学习', progress: 3, target: 3, suffix: '天' },
  { id: 'quiz_10', name: '测验小能手', desc: '完成10次测验', category: 'quiz', category_zh: '测验挑战', progress: 10, target: 10, suffix: '次' },
].map((award) => ({ ...award, icon: '', unlocked: true, unlocked_at: '2026-11-10T09:00:00Z' }))
const widths = [360, 390, 768, 1024, 1440, 1920]
const directory = path.resolve(process.env.EASYSPEAK_SCREENSHOT_DIR ?? '/tmp/easyspeak-completion-screenshots')

async function finishWordLearning(page: Page) {
  await page.getByRole('button', { name: '继续', exact: true }).click()
  for (let stage = 0; stage < 2; stage++) {
    await page.locator('.opt').filter({ hasText: '咖啡师' }).click()
    await page.locator('.focus-actions button').click()
    await page.locator('.focus-actions button').click()
  }
  await page.getByRole('button', { name: '揭示答案', exact: true }).click()
  await page.getByRole('button', { name: '记住了', exact: true }).click()
}

for (const count of [1, 2, 3, 5]) {
  test(`${count} earned items share equal adjacent responsive slots with every detail retained`, async ({ page }) => {
    test.setTimeout(120000)
    await mockApp(page)
    await mkdir(directory, { recursive: true })
    await page.route('**/api/v1/learn/progress', (route) => route.fulfill({ json: {
      ok: true, achievement_feedback: { newly_unlocked: awards.slice(0, count), daily_completed: true, active_streak_days: 3 },
    } }))
    await page.goto('/learn/1/word')
    await finishWordLearning(page)
    const ceremony = page.locator('.achievement-celebration--ceremony')
    await expect(ceremony).toBeVisible()
    await expect(page.getByText('今日打卡完成', { exact: true })).toHaveCount(1)
    await expect(page.getByText('已连续打卡 3 天', { exact: true })).toBeVisible()
    await expect(page.locator('.result-hero__ring')).toHaveCount(0)
    await expect(page.locator('.result-hero')).not.toContainText('%')
    await expect(page.getByText('一遍就过', { exact: false })).toHaveCount(0)
    await expect(page.locator('.learn-result-summary')).toContainText('记住了')
    await expect(page.locator('.learn-result-summary')).toContainText('待复习')
    await expect(page.getByRole('button', { name: '再学一遍', exact: true })).toHaveCount(0)
    await expect.poll(() => ceremony.locator('.is-primary .achievement-celebration__art').evaluate((node) => Math.round(node.getBoundingClientRect().width))).toBe(104)
    await expect(ceremony.locator('.achievement-celebration__awards > li')).toHaveCount(count)
    for (const theme of ['light', 'dark']) {
      await page.evaluate((theme) => { document.documentElement.dataset.theme = theme }, theme)
      for (const reducedMotion of ['no-preference', 'reduce'] as const) {
        await page.emulateMedia({ reducedMotion })
        await expect(ceremony.locator('.is-primary .achievement-celebration__art')).toHaveCSS('animation-name', reducedMotion === 'reduce' ? 'none' : 'achievement-badge-arrive')
        await expect.poll(() => ceremony.locator('.is-primary .achievement-celebration__art').evaluate((node) => node.getAnimations().every((animation) => animation.playState === 'finished'))).toBe(true)
        for (const width of widths) {
          await page.setViewportSize({ width, height: 1000 })
          await expect(ceremony.getByRole('button', { name: '查看成就', exact: true })).toHaveCount(1)
          for (const image of await ceremony.locator('img').all()) {
            await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBeTruthy()
          }
          const geometry = await ceremony.evaluate((node) => {
            const list = node.querySelector('.achievement-celebration__awards')!.getBoundingClientRect()
            const items = [...node.querySelectorAll('.achievement-celebration__awards > li')].map((item) => {
              const box = item.getBoundingClientRect()
              const art = item.querySelector('img')!.getBoundingClientRect()
              return { x: box.x, y: box.y, width: box.width, height: box.height, right: box.right, artWidth: art.width, artHeight: art.height }
            })
            return { list: { x: list.x, right: list.right, width: list.width }, items, overflow: document.documentElement.scrollWidth > innerWidth + 1 }
          })
          expect(geometry.overflow).toBe(false)
          for (const item of geometry.items) {
            expect(Math.abs(item.width - geometry.items[0].width)).toBeLessThan(1)
            expect(Math.abs(item.height - geometry.items[0].height)).toBeLessThan(1)
            expect(item.x).toBeGreaterThanOrEqual(geometry.list.x - 1)
            expect(item.right).toBeLessThanOrEqual(geometry.list.right + 1)
            expect(item.artWidth, `${theme} ${reducedMotion} ${width}px ${JSON.stringify(geometry)}`).toBeCloseTo(104, 0)
            expect(item.artHeight).toBeCloseTo(104, 0)
          }
          if (count > 1) {
            expect(geometry.items[0].y).toBeCloseTo(geometry.items[1].y, 0)
            expect(geometry.items[1].x).toBeGreaterThan(geometry.items[0].x)
          }
          if (count >= 3 && width <= 390) expect(geometry.items[2].y).toBeGreaterThan(geometry.items[0].y)
          if (reducedMotion === 'reduce') {
            await expect(ceremony.locator('.achievement-celebration__particle:visible')).toHaveCount(0)
            await expect(ceremony.locator('.is-primary .achievement-celebration__art')).toHaveCSS('animation-name', 'none')
          }
          if (count === 3) {
            await ceremony.screenshot({ path: path.join(directory, `ceremony-${count}-${width}-${theme}-${reducedMotion}.png`), animations: 'disabled' })
          }
        }
      }
    }
    // The summary is the only aggregate action, and includes every explanation/artwork.
    await ceremony.getByRole('button', { name: '查看成就', exact: true }).click()
    const summary = page.locator('.achievement-awards-dialog')
    await expect(summary.locator('.achievement-awards-dialog__list > li')).toHaveCount(count)
    await expect(summary.locator('.achievement-awards-dialog__list img')).toHaveCount(count)
    for (const award of awards.slice(0, count)) {
      await expect(summary).toContainText(award.name)
      await expect(summary).toContainText(award.desc)
    }
    for (const width of widths) {
      await page.setViewportSize({ width, height: 1000 })
      await expect(summary.getByRole('button', { name: '关闭成就汇总', exact: true })).toBeInViewport()
      expect(await summary.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true)
      if (count === 3) await page.screenshot({ path: path.join(directory, `summary-${width}.png`), animations: 'disabled' })
    }
    await page.keyboard.press('Escape')
    await expect(ceremony.getByRole('button', { name: '查看成就', exact: true })).toBeFocused()
    for (const award of awards.slice(0, count)) {
      const trigger = ceremony.getByRole('button', { name: `查看${award.name}`, exact: true })
      await trigger.click()
      const detail = page.getByRole('dialog')
      await expect(detail.getByRole('heading', { name: award.name, exact: true })).toBeVisible()
      await expect(detail).toContainText(award.desc)
      await page.keyboard.press('Escape')
      await expect(trigger).toBeFocused()
    }
  })
}

test('review completion uses a centered fixed Lucide icon across appearances and widths', async ({ page }) => {
  test.setTimeout(90000)
  await mockApp(page)
  await mkdir(directory, { recursive: true })
  await page.goto('/practice/review')
  await page.getByRole('button', { name: '开始复习', exact: true }).click()
  await page.locator('.opt').filter({ hasText: '咖啡师' }).click()
  await page.getByRole('button', { name: '提交答案', exact: true }).click()
  await page.getByRole('button', { name: '继续', exact: true }).click()
  await expect(page.getByText('复习完成！', { exact: true })).toBeVisible()
  const mark = page.locator('.result-hero__completion-mark')
  await expect(mark.locator('svg.lucide-check')).toHaveCount(1)
  await expect(mark).toHaveText('')
  await expect(mark.locator('svg')).toHaveAttribute('aria-hidden', 'true')
  for (const theme of ['light', 'dark']) {
    await page.evaluate((theme) => { document.documentElement.dataset.theme = theme }, theme)
    for (const reducedMotion of ['no-preference', 'reduce'] as const) {
      await page.emulateMedia({ reducedMotion })
      for (const width of widths) {
        await page.setViewportSize({ width, height: 1000 })
        const boxes = await mark.evaluate((node) => {
          const box = node.getBoundingClientRect()
          const svg = node.querySelector('svg')!.getBoundingClientRect()
          const hero = node.parentElement!.getBoundingClientRect()
          const title = node.parentElement!.querySelector('.result-hero__title')!.getBoundingClientRect()
          const body = node.parentElement!.querySelector('.muted')!.getBoundingClientRect()
          return { width: box.width, height: box.height, x: box.x + box.width / 2, y: box.y + box.height / 2, svgX: svg.x + svg.width / 2, svgY: svg.y + svg.height / 2, heroX: hero.x + hero.width / 2, titleX: title.x + title.width / 2, bodyX: body.x + body.width / 2, overflow: document.documentElement.scrollWidth > innerWidth + 1 }
        })
        expect(boxes.width).toBe(60)
        expect(boxes.height).toBe(60)
        for (const x of [boxes.svgX, boxes.heroX, boxes.titleX, boxes.bodyX]) expect(Math.abs(x - boxes.x)).toBeLessThan(1)
        expect(Math.abs(boxes.y - boxes.svgY)).toBeLessThan(1)
        expect(boxes.overflow).toBe(false)
        await page.evaluate(() => window.scrollTo(0, 0))
        await page.locator('.result-hero').screenshot({ path: path.join(directory, `review-${width}-${theme}-${reducedMotion}.png`), animations: 'disabled' })
      }
    }
  }
})

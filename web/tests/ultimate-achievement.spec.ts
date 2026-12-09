import { test, expect } from '@playwright/test'
import { readFile, mkdir } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import path from 'node:path'
import { mockApp } from './fixtures'
import type { Achievement } from '../src/types/api'

const imagePath = '/achievements/banana3-20261209/ultimate.webp'
const ultimate: Achievement = {
  id: 'ultimate_all', name: '满载星光', icon: '🏆', desc: '解锁其余全部成就',
  category: 'ultimate', category_zh: '终极成就', unlocked: false, unlocked_at: null,
  progress: 16, target: 17, suffix: '枚',
}
const earnedUltimate: Achievement = {
  ...ultimate, unlocked: true, progress: 17, unlocked_at: '2026-11-10T09:00:00+00:00',
}
const standardAwards: Achievement[] = [
  ['first_learn', '翻开第一页', 'learning', 1, '次'],
  ['learn_10', '渐入佳境', 'learning', 10, '次'],
  ['learn_30', '知识成林', 'learning', 30, '次'],
  ['streak_3', '小小火光', 'streak', 3, '天'],
  ['streak_7', '温暖一周', 'streak', 7, '天'],
  ['streak_14', '日日有光', 'streak', 14, '天'],
  ['streak_30', '一月长明', 'streak', 30, '天'],
  ['word_10', '拾起新词', 'word', 10, '词'],
  ['word_50', '词语渐丰', 'word', 50, '词'],
  ['word_100', '百词成诗', 'word', 100, '词'],
  ['phrase_10', '一句心意', 'phrase', 10, '条'],
  ['phrase_30', '聊得自然', 'phrase', 30, '条'],
  ['phrase_50', '言语生花', 'phrase', 50, '条'],
  ['quiz_20', '初有把握', 'quiz', 20, '题'],
  ['quiz_100', '心中有数', 'quiz', 100, '题'],
  ['quiz_500', '稳稳向前', 'quiz', 500, '题'],
  ['quiz_accuracy', '认真又准确', 'quiz', 80, '%'],
].map(([id, name, category, target, suffix]) => ({
  id: String(id), name: String(name), category: String(category), category_zh: '',
  icon: '', desc: '已获得的学习足迹', target: Number(target), progress: Number(target),
  suffix: String(suffix), unlocked: true, unlocked_at: '2026-11-02T09:00:00Z',
}))
const lastAward = standardAwards.find((award) => award.id === 'word_100')!
const screenshotDirectory = path.resolve(process.env.EASYSPEAK_SCREENSHOT_DIR ?? '/tmp/easyspeak-ultimate-screenshots')

test('published ultimate WebP exactly matches the approved Banana 3 manifest', async () => {
  const manifest = JSON.parse(await readFile(path.resolve('../design/achievement-redesign/banana3-20261209/manifest.json'), 'utf8'))
  const entry = manifest.assets.find((item: { name: string }) => item.name === 'ultimate')
  expect(entry).toBeTruthy()
  const published = await readFile(path.resolve('public', imagePath.slice(1)))
  const checksum = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
  expect(published.length).toBeGreaterThan(1000)
  expect(published.subarray(0, 4).toString('ascii')).toBe('RIFF')
  expect(published.subarray(8, 12).toString('ascii')).toBe('WEBP')
  expect(checksum(published)).toBe(entry.sha256)
})

test('locked ultimate shows permanent-award progress and accessible details across widths and themes', async ({ page }) => {
  await mockApp(page)
  const writes: string[] = []
  page.on('request', request => {
    if (request.url().includes('/api/v1/') && request.method() !== 'GET') writes.push(request.url())
  })
  await page.route('**/api/v1/user/achievements', route => route.fulfill({ json: {
    achievements: [
      ...standardAwards.map(award => award.id === lastAward.id ? { ...award, unlocked: false, progress: 99 } : award),
      ultimate,
    ],
  } }))
  await mkdir(screenshotDirectory, { recursive: true })
  for (const width of [360, 390, 768, 1024, 1440, 1920]) {
    await page.setViewportSize({ width, height: 1000 })
    await page.goto('/achievement-wall')
    const group = page.getByRole('region', { name: '终极成就', exact: true })
    const tile = group.locator('.wall-tile')
    await expect(tile).toHaveClass(/is-locked/)
    await expect(tile).toContainText('还差 1枚')
    await expect(tile.getByRole('progressbar')).toHaveAttribute('aria-valuetext', '16枚 / 17枚，尚未解锁')
    const image = tile.locator('img')
    await expect(image).toHaveAttribute('src', imagePath)
    await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true)
    for (const theme of ['light', 'dark']) {
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme }, theme)
      await expect(group.getByRole('heading', { name: '终极成就', exact: true })).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true)
      if (width === 390 || width === 1440) {
        await page.screenshot({ path: path.join(screenshotDirectory, `wall-${theme}-${width}.png`), fullPage: true, animations: 'disabled' })
      }
    }
    const trigger = tile.getByRole('button', { name: '查看满载星光', exact: true })
    await trigger.click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText('待点亮')
    await expect(dialog).toContainText('解锁其余全部成就')
    await expect(dialog).not.toContainText('成就解锁')
    await expect(dialog.locator('img')).toHaveAttribute('src', imagePath)
    await expect(dialog.locator('.confetti i')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(trigger).toBeFocused()
  }
  expect(writes).toEqual([])
})

test('a full progress bar cannot unlock the ultimate without the server flag', async ({ page }) => {
  await mockApp(page)
  await page.route('**/api/v1/user/achievements', route => route.fulfill({ json: {
    achievements: [...standardAwards, { ...ultimate, progress: 17 }],
  } }))
  await page.goto('/achievement-wall')
  const tile = page.getByRole('region', { name: '终极成就', exact: true }).locator('.wall-tile')
  await expect(tile).toHaveClass(/is-locked/)
  await tile.getByRole('button').click()
  await expect(page.getByRole('dialog')).toContainText('解锁状态待记录确认')
  await expect(page.locator('.confetti i')).toHaveCount(0)
})

test('last prerequisite and ultimate appear together only after both learning saves', async ({ page }) => {
  await mockApp(page)
  let collectionReads = 0
  page.on('request', request => { if (request.url().endsWith('/user/achievements')) collectionReads++ })
  await page.route('**/api/v1/learn/progress', route => route.fulfill({ json: {
    ok: true, achievement_feedback: {
      newly_unlocked: [lastAward, earnedUltimate], daily_completed: false, active_streak_days: 0,
    },
  } }))
  let releaseReport!: () => void
  const reportGate = new Promise<void>(resolve => { releaseReport = resolve })
  await page.route('**/api/v1/learn/report', async route => {
    await reportGate
    await route.fulfill({ json: { study_streak: 1, total_study_days: 1, daily_completed: true, message: '已保存' } })
  })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/learn/1/word')
  await page.getByRole('button', { name: '继续', exact: true }).click()
  for (let stage = 0; stage < 2; stage++) {
    await page.locator('.opt').filter({ hasText: '咖啡师' }).click()
    await page.locator('.focus-actions button').click()
    await page.locator('.focus-actions button').click()
  }
  await page.getByRole('button', { name: '揭示答案', exact: true }).click()
  await page.getByRole('button', { name: '记住了', exact: true }).click()
  await expect(page.getByRole('button', { name: '查看满载星光', exact: true })).toHaveCount(0)
  releaseReport()
  const ceremony = page.locator('.achievement-celebration--ceremony')
  await expect(ceremony).toContainText('本次新成就')
  await expect(ceremony).toContainText(lastAward.name)
  await expect(ceremony).toContainText(ultimate.name)
  await ceremony.getByRole('button', { name: '查看满载星光', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('成就解锁')
  await expect(dialog).toContainText('每一份坚持，都汇成了你的光。')
  await expect(dialog.locator('img')).toHaveAttribute('src', imagePath)
  await expect(dialog.locator('.confetti i')).toHaveCount(0)
  await page.getByRole('button', { name: '关闭解锁反馈', exact: true }).click()
  await ceremony.getByRole('button', { name: '查看成就', exact: true }).click()
  const summary = page.locator('.achievement-awards-dialog')
  await expect(summary.locator('.achievement-awards-dialog__list > li')).toHaveCount(2)
  await expect(summary.locator(`img[src="${imagePath}"]`)).toHaveCount(1)
  expect(collectionReads).toBe(0)
})

test('fully collected Profile shows the ultimate artwork and its earned date', async ({ page }) => {
  await mockApp(page)
  await page.route('**/api/v1/user/achievements', route => route.fulfill({ json: {
    achievements: [...standardAwards, earnedUltimate],
  } }))
  await page.goto('/profile')
  await expect(page.locator('.profile-wall__count')).toContainText('18 / 18')
  await expect(page.locator('.profile-wall__badges img').first()).toHaveAttribute('src', imagePath)
  await expect(page.locator('.profile-wall__hint')).toContainText('每一份坚持，都汇成了你的光。')
  await page.locator('.profile-wall__entry').click()
  const tile = page.getByRole('region', { name: '终极成就', exact: true }).locator('.wall-tile')
  await expect(tile).toHaveClass(/is-unlocked/)
  await expect(tile.getByRole('progressbar')).toHaveAttribute('aria-valuetext', '已解锁')
  await mkdir(screenshotDirectory, { recursive: true })
  await page.screenshot({ path: path.join(screenshotDirectory, 'wall-unlocked.png'), fullPage: true, animations: 'disabled' })
  await tile.getByRole('button', { name: '查看满载星光', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('已收藏')
  await expect(dialog).toContainText('2026年11月10日')
  await expect(dialog).toHaveCSS('opacity', '1')
  await expect.poll(() => dialog.locator('img').evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true)
  await page.screenshot({ path: path.join(screenshotDirectory, 'ultimate-earned-detail.png'), animations: 'disabled' })
  await expect(dialog).toContainText('每一份坚持，都汇成了你的光。')
  await expect(dialog.locator('img')).toHaveAttribute('src', imagePath)
  await expect(dialog.locator('.confetti i')).toHaveCount(0)
})

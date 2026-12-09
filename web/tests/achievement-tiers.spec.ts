import { test, expect } from '@playwright/test'
import { mkdir, readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import path from 'node:path'
import {
  ACHIEVEMENT_BADGE_IMAGES, achievementTier, liveStreakTier, tierFamilies,
} from '../src/lib/achievementTiers'
import { scenarioAchievements } from '../src/demo/achievementScenarios'
import { mockApp } from './fixtures'

const screenshots = path.resolve(process.env.EASYSPEAK_SCREENSHOT_DIR ?? '../design/achievement-redesign/screenshots')
test.beforeAll(() => mkdir(screenshots, { recursive: true }).then(() => undefined))

test('fresh collection follows real goals with family-specific stages, not competitive ranks', () => {
  const list = scenarioAchievements('day6', false)
  expect(tierFamilies(list).map((family) => [family.category, family.items.length])).toEqual([
    ['streak', 4], ['learning', 3], ['word', 3], ['phrase', 3], ['quiz', 3],
  ])
  const streaks = list.filter((entry) => entry.category === 'streak')
  expect(streaks.map((entry) => achievementTier(entry)?.stageName)).toEqual(['小小火光', '温暖一周', '日日有光', '一月长明'])
  expect(achievementTier({ ...streaks[0], id: 'quiz_accuracy', category: 'quiz', target: 80 })).toBeUndefined()
  expect(achievementTier({ ...streaks[0], target: Number.NaN })).toBeUndefined()
  expect(achievementTier({ ...streaks[0], target: undefined })).toBeUndefined()
  expect(achievementTier({ ...streaks[0], target: 999 })).toBeUndefined()
  expect(liveStreakTier(null)).toBeUndefined()
  expect(liveStreakTier(0)).toBeUndefined()
  expect(liveStreakTier(-2)).toBeUndefined()
  expect([3, 7, 14, 30].map((days) => liveStreakTier(days)?.level)).toEqual([1, 2, 3, 4])
})

test('selected Banana 3 bases and sixteen progressive illustrations use distinct transparent WebP assets', async () => {
  const families = tierFamilies(scenarioAchievements('day6', false))
  const tierSources = families.flatMap((family) => family.items.map((entry) => achievementTier(entry)!.image))
  expect(tierSources).toHaveLength(16)
  expect(new Set(tierSources).size).toBe(16)
  const baseSources = [...new Set(Object.values(ACHIEVEMENT_BADGE_IMAGES))]
  expect(baseSources).toHaveLength(8)
  expect(baseSources).toContain('/achievements/banana3-20261209/ultimate.webp')
  const hashes: string[] = []
  const uniqueSources = [...new Set([...baseSources, ...tierSources])]
  expect(uniqueSources).toHaveLength(19)
  for (const source of uniqueSources) {
    expect(source).toMatch(/^\/achievements\/banana3-20261209\/[a-z0-9-]+\.webp$/)
    const bytes = await readFile(path.resolve('public', source.slice(1)))
    expect(bytes.length).toBeGreaterThan(1000)
    expect(bytes.subarray(0, 4).toString('ascii')).toBe('RIFF')
    expect(bytes.subarray(8, 12).toString('ascii')).toBe('WEBP')
    hashes.push(createHash('sha256').update(bytes).digest('hex'))
  }
  expect(new Set(hashes).size).toBe(uniqueSources.length)
})

test('demo has one fresh collection, six visible families, and no real API requests', async ({ page }) => {
  const requests: string[] = []
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith('/api/')) requests.push(request.url())
  })
  await page.goto('/achievement-demo.html')
  await expect(page.locator('.achievement-module')).toHaveAttribute('data-visual-mode', 'collection')
  await expect(page.locator('.achievement-demo-families figure')).toHaveCount(6)
  await expect(page.locator('.achievement-streak__value strong')).toHaveText('6')
  await expect(page.getByRole('button', { name: '预览连续学习第 1 枚', exact: true }))
    .toHaveAccessibleDescription(/小小火光\s+3\s*天\s+已收藏/)
  await expect(page.locator('body')).not.toContainText(/青铜|黄金|钻石|王者|段位收藏|成长能量/)
  await expect(page.locator('body')).not.toContainText('I ·')
  await page.getByRole('combobox', { name: '成就系列', exact: true }).selectOption('word')
  await expect(page.locator('.achievement-streak__value strong')).toHaveText('6')
  expect(requests).toEqual([])
})

test('achievement wall lights unlocked badges with the new artwork for every known milestone', async ({ page }) => {
  await mockApp(page)
  await page.route('**/api/v1/user/achievements', (route) => route.fulfill({
    json: { achievements: scenarioAchievements('week', false) },
  }))
  await page.goto('/achievement-wall')
  const streak = page.locator('.wall-group', { hasText: '连续学习' })
  await expect(streak.locator('.wall-tile')).toHaveCount(4)
  const sources = await streak.locator('.wall-tile img').evaluateAll((images) => images.map((image) => image.getAttribute('src')))
  expect(sources).toEqual([3, 7, 14, 30].map((days) => `/achievements/banana3-20261209/streak-${days}.webp`))
  await expect(streak.locator('.wall-tile.is-unlocked')).toHaveCount(2)
  await expect(page.locator('body')).not.toContainText(/青铜|黄金|钻石|王者/)
})

test('every family stage opens the matching fresh artwork and story', async ({ page }) => {
  await page.goto('/achievement-demo.html')
  const series = page.getByRole('combobox', { name: '成就系列', exact: true })
  for (const family of tierFamilies(scenarioAchievements('day6', false))) {
    await series.selectOption(family.category)
    await expect(page.locator('.achievement-tier-path__steps li')).toHaveCount(family.items.length)
    for (const [index, achievement] of family.items.entries()) {
      const tier = achievementTier(achievement)!
      await page.getByRole('button', { name: `预览${family.name}第 ${index + 1} 枚`, exact: true }).click()
      const dialog = page.getByRole('dialog')
      await expect(dialog).toBeVisible()
      await expect(dialog.locator('.achievement-tier-badge')).toHaveAttribute('data-mode', 'collection')
      await expect(dialog.locator('.achievement-tier-badge')).toHaveAttribute('data-level', String(index + 1))
      await expect(dialog.locator('.achievement-tier-badge img')).toHaveAttribute('src', tier.image)
      await expect(dialog.getByRole('heading', { name: achievement.name, exact: true })).toBeVisible()
      await expect(dialog.locator('.achievement-stage-label')).toHaveText(tier.stageName)
      await page.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)
    }
  }
})

test('current illustration uses the real streak, while older illustrations remain collected after a gap', async ({ page }) => {
  await page.goto('/achievement-demo.html')
  await page.getByRole('button', { name: '满 14 天', exact: true }).click()
  await expect(page.locator('.achievement-streak .achievement-tier-badge')).toHaveAttribute('data-level', '3')
  await expect(page.locator('.achievement-streak .achievement-tier-badge img')).toHaveAttribute('src', '/achievements/banana3-20261209/streak-14.webp')
  await page.getByRole('button', { name: '满 30 天', exact: true }).click()
  await expect(page.locator('.achievement-streak .achievement-tier-badge')).toHaveAttribute('data-level', '4')
  await page.getByRole('button', { name: '久别归来', exact: true }).click()
  await expect(page.locator('.achievement-streak .achievement-tier-badge')).toHaveAttribute('data-level', '0')
  await expect(page.locator('.achievement-streak__value strong')).toHaveText('0')
  await expect(page.locator('.achievement-tier-path__steps [data-earned="true"]')).toHaveCount(2)
  await page.getByRole('button', { name: '完成一次练习', exact: true }).click()
  await expect(page.locator('.achievement-streak__value strong')).toHaveText('1')
  await expect(page.locator('.achievement-tier-path__steps [data-earned="true"]')).toHaveCount(2)
})

test('progression uses distinct pictures within stable, uncropped illustration slots', async ({ page }) => {
  await page.goto('/achievement-demo.html')
  const badges = page.locator('.achievement-tier-path__steps .achievement-tier-badge')
  await expect(badges).toHaveCount(4)
  const sources = await badges.locator('img').evaluateAll((images) => images.map((image) => image.getAttribute('src')))
  expect(new Set(sources).size).toBe(4)
  const widths: number[] = []
  for (const badge of await badges.all()) {
    const image = badge.locator('img')
    await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBeTruthy()
    expect(await image.evaluate((img) => getComputedStyle(img).objectFit)).toBe('contain')
    widths.push((await badge.boundingBox())!.width)
  }
  expect(new Set(widths.map(Math.round)).size).toBe(1)
})

for (const width of [360, 390, 768, 1024, 1440, 1920]) {
  test(`fresh collection and every image remain readable at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width < 768 ? 640 : 1000 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto('/achievement-demo.html')
    for (const image of await page.locator('img').all()) {
      await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBeTruthy()
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBeTruthy()
    await page.screenshot({ path: path.join(screenshots, `fresh-${width}.png`), fullPage: true, animations: 'disabled' })
    await page.getByRole('button', { name: '预览连续学习第 4 枚', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('button', { name: '关闭成就详情', exact: true })).toBeInViewport()
    await expect(dialog.locator('.confetti i')).toHaveCount(0)
    await page.screenshot({ path: path.join(screenshots, `fresh-unlock-${width}.png`), animations: 'disabled' })
    expect(errors).toEqual([])
  })
}

import { test, expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { ACHIEVEMENT_BADGE_IMAGES, achievementTier } from '../src/lib/achievementTiers'
import { mockApp } from './fixtures'
import type { Achievement } from '../src/types/api'

const selected = path.resolve('../design/achievement-redesign/banana3-20261209')
const checksum = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')

test('published artwork exactly matches the Banana 3 manifest and its 18-award mapping', async () => {
  const manifest = JSON.parse(await readFile(path.join(selected, 'manifest.json'), 'utf8'))
  expect(manifest.assets).toHaveLength(19)
  expect(manifest.achievements).toHaveLength(18)
  for (const asset of manifest.assets) {
    const published = await readFile(path.resolve('public/achievements/banana3-20261209', asset.file))
    expect(published.subarray(0, 4).toString('ascii')).toBe('RIFF')
    expect(published.subarray(8, 12).toString('ascii')).toBe('WEBP')
    expect(checksum(published)).toBe(asset.sha256)
  }
  for (const award of manifest.achievements) {
    if (award.id === 'quiz_accuracy' || award.id === 'ultimate_all') continue
    const tier = achievementTier({ id: award.id, category: award.category, target: award.target } as Achievement)
    expect(tier?.image).toBe(`/achievements/banana3-20261209/${award.file}`)
  }
  expect(ACHIEVEMENT_BADGE_IMAGES.quiz_accuracy).toBe('/achievements/banana3-20261209/quiz-accuracy.webp')
  expect(ACHIEVEMENT_BADGE_IMAGES.ultimate).toBe('/achievements/banana3-20261209/ultimate.webp')
})

test('accuracy award uses its target artwork without changing unlock conditions', async ({ page }) => {
  await mockApp(page)
  await page.route('**/api/v1/user/achievements', route => route.fulfill({ json: {
    achievements: [{
      id: 'quiz_accuracy', name: '认真又准确', category: 'quiz', category_zh: '答题高手',
      desc: '累计答题≥20题且正确率≥80%', icon: '', unlocked: false,
      progress: 80, target: 80, suffix: '%',
    }],
  } }))
  await page.goto('/achievement-wall')
  const tile = page.locator('.wall-tile')
  await expect(tile).toHaveClass(/is-locked/)
  const image = tile.locator('img')
  await expect(image).toHaveAttribute('src', '/achievements/banana3-20261209/quiz-accuracy.webp')
  await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true)
  await tile.getByRole('button').click()
  await expect(page.getByRole('dialog')).toContainText('至少 20 题')
  await expect(page.getByRole('dialog')).toContainText('至少 80%')
  await expect(page.locator('.confetti i')).toHaveCount(0)
})

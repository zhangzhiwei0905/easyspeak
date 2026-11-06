import { test, expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { achievementTier } from '../src/lib/achievementTiers'
import { mockApp } from './fixtures'
import type { Achievement } from '../src/types/api'

const selected = path.resolve('../design/achievement-redesign/vector-20261106/concept-selected')
const checksum = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')

test('published artwork exactly matches the selected concept and its 17-award mapping', async () => {
  const manifest = JSON.parse(await readFile(path.join(selected, 'manifest.json'), 'utf8'))
  expect(manifest.assets).toHaveLength(21)
  expect(manifest.achievements).toHaveLength(17)
  for (const asset of manifest.assets) {
    const published = await readFile(path.resolve('public/achievements/concept-20261106', `${asset.name}.svg`))
    expect(checksum(published)).toBe(checksum(await readFile(path.join(selected, asset.svg))))
  }
  for (const award of manifest.achievements) {
    if (award.id === 'quiz_accuracy') continue
    const category = award.id === 'first_learn' || award.id.startsWith('learn_')
      ? 'learning' : award.id.split('_')[0]
    const target = award.id === 'first_learn' ? 1 : Number(award.id.split('_')[1])
    const tier = achievementTier({ id: award.id, category, target } as Achievement)
    expect(tier?.image).toBe(`/achievements/concept-20261106/${path.basename(award.svg)}`)
  }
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
  await expect(image).toHaveAttribute('src', '/achievements/concept-20261106/quiz-accuracy.svg')
  await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true)
  await tile.getByRole('button').click()
  await expect(page.getByRole('dialog')).toContainText('至少 20 题')
  await expect(page.getByRole('dialog')).toContainText('至少 80%')
  await expect(page.locator('.confetti i')).toHaveCount(0)
})

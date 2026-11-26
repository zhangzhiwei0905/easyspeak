import { test, expect } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { mockApp } from './fixtures'

const shots = path.resolve(process.env.EASYSPEAK_CHECKIN_SHOTS ?? '/tmp/easyspeak-checkin-shots')
test.beforeAll(() => mkdir(shots, { recursive: true }).then(() => undefined))

for (const width of [360, 390]) {
  for (const theme of ['light', 'dark']) {
    test(`check-in ladder ${theme} at ${width}px`, async ({ page }) => {
      await mockApp(page)
      await page.addInitScript((value) => localStorage.setItem('easyspeak_theme', value), theme)
      await page.setViewportSize({ width, height: 844 })
      await page.goto('/profile')
      const panel = page.getByRole('region', { name: '学习签到' })
      await expect(panel).toBeVisible()
      await panel.scrollIntoViewIfNeeded()
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBeTruthy()
      await page.screenshot({ path: path.join(shots, `checkin-${theme}-${width}.png`), fullPage: true, animations: 'disabled' })
    })
  }
}

test('home weekly check-in distinguishes completed, today and missed days', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-11-26T05:00:00Z') })
  await page.clock.pauseAt(new Date('2026-11-26T05:00:00Z'))
  await mockApp(page, { todayDone: true })
  await page.route('**/api/v1/checkin/me', (route) => route.fulfill({
    json: {
      today: '2026-11-26', checked_in: true, streak_day: 2, reward_seconds: 360,
      days: [300, 360, 420, 480, 540, 600, 900].map((reward, index) => ({
        day: index + 1, reward_seconds: reward, checked: index < 2, today: false,
      })),
      next_reward_seconds: 420, reward_days: 7,
      checked_in_days: [
        { date: '2026-11-25', streak_day: 1, reward_seconds: 300 },
        { date: '2026-11-26', streak_day: 2, reward_seconds: 360 },
      ],
    },
  }))
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  const week = page.getByRole('region', { name: '本周学习打卡' })
  await expect(week.getByRole('progressbar', { name: '本周打卡进度' })).toHaveAttribute('aria-valuenow', '2')
  await expect(week.locator('.home-weekly__segment.is-done')).toHaveCount(2)
  await expect(week.locator('.home-weekly__segment.is-missed')).toHaveCount(2)
  await expect(week.locator('.home-weekly__segment.is-upcoming')).toHaveCount(3)
  await expect(week.locator('.home-weekly__day.is-done')).toHaveCount(2)
  await expect(week.locator('.home-weekly__day.is-missed')).toHaveCount(2)
  await expect(week.locator('.home-weekly__day.is-upcoming')).toHaveCount(3)
  await expect(week.locator('.home-weekly__day[aria-current="date"]')).toHaveCount(1)
  await page.screenshot({ path: path.join(shots, 'home-weekly-complete-light-390.png'), fullPage: true, animations: 'disabled' })
})

test('completed day renders its confirmed receipt at 390px dark', async ({ page }) => {
  await mockApp(page, { todayDone: true })
  await page.addInitScript(() => localStorage.setItem('easyspeak_theme', 'dark'))
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  await expect(page.getByText('签到奖励 +6 分钟已到账')).toBeVisible()
  await expect(page.locator('.daily-reward')).toBeVisible()
  await page.screenshot({ path: path.join(shots, 'home-complete-dark-390.png'), fullPage: true, animations: 'disabled' })
})

for (const width of [360, 390]) {
  for (const theme of ['light', 'dark']) {
    test(`home weekly check-in ${theme} at ${width}px`, async ({ page }) => {
      await page.clock.install({ time: new Date('2026-11-26T05:00:00Z') })
      await page.clock.pauseAt(new Date('2026-11-26T05:00:00Z'))
      await mockApp(page)
      await page.route('**/api/v1/checkin/me', (route) => route.fulfill({
        json: {
          today: '2026-11-26', checked_in: false, streak_day: 1, reward_seconds: 300,
          days: [300, 360, 420, 480, 540, 600, 900].map((reward, index) => ({
            day: index + 1, reward_seconds: reward, checked: false, today: index === 0,
          })),
          next_reward_seconds: 360, reward_days: 7,
          checked_in_days: [
            { date: '2026-11-23', streak_day: 5, reward_seconds: 540 },
            { date: '2026-11-24', streak_day: 6, reward_seconds: 600 },
          ],
        },
      }))
      await page.addInitScript((value) => localStorage.setItem('easyspeak_theme', value), theme)
      await page.setViewportSize({ width, height: 844 })
      await page.goto('/')
      const week = page.getByRole('region', { name: '本周学习打卡' })
      await expect(week).toBeVisible()
      await expect(week.locator('.home-weekly__day')).toHaveCount(7)
      await expect(week.locator('.home-weekly__segment')).toHaveCount(7)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBeTruthy()
      await page.screenshot({ path: path.join(shots, `home-weekly-${theme}-${width}.png`), fullPage: true, animations: 'disabled' })
    })
  }
}

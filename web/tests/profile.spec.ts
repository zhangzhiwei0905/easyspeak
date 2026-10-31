import { test, expect } from '@playwright/test'
import { mockApp } from './fixtures'
import path from 'node:path'

const screenshots = path.resolve('../design/ux-references/easyspeak-2026-10-30/screenshots')

test('profile shows real metrics and the active streak does not fall back from zero', async ({ page }) => {
  await mockApp(page)
  await page.route('**/api/v1/review/progress/summary', (route) => route.fulfill({ json: {
    study_streak: 20, active_streak_days: 0, total_study_days: 24, mastered_phrases: 48,
    mastered_words: 96, total_quiz: 128, avg_accuracy: 82, total_phrases: 80, total_words: 160,
    last_active_date: null, today_activity: { learn_sessions: 0, review_items: 0, quiz_answers: 0 }, streak_sources: [],
  } }))
  await page.goto('/profile')
  await expect(page.getByRole('heading', { name: '我的', exact: true })).toBeVisible()
  await expect(page.getByTestId('profile-streak')).toContainText('0')
  await expect(page.getByTestId('profile-streak')).not.toContainText('20')
  await expect(page.getByText('今天还没有学习记录')).toBeVisible()
  await expect(page.getByText('正确率 82%')).toBeVisible()
  await page.getByRole('button', { name: '口语表达收藏' }).click()
  await expect(page).toHaveURL(/vocab\?type=phrase/)
})

test('profile calendar changes months and selected days disclose the existing records', async ({ page }) => {
  const calls = await mockApp(page)
  await page.goto('/profile')
  await expect(page.getByRole('heading', { name: '学习日历' })).toBeVisible()
  const date = await page.evaluate(() => {
    const current = new Date()
    return { year: current.getFullYear(), month: current.getMonth() + 1 }
  })
  await expect(page.getByRole('button', { name: '查看下个月记录' })).toBeDisabled()
  await page.getByRole('button', { name: '查看上个月记录' }).click()
  await expect(page.getByRole('button', { name: '查看下个月记录' })).toBeEnabled()
  const expected = new Date(date.year, date.month - 2, 1)
  await expect(page.getByRole('group', { name: `${expected.getFullYear()}年${expected.getMonth() + 1}月学习记录` })).toBeVisible()
  await page.getByRole('button', { name: '查看下个月记录' }).click()
  await expect(page.getByRole('button', { name: '查看下个月记录' })).toBeDisabled()
  await expect.poll(() => calls.filter((call) => call.path === '/review/overview').length).toBeGreaterThanOrEqual(3)
  const activeDay = page.locator('.profile-calendar__day.has-activity').first()
  if (await activeDay.count()) {
    await activeDay.click()
    await expect(page.locator('.profile-day-detail')).toContainText('复习 6 项')
    await expect(page.locator('.profile-day-detail')).toContainText('咖啡馆与寒暄')
  }
})

test('profile supports expanding all achievements and settings navigation', async ({ page }) => {
  await mockApp(page)
  await page.route('**/api/v1/user/achievements', (route) => route.fulfill({ json: { achievements: Array.from({ length: 8 }, (_, i) => ({
    id: `achievement-${i}`, name: `学习足迹 ${i + 1}`, desc: `累计完成 ${i + 1} 次学习`, icon: '',
    category: 'learning', category_zh: '学习成长', unlocked: i < 2, unlocked_at: null,
  })) } }))
  await page.goto('/profile')
  await expect(page.locator('.profile-achievement')).toHaveCount(3)
  await page.getByRole('button', { name: '全部成就' }).click()
  await expect(page.locator('.profile-achievement')).toHaveCount(8)
  await expect(page.locator('.profile-achievement.is-unlocked')).toHaveCount(2)
  await page.getByRole('button', { name: '收起', exact: true }).click()
  await expect(page.locator('.profile-achievement')).toHaveCount(3)
  await page.getByRole('button', { name: '通用设置' }).click()
  await expect(page).toHaveURL(/settings/)
})

test('profile errors remain local and refreshing updates all data sources', async ({ page }) => {
  await mockApp(page)
  let failing = true
  let attempts = 0
  await page.route('**/api/v1/review/progress/summary', (route) => {
    attempts++
    if (failing) return route.fulfill({ status: 503, json: { detail: '统计暂时不可用' } })
    return route.fulfill({ json: {
      study_streak: 0, active_streak_days: 0, total_study_days: 0, mastered_phrases: 0,
      mastered_words: 0, total_quiz: 0, avg_accuracy: 0, total_phrases: 80, total_words: 160,
      last_active_date: null, today_activity: { learn_sessions: 0, review_items: 0, quiz_answers: 0 }, streak_sources: [],
    } })
  })
  await page.goto('/profile')
  await expect(page.getByText('统计暂时不可用')).toBeVisible()
  await expect(page.getByRole('button', { name: '单词收藏' })).toBeVisible()
  failing = false
  await page.getByRole('button', { name: '重新加载' }).click()
  await expect(page.getByText('尚未测验')).toBeVisible()
  const before = attempts
  await expect(page.getByRole('button', { name: '刷新学习数据' })).toBeEnabled()
  await page.getByRole('button', { name: '刷新学习数据' }).click()
  await expect.poll(() => attempts).toBeGreaterThan(before)
  await expect(page.getByRole('button', { name: '刷新学习数据' })).toBeEnabled()
})

for (const width of [360, 390, 768, 1024, 1440, 1920]) {
  test(`profile is complete and responsive at ${width}px`, async ({ page }) => {
    await mockApp(page)
    await page.setViewportSize({ width, height: width < 768 ? 844 : 1000 })
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto('/profile')
    await expect(page.getByRole('button', { name: '刷新学习数据' })).toBeEnabled()
    await expect(page.getByRole('heading', { name: '成就足迹' })).toBeVisible()
    await expect(page.getByRole('heading', { name: '学习日历' })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBeTruthy()
    await page.screenshot({ path: path.join(screenshots, `profile-complete-${width}.png`), animations: 'disabled' })
    expect(errors).toEqual([])
  })
}

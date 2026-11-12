import { test, expect, type Page } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { mockApp, choice, review } from './fixtures'
import type { MemoryCounts, MemoryItem } from '../src/types/api'

const counts: MemoryCounts = { total: 1203, unlearned: 17, consolidating: 3, mastered: 1200,
  mastered_words: 1199, mastered_phrases: 1, due: 63, overdue: 1, pending_error: 1,
  legacy_pending: 1, correction_today: 1, checked_today: 2, passed_today: 1 }
const item: MemoryItem = { item_type: 'word', item_id: 1, text: 'barista', meaning: '咖啡师', phase: 'mastered',
  step: 4, interval_days: 30, due_on: '2026-11-10', version: 8, policy_version: 'ladder-v1', due: true,
  overdue: true, pending_error: true, legacy_pending: true, correction_today: true, checked_today: false, passed_today: false,
  quiz_type_history: ['word_meaning_choice', 'word_phonetic_choice'] }
const schedule = [1, 3, 7, 15, 30].map((interval_days, index) => ({ interval_days, count: index + 1 }))
const screenshotDirectory = path.resolve(process.env.EASYSPEAK_SCREENSHOT_DIR ?? '/tmp/easyspeak-memory-experience-screenshots')

async function projectionApp(page: Page, options: {
  empty?: boolean
  frozen?: boolean
  disabled?: boolean
  oldResponse?: boolean
} = {}) {
  await mockApp(page)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  let memory: MemoryCounts = options.empty
    ? Object.fromEntries(Object.keys(counts).map((key) => [key, 0])) as MemoryCounts
    : { ...counts }
  const policy_mode = options.disabled ? 'disabled' : options.frozen ? 'frozen' : 'active'
  await page.route('**/api/v1/review/overview?*', (route) => route.fulfill({ json: {
    memory: options.disabled ? null : memory,
    review_schedule: options.disabled || options.oldResponse ? undefined : schedule,
    policy_mode, projection_version: 1, due_count: memory.due, today_review_count: memory.checked_today,
    calendar_dates: Array.from({ length: 30 }, (_, index) => ({ date: `2026-11-${String(index + 1).padStart(2, '0')}`,
      has_content: false, learned: false, reviewed: 0, reviewed_count: 0, avg_mastery: 0, review_phrase_count: 0,
      review_word_count: 0, forgot_count: 0, fuzzy_count: 0, remembered_count: 0, solid_count: 0,
      first_pass_rate: null, theme_zh: null, phrase_count: 0, word_count: 0 })),
    memory_summary: options.disabled
      ? { forgetting_count: 1, consolidating_count: 2, mastered_count: 3, new_count: 99 }
      : { forgetting_count: 999, consolidating_count: 999, mastered_count: 999, new_count: 999 },
  } }))
  await page.route('**/api/v1/review/progress/summary', (route) => route.fulfill({ json: {
    memory, study_streak: 99, active_streak_days: 0, total_study_days: 0, mastered_words: options.empty ? 0 : 1199,
    mastered_phrases: options.empty ? 0 : 1, total_quiz: 0, avg_accuracy: 0, today_activity: { learn_sessions: 0, review_items: 0, quiz_answers: 0 },
  } }))
  await page.route('**/api/v1/quiz/stats', (route) => route.fulfill({ json: {
    memory, total_answered: 0, total_correct: 0, accuracy: 0, streak_days: 0, weekly_answered: 0,
    weekly_goal: 50, weekly_percent: 0, wrong_count: options.empty ? 0 : 2, by_type: [],
  } }))
  return { updateCounts: (patch: Partial<MemoryCounts>) => { memory = { ...memory, ...patch } } }
}

test('Profile keeps shared counts while Review shows only two states and aggregate rhythm without queue requests', async ({ page }) => {
  const queueRequests: string[] = []
  page.on('request', (request) => {
    if (request.url().includes('/api/v1/review/queue')) queueRequests.push(request.url())
  })
  await projectionApp(page)
  await page.goto('/profile')
  await expect(page.getByTestId('profile-streak')).toHaveText('0天')
  await expect(page.getByTestId('profile-total-study-days')).toHaveText('0天')
  await expect(page.locator('.profile-hero')).toContainText('1,200')
  await expect(page.locator('.profile-hero')).toContainText('巩固中 3 · 到期 63')

  await page.goto('/review')
  await expect(page.locator('.practice-start')).toContainText('63')
  await expect(page.locator('.mem-row')).toHaveCount(2)
  await expect(page.locator('.mem-row__label')).toHaveText(['巩固中', '已掌握'])
  await expect(page.locator('.mem-row__count')).toHaveText(['3', '1,200'])
  await expect(page.locator('.review-schedule dl > div')).toHaveCount(5)
  await expect(page.locator('.review-schedule dt')).toHaveText(['1 天后', '3 天后', '7 天后', '15 天后', '30 天后'])
  await expect(page.locator('.review-schedule dd')).toHaveText(['1项', '2项', '3项', '4项', '5项'])
  for (const text of ['即将遗忘', '未学习', '新内容', '记忆计划', 'barista', '下一页']) {
    await expect(page.getByText(text, { exact: false })).toHaveCount(0)
  }
  expect(queueRequests).toEqual([])

  await page.goto('/quiz')
  await expect(page.getByRole('button', { name: '去复习', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /测验错题/ })).toBeVisible()
  await expect(page.getByText('查看记忆计划', { exact: true })).toHaveCount(0)
})

test('legacy mastered aggregate never claims historical fifteen-day verification', async ({ page }) => {
  const control = await projectionApp(page)
  control.updateCounts({ total: 1, unlearned: 0, consolidating: 0, mastered: 1,
    mastered_words: 1, mastered_phrases: 0, due: 1, overdue: 1, pending_error: 0, legacy_pending: 1,
    correction_today: 0, checked_today: 0, passed_today: 0 })
  await page.goto('/review')
  await expect(page.locator('.mem-row__label')).toHaveText(['巩固中', '已掌握'])
  await expect(page.locator('.mem-row__count')).toHaveText(['0', '1'])
  await expect(page.getByText('通过 15 天检验', { exact: false })).toHaveCount(0)
})

test('frozen, disabled and old responses remain truthful and never enable a new activity', async ({ page }) => {
  await projectionApp(page, { frozen: true })
  await page.goto('/review')
  await expect(page.getByRole('button', { name: '开始复习', exact: false })).toBeDisabled()
  await expect(page.locator('.mem-row__count')).toHaveText(['3', '1,200'])
  await expect(page.getByText('复习功能维护中，暂不接受新练习。')).toBeVisible()

  await projectionApp(page, { disabled: true })
  await page.reload()
  await expect(page.locator('.mem-row__label')).toHaveText(['巩固中', '已掌握'])
  await expect(page.locator('.mem-row__count')).toHaveText(['3', '3'])
  await expect(page.locator('.review-schedule')).toHaveCount(0)

  await projectionApp(page, { oldResponse: true })
  await page.reload()
  await expect(page.locator('.mem-row')).toHaveCount(2)
  await expect(page.locator('.review-schedule')).toHaveCount(0)
})

test('default review uses the due queue and opening badges expose only the memory phase', async ({ page }) => {
  const control = await projectionApp(page)
  await page.addInitScript(() => {
    HTMLMediaElement.prototype.play = function () { setTimeout(() => this.dispatchEvent(new Event('ended')), 10); return Promise.resolve() }
    HTMLMediaElement.prototype.pause = function () { this.dispatchEvent(new Event('pause')) }
  })
  let requested = ''
  await page.route('**/api/v1/review/due?*', (route) => {
    requested = route.request().url()
    const activity_id = new URL(requested).searchParams.get('activity_id')!
    return route.fulfill({ json: { items: [{ ...review, memory: { ...item, phase: 'consolidating', step: 0 }, review_quizzes: [
      { ...choice, check_id: 'word:1:0', memory_activity: { version: 2, source: 'review', activity_id } },
    ] }], total: 1 } })
  })
  await page.route('**/api/v1/review/complete', (route) => {
    control.updateCounts({ mastered: 1199, consolidating: 4, due: 62, checked_today: 3, passed_today: 1 })
    return route.fulfill({ json: {
      capability_refresh: true, memory_results: [{ accepted: { state: { ...item, phase: 'mastered', version: 2 } },
        current: { ...item, phase: 'consolidating', step: 0, version: 9 } }],
    } })
  })
  await page.goto('/review')
  await page.getByRole('button', { name: '开始复习', exact: true }).click()
  await expect(page.getByRole('button', { name: '提交答案', exact: true })).toBeVisible()
  expect(new URL(requested).searchParams.get('queue_filter')).toBe('due')
  expect(new URL(requested).searchParams.get('item_keys')).toBeNull()
  await expect(page.locator('.memory-badges')).toHaveText('巩固中')
  for (const text of ['第 0 阶', '待检验', '待巩固错项', '旧记录待验证', '今日可纠错']) {
    await expect(page.getByText(text, { exact: false })).toHaveCount(0)
  }
  await page.locator('.opt').first().click()
  await page.getByRole('button', { name: '提交答案', exact: true }).click()
  await page.getByRole('button', { name: '继续', exact: true }).click()
  await expect(page.getByText('复习完成！')).toBeVisible()
  await expect(page.getByText('本轮全对', { exact: true })).toBeVisible()
  await expect(page.getByText('完全掌握', { exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: '返回', exact: true }).click()
  await expect(page.getByText('记忆版本已更新', { exact: false })).toBeVisible()
  await expect(page.locator('.practice-start')).toContainText('62')
  await expect(page.locator('.mem-row__count')).toHaveText(['4', '1,199'])
})

for (const width of [360, 390, 768, 1024, 1440, 1920]) {
  for (const colorScheme of ['light', 'dark'] as const) {
    test(`memory projection responsive ${width} ${colorScheme} reduced motion`, async ({ page }) => {
      await mkdir(screenshotDirectory, { recursive: true })
      await page.setViewportSize({ width, height: 900 })
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      await projectionApp(page)
      await page.addInitScript((theme) => localStorage.setItem('easyspeak_theme', theme), colorScheme)
      await page.goto('/review')
      await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme)
      await expect(page.locator('.review-schedule')).toBeVisible()
      await expect(page.locator('.mem-row')).toHaveCount(2)
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      await page.screenshot({ path: path.join(screenshotDirectory, `review-${width}-${colorScheme}.png`), fullPage: true })
      await page.goto('/profile')
      await expect(page.locator('.profile-hero')).toContainText('1,200')
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      const columns = await page.locator('.profile-hero__stats').evaluate((node) => getComputedStyle(node).gridTemplateColumns.split(' ').length)
      expect(columns).toBe(width >= 768 ? 4 : 2)
      await page.screenshot({ path: path.join(screenshotDirectory, `profile-${width}-${colorScheme}.png`), fullPage: true })
    })
  }
}

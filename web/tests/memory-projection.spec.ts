import { test, expect, type Page } from '@playwright/test'
import { mockApp, choice, review } from './fixtures'
import type { MemoryCounts, MemoryItem } from '../src/types/api'

const counts: MemoryCounts = { total: 1203, unlearned: 17, consolidating: 3, mastered: 1200,
  mastered_words: 1199, mastered_phrases: 1, due: 63, overdue: 1, pending_error: 1,
  legacy_pending: 1, correction_today: 1, checked_today: 2, passed_today: 1 }
const item: MemoryItem = { item_type: 'word', item_id: 1, text: 'barista', meaning: '咖啡师，负责制作手冲咖啡、研磨咖啡豆并向客人解释不同产区与烘焙程度的风味差异；长中文释义不应挤出移动端视口。', phase: 'mastered',
  step: 4, interval_days: 30, due_on: '2026-11-10', version: 8, policy_version: 'ladder-v1', due: true,
  overdue: true, pending_error: false, legacy_pending: false, correction_today: false, checked_today: false, passed_today: false,
  quiz_type_history: ['word_meaning_choice', 'word_phonetic_choice'] }

async function projectionApp(page: Page, options: { empty?: boolean; frozen?: boolean; failQueue?: boolean } = {}) {
  await mockApp(page)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  let memory: MemoryCounts = options.empty ? Object.fromEntries(Object.keys(counts).map((key) => [key, 0])) as MemoryCounts : { ...counts }
  const policy_mode = options.frozen ? 'frozen' : 'active'
  let failQueue = !!options.failQueue
  await page.route('**/api/v1/review/overview?*', (route) => route.fulfill({ json: {
    memory, policy_mode, projection_version: 1, due_count: memory.due, today_review_count: memory.checked_today,
    calendar_dates: Array.from({ length: 30 }, (_, index) => ({ date: `2026-11-${String(index + 1).padStart(2, '0')}`,
      has_content: false, learned: false, reviewed: 0, reviewed_count: 0, avg_mastery: 0, review_phrase_count: 0,
      review_word_count: 0, forgot_count: 0, fuzzy_count: 0, remembered_count: 0, solid_count: 0,
      first_pass_rate: null, theme_zh: null, phrase_count: 0, word_count: 0 })),
    memory_summary: { forgetting_count: 999, consolidating_count: 999, mastered_count: 999, new_count: 999 },
  } }))
  await page.route('**/api/v1/review/progress/summary', (route) => route.fulfill({ json: {
    memory, study_streak: 99, active_streak_days: 0, total_study_days: 0, mastered_words: options.empty ? 0 : 1199,
    mastered_phrases: options.empty ? 0 : 1, total_quiz: 0, avg_accuracy: 0, today_activity: { learn_sessions: 0, review_items: 0, quiz_answers: 0 },
  } }))
  await page.route('**/api/v1/quiz/stats', (route) => route.fulfill({ json: {
    memory, total_answered: 0, total_correct: 0, accuracy: 0, streak_days: 0, weekly_answered: 0,
    weekly_goal: 50, weekly_percent: 0, wrong_count: options.empty ? 0 : 2, by_type: [],
  } }))
  await page.route('**/api/v1/review/queue?*', (route) => {
    if (failQueue) return route.fulfill({ status: 503, json: { detail: '本地离线测试' } })
    const url = new URL(route.request().url())
    const filter = url.searchParams.get('queue_filter')
    const offset = Number(url.searchParams.get('offset'))
    const total = options.empty ? 0 : filter === 'due' ? memory.due : filter === 'all' ? memory.total : 1
    const rows = total ? [{ ...item, item_id: offset + 1, text: offset ? 'second-page' : item.text,
      ...(filter === 'correction_today' ? { phase: 'consolidating', step: 0, due: false, overdue: false, pending_error: true, correction_today: true, interval_days: 1, due_on: '2026-11-12' } : {}),
      ...(filter === 'legacy_pending' ? { legacy_pending: true } : {}) }] : []
    return route.fulfill({ json: { projection_version: 1, policy_mode, counts: memory, items: rows, total, offset, limit: 50 } })
  })
  return { recoverQueue: () => { failQueue = false }, updateCounts: (patch: Partial<MemoryCounts>) => { memory = { ...memory, ...patch } } }
}

test('shared projection Profile/Review/Quiz use active counts, preserve explicit zero days, and distinguish pending labels', async ({ page }) => {
  await projectionApp(page)
  await page.goto('/profile')
  await expect(page.getByTestId('profile-streak')).toHaveText('0天')
  await expect(page.getByTestId('profile-total-study-days')).toHaveText('0天')
  await expect(page.locator('.profile-hero')).toContainText('1,200')
  await expect(page.locator('.profile-hero')).toContainText('巩固中 3 · 到期 63')
  await page.goto('/review')
  await expect(page.locator('.practice-start')).toContainText('63')
  await expect(page.getByText('即将遗忘', { exact: true })).toHaveCount(0)
  await expect(page.getByText('可见课程 · 计划之外')).toBeVisible()
  await expect(page.getByText('今日已检验 2 项，其中通过 1 项。', { exact: false })).toBeVisible()
  await expect(page.getByText('已逾期 · 待检验')).toBeVisible()
  await expect(page.getByText('单词英选中、单词音标', { exact: false })).toBeVisible()
  await page.getByRole('button', { name: '下一页', exact: true }).click()
  await expect(page.getByText('second-page', { exact: true })).toBeVisible()
  await expect(page.getByText('共 63 项', { exact: false })).toBeVisible()
  await page.getByRole('button', { name: '今日可纠错 1', exact: true }).click()
  await expect(page.getByText('待巩固错项', { exact: true })).toBeVisible()
  await expect(page.getByText('已逾期 · 待检验')).toHaveCount(0)
  await page.getByRole('button', { name: '旧记录待验证 1', exact: true }).click()
  await expect(page.locator('.memory-badges')).toContainText('已掌握')
  await expect(page.locator('.memory-badges')).toContainText('旧记录待验证')
  await page.goto('/quiz')
  await expect(page.getByText('共 2 项 · 待巩固 1 · 旧记录待验证 1')).toBeVisible()
})

test('Review legacy-inclusive mastered aggregate never claims historical fifteen-day verification', async ({ page }) => {
  const control = await projectionApp(page)
  // This aggregate's only mastered item was preserved as legacy_mastered, not verified by a new fifteen-day check.
  const legacyCounts: MemoryCounts = { ...counts, total: 1, unlearned: 0, consolidating: 0, mastered: 1,
    mastered_words: 1, mastered_phrases: 0, due: 1, overdue: 1, pending_error: 0, legacy_pending: 1,
    correction_today: 0, checked_today: 0, passed_today: 0 }
  control.updateCounts(legacyCounts)
  await page.route('**/api/v1/review/queue?*', (route) => route.fulfill({ json: {
    projection_version: 1, policy_mode: 'active', counts: legacyCounts, total: 1, offset: 0, limit: 50,
    items: [{ ...item, origin: 'legacy_mastered', legacy_pending: true }],
  } }))
  await page.goto('/review')
  const mastered = page.locator('.mem-row').filter({ has: page.getByText('已掌握', { exact: true }) })
  await expect(mastered.locator('.mem-row__count')).toHaveText('1')
  await expect(mastered.locator('.mem-row__hint')).toHaveText('记忆计划第 4 阶')
  await expect(page.locator('.memory-badges')).toContainText('已掌握')
  await expect(page.locator('.memory-badges')).toContainText('旧记录待验证')
  await expect(page.getByText('通过 15 天检验', { exact: false })).toHaveCount(0)
})

test('queue failure/retry/true zero and frozen policy do not invent empty or enabled activity', async ({ page }) => {
  const control = await projectionApp(page, { failQueue: true })
  await page.goto('/review')
  await expect(page.getByText('本地离线测试')).toBeVisible()
  control.recoverQueue()
  await page.getByRole('button', { name: '重新加载', exact: true }).click()
  await expect(page.getByText('barista', { exact: true })).toBeVisible()
  await projectionApp(page, { empty: true })
  await page.reload()
  await expect(page.getByText('此筛选暂无内容')).toBeVisible()
  await expect(page.getByRole('button', { name: '检验当前队列' })).toBeDisabled()
  await expect(page.getByText('今天没有到期检验')).toBeVisible()
  await projectionApp(page, { frozen: true })
  await page.reload()
  await expect(page.getByRole('button', { name: '开始复习', exact: false })).toBeDisabled()
  await expect(page.getByRole('button', { name: '检验当前队列' })).toBeDisabled()
})

test('queue loading is not zero and a disabled capability never enables a new activity', async ({ page }) => {
  await projectionApp(page)
  let release = () => {}
  const gate = new Promise<void>((resolve) => { release = resolve })
  let disabled = false
  await page.route('**/api/v1/review/queue?*', async (route) => {
    await gate
    if (disabled) return route.fulfill({ json: { projection_version: 1, policy_mode: 'disabled', counts,
      items: [], total: 0, offset: 0, limit: 50 } })
    return route.fallback()
  })
  await page.goto('/review')
  const queue = page.getByRole('region', { name: '记忆计划', exact: true })
  await expect(queue.getByRole('status', { name: '加载中' })).toBeVisible()
  await expect(queue.getByText('此筛选暂无内容')).toHaveCount(0)
  release()
  await expect(queue.getByText('barista', { exact: true })).toBeVisible()
  disabled = true
  await page.reload()
  await expect(queue.getByText('记忆计划已暂停', { exact: false })).toBeVisible()
  await expect(queue.getByRole('button', { name: '检验当前队列' })).toHaveCount(0)
})

test('selected correction issues server selection; old accepted receipt never paints over refetched current state', async ({ page }) => {
  const control = await projectionApp(page)
  await page.addInitScript(() => {
    HTMLMediaElement.prototype.play = function () { setTimeout(() => this.dispatchEvent(new Event('ended')), 10); return Promise.resolve() }
    HTMLMediaElement.prototype.pause = function () { this.dispatchEvent(new Event('pause')) }
  })
  let requested = ''
  await page.route('**/api/v1/review/due?*', (route) => {
    requested = route.request().url()
    const activity_id = new URL(requested).searchParams.get('activity_id')!
    return route.fulfill({ json: { items: [{ ...review, memory: { ...item, phase: 'consolidating', step: 0, due: false }, review_quizzes: [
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
  await page.getByRole('button', { name: '今日可纠错 1', exact: true }).click()
  await page.getByRole('checkbox', { name: '选择单词 barista' }).check()
  await page.getByRole('button', { name: '练习所选 1 项' }).click()
  await expect(page.getByRole('button', { name: '提交答案', exact: true })).toBeVisible()
  expect(new URL(requested).searchParams.get('queue_filter')).toBe('correction_today')
  expect(new URL(requested).searchParams.get('item_keys')).toBe('word:1')
  await page.locator('.opt').first().click()
  await page.getByRole('button', { name: '提交答案', exact: true }).click()
  await page.getByRole('button', { name: '继续', exact: true }).click()
  await expect(page.getByText('复习完成！')).toBeVisible()
  await expect(page.getByText('本轮全对', { exact: true })).toBeVisible()
  await expect(page.getByText('完全掌握', { exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: '返回', exact: true }).click()
  await expect(page.getByText('记忆版本已更新', { exact: false })).toBeVisible()
  await expect(page.locator('.practice-start')).toContainText('62')
  await expect(page.getByText('今日已检验 3 项，其中通过 1 项。', { exact: false })).toBeVisible()
})

for (const width of [360, 390, 768, 1024, 1440]) {
  for (const colorScheme of ['light', 'dark'] as const) {
    test(`memory projection responsive ${width} ${colorScheme} reduced motion`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      await projectionApp(page)
      await page.addInitScript((theme) => localStorage.setItem('easyspeak_theme', theme), colorScheme)
      await page.goto('/review')
      await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme)
      await expect(page.getByText('barista', { exact: true })).toBeVisible()
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      await page.screenshot({ path: `/tmp/easyspeak-memory-experience-screenshots/review-${width}-${colorScheme}.png`, fullPage: true })
      await page.goto('/profile')
      await expect(page.locator('.profile-hero')).toContainText('1,200')
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      const columns = await page.locator('.profile-hero__stats').evaluate((node) => getComputedStyle(node).gridTemplateColumns.split(' ').length)
      expect(columns).toBe(width >= 768 ? 4 : 2)
      await page.screenshot({ path: `/tmp/easyspeak-memory-experience-screenshots/profile-${width}-${colorScheme}.png`, fullPage: true })
    })
  }
}

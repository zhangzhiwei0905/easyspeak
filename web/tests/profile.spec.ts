import { test, expect, type Page } from '@playwright/test'
import type { ProgressSummary } from '../src/types/api'
import { mockApp } from './fixtures'
import path from 'node:path'

const screenshots = path.resolve(process.env.EASYSPEAK_SCREENSHOT_DIR ?? '../design/ux-references/easyspeak-2026-10-30/screenshots')

test('profile leads with hero metrics and the active streak does not fall back from zero', async ({ page }) => {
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
  await expect(page.getByTestId('profile-total-study-days')).toHaveText('24天')
  await expect(page.locator('.profile-hero__label')).toHaveText(['连续学习', '累计学习', '已掌握', '累计答题'])
  await expect(page.locator('.page-heading')).not.toContainText('累计学习')
  await expect(page.getByText('今天还没有学习记录')).toBeVisible()
  await expect(page.getByText('正确率 82%')).toBeVisible()
  // 掌握数 = 短语 + 单词 合计
  await expect(page.getByText('短语 48 · 单词 96')).toBeVisible()
})

test('profile achievement wall entry opens the wall with lit and grayed badges', async ({ page }) => {
  await mockApp(page)
  await page.goto('/profile')
  const entry = page.getByRole('button', { name: '成就墙', exact: false })
  await expect(entry).toBeVisible()
  await expect(entry).toContainText('1 / 2 已点亮')
  await entry.click()
  await expect(page).toHaveURL(/achievement-wall/)
  await expect(page.locator('.wall-tile')).toHaveCount(2)
  await expect(page.locator('.wall-tile.is-unlocked').filter({ hasText: '持续一周' })).toHaveCount(1)
  await expect(page.locator('.wall-tile.is-locked').filter({ hasText: '百词积累' })).toContainText('还差 60词')
  await expect(page.getByRole('progressbar', { name: '成就点亮进度' })).toHaveAttribute('aria-valuenow', '50')
})

test('wall tile opens the detail dialog without extra API calls', async ({ page }) => {
  const calls = await mockApp(page)
  await page.goto('/achievement-wall')
  await expect(page.locator('.wall-tile')).toHaveCount(2)
  // StrictMode 开发模式下挂载请求会发两次，等第二次落定后再取快照
  await page.waitForTimeout(300)
  const before = calls.length
  const trigger = page.getByRole('button', { name: '查看持续一周', exact: true })
  await trigger.click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText('成就收藏')
  await expect(dialog).not.toContainText('本次为预览')
  await expect(dialog.locator('.confetti i')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(trigger).toBeFocused()
  expect(calls.length).toBe(before)
})

test('profile supports settings navigation and wall shows the full catalog', async ({ page }) => {
  await mockApp(page)
  await page.route('**/api/v1/user/achievements', (route) => route.fulfill({ json: { achievements: Array.from({ length: 8 }, (_, i) => ({
    id: `achievement-${i}`, name: `学习足迹 ${i + 1}`, desc: `累计完成 ${i + 1} 次学习`, icon: '',
    category: 'learning', category_zh: '学习成长', unlocked: i < 2, unlocked_at: null,
  })) } }))
  await page.goto('/profile')
  await expect(page.getByRole('button', { name: '成就墙', exact: false })).toContainText('2 / 8 已点亮')
  await page.getByRole('button', { name: '成就墙', exact: false }).click()
  await expect(page.locator('.wall-tile')).toHaveCount(8)
  await expect(page.locator('.wall-tile.is-unlocked')).toHaveCount(2)
  await page.goBack()
  await page.getByRole('button', { name: '打开设置' }).click()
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
  // 统计失败是局部的：成就墙入口仍在
  await expect(page.getByRole('button', { name: '成就墙', exact: false })).toBeVisible()
  failing = false
  await page.getByRole('button', { name: '重新加载' }).click()
  await expect(page.getByText('尚未测验')).toBeVisible()
  const before = attempts
  await expect(page.getByRole('button', { name: '刷新学习数据' })).toBeEnabled()
  await page.getByRole('button', { name: '刷新学习数据' }).click()
  await expect.poll(() => attempts).toBeGreaterThan(before)
  await expect(page.getByRole('button', { name: '刷新学习数据' })).toBeEnabled()
})

test('appearance setting switches the app between light and dark themes', async ({ page }) => {
  await mockApp(page)
  await page.goto('/settings')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await page.getByRole('radio', { name: '深色' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#121318')
  await page.getByRole('radio', { name: '跟随系统' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
})

test('a dark system preference does not override the default light appearance', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await mockApp(page)
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await page.goto('/settings')
  await expect(page.getByRole('radio', { name: '浅色' })).toHaveAttribute('aria-checked', 'true')
  await page.getByRole('radio', { name: '跟随系统' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
})

for (const width of [360, 390, 768, 1024, 1440, 1920]) {
  test(`profile and wall are complete and responsive at ${width}px`, async ({ page }) => {
    await mockApp(page)
    await page.setViewportSize({ width, height: width < 768 ? 844 : 1000 })
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto('/profile')
    await expect(page.getByRole('button', { name: '刷新学习数据' })).toBeEnabled()
    await expect(page.getByRole('button', { name: '成就墙', exact: false })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBeTruthy()
    await page.getByRole('button', { name: '成就墙', exact: false }).click()
    await expect(page.locator('.wall-tile').first()).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBeTruthy()
    await page.screenshot({ path: path.join(screenshots, `achievement-wall-${width}.png`), animations: 'disabled' })
    await page.goBack()
    await page.screenshot({ path: path.join(screenshots, `profile-complete-${width}.png`), animations: 'disabled' })
    expect(errors).toEqual([])
  })
}

test('profile wall preview surfaces unlocked badges first regardless of list order', async ({ page }) => {
  await mockApp(page)
  // 已解锁的故意排在接口列表末尾：预览位也必须优先露出已点亮的徽章
  await page.route('**/api/v1/user/achievements', (route) => route.fulfill({ json: { achievements: [
    ...Array.from({ length: 6 }, (_, i) => ({
      id: `locked-${i}`, name: `未解锁 ${i + 1}`, desc: '', icon: '', category: 'learning',
      category_zh: '学习成长', unlocked: false, unlocked_at: null, progress: i, target: 10, suffix: '次',
    })),
    ...Array.from({ length: 2 }, (_, i) => ({
      id: `unlocked-${i}`, name: `已点亮 ${i + 1}`, desc: '', icon: '', category: 'learning',
      category_zh: '学习成长', unlocked: true, unlocked_at: null, progress: 10, target: 10, suffix: '次',
    })),
  ] } }))
  await page.goto('/profile')
  const badges = page.locator('.profile-wall__badges .profile-wall__badge')
  await expect(badges).toHaveCount(6)
  await expect(badges.nth(0)).not.toHaveClass(/--locked/)
  await expect(badges.nth(1)).not.toHaveClass(/--locked/)
  await expect(badges.nth(2)).toHaveClass(/--locked/)
  await expect(page.locator('.profile-wall__more')).toHaveText('+2')
})

const zeroSummary: ProgressSummary = {
  study_streak: 20, active_streak_days: 0, total_study_days: 0,
  mastered_phrases: 0, mastered_words: 0, total_quiz: 0, avg_accuracy: 0,
  total_phrases: 0, total_words: 0, last_active_date: null,
  today_activity: { learn_sessions: 0, review_items: 0, quiz_answers: 12 }, streak_sources: [],
}

async function expectProfileStatLayout(page: Page, width: number) {
  const geometry = await page.locator('.profile-hero__stats').evaluate((grid) => {
    const cards = Array.from(grid.querySelectorAll<HTMLElement>('.profile-hero__stat'))
    const bounds = cards.map((card) => card.getBoundingClientRect())
    const overflowing = cards.flatMap((card, index) => {
      const box = bounds[index]
      return Array.from(card.querySelectorAll<HTMLElement>('.profile-hero__label, strong, .profile-hero__value > span, p'))
        .filter((item) => {
          const range = document.createRange()
          range.selectNodeContents(item)
          return item.scrollWidth > item.clientWidth + 1 || Array.from(range.getClientRects()).some((rect) => (
            rect.left < box.left - 1 || rect.right > box.right + 1 || rect.bottom > box.bottom + 1
          ))
        }).map((item) => item.textContent)
    })
    return {
      columns: getComputedStyle(grid).gridTemplateColumns.split(' ').length,
      rows: new Set(bounds.map((box) => Math.round(box.top))).size,
      overflowing,
    }
  })
  expect(geometry).toEqual({ columns: width < 768 ? 2 : 4, rows: width < 768 ? 2 : 1, overflowing: [] })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBeTruthy()
}

for (const theme of ['light', 'dark']) {
  for (const width of [360, 390, 768, 1024, 1440, 1920]) {
    test(`profile four stats retain zero, large and unavailable states at ${width}px in ${theme}`, async ({ page }) => {
      await mockApp(page)
      await page.addInitScript((appearance) => localStorage.setItem('easyspeak_theme', appearance), theme)
      await page.setViewportSize({ width, height: width < 768 ? 844 : 1000 })
      let phase: 'zero' | 'large' | 'loading' | 'empty' = 'zero'
      let releaseRefresh: (() => void) | undefined
      const large = 2_147_483_647
      await page.route('**/api/v1/review/progress/summary', async (route) => {
        if (phase === 'loading') {
          await new Promise<void>((resolve) => { releaseRefresh = resolve })
          return route.fulfill({ status: 503, json: { detail: '统计暂时不可用' } })
        }
        if (phase === 'empty') return route.fulfill({ json: null })
        return route.fulfill({ json: phase === 'zero' ? zeroSummary : {
          ...zeroSummary, active_streak_days: large, total_study_days: large,
          mastered_phrases: large, mastered_words: large, total_quiz: large, avg_accuracy: 82,
        } })
      })
      await page.goto('/profile')
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
      const stats = page.locator('.profile-hero__stat')
      await expect(stats).toHaveCount(4)
      await expect(page.getByTestId('profile-streak')).toHaveText('0天')
      // Quiz-only activity must not be reinterpreted as a cumulative study day.
      await expect(page.getByTestId('profile-total-study-days')).toHaveText('0天')
      await expect(stats.nth(2).locator('strong')).toHaveText('0')
      await expect(stats.nth(3)).toContainText('尚未测验')
      await expect(page.getByRole('button', { name: '继续今日学习' })).toBeVisible()
      await expectProfileStatLayout(page, width)

      phase = 'large'
      await page.getByRole('button', { name: '刷新学习数据' }).click()
      await expect(page.getByTestId('profile-total-study-days')).toHaveText('2,147,483,647天')
      await expect(page.getByTestId('profile-streak')).toHaveText('2,147,483,647天')
      await expect(stats.nth(2).locator('strong')).toHaveText('4,294,967,294')
      await expect(stats.nth(2)).toContainText('短语 2,147,483,647 · 单词 2,147,483,647')
      await expect(stats.nth(3)).toContainText('2,147,483,647题')
      await expect(stats.nth(3)).toContainText('正确率 82%')
      await expectProfileStatLayout(page, width)
      await page.screenshot({ path: path.join(screenshots, `profile-stats-large-${theme}-${width}.png`), animations: 'disabled' })

      phase = 'loading'
      await expect(page.getByRole('button', { name: '刷新学习数据' })).toBeEnabled()
      await page.getByRole('button', { name: '刷新学习数据' }).click()
      const hero = page.getByRole('region', { name: '学习数据总览' })
      try {
        await expect(hero.getByRole('status', { name: '加载中' })).toBeVisible()
        await expect(stats).toHaveCount(0)
        await expect(page.getByTestId('profile-total-study-days')).toHaveCount(0)
        await expect(page.locator('.page-heading')).not.toContainText('2,147,483,647')
        await expect(page.getByRole('button', { name: '刷新学习数据' })).toBeDisabled()
        await expect.poll(() => !!releaseRefresh).toBe(true)
      } finally {
        releaseRefresh?.()
      }
      await expect(hero.getByRole('alert')).toContainText('统计暂时不可用')
      await expect(stats).toHaveCount(0)
      await expect(page.getByRole('button', { name: '成就墙', exact: false })).toBeVisible()
      await page.screenshot({ path: path.join(screenshots, `profile-stats-error-${theme}-${width}.png`), animations: 'disabled' })

      phase = 'empty'
      await hero.getByRole('button', { name: '重新加载' }).click()
      await expect(hero).toContainText('暂无学习统计')
      await expect(stats).toHaveCount(0)
      await expect(hero.getByRole('alert')).toHaveCount(0)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBeTruthy()
    })
  }
}

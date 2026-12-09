import { test, expect, type Page } from '@playwright/test'
import { mockApp } from './fixtures'
import { readAchievementFeedback, mergeAchievementFeedback } from '../src/lib/achievementFeedback'
import { submitLearningResult, type SavedLearningResult } from '../src/lib/learningPersistence'
import type { AchievementFeedback } from '../src/types/api'
import { mkdir, readFile } from 'node:fs/promises'
import path from 'node:path'

const award = {
  id: 'first_learn', name: '翻开第一页', desc: '完成首次学习', category: 'learning',
  category_zh: '学习成长', icon: '', unlocked: true, unlocked_at: '2026-11-02T09:00:00Z',
  progress: 1, target: 1, suffix: '次',
}
const feedback: AchievementFeedback = { newly_unlocked: [award], daily_completed: true, active_streak_days: 3 }
const wordAward = { ...award, id: 'word_10', name: '拾起新词', desc: '掌握10个单词', category: 'word', progress: 10, target: 10, suffix: '词' }

test('feedback decoder rejects malformed data and merges real awards once', () => {
  expect(readAchievementFeedback({})).toBeUndefined()
  expect(readAchievementFeedback({ achievement_feedback: { ...feedback, active_streak_days: -1 } })).toBeUndefined()
  expect(readAchievementFeedback({ achievement_feedback: { ...feedback, newly_unlocked: [{ ...award, unlocked: false }] } })?.newly_unlocked).toEqual([])
  expect(mergeAchievementFeedback(feedback, feedback)?.newly_unlocked).toHaveLength(1)
  expect(mergeAchievementFeedback(feedback, { ...feedback, newly_unlocked: [wordAward] })?.newly_unlocked.map((item) => item.id))
    .toEqual(['first_learn', 'word_10'])
  expect(mergeAchievementFeedback(feedback, { newly_unlocked: [], daily_completed: false, active_streak_days: 3 })?.daily_completed).toBe(true)
})

test('partial learning saves persist earned feedback across retry without repeating progress', async () => {
  const result = { progress: {}, report: {}, progressSaved: false, reportSaved: false } as SavedLearningResult
  const calls: string[] = []
  let failures = 1
  const post = async (endpoint: string) => {
    calls.push(endpoint)
    if (endpoint === '/learn/report' && failures-- > 0) throw new Error('report unavailable')
    return { achievement_feedback: feedback }
  }
  await expect(submitLearningResult(result, post, () => undefined)).rejects.toThrow('report unavailable')
  expect(result.progressSaved).toBe(true)
  expect(result.achievementFeedback?.newly_unlocked).toHaveLength(1)
  await submitLearningResult(result, post, () => undefined)
  expect(calls).toEqual(['/learn/progress', '/learn/report', '/learn/report'])
  expect(result.achievementFeedback?.newly_unlocked).toHaveLength(1)
})

test('learning completion persists only an explicit server daily completion flag', async () => {
  for (const responseFlag of [true, false, undefined]) {
    const result = { progress: {}, report: {}, progressSaved: false, reportSaved: false } as SavedLearningResult
    await submitLearningResult(result, async (endpoint) => endpoint === '/learn/report'
      ? { daily_completed: responseFlag }
      : { ok: true }, () => undefined)
    expect(result.dailyCompleted).toBe(responseFlag)
  }
})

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

test('learning feedback waits for both saves, survives reload, and shows actual awards rather than previews', async ({ page }) => {
  await mockApp(page)
  let progressAttempts = 0
  await page.route('**/api/v1/learn/progress', (route) => {
    progressAttempts++
    return route.fulfill({
      json: { ok: true, achievement_feedback: { ...feedback, newly_unlocked: [wordAward], daily_completed: false } },
    })
  })
  let reportAttempts = 0
  await page.route('**/api/v1/learn/report', (route) => {
    reportAttempts++
    return reportAttempts === 1
      ? route.fulfill({ status: 503, json: { detail: '报告未保存' } })
      : route.fulfill({ json: { study_streak: 3, total_study_days: 3, daily_completed: true, message: '已保存', achievement_feedback: feedback } })
  })
  await page.goto('/learn/1/word')
  await finishWordLearning(page)
  await expect(page.getByText('学习记录保存失败', { exact: false })).toBeVisible()
  await expect(page.getByText('学习完成！', { exact: true })).toBeVisible()
  await expect(page.getByText('今日打卡完成', { exact: true })).toHaveCount(0)
  await expect(page.locator('.result-hero__streak')).toHaveCount(0)
  await expect(page.getByRole('button', { name: '查看翻开第一页', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '查看拾起新词', exact: true })).toHaveCount(0)
  await page.reload()
  await page.getByRole('button', { name: '重试', exact: true }).click()
  await expect(page.getByText('学习记录已保存', { exact: true })).toBeVisible()
  await expect(page.locator('.achievement-celebration--ceremony')).toBeVisible()
  await expect(page.getByText('今日打卡完成', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '查看拾起新词', exact: true })).toBeVisible()
  await expect(page.getByText('本次新成就', { exact: true })).toBeVisible()
  await expect(page.getByText('已连续打卡 3 天', { exact: true })).toBeVisible()
  const ceremony = page.locator('.achievement-celebration--ceremony')
  await expect(ceremony.getByRole('button', { name: '查看成就', exact: true })).toHaveCount(1)
  await expect(ceremony.locator('.achievement-celebration__award-copy strong').first())
    .toHaveCSS('text-decoration-line', 'none')
  await page.getByRole('button', { name: '查看翻开第一页', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('成就解锁')
  await expect(dialog).not.toContainText('预览')
  await expect(dialog.getByRole('heading', { name: '翻开第一页', exact: true })).toBeVisible()
  expect(reportAttempts).toBe(2)
  expect(progressAttempts).toBe(1)
})

test('one completion action summarizes every award with artwork, explanations and animation', async ({ page }) => {
  await mockApp(page)
  await page.route('**/api/v1/learn/progress', (route) => route.fulfill({
    json: { ok: true, achievement_feedback: { ...feedback, newly_unlocked: [award, wordAward] } },
  }))
  await page.route('**/api/v1/learn/report', (route) => route.fulfill({
    json: { study_streak: 3, total_study_days: 3, daily_completed: true, message: '已保存' },
  }))
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/learn/1/word')
  await finishWordLearning(page)
  const ceremony = page.locator('.achievement-celebration--ceremony')
  await expect(ceremony.getByRole('button', { name: '查看成就', exact: true })).toBeVisible()
  await expect(ceremony.locator('.achievement-celebration__award-copy strong').first())
    .toHaveCSS('text-decoration-line', 'none')

  await ceremony.getByRole('button', { name: '查看成就', exact: true }).click()
  const summary = page.locator('.achievement-awards-dialog')
  await expect(summary.getByRole('heading', { name: '这一轮点亮了 2 枚足迹' })).toBeVisible()
  const awards = summary.locator('.achievement-awards-dialog__list > li')
  await expect(awards).toHaveCount(2)
  await expect(summary.locator('.achievement-awards-dialog__list img')).toHaveCount(2)
  await expect(summary).toContainText('翻开第一页')
  await expect(summary).toContainText('完成首次学习')
  await expect(summary).toContainText('拾起新词')
  await expect(summary).toContainText('掌握10个单词')
  await expect(awards.first()).toHaveCSS('animation-name', 'achievement-award-card-in')
  await expect(awards.first()).toHaveCSS('animation-iteration-count', '1')
  const screenshotDirectory = path.resolve(process.env.EASYSPEAK_SCREENSHOT_DIR ?? '../design/achievement-redesign/screenshots')
  await mkdir(screenshotDirectory, { recursive: true })
  await page.screenshot({ path: path.join(screenshotDirectory, 'earned-summary-390.png'), animations: 'disabled' })
  await summary.getByRole('button', { name: '关闭成就汇总', exact: true }).click()
  await expect(summary).toHaveCount(0)

  await page.emulateMedia({ reducedMotion: 'reduce' })
  await ceremony.getByRole('button', { name: '查看成就', exact: true }).click()
  const reducedSummary = page.locator('.achievement-awards-dialog')
  await expect(reducedSummary.locator('.achievement-awards-dialog__list > li').first())
    .toHaveCSS('animation-name', 'none')
  await expect(reducedSummary.locator('.confetti i')).toHaveCount(0)
})

for (const responseFlag of [false, undefined]) {
  test(`report daily_completed=${responseFlag} never infers a completed check-in`, async ({ page }) => {
    await mockApp(page)
    await page.route('**/api/v1/learn/progress', (route) => route.fulfill({
      json: { ok: true, achievement_feedback: { ...feedback, newly_unlocked: [], active_streak_days: 4 } },
    }))
    await page.route('**/api/v1/learn/report', (route) => route.fulfill({
      json: {
        study_streak: 3, total_study_days: 3, daily_completed: responseFlag,
        message: '已保存', achievement_feedback: { ...feedback, newly_unlocked: [], active_streak_days: 4 },
      },
    }))
    await page.goto('/learn/1/word')
    await finishWordLearning(page)
    await expect(page.getByText(responseFlag === false ? '单词学习完成' : '学习完成！', { exact: true })).toBeVisible()
    await expect(page.getByText('今日打卡完成', { exact: true })).toHaveCount(0)
    await expect(page.locator('.result-hero__streak')).toHaveCount(0)
    if (responseFlag === false) {
      await expect(page.getByText('完成短语课即可打卡', { exact: true })).toBeVisible()
      await page.getByRole('button', { name: '继续短语打卡', exact: false }).click()
      await expect(page).toHaveURL(/\/learn\/1\/phrase/)
    } else {
      await expect(page.getByRole('button', { name: '继续短语打卡', exact: false })).toHaveCount(0)
    }
  })
}

test('phrase completion shows check-in when check_in.checked_in is true and offers optional words', async ({ page }) => {
  await mockApp(page)
  await page.route('**/api/v1/learn/report', (route) => route.fulfill({
    json: {
      study_streak: 3,
      total_study_days: 3,
      daily_completed: false,
      message: '已保存',
      check_in: { checked_in: true, streak_day: 1, reward_seconds: 300, next_reward_seconds: 360, reward_days: 7 },
    },
  }))
  await page.goto('/learn/1/phrase')
  await finishWordLearning(page)
  await expect(page.getByText('今日打卡完成', { exact: true })).toBeVisible()
  await expect(page.getByText('签到奖励 +5 分钟', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '去复习', exact: false })).toBeVisible()
  await page.getByRole('button', { name: '继续学单词（可选）', exact: false }).click()
  await expect(page).toHaveURL(/\/learn\/1\/word/)
})

test('phrase completion without check_in never infers check-in and guides optional words', async ({ page }) => {
  await mockApp(page)
  await page.route('**/api/v1/learn/report', (route) => route.fulfill({
    json: { study_streak: 3, total_study_days: 3, daily_completed: false, message: '已保存' },
  }))
  await page.goto('/learn/1/phrase')
  await finishWordLearning(page)
  await expect(page.getByText('短语学习完成', { exact: true })).toBeVisible()
  await expect(page.getByText('今日打卡完成', { exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: '继续学单词（可选）', exact: false }).click()
  await expect(page).toHaveURL(/\/learn\/1\/word/)
})

test('review aggregates saved achievements at summary, not in the middle of an answer', async ({ page }) => {
  await mockApp(page)
  await page.route('**/api/v1/review/complete', (route) => route.fulfill({
    json: { updated: 1, achievement_feedback: feedback },
  }))
  await page.goto('/practice/review')
  await page.getByRole('button', { name: '开始复习', exact: true }).click()
  await page.locator('.opt').filter({ hasText: '咖啡师' }).click()
  await page.getByRole('button', { name: '提交答案', exact: true }).click()
  await expect(page.getByRole('button', { name: '查看翻开第一页', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: '继续', exact: true }).click()
  await expect(page.getByText('复习完成！', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '查看翻开第一页', exact: true })).toBeVisible()
  await expect(page.locator('.achievement-celebration--ceremony')).toHaveCount(0)
})

test('quiz result shows confirmed server feedback', async ({ page }) => {
  await mockApp(page)
  await page.route('**/api/v1/quiz/submit', (route) => route.fulfill({
    json: { total: 2, correct: 2, accuracy: 100, details: [], achievement_feedback: feedback },
  }))
  await page.goto('/quiz-play?mode=theme')
  await page.locator('.opt').filter({ hasText: '咖啡师' }).click()
  await page.getByRole('button', { name: '确认答案', exact: true }).click()
  await page.getByRole('button', { name: '下一题', exact: true }).click()
  for (const word of ['For', 'here', 'or', 'to', 'go?']) {
    await page.locator('.tiles').getByRole('button', { name: word, exact: true }).click()
  }
  await page.getByRole('button', { name: '确认答案', exact: true }).click()
  await page.getByRole('button', { name: '查看结果', exact: true }).click()
  await expect(page.getByRole('button', { name: '查看翻开第一页', exact: true })).toBeVisible()
  await expect(page.locator('.achievement-celebration--ceremony')).toHaveCount(0)
})

test('learning ceremony uses current artwork and reduced motion keeps every control readable', async ({ page }) => {
  await mockApp(page)
  const screenshotDirectory = path.resolve(process.env.EASYSPEAK_SCREENSHOT_DIR ?? '../design/achievement-redesign/screenshots')
  await mkdir(screenshotDirectory, { recursive: true })
  await page.route('**/api/v1/learn/progress', (route) => route.fulfill({ json: { ok: true, achievement_feedback: feedback } }))
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/learn/1/word')
  await finishWordLearning(page)
  await expect(page.getByText('学习记录已保存', { exact: true })).toBeVisible()
  const ceremony = page.locator('.achievement-celebration--ceremony')
  await expect(ceremony).toBeVisible()
  const artwork = ceremony.locator('.is-primary img')
  await expect(artwork).toHaveAttribute('src', '/achievements/banana3-20261209/learning-1.webp')
  await expect(artwork).toHaveCSS('animation-iteration-count', '1')
  await expect.poll(() => artwork.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBeTruthy()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBeTruthy()
  await page.screenshot({ path: path.join(screenshotDirectory, 'learning-ceremony-390.png'), fullPage: true, animations: 'disabled' })
  await expect(ceremony.getByRole('button', { name: '查看翻开第一页', exact: true })).toBeVisible()
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(page.locator('.result-hero__completion-mark--ceremony')).toHaveCSS('animation-name', 'none')
  await expect(ceremony.locator('.achievement-celebration__particle:visible')).toHaveCount(0)
  await expect(ceremony.getByRole('button', { name: '查看翻开第一页', exact: true })).toBeVisible()
  await ceremony.getByRole('button', { name: '查看翻开第一页', exact: true }).click()
  await expect(page.getByRole('dialog')).toContainText('成就解锁')
  await page.getByRole('button', { name: '关闭解锁反馈', exact: true }).click()
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.screenshot({ path: path.join(screenshotDirectory, 'learning-ceremony-1440.png'), fullPage: true, animations: 'disabled' })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.evaluate(() => {
    document.documentElement.dataset.theme = 'dark'
    window.scrollTo(0, 0)
  })
  await page.waitForTimeout(100)
  await page.screenshot({ path: path.join(screenshotDirectory, 'learning-ceremony-dark-390.png'), fullPage: true, animations: 'disabled' })
})

test('learning daily-only success shows confirmed streak without a generic achievement section', async ({ page }) => {
  await mockApp(page)
  await page.route('**/api/v1/learn/progress', (route) => route.fulfill({
    json: { ok: true, achievement_feedback: { ...feedback, newly_unlocked: [], active_streak_days: 4 } },
  }))
  await page.goto('/learn/1/word')
  await finishWordLearning(page)
  await expect(page.getByText('今日打卡完成', { exact: true })).toHaveCount(1)
  await expect(page.getByText('已连续打卡 4 天', { exact: true })).toBeVisible()
  await expect(page.locator('.achievement-celebration')).toHaveCount(0)
  await expect(page.getByText('今日的小胜利', { exact: true })).toHaveCount(0)
})

test('daily-only success stays lightweight and old-server review responses do not repeat a celebration', async ({ page }) => {
  await mockApp(page)
  let saved = 0
  await page.route('**/api/v1/review/complete', (route) => {
    saved++
    return route.fulfill({ json: saved === 1
      ? { updated: 1, achievement_feedback: { ...feedback, newly_unlocked: [] } }
      : { updated: 1 } })
  })
  await page.goto('/practice/review')
  await page.getByRole('button', { name: '开始复习', exact: true }).click()
  for (let round = 0; round < 2; round++) {
    await page.locator('.opt').filter({ hasText: '咖啡师' }).click()
    await page.getByRole('button', { name: '提交答案', exact: true }).click()
    await page.getByRole('button', { name: '继续', exact: true }).click()
    if (round === 0) {
      await expect(page.getByText('今日的小胜利', { exact: true })).toBeVisible()
      await expect(page.locator('.achievement-celebration__award')).toHaveCount(0)
      await page.getByRole('button', { name: '再来一轮', exact: true }).click()
    } else {
      await expect(page.getByText('复习完成！', { exact: true })).toBeVisible()
      await expect(page.locator('.achievement-celebration')).toHaveCount(0)
    }
  }
})

test('new app icons are correctly sized across web, iOS, and Android', async () => {
  const pngSize = async (file: string, expected: number) => {
    const data = await readFile(file)
    expect(data.subarray(1, 4).toString()).toBe('PNG')
    expect(data.readUInt32BE(16)).toBe(expected)
    expect(data.readUInt32BE(20)).toBe(expected)
  }
  for (const [file, size] of [['app-20261106-180.png', 180], ['app-20261106-192.png', 192], ['app-20261106-512.png', 512], ['app-20261106-maskable-512.png', 512]] as const) {
    await pngSize(path.resolve('public/icons', file), size)
  }
  await pngSize(path.resolve('../ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png'), 1024)
  await pngSize(path.resolve('../android/app/src/main/res/mipmap-xxxhdpi/ic_launcher.png'), 192)
  await pngSize(path.resolve('../android/app/src/main/res/mipmap-xxxhdpi/ic_launcher_foreground.png'), 432)
})

test('EasySpeak branding uses the app artwork instead of the letter E on sign-in and navigation', async ({ page }) => {
  const directory = path.resolve(process.env.EASYSPEAK_SCREENSHOT_DIR ?? '../design/achievement-redesign/screenshots')
  await mkdir(directory, { recursive: true })
  await mockApp(page, { auth: false })
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto('/')
  const signInLogo = page.locator('.gate__logo')
  await expect(signInLogo).toHaveJSProperty('tagName', 'IMG')
  await expect(signInLogo).toHaveAttribute('src', '/icons/app-20261106-192.png')
  await expect.poll(() => signInLogo.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth === 192)).toBeTruthy()
  await page.screenshot({ path: path.join(directory, 'brand-sign-in-1440.png'), animations: 'disabled' })
  await page.getByLabel('手机号').fill('13800001234')
  await page.getByRole('button', { name: '获取验证码' }).click()
  await page.getByLabel('第 1 位验证码').fill('123456')
  const brand = page.locator('.tabbar__brand')
  await expect(brand).toBeVisible()
  await expect(brand.locator('.tabbar__logo')).toHaveJSProperty('tagName', 'IMG')
  await expect(brand.locator('.tabbar__logo')).toHaveAttribute('src', '/icons/app-20261106-192.png')
  await expect(brand.locator('.tabbar__brand-name')).toHaveText('EasySpeak')
  await expect(brand.locator('.tabbar__logo')).toHaveText('')
  await expect.poll(() => brand.locator('img').evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth === 192)).toBeTruthy()
  await page.screenshot({ path: path.join(directory, 'brand-navigation-1440.png'), animations: 'disabled' })
})

for (const width of [360, 1440]) {
  test(`real completion feedback stays readable at ${width}px`, async ({ page }) => {
    await mockApp(page)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.setViewportSize({ width, height: width === 360 ? 640 : 1000 })
    const screenshotDirectory = path.resolve(process.env.EASYSPEAK_SCREENSHOT_DIR ?? '../design/achievement-redesign/screenshots')
    await mkdir(screenshotDirectory, { recursive: true })
    await page.route('**/api/v1/review/complete', (route) => route.fulfill({
      json: { updated: 1, achievement_feedback: { ...feedback, newly_unlocked: [award, wordAward] } },
    }))
    await page.goto('/practice/review')
    await page.getByRole('button', { name: '开始复习', exact: true }).click()
    await page.locator('.opt').filter({ hasText: '咖啡师' }).click()
    await page.getByRole('button', { name: '提交答案', exact: true }).click()
    await page.getByRole('button', { name: '继续', exact: true }).click()
    await expect(page.getByText('新点亮了 2 枚足迹', { exact: true })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBeTruthy()
    for (const image of await page.locator('.achievement-celebration img').all()) {
      await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBeTruthy()
    }
    await page.screenshot({ path: path.join(screenshotDirectory, `earned-${width}.png`), fullPage: true, animations: 'disabled' })
    await page.getByRole('button', { name: '查看拾起新词', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).not.toContainText('预览')
    await expect(dialog.getByRole('button', { name: '关闭解锁反馈', exact: true })).toBeInViewport()
    await expect(dialog.locator('.confetti i')).toHaveCount(0)
    await page.screenshot({ path: path.join(screenshotDirectory, `earned-dialog-${width}.png`), animations: 'disabled' })
    await page.keyboard.press('Escape')
    await expect(page.getByRole('button', { name: '查看拾起新词', exact: true })).toBeFocused()
  })
}

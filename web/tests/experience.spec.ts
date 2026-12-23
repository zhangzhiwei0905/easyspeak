import { test, expect } from '@playwright/test'
import { choice, content, mockApp, phrases } from './fixtures'
import { submitLearningResult, type SavedLearningResult } from '../src/lib/learningPersistence'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'

const screenshots = path.resolve(process.env.EASYSPEAK_SCREENSHOT_DIR ?? '../design/ux-references/easyspeak-2026-10-30/screenshots')
test.beforeAll(() => mkdir(screenshots, { recursive: true }).then(() => undefined))

test('learning save retries only the unacknowledged endpoint', async () => {
  const pending = { progress: {}, report: {}, progressSaved: false, reportSaved: false } as SavedLearningResult
  const called: string[] = []
  await expect(submitLearningResult(pending, async (endpoint) => {
    called.push(endpoint)
    if (endpoint === '/learn/report') throw new Error('unavailable')
  }, () => undefined)).rejects.toThrow('unavailable')
  await submitLearningResult(pending, async (endpoint) => { called.push(endpoint) }, () => undefined)
  expect(called).toEqual(['/learn/progress', '/learn/report', '/learn/report'])
  expect(pending.reportSaved).toBe(true)
})

test('profile shows the 7-day learning check-in ladder and today reward', async ({ page }) => {
  await mockApp(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/profile')
  const panel = page.getByRole('region', { name: '学习签到' })
  await expect(panel).toBeVisible()
  await expect(panel).toContainText('完成今日学习可领 5 分钟')
  await expect(panel.locator('.profile-checkin__day')).toHaveCount(7)
  await expect(panel.locator('.profile-checkin__day.is-today')).toHaveCount(1)
  await expect(panel).toContainText('第 1 天，完成当天短语和单词后自动到账')
})

test('home completion shows the check-in reward receipt exactly once', async ({ page }) => {
  await mockApp(page, { todayDone: true })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  await expect(page.getByText('今日打卡完成')).toBeVisible()
  await expect(page.getByText('签到奖励 +6 分钟已到账')).toBeVisible()
  const receipt = page.locator('.daily-reward')
  await expect(receipt).toContainText('本周连续第 2/7 天')
  await expect(receipt).toContainText('明天 +7 分钟')
})

test('home weekly check-in shows this week progress and today reward compactly', async ({ page }) => {
  await mockApp(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  const week = page.getByRole('region', { name: '本周学习打卡' })
  await expect(week).toBeVisible()
  await expect(week).toContainText('本周打卡')
  await expect(week).toContainText('0/7')
  await expect(week).toContainText('今日 +5 分钟')
  await expect(week.getByRole('progressbar', { name: '本周打卡进度' })).toHaveAttribute('aria-valuenow', '0')
  await expect(week.locator('.home-weekly__node')).toHaveCount(7)
  await expect(week.locator('.home-weekly__day')).toHaveCount(7)
  await expect(week.locator('.home-weekly__day.is-today')).toHaveCount(1)
  await expect(week.locator('.home-weekly__day.is-done')).toHaveCount(0)
  await expect(week.locator('.home-weekly__day').first()).toContainText('周一')
  await expect(week.locator('.home-weekly__day').last()).toContainText('周日')
})

test('home weekly check-in reports the completed week and keeps the calendar week distinct', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-11-26T05:00:00Z') })
  await page.clock.pauseAt(new Date('2026-11-26T05:00:00Z'))
  await mockApp(page, { todayDone: true })
  await page.route('**/api/v1/checkin/me', (route) => route.fulfill({
    json: {
      today: '2026-11-26',
      checked_in: true,
      streak_day: 2,
      reward_seconds: 360,
      days: [300, 360, 420, 480, 540, 600, 900].map((reward, index) => ({
        day: index + 1, reward_seconds: reward, checked: index < 2, today: false,
      })),
      next_reward_seconds: 420,
      reward_days: 7,
      checked_in_days: [
        { date: '2026-11-25', streak_day: 1, reward_seconds: 300 },
        { date: '2026-11-26', streak_day: 2, reward_seconds: 360 },
      ],
    },
  }))
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  const week = page.getByRole('region', { name: '本周学习打卡' })
  await expect(week).toContainText('2/7')
  await expect(week).toContainText('本周已领 11 分钟')
  await expect(week).toContainText('已到账 +6 分钟')
  await expect(week.getByRole('progressbar', { name: '本周打卡进度' })).toHaveAttribute('aria-valuenow', '2')
  await expect(week.locator('.home-weekly__day.is-done')).toHaveCount(2)
  await expect(week.locator('.home-weekly__day.is-today.is-done')).toHaveCount(1)
  await expect(page.locator('.daily-reward')).toContainText('本周连续第 2/7 天')
  await expect(page.locator('.daily-reward')).toContainText('明天 +7 分钟')
})

test('home hides the weekly check-in when browsing a historical date', async ({ page }) => {
  await mockApp(page)
  await page.goto('/')
  await page.getByRole('button', { name: '前一天' }).click()
  await expect(page.getByRole('region', { name: '本周学习打卡' })).toHaveCount(0)
})

test('home weekly check-in stays anchored to the 09:00 business day', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-11-26T00:30:00Z') })
  await page.clock.pauseAt(new Date('2026-11-26T00:30:00Z'))
  await mockApp(page)
  await page.route('**/api/v1/daily/today', (route) => route.fulfill({
    json: {
      content, progress: { phrases_total: 8, phrases_learned: 4, words_total: 16, words_learned: 8 },
      review: { due_count: 0 }, tomorrow: null, availability: 'available', release_at: null,
    },
  }))
  await page.route('**/api/v1/checkin/me', (route) => route.fulfill({
    json: {
      today: '2026-11-25', checked_in: false, streak_day: 1, reward_seconds: 300,
      days: [], next_reward_seconds: 360, reward_days: 7,
      checked_in_days: [],
    },
  }))
  await page.goto('/')
  await expect(page.getByLabel('当前日期')).toContainText('11月26日')
  const week = page.getByRole('region', { name: '本周学习打卡' })
  await expect(week).toBeVisible()
  await expect(week.locator('.home-weekly__day.is-today')).toHaveCount(1)
  await expect(week.locator('.home-weekly__day.is-today')).toContainText('周三')
})

for (const width of [360, 390, 768, 1024, 1440, 1920]) {
  test(`responsive shell and pages at ${width}px`, async ({ page }) => {
    await mockApp(page)
    await page.setViewportSize({ width, height: width < 768 ? 844 : 1000 })
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    for (const route of ['/', '/library', '/vocab?type=word', '/practice/review', '/practice/quiz', '/profile', '/detail/1']) {
      await page.goto(route)
      await expect(page.locator('.skeleton')).toHaveCount(0)
      await expect(page.locator('.app-main')).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBeTruthy()
      for (const image of await page.locator('img:visible').all()) {
        await image.scrollIntoViewIfNeeded()
        await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBeTruthy()
      }
      await page.evaluate(() => window.scrollTo(0, 0))
      if (route === '/') {
        await expect(page.getByRole('button', { name: '继续学习', exact: true })).toBeVisible()
        await page.screenshot({ path: path.join(screenshots, `today-${width}.png`), fullPage: true, animations: 'disabled' })
        await page.screenshot({ path: path.join(screenshots, `today-viewport-${width}.png`), animations: 'disabled' })
        const box = await page.locator('.tabbar').boundingBox()
        if (width >= 1200) expect(box?.width).toBe(216)
        else if (width >= 768) expect(box?.width).toBe(72)
        else expect(box?.width).toBe(width)
      }
      if ((width === 390 || width === 1440) && route !== '/') await page.screenshot({
        path: path.join(screenshots, `${route.split('?')[0].replaceAll('/', '-')}-${width}.png`), animations: 'disabled',
      })
    }
    expect(errors).toEqual([])
  })
}

test('five tabs navigate and legacy practice addresses remain compatible', async ({ page }) => {
  await mockApp(page)
  await page.goto('/quiz')
  await expect(page).toHaveURL(/practice\/quiz/)
  await expect(page.locator('.tabbar__item.is-active')).toHaveText(/练习/)
  await page.getByRole('link', { name: '收藏夹' }).click()
  await expect(page).toHaveURL(/vocab/)
  await page.goto('/review')
  await expect(page).toHaveURL(/practice\/review/)
})

test('favorites search includes later pages and mobile details support Back', async ({ page }) => {
  await mockApp(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/vocab?type=word')
  await expect(page.locator('.list-toolbar')).toContainText('101')
  await page.getByRole('textbox', { name: '搜索收藏的内容' }).fill('serendipity')
  await expect(page.getByRole('button', { name: '查看 serendipity' })).toBeVisible()
  await page.getByRole('button', { name: '查看 serendipity' }).click()
  await expect(page.locator('.vocab-detail-pane')).toBeVisible()
  await expect(page.locator('.vocab-detail-pane')).toContainText('serendipity')
  await page.goBack()
  await expect(page.locator('.vocab-list-pane')).toBeVisible()
  await page.getByRole('button', { name: '取消收藏' }).first().click()
  await expect(page.getByText('没有匹配的收藏')).toBeVisible()
})

test('vocabulary search keeps IME composition from duplicating prior text', async ({ page }) => {
  await mockApp(page)
  await page.goto('/vocab?type=word')
  const input = page.getByRole('textbox', { name: '搜索收藏的内容' })
  await input.fill('coffee')
  await input.evaluate((node) => node.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '咖' })))
  await input.fill('coffee咖啡')
  expect(new URL(await page.url()).searchParams.get('q')).toBe('coffee')
  await input.evaluate((node) => node.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '咖啡' })))
  await expect.poll(() => new URL(page.url()).searchParams.get('q')).toBe('coffee咖啡')
  await expect(input).toHaveValue('coffee咖啡')
})

test('expanded phrase examples support single-word lookup', async ({ page }) => {
  await mockApp(page)
  await page.goto('/')
  await page.getByRole('button', { name: '展开', exact: true }).first().click()
  await page.locator('.word-lookup').first().click()
  await expect(page.getByRole('dialog', { name: /词典 for/i })).toBeVisible()
  await expect(page.getByRole('dialog')).toContainText('咖啡师')
})

test('learning English looks up a selected word only on desktop double-click', async ({ page }) => {
  await mockApp(page)
  await page.goto('/learn/1/phrase')
  const english = page.locator('.learn-card__en')
  await expect(english).toBeVisible()
  await english.click()
  await expect(page.locator('.dict-pop')).toHaveCount(0)
  await english.dblclick({ position: { x: 12, y: 20 } })
  const dialog = page.getByRole('dialog', { name: '词典 for', exact: true })
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText('咖啡师')
  await page.getByRole('button', { name: '关闭词典', exact: true }).click()
  await expect(page.locator('.dict-pop')).toHaveCount(0)
})

test('word learning resumes and failed reports survive reload without resaving progress', async ({ page }) => {
  const calls = await mockApp(page, { failReport: true })
  await page.goto('/learn/1/word')
  await expect(page.getByText('barista', { exact: true })).toBeVisible()
  await page.screenshot({ path: path.join(screenshots, 'word-learning-1440.png'), fullPage: true })
  await expect(page.locator('.focus-actions button')).toBeEnabled()
  await page.locator('.focus-actions button').click()
  await page.reload()
  await expect(page.getByText('已恢复上次学习进度')).toBeVisible()
  for (let stage = 0; stage < 2; stage++) {
    await page.locator('.opt').filter({ hasText: '咖啡师' }).click()
    await page.locator('.focus-actions button').click()
    await page.locator('.focus-actions button').click()
  }
  await expect(page.getByRole('button', { name: '揭示答案' })).toBeVisible()
  await page.getByRole('button', { name: '揭示答案' }).click()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.screenshot({ path: path.join(screenshots, 'word-recall-390.png'), fullPage: true })
  await page.getByRole('button', { name: '记住了', exact: true }).click()
  await expect(page.getByText('学习记录保存失败', { exact: false })).toBeVisible()
  await page.reload()
  await expect(page.getByText('上次学习结果尚未保存完成', { exact: false })).toBeVisible()
  await page.getByRole('button', { name: '重试', exact: true }).click()
  await expect(page.getByText('学习记录已保存', { exact: true })).toBeVisible()
  expect(calls.filter((call) => call.path === '/learn/progress')).toHaveLength(1)
  expect(calls.filter((call) => call.path === '/learn/report')).toHaveLength(2)
  await expect(page.getByRole('button', { name: '去复习', exact: true })).toBeEnabled()
  const receipt = page.getByRole('region', { name: '学习签到奖励' })
  await expect(receipt).toBeVisible()
  await expect(receipt).toContainText('签到奖励 +6 分钟')
  await expect(receipt).toContainText('本周连续第 2/7 天，明天 +7 分钟')
})

test('review saves once after failure without double-counting and hides navigation', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const calls = await mockApp(page, { failReview: true })
  await page.goto('/practice/review')
  await page.getByRole('button', { name: '开始复习' }).click()
  await expect(page.locator('.tabbar')).toBeHidden()
  await page.locator('.opt').filter({ hasText: '咖啡师' }).click()
  await page.getByRole('button', { name: '提交答案' }).click()
  await page.getByRole('button', { name: '继续', exact: true }).click()
  await expect(page.getByRole('button', { name: '重试保存' })).toBeVisible()
  await page.getByRole('button', { name: '重试保存' }).click()
  await expect(page.getByText('复习完成！')).toBeVisible()
  const updates = calls.filter((call) => call.path === '/review/complete')
  expect(updates).toHaveLength(2)
  expect(updates[0].body).toEqual(updates[1].body)
})

test('quiz handles repeated content IDs, word retraction and result navigation', async ({ page }) => {
  const calls = await mockApp(page)
  await page.goto('/quiz-play?mode=theme&category=life')
  await page.locator('.opt').filter({ hasText: '咖啡师' }).click()
  await page.getByRole('button', { name: '确认答案' }).click()
  await page.getByRole('button', { name: '下一题' }).click()
  await page.locator('.tiles').getByRole('button', { name: 'For', exact: true }).click()
  await page.locator('.slots').getByRole('button', { name: 'For', exact: true }).click()
  await expect(page.locator('.tiles').getByRole('button', { name: 'For', exact: true })).toBeEnabled()
  for (const word of ['For', 'here', 'or', 'to', 'go?']) await page.locator('.tiles').getByRole('button', { name: word, exact: true }).click()
  await page.getByRole('button', { name: '确认答案' }).click()
  await page.getByRole('button', { name: '查看结果' }).click()
  await expect(page).toHaveURL(/quiz-result/)
  const submit = calls.find((call) => call.path === '/quiz/submit')
  expect(submit).toBeDefined()
  expect((submit!.body as { answers: unknown[] }).answers).toHaveLength(2)
  await page.getByRole('button', { name: '再来一轮' }).click()
  await expect(page).toHaveURL(/category=life/)
})

test('empty quiz shows a useful empty state', async ({ page }) => {
  await mockApp(page, { emptyQuiz: true })
  await page.goto('/quiz-play?mode=wrong_review')
  await expect(page.getByText('暂无错题', { exact: true })).toBeVisible()
})

test('quiz preparation supports cancel, in-place retry and ignores stale responses', async ({ page }) => {
  await mockApp(page)
  await page.addInitScript(() => {
    ;(window as unknown as { quizPreparationMarker: string }).quizPreparationMarker = 'same-page'
  })
  let attempts = 0
  let staleResponsesFinished = 0
  let acceptQuestions = false
  let releaseStale: () => void = () => undefined
  const staleResponses = new Promise<void>((resolve) => { releaseStale = resolve })
  await page.route('**/api/v1/quiz/generate', async (route) => {
    attempts++
    if (!acceptQuestions) {
      await staleResponses
      await route.fulfill({ json: [{ ...choice, prompt: '已取消请求的旧题目' }] })
      staleResponsesFinished++
      return
    }
    return route.fulfill({ json: [choice] })
  })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/quiz-play?mode=theme&category=life')
  await expect(page.getByRole('heading', { name: '正在准备本轮测验' })).toBeVisible()
  await expect(page.getByText('主题测验', { exact: true })).toBeVisible()
  await expect(page.getByText('已等待 1 秒', { exact: true })).toBeVisible()
  await page.screenshot({ path: path.join(screenshots, 'quiz-preparation-390.png'), fullPage: true, animations: 'disabled' })
  await page.getByRole('button', { name: '取消等待', exact: true }).click()
  await expect(page.getByText('已取消准备', { exact: true })).toBeVisible()
  acceptQuestions = true
  await page.getByRole('button', { name: '重新准备', exact: true }).click()
  await expect(page.getByText('barista 是什么意思？', { exact: true })).toBeVisible()
  releaseStale()
  await expect.poll(() => staleResponsesFinished).toBeGreaterThanOrEqual(1)
  await expect(page.getByText('已取消请求的旧题目', { exact: true })).toHaveCount(0)
  await expect(page.getByText('barista 是什么意思？', { exact: true })).toBeVisible()
  expect(attempts).toBeGreaterThanOrEqual(2)
  expect(await page.evaluate(() => (window as unknown as { quizPreparationMarker: string }).quizPreparationMarker)).toBe('same-page')
})

test('failed quiz generation retries without reloading the page', async ({ page }) => {
  await mockApp(page)
  await page.addInitScript(() => {
    ;(window as unknown as { quizRetryMarker: string }).quizRetryMarker = 'same-page'
  })
  let attempts = 0
  let shouldFail = true
  await page.route('**/api/v1/quiz/generate', (route) => {
    attempts++
    return shouldFail
      ? route.fulfill({ status: 503, json: { detail: '暂时无法准备题目' } })
      : route.fulfill({ json: [choice] })
  })
  await page.goto('/quiz-play?mode=theme')
  await expect(page.getByText('暂时无法准备题目', { exact: true })).toBeVisible()
  shouldFail = false
  await page.getByRole('button', { name: '重新加载', exact: true }).click()
  await expect(page.getByText('barista 是什么意思？', { exact: true })).toBeVisible()
  expect(attempts).toBeGreaterThanOrEqual(2)
  expect(await page.evaluate(() => (window as unknown as { quizRetryMarker: string }).quizRetryMarker)).toBe('same-page')
})

test('phone SMS login sends a code, registers and enters the app', async ({ page }) => {
  const calls = await mockApp(page, { auth: false })
  await page.goto('/')
  await expect(page.getByText('+86', { exact: true })).toBeVisible()
  await page.getByLabel('手机号').fill('13800001234')
  await page.getByRole('button', { name: '获取验证码' }).click()
  await expect(page.getByRole('heading', { name: '输入验证码', exact: true })).toBeVisible()
  await expect(page.getByText('+86 138 0000 1234')).toBeVisible()
  await expect(page.getByText('验证码已发送，验证后自动注册')).toBeVisible()
  await expect(page.locator('.gate-otp__cell')).toHaveCount(6)
  // 倒计时期间重发按钮不可再点
  await expect(page.getByRole('button', { name: /重新发送 \(60s\)/ })).toBeDisabled()

  // 支持返回修改手机号并重新发送
  await page.getByRole('button', { name: '返回修改手机号' }).click()
  await expect(page.getByLabel('手机号')).toHaveValue('13800001234')
  await page.getByLabel('手机号').fill('+86 139 0000 5678')
  await expect(page.getByLabel('手机号')).toHaveValue('13900005678')
  await page.getByRole('button', { name: '获取验证码' }).click()
  await expect(page.getByText('+86 139 0000 5678')).toBeVisible()

  // 逐位输入 + 退格修改 + 填满 6 位自动登录
  await page.getByLabel('第 1 位验证码').fill('1')
  await expect(page.getByLabel('第 2 位验证码')).toBeFocused()
  await page.keyboard.type('2349')
  await expect(page.getByLabel('第 6 位验证码')).toBeFocused()
  await page.keyboard.press('Backspace')
  await expect(page.getByLabel('第 5 位验证码')).toHaveValue('')
  await page.keyboard.type('56')
  await expect(page.getByRole('heading', { name: '今日学习', exact: true })).toBeVisible()
  expect(calls.some((c) => c.path === '/auth/sms/send' && c.body?.phone === '13800001234')).toBeTruthy()
  expect(calls.some((c) => c.path === '/auth/sms/send' && c.body?.phone === '13900005678')).toBeTruthy()
  expect(calls.some((c) => c.path === '/auth/sms/login' && c.body?.phone === '13900005678' && c.body?.code === '123456')).toBeTruthy()
})

test('OTP verify page supports resending code after countdown expires', async ({ page }) => {
  await page.clock.install()
  const calls = await mockApp(page, { auth: false })
  await page.goto('/')
  await page.getByLabel('手机号').fill('13800001234')
  await page.getByRole('button', { name: '获取验证码' }).click()
  await expect(page.getByRole('heading', { name: '输入验证码', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: /重新发送 \(60s\)/ })).toBeDisabled()

  for (let i = 0; i < 60; i++) {
    await page.clock.runFor(1000)
  }

  const resendBtn = page.getByRole('button', { name: '重新发送验证码', exact: true })
  await expect(resendBtn).toBeEnabled()
  await resendBtn.click()
  await expect(page.getByRole('button', { name: /重新发送 \(60s\)/ })).toBeDisabled()
  expect(calls.filter((c) => c.path === '/auth/sms/send' && c.body?.phone === '13800001234')).toHaveLength(2)
})

test('login, offline status, text zoom and keyboard focus', async ({ page }) => {
  await mockApp(page, { auth: false })
  await page.goto('/')
  // 登录仅手机验证码一种方式
  await expect(page.getByRole('button', { name: '使用访问码登录' })).toHaveCount(0)
  await page.getByLabel('手机号').fill('13800001234')
  await page.getByRole('button', { name: '获取验证码' }).click()
  await page.getByLabel('第 1 位验证码').fill('123456')
  await expect(page.getByRole('heading', { name: '今日学习', exact: true })).toBeVisible()
  await page.setViewportSize({ width: 390, height: 844 })
  expect(await page.locator('meta[name="viewport"]').getAttribute('content')).not.toContain('user-scalable=no')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.locator('body').evaluate((element) => { element.style.fontSize = '20px' })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBeTruthy()
  await page.keyboard.press('Tab')
  expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe('BODY')
  await page.evaluate(() => window.dispatchEvent(new Event('offline')))
  // navigator.onLine is driven by the browser context, not by the event alone.
  await page.context().setOffline(true)
  await expect(page.getByText('当前离线，静态缓存与本机学习草稿仍保留；课程内容需联网加载')).toBeVisible()
  await page.context().setOffline(false)
})

test('switching favorite types ignores a late response from the previous tab', async ({ page }) => {
  await mockApp(page)
  let release: () => void = () => undefined
  const pendingResponse = new Promise<void>((resolve) => { release = resolve })
  await page.route(/\/api\/v1\/favorites\?/, async (route) => {
    if (new URL(route.request().url()).searchParams.get('type') !== 'phrase') return route.fallback()
    await pendingResponse
    await route.fulfill({ json: { items: phrases, total: phrases.length, pages: 1, page: 1, size: 100 } })
  })
  await page.goto('/vocab')
  await page.getByRole('button', { name: '单词', exact: true }).click()
  await expect(page.getByRole('button', { name: '查看 barista' })).toBeVisible()
  release()
  await expect(page.getByRole('button', { name: '单词', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('button', { name: '查看 For here or to go?' })).toHaveCount(0)
})

test('failed favorite changes roll back and audio errors show a retryable message', async ({ page }) => {
  await mockApp(page)
  await page.route('**/api/v1/favorites/phrase/*', (route) => route.fulfill({ status: 503, json: { detail: '暂时不可用' } }))
  await page.route('**/api/v1/tts?*', (route) => route.fulfill({ status: 503, body: '' }))
  await page.goto('/')
  const favorite = page.locator('.phrase-card').first().locator('.fav-star')
  await expect(favorite).toHaveAttribute('aria-pressed', 'true')
  await favorite.click()
  await expect(page.getByRole('status')).toContainText('收藏操作失败')
  await expect(favorite).toHaveAttribute('aria-pressed', 'true')
  await page.locator('.phrase-card').first().locator('.speak-btn').click()
  await expect(page.getByRole('status')).toContainText(/发音.*(不可用|失败)/)
})

for (const width of [360, 1440]) {
  test(`fixed practice controls never cover sortable tiles at ${width}px`, async ({ page }) => {
    await mockApp(page)
    await page.setViewportSize({ width, height: width === 360 ? 640 : 900 })
    await page.goto('/quiz-play?mode=theme')
    await page.locator('.opt').filter({ hasText: '咖啡师' }).click()
    await page.getByRole('button', { name: '确认答案' }).click()
    await page.getByRole('button', { name: '下一题' }).click()
    for (const word of ['For', 'here', 'or', 'to', 'go?']) {
      const tile = page.locator('.tiles').getByRole('button', { name: word, exact: true })
      await tile.scrollIntoViewIfNeeded()
      await tile.click()
    }
    await expect(page.getByRole('button', { name: '确认答案' })).toBeEnabled()
    const footer = await page.locator('.focus-actions').boundingBox()
    expect(footer).not.toBeNull()
    expect(Math.round(footer!.y + footer!.height)).toBe(width === 360 ? 640 : 900)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBeTruthy()
    await page.screenshot({ path: path.join(screenshots, `quiz-sort-${width}.png`), animations: 'disabled' })
  })
}

test('long English content wraps inside the mobile learning viewport', async ({ page }) => {
  await mockApp(page)
  await page.setViewportSize({ width: 360, height: 640 })
  await page.goto('/learn/1/phrase')
  await expect(page.locator('.learn-card__en')).toBeVisible()
  await page.locator('.learn-card__en').evaluate((element) => {
    element.textContent = 'Antidisestablishmentarianism and a longer phrase that needs multiple lines without covering other content.'
  })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBeTruthy()
  const title = await page.locator('.learn-card__en').boundingBox()
  const translation = await page.locator('.learn-card__zh').boundingBox()
  expect(title!.y + title!.height).toBeLessThanOrEqual(translation!.y)
})

test('invalid or expired learning drafts start a fresh session', async ({ page }) => {
  await mockApp(page)
  await page.addInitScript(() => localStorage.setItem('easyspeak_learn_draft:1:word', JSON.stringify({
    savedAt: Date.now(), startTime: Date.now(), phase: 'quiz', exposureIndex: 0, quizIndex: 0, recallIndex: 0,
    quizQueue: [null], retryQueue: [], recallOrder: [1], attemptState: {}, masteryResults: {},
  })))
  await page.goto('/learn/1/word')
  await expect(page.getByText('barista', { exact: true })).toBeVisible()
  await expect(page.locator('.learn-steps .is-current')).toContainText('听与看')
})

test('PWA installation icons are actual PNG assets at every required size', async ({ request }) => {
  for (const name of ['icon-180.png', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png']) {
    const response = await request.get(`/icons/${name}`)
    expect(response.status()).toBe(200)
    expect(response.headers()['content-type']).toContain('image/png')
    expect([...((await response.body()).subarray(0, 4))]).toEqual([137, 80, 78, 71])
  }
})

test('single-tap lookup from an expanded phrase saves the word to the vocab book', async ({ page }) => {
  await mockApp(page)
  await page.goto('/detail/1')
  const phrase = page.locator('.phrase-card').first()
  await phrase.getByRole('button', { name: '展开', exact: true }).click()
  await phrase.locator('.word-lookup').filter({ hasText: /^For$/ }).first().click()
  const dialog = page.getByRole('dialog', { name: '词典 for', exact: true })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText('n. 咖啡师')).toBeVisible()

  // 加入收藏夹，按钮状态即时翻转
  await dialog.getByRole('button', { name: '加入收藏夹' }).click()
  await expect(dialog.getByRole('button', { name: '已在收藏夹' })).toBeVisible()
  await dialog.getByRole('button', { name: '关闭词典' }).click()
  await expect(dialog).toBeHidden()

  // 收藏夹单词页：内容词 + 查词条目各一行（重名），点查词那行
  await page.goto('/vocab?type=word')
  const row = page.getByRole('button', { name: '查看 for', exact: true })
  await expect(row).toHaveCount(1)
  await row.click()
  await expect(page.locator('.vocab-detail-pane .word-row__en')).toHaveText('for')
  await expect(page.locator('.vocab-detail-pane .fav-star.is-active')).toBeVisible()
})

test('phrase recall stage spells the phrase from word tiles', async ({ page }) => {
  await mockApp(page, { phraseStage4: true })
  await page.goto('/learn/1/phrase')

  // 曝光（等 0.5s 最短阅读时间）→ 进入阶段 2/3 测验
  await expect(page.locator('.focus-actions button')).toBeEnabled()
  await page.locator('.focus-actions button').click()
  for (let stage = 0; stage < 2; stage++) {
    await page.locator('.opt').filter({ hasText: '咖啡师' }).click()
    await page.locator('.focus-actions button').click()
    await page.locator('.focus-actions button').click()
  }

  // 第四阶段：词块拼写
  await expect(page.getByText('拼出这个短语')).toBeVisible()
  for (const w of ['For', 'here', 'or', 'to', 'go?']) {
    await page.locator('.tiles .tile:not([disabled])', { hasText: w }).click()
  }
  await page.locator('.focus-actions button').click()
  await expect(page.getByText('拼写正确')).toBeVisible()
  await page.locator('.focus-actions button').click()
  await expect(page.getByRole('button', { name: '去复习' })).toBeVisible()
})

test('historical content cannot start a new learn session', async ({ page }) => {
  await mockApp(page, { historicalLearn: true })
  await page.goto('/learn/1/word')
  await expect(page.getByText('历史内容不能重复学习')).toBeVisible()
  await page.getByRole('button', { name: '回今天学习' }).click()
  await expect(page).toHaveURL(/\/$/)
})

test('detail page shows view-only notice for historical content and the wall shows remaining progress', async ({ page }) => {
  await mockApp(page)
  // fixtures 内容日期固定为 2026-10-30，相对真实时钟是历史内容 → 仅可查看
  await page.goto('/detail/1')
  await expect(page.getByText('历史内容仅支持查看，每天的内容当天学')).toBeVisible()
  await expect(page.getByRole('button', { name: '回今天学习' })).toBeVisible()
  await expect(page.getByRole('button', { name: '学短语' })).toHaveCount(0)

  await page.goto('/achievement-wall')
  await expect(page.locator('.wall-tile')).toHaveCount(2)
  await expect(page.locator('.wall-tile.is-locked').filter({ hasText: '百词积累' })).toContainText('还差 60词')
  await expect(page.locator('.wall-tile.is-unlocked')).toContainText('已解锁')
})

test('home shows a clean check-in complete state instead of learned counts', async ({ page }) => {
  await mockApp(page, { todayDone: true })
  await page.goto('/')
  await expect(page.getByText('今日打卡完成')).toBeVisible()
  await expect(page.getByText('签到奖励 +6 分钟已到账')).toBeVisible()
  // 数字进度与统计行都不再出现
  await expect(page.locator('.mobile-lesson-progress')).toHaveCount(0)
  await expect(page.locator('.push-card__stats')).toHaveCount(0)
  await expect(page.locator('.rail-progress-row')).toHaveCount(0)
  await expect(page.getByRole('button', { name: '去复习' })).toBeVisible()
  await expect(page.getByRole('button', { name: '再练一遍' })).toBeVisible()
  // 学短语/学单词双入口不存在
  await expect(page.getByRole('button', { name: '学短语', exact: false })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '学单词', exact: false })).toHaveCount(0)
})

test('home shows check-in complete with optional word practice after completing phrases only', async ({ page }) => {
  await mockApp(page)
  await page.route('**/api/v1/daily/today', (route) => route.fulfill({
    json: {
      content,
      progress: { phrases_learned: 1, phrases_total: 1, words_learned: 0, words_total: 2 },
      review: { due_count: 0 },
      tomorrow: null,
      availability: 'available',
    },
  }))
  await page.route('**/api/v1/checkin/me', (route) => route.fulfill({
    json: {
      checked_in: true,
      today: '2026-12-09',
      streak_day: 1,
      reward_seconds: 300,
      next_reward_seconds: 360,
      reward_days: 7,
      checked_in_days: [{ date: '2026-12-09', streak_day: 1, reward_seconds: 300 }],
    },
  }))

  await page.goto('/')
  await expect(page.getByText('今日打卡完成')).toBeVisible()
  await expect(page.getByText('签到奖励 +5 分钟已到账')).toBeVisible()
  await expect(page.locator('.mobile-lesson-progress')).toHaveCount(0)
  const wordBtn = page.getByRole('button', { name: '加练今日单词（可选）' })
  await expect(wordBtn).toBeVisible()
  await wordBtn.click()
  await expect(page).toHaveURL(/\/learn\/1\/word/)
})

test('home explains the 09:00 release and today theme preview before content is available', async ({ page }) => {
  await mockApp(page, { beforeRelease: true })
  await page.goto('/')
  await expect(page.getByRole('region', { name: '本周学习打卡' })).toBeVisible()
  const lock = page.locator('.daily-lock')
  await expect(lock).toContainText('今日内容将在 09:00 推送')
  await expect(lock).toContainText('11月6日 09:00')
  await expect(lock).toContainText('推送前暂不可打卡')
  await expect(lock).toContainText('今日主题预览')
  await expect(lock).toContainText('咖啡馆与寒暄')
  await expect(lock).toContainText('Coffee & Small Talk')
  await expect(lock.getByRole('button', { name: '回顾昨日内容', exact: true })).toBeVisible()
  await expect(lock.getByRole('button', { name: '去复习', exact: true })).toBeVisible()
  await expect(page.getByRole('region', { name: '开启每日打卡提醒' })).toHaveCount(0)
  await expect(page.getByText('暂无内容')).toHaveCount(0)
  await expect(page.locator('.push-card')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /开始学习|查看主题|开始打卡/ })).toHaveCount(0)
})

test('home refreshes the locked state at the Shanghai release boundary', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-11-06T00:59:58Z') })
  await page.clock.pauseAt(new Date('2026-11-06T00:59:59Z'))
  await mockApp(page)
  let released = false
  await page.route('**/api/v1/daily/today', route => route.fulfill({ json: {
    content: released ? content : null,
    availability: released ? 'available' : 'before_release',
    release_at: '2026-11-06T01:00:00Z',
    progress: { phrases_total: 8, phrases_learned: 0, words_total: 16, words_learned: 0 },
    review: { due_count: 0 }, tomorrow: null,
  } }))
  await page.goto('/')
  await expect(page.locator('.daily-lock')).toBeVisible()
  released = true
  await page.clock.fastForward(1200)
  await expect(page.locator('.push-card')).toBeVisible()
  await expect(page.locator('.daily-lock')).toHaveCount(0)
})

test('a locked response arriving after release is refreshed once without a loop', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-11-06T00:59:57Z') })
  await page.clock.pauseAt(new Date('2026-11-06T00:59:58Z'))
  await mockApp(page)
  let ready = false
  let requests = 0
  let releaseResponse!: () => void
  const held = new Promise<void>(resolve => { releaseResponse = resolve })
  await page.route('**/api/v1/daily/today', async route => {
    requests++
    const locked = !ready
    if (locked) await held
    await route.fulfill({ json: {
      content: locked ? null : content,
      availability: locked ? 'before_release' : 'available',
      release_at: '2026-11-06T01:00:00Z',
      progress: { phrases_total: 8, phrases_learned: 0, words_total: 16, words_learned: 0 },
      review: { due_count: 0 }, tomorrow: null,
    } })
  })
  await page.goto('/')
  await expect.poll(() => requests).toBeGreaterThan(0)
  await page.clock.fastForward(3000)
  ready = true
  releaseResponse()
  await expect(page.locator('.daily-lock')).toBeVisible()
  await page.clock.runFor(200)
  await expect(page.locator('.push-card')).toBeVisible()
  const settled = requests
  await page.clock.fastForward(3000)
  expect(requests).toBe(settled)
})

test('expanded phrase and word examples share one detail treatment', async ({ page }, testInfo) => {
  await mockApp(page)
  await page.goto('/detail/1')
  await page.locator('.phrase-card').first().getByRole('button', { name: '展开', exact: true }).click()
  const phraseExample = page.locator('.phrase-card .vocab-example').first()
  await expect(phraseExample).toContainText('To go, please.')
  const phraseStyle = await phraseExample.evaluate((el) => {
    const style = getComputedStyle(el)
    return { padding: style.padding, radius: style.borderRadius, gap: style.rowGap }
  })
  await page.getByRole('button', { name: '单词 · 16' }).click()
  const word = page.locator('.word-row').filter({ has: page.getByRole('button', { name: 'barista', exact: true }) }).first()
  await word.getByRole('button', { name: '展开 barista', exact: true }).click()
  const wordExample = word.locator('.vocab-example')
  await expect(wordExample).toContainText('The barista remembers my order.')
  const wordStyle = await wordExample.evaluate((el) => {
    const style = getComputedStyle(el)
    return { padding: style.padding, radius: style.borderRadius, gap: style.rowGap }
  })
  expect(wordStyle).toEqual(phraseStyle)
  await page.screenshot({ path: testInfo.outputPath('shared-example-detail.png'), animations: 'disabled' })
})

test('detail page start button also follows real-time progress', async ({ page }) => {
  await mockApp(page)
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date())
  await page.route('**/api/v1/daily/content/1', (route) =>
    route.fulfill({ json: { ...content, date: today } }))
  // 短语已在本机完成并保存 → 详情页入口也应进单词，而不是回短语
  await page.addInitScript(() => localStorage.setItem('easyspeak_learn_result:1:phrase', JSON.stringify({
    progress: { content_id: 1, learn_type: 'phrase', items: [] },
    report: { content_id: 1, learn_type: 'phrase' },
    progressSaved: true, reportSaved: true, masteryResults: {}, attemptState: {},
  })))
  await page.goto('/detail/1')
  await page.getByRole('button', { name: '开始学习' }).click()
  await expect(page).toHaveURL(/\/learn\/1\/word/)
})

test('today detail page offers a single start-learning button', async ({ page }) => {
  await mockApp(page)
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date())
  await page.route('**/api/v1/daily/content/1', (route) =>
    route.fulfill({ json: { ...content, date: today } }))
  await page.goto('/detail/1')
  await expect(page.getByRole('button', { name: '开始学习' })).toBeVisible()
  await expect(page.getByRole('button', { name: '学短语', exact: false })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '学单词', exact: false })).toHaveCount(0)
})

test('home learning entry follows real-time progress across phrase and word', async ({ page }) => {
  await mockApp(page)
  // 1) 短语未学完（4/8）→ 从短语开始
  await page.goto('/')
  await page.getByRole('button', { name: '继续学习' }).click()
  await expect(page).toHaveURL(/\/learn\/1\/phrase/)

  // 2) 短语已完成并保存（服务器进度仍是旧值 4/8）→ 直接进单词。
  // 真实路径里保存成功会删掉短语草稿，这里同步清掉场景 1 进页时写入的 exposure 草稿
  await page.addInitScript(() => {
    localStorage.removeItem('easyspeak_learn_draft:1:phrase')
    localStorage.removeItem('easyspeak_activity:v2:local:learn-draft:1:phrase')
    localStorage.setItem('easyspeak_learn_result:1:phrase', JSON.stringify({
      progress: { content_id: 1, learn_type: 'phrase', items: [] },
      report: { content_id: 1, learn_type: 'phrase' },
      progressSaved: true, reportSaved: true, masteryResults: {}, attemptState: {},
    }))
  })
  await page.goto('/')
  await page.getByRole('button', { name: '继续学习' }).click()
  await expect(page).toHaveURL(/\/learn\/1\/word/)

  // 3) 单词学到一半退出 → 继续单词
  await page.addInitScript(() => {
    localStorage.removeItem('easyspeak_learn_draft:1:phrase')
    localStorage.removeItem('easyspeak_activity:v2:local:learn-draft:1:phrase')
    localStorage.setItem('easyspeak_learn_draft:1:word', JSON.stringify({
    savedAt: Date.now(), startTime: Date.now(), phase: 'exposure', exposureIndex: 0,
    quizQueue: [{ item: { id: 1 }, stage: 2 }], quizIndex: 0, retryQueue: [],
      attemptState: {}, recallOrder: [1], recallIndex: 0, masteryResults: {},
    }))
  })
  await page.goto('/')
  await page.getByRole('button', { name: '继续上次学习' }).click()
  await expect(page).toHaveURL(/\/learn\/1\/word/)
  await expect(page.getByText('已恢复上次学习进度')).toBeVisible()

  // 4) 短语已完成（服务器进度 8/8）但残留短语草稿（如报告页「再学一遍」后中途退出）
  //    → 草稿视为过期，入口指向单词，不再把用户拉回去重学短语
  await page.route('**/api/v1/daily/today', (route) =>
    route.fulfill({ json: {
      content,
      progress: { phrases_total: 8, phrases_learned: 8, words_total: 16, words_learned: 8 },
      review: { due_count: 12 }, tomorrow: { theme_zh: '城市漫步', theme_en: 'A Walk in the City', category_zh: '旅行出行' },
    } }))
  await page.addInitScript(() => {
    localStorage.removeItem('easyspeak_learn_draft:1:word')
    localStorage.removeItem('easyspeak_activity:v2:local:learn-draft:1:word')
    localStorage.setItem('easyspeak_learn_draft:1:phrase', JSON.stringify({
      savedAt: Date.now(), startTime: Date.now(), phase: 'exposure', exposureIndex: 0,
      quizQueue: [{ item: { id: 1 }, stage: 2 }], quizIndex: 0, retryQueue: [],
      attemptState: {}, recallOrder: [1], recallIndex: 0, masteryResults: {},
    }))
  })
  await page.goto('/')
  await expect(page.getByRole('button', { name: '继续上次学习' })).toHaveCount(0)
  await page.getByRole('button', { name: '继续学习' }).click()
  await expect(page).toHaveURL(/\/learn\/1\/word/)
})

test('completed learn type shows done state instead of restarting', async ({ page }) => {
  await mockApp(page, { alreadyCompleted: true })
  // 入口误判（旧缓存/换设备）把已学完的类型当成新会话 → 提示已学完，不再从头开始
  await page.goto('/learn/1/phrase')
  await expect(page.getByText('今天已学完短语')).toBeVisible()
  // 「再练一遍」带 practice 参数 → 正常开新会话
  await page.getByRole('button', { name: '再练一遍' }).click()
  await expect(page).toHaveURL(/\/learn\/1\/phrase\?practice=1/)
  await expect(page.locator('.learn-card')).toBeVisible()
})

test('top-left back buttons are uniformly inline in Navbar across secondary pages', async ({ page }) => {
  await mockApp(page)
  const paths = ['/learn/1/word', '/detail/1', '/settings', '/conversation', '/conversation/history', '/recharge']
  for (const width of [390, 1280] as const) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
    for (const path of paths) {
      await page.goto(path)
      const btn = page.locator('.navbar__back')
      await expect(btn).toBeVisible()
      expect(await btn.evaluate((el) => getComputedStyle(el).position)).not.toBe('fixed')
      const layout = await page.evaluate(() => {
        const b = document.querySelector('.navbar__back')!.getBoundingClientRect()
        const h = (document.querySelector('.navbar__heading') ?? document.querySelector('.navbar__title'))!.getBoundingClientRect()
        return {
          btnRight: b.right,
          titleLeft: h.left,
          dy: Math.abs((b.y + b.height / 2) - (h.y + h.height / 2)),
        }
      })
      expect(layout.btnRight).toBeLessThanOrEqual(layout.titleLeft + 1)
      expect(layout.dy).toBeLessThanOrEqual(4)
    }
  }
})

test('spelling correct plays the sfx then the phrase without an extra pause', async ({ page }) => {
  await mockApp(page, { phraseStage4: true })
  await page.addInitScript(() => {
    const marks: { path: string; t: number }[] = []
    Object.defineProperty(window, '__audioPlaybackMarks', { value: marks })
    const originalPlay = HTMLMediaElement.prototype.play
    HTMLMediaElement.prototype.play = function () {
      const path = new URL(this.currentSrc || this.src, location.href).pathname
      marks.push({ path, t: performance.now() })
      this.addEventListener('ended', () => marks.push({ path: `${path}:ended`, t: performance.now() }), { once: true, capture: true })
      return originalPlay.call(this)
    }
  })
  const playbackMarks = () => page.evaluate(() =>
    (window as typeof window & { __audioPlaybackMarks: { path: string; t: number }[] }).__audioPlaybackMarks)
  await page.goto('/learn/1/phrase')
  await expect(page.locator('.focus-actions button')).toBeEnabled()
  await page.locator('.focus-actions button').click()
  for (let stage = 0; stage < 2; stage++) {
    await page.locator('.opt').filter({ hasText: '咖啡师' }).click()
    await page.locator('.focus-actions button').click()
    await page.locator('.focus-actions button').click()
  }
  await expect(page.getByText('拼出这个短语')).toBeVisible()
  for (const w of ['For', 'here', 'or', 'to', 'go?']) {
    await page.locator('.tiles .tile:not([disabled])', { hasText: w }).click()
  }
  await page.locator('.focus-actions button').click()
  await expect(page.getByText('拼写正确')).toBeVisible()
  const sfxAt = (await playbackMarks()).filter((mark) => mark.path === '/audio/correct-20261110.mp3').at(-1)!.t
  // Prefetch and cache hits are not playback: observe actual play() calls.
  await expect.poll(async () => (await playbackMarks())
    .filter((mark) => mark.path === '/api/v1/tts' && mark.t > sfxAt).length).toBeGreaterThan(0)
  const speakAt = (await playbackMarks()).find((mark) => mark.path === '/api/v1/tts' && mark.t > sfxAt)!.t
  await expect.poll(async () => (await playbackMarks())
    .filter((mark) => mark.path === '/audio/correct-20261110.mp3:ended' && mark.t > sfxAt).length).toBeGreaterThan(0)
  const endedAt = (await playbackMarks()).find((mark) => mark.path === '/audio/correct-20261110.mp3:ended' && mark.t > sfxAt)!.t
  expect(speakAt - sfxAt).toBeGreaterThanOrEqual(350)
  expect(speakAt - sfxAt).toBeLessThan(850)
  expect(speakAt).toBeLessThan(endedAt)
})

/** 走到单词拼写（第四阶段）的公共路径：曝光 → 2/3 阶段全对 → 回忆 */
async function gotoWordSpelling(page: import('@playwright/test').Page, word = 'barista') {
  await mockApp(page, { wordStage4: true })
  if (word !== 'barista') {
    await page.route('**/api/v1/learn/session', (route) => route.fulfill({ json: {
      session_id: 'long-word-spelling', learn_type: 'word', theme_zh: content.theme_zh, theme_en: content.theme_en,
      total_items: 1, batch_size: 1,
      items: [{
        ...content.words[0], type: 'word', word,
        stage2_quiz: { question: '选择正确释义', options: choice.options, answer: 'A' },
        stage3_quiz: { question: '在咖啡馆工作的专业人员是？', options: choice.options, answer: 'A' },
        stage4_quiz: {
          type: 'letter_select', prompt: content.words[0].meaning,
          word_tiles: [...word, 'x', 'k'], correct_phrase: word,
        },
      }],
    } }))
  }
  await page.goto('/learn/1/word')
  await page.locator('.focus-actions button').click()
  for (let stage = 0; stage < 2; stage++) {
    await page.locator('.opt').filter({ hasText: '咖啡师' }).click()
    await page.locator('.focus-actions button').click()
    await page.locator('.focus-actions button').click()
  }
  await expect(page.getByText('拼出这个单词')).toBeVisible()
}

test('word spelling accepts keyboard input with backspace and enter', async ({ page }) => {
  await gotoWordSpelling(page)
  await expect(page.getByText('支持键盘输入')).toBeVisible()
  // 打错一个字母（x 是干扰词块）→ 退格删掉 → 补上正确字母 → 回车提交
  await page.keyboard.type('baristx')
  await expect(page.locator('.slot').nth(6)).toHaveText('x')
  await page.keyboard.press('Backspace')
  await expect(page.locator('.slot').nth(6)).toHaveText('')
  await page.keyboard.type('a')
  await page.keyboard.press('Enter')
  await expect(page.getByText('拼写正确')).toBeVisible()
})

test('word spelling hint fills the next correct letter', async ({ page }) => {
  await gotoWordSpelling(page)
  await page.getByRole('button', { name: '提示' }).click()
  await page.getByRole('button', { name: '提示' }).click()
  await expect(page.locator('.slot').nth(0)).toHaveText('b')
  await expect(page.locator('.slot').nth(1)).toHaveText('a')
})

for (const width of [360, 390]) {
  test(`mobile word spelling keeps every letter on one line at ${width}px`, async ({ page }) => {
    const word = 'serendipity'
    await page.setViewportSize({ width, height: 844 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await gotoWordSpelling(page, word)
    await page.keyboard.type(word)
    const layout = await page.locator('.slots--letters').evaluate((el) => {
      const slots = [...el.querySelectorAll('.slot')].map((slot) => slot.getBoundingClientRect())
      const container = el.getBoundingClientRect()
      const style = getComputedStyle(el)
      return {
        rows: new Set(slots.map((slot) => Math.round(slot.top))).size,
        outside: slots.filter((slot) => slot.left < container.left || slot.right > container.right + 1).length,
        textOutside: [...el.querySelectorAll('.slot')].filter((slot) => slot.scrollWidth > slot.clientWidth + 1).length,
        // 字母格保持正方形（高度随宽度等比缩小），不退化成细长矩形
        nonSquare: slots.filter((r) => Math.abs(r.width - r.height) > 1).length,
        pageWidth: document.documentElement.scrollWidth,
        viewportWidth: innerWidth,
        display: style.display,
        columns: style.gridTemplateColumns.split(' ').length,
      }
    })
    expect(layout.display).toBe('grid')
    expect(layout.columns).toBe(word.length)
    expect(layout.rows).toBe(1)
    expect(layout.outside).toBe(0)
    expect(layout.textOutside).toBe(0)
    expect(layout.nonSquare).toBe(0)
    expect(layout.pageWidth).toBeLessThanOrEqual(layout.viewportWidth + 1)
  })
}

test('word spelling skip behaves like a wrong answer', async ({ page }) => {
  await gotoWordSpelling(page)
  await page.getByRole('button', { name: '跳过' }).click()
  await expect(page.getByText('再看看')).toBeVisible()
  await expect(page.locator('.feedback .serif')).toHaveText('barista')
  await page.locator('.focus-actions button').click()
  // 唯一一项跳过（mastery=0）→ 直接进报告页
  await expect(page.getByText('今日打卡完成')).toBeVisible()
})

test('exposure card prefetches example audio without clicking', async ({ page }) => {
  await mockApp(page)
  await page.route('**/api/v1/learn/session', (route) => {
    const quiz = { question: '选择正确释义', options: choice.options, answer: 'A' }
    const first = { ...content.words[0], type: 'word', stage2_quiz: quiz, stage3_quiz: quiz }
    const second = {
      ...content.words[1], type: 'word', example: 'An espresso starts my morning.',
      stage2_quiz: quiz, stage3_quiz: quiz,
    }
    return route.fulfill({ json: {
      session_id: 'two-items', learn_type: 'word', theme_zh: content.theme_zh, theme_en: content.theme_en,
      total_items: 2, batch_size: 2, items: [first, second],
    } })
  })
  const requested: string[] = []
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (url.pathname === '/api/v1/tts') requested.push(url.searchParams.get('text') ?? '')
  })
  await page.goto('/learn/1/word')
  await expect(page.locator('.learn-card__en')).toBeVisible()
  // 挂载即发生：词条自动发音 + 例句预加载（preload），用户没点任何发音按钮
  await expect.poll(() => requested).toContain('barista')
  // cleanTtsText preserves single trailing periods for natural falling intonation.
  await expect.poll(() => requested).toContain('The barista remembers my order.')
  await expect.poll(() => requested).toContain('espresso')
  await expect.poll(() => requested).toContain('An espresso starts my morning.')
})

test('cleanTtsText preserves terminal punctuation and ttsUrl encodes dynamic tier only', async ({ page }) => {
  await mockApp(page)
  await page.goto('/')
  const result = await page.evaluate(async () => {
    const { cleanTtsText, ttsUrl } = await import('/src/lib/audio.ts')
    return {
      period: cleanTtsText('The barista remembers my order.'),
      question: cleanTtsText('Do I need to fast?'),
      bang: cleanTtsText('Nice job!'),
      ellipsisDots: cleanTtsText('Wait for it...'),
      ellipsisUnicode: cleanTtsText('Wait for it…'),
      slash: cleanTtsText('Go ahead. / Move forward.'),
      urlDefault: ttsUrl('Find a way forward.'),
      urlFixed: ttsUrl('Find a way forward.', 2, undefined, 'fixed'),
      urlDynamic: ttsUrl('Find a way forward.', 2, undefined, 'dynamic'),
    }
  })
  expect(result.period).toBe('The barista remembers my order.')
  expect(result.question).toBe('Do I need to fast?')
  expect(result.bang).toBe('Nice job!')
  expect(result.ellipsisDots).toBe('Wait for it')
  expect(result.ellipsisUnicode).toBe('Wait for it')
  expect(result.slash).toBe('Go ahead.')
  expect(result.urlFixed).toBe(result.urlDefault)
  expect(result.urlDefault).not.toContain('tier=')
  expect(result.urlDynamic).toContain('tier=dynamic')
})

test('home with zero learning progress keeps the start label', async ({ page }) => {
  await mockApp(page)
  await page.route('**/api/v1/daily/today', (route) => route.fulfill({ json: {
    content,
    progress: { phrases_total: 8, phrases_learned: 0, words_total: 16, words_learned: 0 },
    review: { due_count: 0 }, tomorrow: null, availability: 'available',
  } }))
  await page.goto('/')
  await expect(page.getByRole('button', { name: '开始学习', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '继续学习', exact: true })).toHaveCount(0)
})

test('audio prefetch consumes bodies, deduplicates success and retries failure', async ({ page }) => {
  await mockApp(page)
  await page.goto('/practice/quiz')
  await page.evaluate(() => {
    Object.assign(window, { prefetchProof: { successCalls: 0, successReads: 0, retryCalls: 0 } })
  })
  await page.evaluate(async () => {
    const { prefetchTts } = await import('/src/lib/audio.ts')
    const nativeFetch = window.fetch.bind(window)
    const state = (window as typeof window & { prefetchProof: { successCalls: number; successReads: number; retryCalls: number } }).prefetchProof
    window.fetch = async (input, init) => {
      const url = String(input)
      if (url.includes('prefetch-body-proof')) {
        state.successCalls++
        const response = new Response(new Uint8Array([1, 2, 3]), { status: 200 })
        const read = response.arrayBuffer.bind(response)
        response.arrayBuffer = () => { state.successReads++; return read() }
        return response
      }
      if (url.includes('prefetch-retry-proof')) {
        state.retryCalls++
        return new Response(state.retryCalls === 1 ? 'failed' : 'ok', { status: state.retryCalls === 1 ? 503 : 200 })
      }
      return nativeFetch(input, init)
    }
    prefetchTts('prefetch-body-proof')
    prefetchTts('prefetch-retry-proof')
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  await expect.poll(() => page.evaluate(() => (window as typeof window & { prefetchProof: { successReads: number } }).prefetchProof.successReads)).toBe(1)
  await expect.poll(() => page.evaluate(() => (window as typeof window & { prefetchProof: { retryCalls: number } }).prefetchProof.retryCalls)).toBe(1)
  await page.evaluate(async () => {
    const { prefetchTts } = await import('/src/lib/audio.ts')
    prefetchTts('prefetch-body-proof')
    prefetchTts('prefetch-retry-proof')
  })
  await expect.poll(() => page.evaluate(() => (window as typeof window & { prefetchProof: { retryCalls: number } }).prefetchProof.retryCalls)).toBe(2)
  expect(await page.evaluate(() => (window as typeof window & { prefetchProof: { successCalls: number } }).prefetchProof.successCalls)).toBe(1)
})

test('audio prefetch deduplicates URLs waiting behind the concurrency limit', async ({ page }) => {
  await mockApp(page)
  await page.goto('/practice/quiz')
  await page.evaluate(async () => {
    const { prefetchTts } = await import('/src/lib/audio.ts')
    const releases: Array<() => void> = []
    Object.assign(window, { prefetchQueueProof: { queuedCalls: 0, releases } })
    const nativeFetch = window.fetch.bind(window)
    window.fetch = async (input, init) => {
      const url = String(input)
      if (url.includes('prefetch-blocker')) {
        await new Promise<void>((resolve) => releases.push(resolve))
        return new Response(' blocker', { status: 200 })
      }
      if (url.includes('prefetch-queued-proof')) {
        const state = (window as typeof window & { prefetchQueueProof: { queuedCalls: number } }).prefetchQueueProof
        state.queuedCalls++
        return new Response('queued', { status: 200 })
      }
      return nativeFetch(input, init)
    }
    prefetchTts('prefetch-blocker-one')
    prefetchTts('prefetch-blocker-two')
    prefetchTts('prefetch-queued-proof')
    prefetchTts('prefetch-queued-proof')
  })
  expect(await page.evaluate(() => (window as typeof window & { prefetchQueueProof: { queuedCalls: number } }).prefetchQueueProof.queuedCalls)).toBe(0)
  await page.evaluate(() => {
    const state = (window as typeof window & { prefetchQueueProof: { releases: Array<() => void> } }).prefetchQueueProof
    state.releases.forEach((release) => release())
  })
  await expect.poll(() => page.evaluate(() =>
    (window as typeof window & { prefetchQueueProof: { queuedCalls: number } }).prefetchQueueProof.queuedCalls)).toBe(1)
})

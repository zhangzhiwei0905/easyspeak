import { expect, test } from '@playwright/test'
import { content, mockApp } from './fixtures'

test('settings audio controls persist and attenuate loud correct SFX', async ({ page }) => {
  await mockApp(page)
  await page.addInitScript(() => {
    const plays: { src: string; volume: number }[] = []
    Object.assign(window, { sfxPlayLog: plays })
    const origPlay = HTMLMediaElement.prototype.play
    HTMLMediaElement.prototype.play = function () {
      plays.push({ src: this.currentSrc || this.src, volume: this.volume })
      return Promise.resolve().catch(() => origPlay.call(this))
    }
  })

  await page.goto('/settings')
  const sfxSwitch = page.getByRole('switch', { name: '答对答错音效' })
  const muteSwitch = page.getByRole('switch', { name: '跟随手机静音键' })
  const sfxSlider = page.getByLabel('音效音量')
  const masterSlider = page.getByLabel('整体音量')

  await expect(sfxSwitch).toHaveAttribute('aria-checked', 'true')
  await expect(muteSwitch).toHaveAttribute('aria-checked', 'true')
  await expect(sfxSlider).toHaveValue('60')
  await expect(masterSlider).toHaveValue('85')

  await page.getByRole('button', { name: '试听' }).click()
  await expect.poll(async () => page.evaluate(() => (
    window as unknown as { sfxPlayLog: { src: string; volume: number }[] }
  ).sfxPlayLog.length)).toBeGreaterThan(0)

  const firstPlay = await page.evaluate(() => (
    window as unknown as { sfxPlayLog: { src: string; volume: number }[] }
  ).sfxPlayLog.at(-1)!)
  expect(firstPlay.src).toContain('correct-20261110.mp3')
  // Default master(0.85) * sfx(0.60) * clipTrim(0.30) = 0.153
  expect(firstPlay.volume).toBeLessThan(0.25)

  await sfxSlider.fill('40')
  await masterSlider.fill('70')
  await muteSwitch.click()
  await sfxSwitch.click()

  await page.reload()
  await expect(page.getByRole('switch', { name: '答对答错音效' })).toHaveAttribute('aria-checked', 'false')
  await expect(page.getByRole('switch', { name: '跟随手机静音键' })).toHaveAttribute('aria-checked', 'false')
  await expect(page.getByLabel('音效音量')).toHaveValue('40')
  await expect(page.getByLabel('整体音量')).toHaveValue('70')
})

test('email OTP login opens difficulty onboarding modal for new users', async ({ page }) => {
  await mockApp(page, { auth: false })
  let savedPref: { difficulty_preference: string } | null = null
  let loggedInEmail = ''

  await page.route('**/api/v1/**', async (route) => {
    const req = route.request()
    const url = new URL(req.url())
    const path = url.pathname.replace('/api/v1', '')
    const json = (data: unknown, status = 200) => route.fulfill({ status, json: data })

    if (path === '/auth/email/send') {
      const body = req.postDataJSON() as { email: string }
      return json({ ok: true, registered: false, email: body.email })
    }
    if (path === '/auth/email/login') {
      const body = req.postDataJSON() as { email: string; code: string }
      loggedInEmail = body.email
      return json({
        token: 'email-jwt-token',
        openid: 'email:abc123def456',
        email: body.email,
        is_new_user: true,
        needs_onboarding: true,
        difficulty_preference: 'intermediate',
      })
    }
    if (path === '/auth/me') {
      return json({
        authenticated: true,
        openid: 'email:abc***456',
        email: 'le***@163.com',
        account_type: 'email',
        difficulty_preference: savedPref?.difficulty_preference ?? 'intermediate',
        cefr_level: savedPref?.difficulty_preference === 'beginner' ? 'A1-A2' : 'B1-B2',
        needs_onboarding: savedPref === null,
      })
    }
    if (path === '/user/preferences' && req.method() === 'PUT') {
      savedPref = req.postDataJSON() as { difficulty_preference: string }
      return json({
        difficulty_preference: savedPref.difficulty_preference,
        cefr_level: savedPref.difficulty_preference === 'beginner' ? 'A1-A2' : 'B1-B2',
        onboarding_completed: true,
        needs_onboarding: false,
      })
    }
    return route.fallback()
  })

  await page.goto('/')
  await page.getByRole('tab', { name: '邮箱' }).click()
  await page.getByLabel('邮箱').fill('Learner@163.com')
  await page.getByRole('button', { name: '获取验证码' }).click()

  await expect(page.getByRole('heading', { name: '输入验证码' })).toBeVisible()
  const cells = page.locator('.gate-otp__cell')
  for (let i = 0; i < 6; i++) {
    await cells.nth(i).fill(String(i + 1))
  }

  const onboarding = page.getByRole('dialog', { name: '选择每日推送难度' })
  await expect(onboarding).toBeVisible({ timeout: 5000 })
  await onboarding.getByRole('radio', { name: /初级/ }).click()
  await onboarding.getByRole('button', { name: '确认并开始学习' }).click()

  await expect(onboarding).toBeHidden()
  expect(loggedInEmail).toBe('learner@163.com')
  expect(savedPref).toEqual({ difficulty_preference: 'beginner' })
})

test('admin workspace renders CEFR difficulty pills, filters, and same-day batch approve', async ({ page }) => {
  await mockApp(page)
  await page.addInitScript(() => localStorage.setItem('easyspeak_admin_key', 'workspace-test'))
  const adminRequests: { path: string; method: string; query: string; body?: unknown }[] = []

  const revisions = [
    {
      id: 'rev-1', date: '2026-11-20', difficulty: 'beginner', cefr_level: 'A1-A2',
      theme_zh: '机场登机', status: 'pending', category: 'travel', category_zh: '旅行出行',
      phrase_count: 10, word_count: 10, created_at: '2026-11-18T01:00:00Z',
      release_at: '2026-11-20T01:00:00Z', reviewed_at: null, released_at: null, content_id: null,
    },
    {
      id: 'rev-2', date: '2026-11-20', difficulty: 'advanced', cefr_level: 'C1-C2',
      theme_zh: '机场登机', status: 'pending', category: 'travel', category_zh: '旅行出行',
      phrase_count: 10, word_count: 10, created_at: '2026-11-18T01:05:00Z',
      release_at: '2026-11-20T01:00:00Z', reviewed_at: null, released_at: null, content_id: null,
    },
    {
      id: 'rev-3', date: '2026-11-21', difficulty: 'intermediate', cefr_level: 'B1-B2',
      theme_zh: '咖啡点单', status: 'approved', category: 'daily', category_zh: '日常生活',
      phrase_count: 10, word_count: 10, created_at: '2026-11-19T01:00:00Z',
      release_at: '2026-11-21T01:00:00Z', reviewed_at: '2026-11-19T02:00:00Z', released_at: null, content_id: 2,
    },
  ]

  const libraryItems = [
    {
      id: 1, date: '2026-11-20', difficulty: 'beginner', cefr_level: 'A1-A2',
      theme_zh: '机场登机', theme_en: 'Airport Boarding', category: 'travel', category_zh: '旅行出行',
      state: 'public', publication_state: 'published', release_at: '2026-11-20T01:00:00Z',
      reviewed_at: '2026-11-19T02:00:00Z', phrase_count: 10, word_count: 10,
    },
    {
      id: 2, date: '2026-11-20', difficulty: 'advanced', cefr_level: 'C1-C2',
      theme_zh: '机场登机', theme_en: 'Airport Boarding', category: 'travel', category_zh: '旅行出行',
      state: 'public', publication_state: 'published', release_at: '2026-11-20T01:00:00Z',
      reviewed_at: '2026-11-19T02:00:00Z', phrase_count: 10, word_count: 10,
    },
  ]

  await page.route('**/api/v1/admin/**', (route) => {
    const req = route.request()
    const url = new URL(req.url())
    const path = url.pathname
    const body = req.method() === 'POST' ? req.postDataJSON() : undefined
    adminRequests.push({ path, method: req.method(), query: url.search, body })
    const json = (data: unknown, status = 200) => route.fulfill({ status, json: data })

    if (path.endsWith('/autofill')) return json({ enabled: true, running: false, runway_days: 4, missing_count: 0, last_run: null, last_result: null })
    if (path.endsWith('/generate/issues')) return json({ items: [], total: 0, page: 1, pages: 1, size: 1, failed_count: 0, running_count: 0 })
    if (path.endsWith('/users/new-summary')) return json({ new_count: 0, today_count: 0 })
    if (path.endsWith('/content/categories')) return json([{ key: 'travel', label: '旅行出行' }])
    if (path.endsWith('/content/revisions/batch-review')) {
      return json({ action: 'publish', updated_count: 2, failed_count: 0, updated_ids: ['rev-1', 'rev-2'], failed: [] })
    }
    if (path.endsWith('/content/revisions')) {
      const diff = url.searchParams.get('difficulty')
      const filtered = diff ? revisions.filter((r) => r.difficulty === diff) : revisions
      return json({ items: filtered, total: filtered.length, page: 1 })
    }
    if (path.endsWith('/content/library')) {
      const diff = url.searchParams.get('difficulty')
      const filtered = diff ? libraryItems.filter((item) => item.difficulty === diff) : libraryItems
      return json({ items: filtered, total: filtered.length, page: 1, size: 10, pages: 1 })
    }
    if (/\/content\/day\//.test(path)) {
      const diff = url.searchParams.get('difficulty') || 'beginner'
      return json({
        ...content,
        date: '2026-11-20',
        difficulty: diff,
        cefr_level: diff === 'advanced' ? 'C1-C2' : diff === 'beginner' ? 'A1-A2' : 'B1-B2',
        available_difficulties: ['beginner', 'advanced'],
      })
    }
    return json({ detail: 'not mocked' }, 404)
  })

  await page.goto('/admin')
  await expect(page.locator('.admin-review__row')).toHaveCount(3)
  await expect(page.locator('.admin-review__row').nth(0)).toContainText('A1–A2 · 初级')
  await expect(page.locator('.admin-review__row').nth(1)).toContainText('C1–C2 · 高级')
  await expect(page.locator('.admin-review__row').nth(2)).toContainText('B1–B2 · 中级')
  await expect(page.locator('.admin-review-date-bar')).toContainText('2026-11-20 · 同日 2 档待审核')

  await page.getByRole('button', { name: '该日全部通过' }).click()
  const batchCall = adminRequests.find((r) => r.path.endsWith('/content/revisions/batch-review'))
  expect(batchCall?.body).toEqual({ ids: ['rev-1', 'rev-2'], action: 'publish' })

  await page.getByLabel('难度筛选').selectOption('beginner')
  await expect(page.locator('.admin-review__row')).toHaveCount(1)

  await page.getByRole('tab', { name: '内容库', exact: true }).click()
  const thead = page.locator('.admin-library__table thead')
  await expect(thead).toContainText('难度')
  await expect(thead).not.toContainText('状态')
  await page.getByLabel('难度', { exact: true }).selectOption('advanced')
  await expect(page.locator('.admin-library__table tbody tr')).toHaveCount(1)
  await expect(page.locator('.admin-library__table tbody tr')).toContainText('C1–C2 · 高级')
})

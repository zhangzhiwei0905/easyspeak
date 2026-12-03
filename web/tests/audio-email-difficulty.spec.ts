import { expect, test } from '@playwright/test'
import { content, mockApp } from './fixtures'

test('settings omits sound controls while audio loudness is normalized relative to TTS', async ({ page }) => {
  await mockApp(page)
  await page.goto('/')
  await expect(page.locator('.difficulty-pill')).toBeVisible()
  await expect(page.getByRole('group', { name: '切换推送难度' })).toHaveCount(0)

  await page.goto('/settings')
  await expect(page.getByText('声音设置')).toHaveCount(0)
  await expect(page.getByRole('radiogroup', { name: '推送难度' })).toBeVisible()

  const gains = await page.evaluate(async () => {
    const mod = await import('/src/lib/audio.ts')
    return {
      tts: mod.effectiveTtsVolume(),
      correct: mod.effectiveSfxVolume('correct'),
      wrong: mod.effectiveSfxVolume('wrong'),
      completion: mod.effectiveSfxVolume('completion'),
    }
  })
  expect(gains).toEqual({ tts: 1, correct: 0.22, wrong: 1, completion: 0.38 })
})

test('email OTP login opens 3-step level survey modal and submits scenarios', async ({ page }) => {
  await mockApp(page, { auth: false })
  let savedPref: {
    difficulty_preference: string
    learning_scenarios?: string[]
    survey_version?: string
  } | null = null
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
      savedPref = req.postDataJSON() as {
        difficulty_preference: string
        learning_scenarios?: string[]
        survey_version?: string
      }
      return json({
        difficulty_preference: savedPref.difficulty_preference,
        cefr_level: savedPref.difficulty_preference === 'beginner' ? 'A1-A2' : 'B1-B2',
        onboarding_completed: true,
        needs_onboarding: false,
        learning_scenarios: savedPref.learning_scenarios ?? [],
        survey_completed: true,
        survey_version: savedPref.survey_version ?? 'v1',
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
  // Check card does not horizontally overflow even on compact mobile
  const noOverflow = await onboarding.locator('.onboarding-card').evaluate(
    (el) => el.scrollWidth <= el.clientWidth + 1,
  )
  expect(noOverflow).toBe(true)
  // Step 1: learning scenarios
  await expect(onboarding).toContainText('1 / 3')
  await onboarding.getByRole('button', { name: /日常出行与生活沟通/ }).click()
  await onboarding.getByRole('button', { name: /追剧看电影积累地道表达/ }).click()
  await onboarding.getByRole('button', { name: '下一步：看看表达难度' }).click()

  // Step 2: real sample calibration
  await expect(onboarding).toContainText('2 / 3')
  await onboarding.getByRole('tab', { name: '职场会议' }).click()
  await onboarding.getByRole('radio', { name: /A1–A2/ }).click()
  await onboarding.getByRole('button', { name: '查看我的推荐等级' }).click()

  // Step 3: confirm recommended tier
  await expect(onboarding).toContainText('3 / 3')
  const beginnerTier = onboarding.getByRole('radio', { name: /初级/ })
  await expect(beginnerTier).toContainText('测评推荐')
  await onboarding.getByRole('button', { name: '确认并完成设置' }).click()

  await expect(onboarding).toBeHidden()
  expect(loggedInEmail).toBe('learner@163.com')
  expect(savedPref).toEqual({
    difficulty_preference: 'beginner',
    learning_scenarios: ['daily', 'drama'],
    survey_version: 'v1',
  })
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
    {
      id: 'rev-4', date: '2026-11-21', difficulty: 'beginner', cefr_level: 'A1-A2',
      theme_zh: '咖啡点单', status: 'pending', category: 'daily', category_zh: '日常生活',
      phrase_count: 10, word_count: 10, created_at: '2026-11-19T01:05:00Z',
      release_at: '2026-11-21T01:00:00Z', reviewed_at: null, released_at: null, content_id: null,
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
    if (path.endsWith('/users/mark-seen')) return json({ ok: true })
    if (path.endsWith('/users')) {
      return json({
        total: 3,
        new_count: 0,
        today_count: 1,
        last_seen_at: '2026-12-03T00:00:00Z',
        survey_summary: {
          total_users: 3,
          completed_count: 2,
          skipped_count: 1,
          pending_count: 0,
          difficulty_counts: { beginner: 1, intermediate: 1, advanced: 0 },
          scenario_counts: { daily: 2, work: 1, drama: 1, study: 0, habit: 0 },
        },
        items: [
          {
            user_id: 'email:u1',
            openid: 'email:u1',
            phone: null,
            email: 'u1@163.com',
            account_type: 'email',
            account_label: 'u1@163.com',
            difficulty_preference: 'beginner',
            balance_seconds: 900,
            nickname: 'Alice',
            created_at: '2026-12-03T01:00:00Z',
            study_streak: 2,
            total_study_days: 2,
            last_study_date: '2026-12-03',
            learned_items: 10,
            avg_mastery: 3.5,
            learn_sessions: 1,
            learn_seconds: 120,
            last_learn_at: '2026-12-03T01:10:00Z',
            quiz_answers: 5,
            last_quiz_at: '2026-12-03T01:10:00Z',
            review_count: 0,
            achievements: 1,
            learning_scenarios: ['daily', 'work'],
            survey_completed: true,
            survey_skipped: false,
          },
        ],
      })
    }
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
  await expect(page.locator('.admin-review__row')).toHaveCount(4)
  await expect(page.locator('.admin-review__row').nth(0)).toContainText('A1–A2 · 初级')
  await expect(page.locator('.admin-review__row').nth(1)).toContainText('C1–C2 · 高级')
  await expect(page.locator('.admin-review__row').nth(2)).toContainText('B1–B2 · 中级')
  await expect(page.locator('.admin-review-date-bar')).toHaveCount(2)
  await expect(page.locator('.admin-review-date-bar').nth(0)).toContainText('2026-11-20 · 共 2 档（2 档待审核）')
  await expect(page.locator('.admin-review-date-bar').nth(1)).toContainText('2026-11-21 · 共 2 档（1 档待审核）')

  // Verify the 2026-11-21 approved row sits AFTER the 2026-11-21 date bar in DOM order
  const orderOk = await page.evaluate(() => {
    const children = Array.from(document.querySelectorAll('.admin-review-list > *'))
    const idxBar21 = children.findIndex((el) => el.classList.contains('admin-review-date-bar') && el.textContent?.includes('2026-11-21'))
    const idxApproved21 = children.findIndex((el) => el.classList.contains('admin-review__row') && el.textContent?.includes('咖啡点单') && el.textContent?.includes('已审批未发布'))
    return idxBar21 >= 0 && idxApproved21 > idxBar21
  })
  expect(orderOk).toBe(true)

  await page.getByRole('button', { name: '该日全部通过' }).click()
  const batchCall = adminRequests.find((r) => r.path.endsWith('/content/revisions/batch-review'))
  expect(batchCall?.body).toEqual({ ids: ['rev-1', 'rev-2'], action: 'publish' })

  await page.getByLabel('难度筛选').selectOption('beginner')
  await expect(page.locator('.admin-review__row')).toHaveCount(2)

  await page.getByRole('tab', { name: '内容库', exact: true }).click()
  const thead = page.locator('.admin-library__table thead')
  await expect(thead).toContainText('难度')
  await expect(thead).not.toContainText('状态')
  await page.getByLabel('难度', { exact: true }).selectOption('advanced')
  await expect(page.locator('.admin-library__table tbody tr')).toHaveCount(1)
  await expect(page.locator('.admin-library__table tbody tr')).toContainText('C1–C2 · 高级')

  await page.getByRole('tab', { name: '用户管理' }).click()
  const surveyPanel = page.getByLabel('问卷与难度分布')
  await expect(surveyPanel).toBeVisible()
  await expect(surveyPanel).toContainText('已回收 2 / 3 人（完成率 67% · 跳过 1 · 待填写 0）')
  await expect(surveyPanel).toContainText('日常出行与生活沟通')
  await expect(surveyPanel).toContainText('2 人（100%）')
})

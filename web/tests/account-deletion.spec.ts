import { test, expect } from '@playwright/test'
import { mockApp } from './fixtures'

test('settings account deletion submits optional feedback, clears auth, and returns to login gate', async ({ page }) => {
  await mockApp(page)
  await page.addInitScript(() => {
    localStorage.setItem('easyspeak_phone', '13800001234')
    localStorage.setItem('easyspeak_email', 'alice@example.com')
  })

  let capturedBody: unknown = null
  await page.route('**/api/v1/user/account/delete', (route) => {
    capturedBody = route.request().postDataJSON()
    return route.fulfill({ json: { status: 'ok', deleted_at: '2026-12-25T06:20:00+00:00' } })
  })

  await page.goto('/settings')
  await page.getByRole('button', { name: '注销账号' }).click()

  const dialog = page.getByRole('dialog', { name: '注销账号' })
  await expect(dialog).toBeVisible()

  await dialog.getByRole('button', { name: '没时间坚持学习' }).click()
  await dialog.getByRole('button', { name: 'AI 对话时长或额度不够用' }).click()
  await dialog.getByLabel(/补充说明/).fill('工作太忙，先暂停一段时间')
  await dialog.getByRole('button', { name: '继续注销' }).click()

  const confirmDialog = page.getByRole('dialog', { name: '最后确认注销' })
  await expect(confirmDialog.getByText('已附带 2 项原因及补充说明，感谢你的意见')).toBeVisible()
  const confirmBtn = confirmDialog.getByRole('button', { name: '确认注销账号' })
  await expect(confirmBtn).toBeDisabled()

  await confirmDialog.getByRole('checkbox').check()
  await expect(confirmBtn).toBeEnabled()
  await confirmBtn.click()

  expect(capturedBody).toEqual({
    reasons: ['not_enough_time', 'quota_or_cost'],
    comment: '工作太忙，先暂停一段时间',
  })
  await expect(page.getByText('账号已注销，感谢使用 EasySpeak')).toBeVisible()
  const cleared = await page.evaluate(() => ({
    token: localStorage.getItem('easyspeak_token'),
    phone: localStorage.getItem('easyspeak_phone'),
    email: localStorage.getItem('easyspeak_email'),
  }))
  expect(cleared).toEqual({ token: null, phone: null, email: null })
})

test('settings account deletion allows skipping all optional feedback', async ({ page }) => {
  await mockApp(page)
  let capturedBody: unknown = null
  await page.route('**/api/v1/user/account/delete', (route) => {
    capturedBody = route.request().postDataJSON()
    return route.fulfill({ json: { status: 'ok', deleted_at: '2026-12-25T06:20:00+00:00' } })
  })

  await page.goto('/settings')
  await page.getByRole('button', { name: '注销账号' }).click()

  const dialog = page.getByRole('dialog', { name: '注销账号' })
  await dialog.getByRole('button', { name: '继续注销' }).click()
  const confirmDialog = page.getByRole('dialog', { name: '最后确认注销' })
  await expect(confirmDialog.getByText('未填写反馈，可直接注销')).toBeVisible()
  await confirmDialog.getByRole('checkbox').check()
  await confirmDialog.getByRole('button', { name: '确认注销账号' }).click()

  await expect(page.getByText('账号已注销，感谢使用 EasySpeak')).toBeVisible()
  expect(capturedBody).toEqual({ reasons: [], comment: null })
  expect(await page.evaluate(() => localStorage.getItem('easyspeak_token'))).toBeNull()
})

test('settings account deletion shows 409 error inline without clearing session', async ({ page }) => {
  await mockApp(page)
  await page.route('**/api/v1/user/account/delete', (route) => route.fulfill({
    status: 409,
    json: { detail: '当前有进行中的 AI 对话，请先结束对话后再注销账号' },
  }))

  await page.goto('/settings')
  await page.getByRole('button', { name: '注销账号' }).click()

  const dialog = page.getByRole('dialog', { name: '注销账号' })
  await dialog.getByRole('button', { name: '继续注销' }).click()
  const confirmDialog = page.getByRole('dialog', { name: '最后确认注销' })
  await confirmDialog.getByRole('checkbox').check()
  await confirmDialog.getByRole('button', { name: '确认注销账号' }).click()

  await expect(confirmDialog.getByRole('alert').filter({ hasText: '当前有进行中的 AI 对话' })).toBeVisible()
  expect(await page.evaluate(() => localStorage.getItem('easyspeak_token'))).toBe('local-browser-test')
})

test('admin users analytics drills down into account deletions tab and filters records', async ({ page }) => {
  await mockApp(page)
  await page.addInitScript(() => localStorage.setItem('easyspeak_admin_key', 'test-key'))

  const deletionSummary = {
    total_deleted: 2,
    deleted_today: 1,
    deleted_7d: 2,
    deleted_30d: 2,
    with_feedback_count: 1,
    feedback_rate: 50,
    same_day_count: 1,
    avg_lifetime_days: 4.5,
    re_registered_count: 1,
    no_reason_count: 1,
    reason_counts: [
      { key: 'not_enough_time', label: '没时间坚持学习', count: 1, share: 50 },
      { key: 'quota_or_cost', label: 'AI 对话时长或额度不够用', count: 1, share: 50 },
      { key: 'difficulty_mismatch', label: '内容难度不太合适', count: 0, share: 0 },
    ],
    lifetime_buckets: { same_day: 1, d1_7: 0, d8_30: 1, d30_plus: 0 },
    platform_counts: { ios: 1, android: 0, web: 1, wechat: 0, unknown: 0 },
    daily_trend: [],
  }

  const allItems = [
    {
      id: 1,
      account_type: 'sms',
      account_label: 'sms:139****2222',
      reasons: ['not_enough_time', 'quota_or_cost'],
      reason_labels: ['没时间坚持学习', 'AI 对话时长或额度不够用'],
      comment: '最近比较忙，免费额度也有点少',
      has_feedback: true,
      register_platform: 'ios',
      delete_platform: 'ios',
      difficulty_preference: 'intermediate',
      client_native_version: '1.4.2',
      client_ota_version: '0.29.18',
      user_created_at: '2026-12-16T08:00:00+00:00',
      lifetime_days: 9,
      total_study_days: 4,
      active_streak_days: 2,
      checkin_days: 3,
      learned_items: 24,
      learn_sessions: 3,
      learn_seconds: 900,
      quiz_answers: 18,
      review_count: 6,
      speaking_attempts: 2,
      conversation_sessions: 2,
      conversation_seconds: 300,
      remaining_quota_seconds: 600,
      camp_enrolled: true,
      re_registered: true,
      deleted_at: '2026-12-25T05:30:00+00:00',
    },
    {
      id: 2,
      account_type: 'email',
      account_label: 'bo***@example.com',
      reasons: [],
      reason_labels: [],
      comment: null,
      has_feedback: false,
      register_platform: 'web',
      delete_platform: 'web',
      difficulty_preference: 'beginner',
      user_created_at: '2026-12-24T04:00:00+00:00',
      lifetime_days: 0,
      total_study_days: 0,
      active_streak_days: 0,
      checkin_days: 0,
      learned_items: 0,
      learn_sessions: 0,
      learn_seconds: 0,
      quiz_answers: 0,
      review_count: 0,
      speaking_attempts: 0,
      conversation_sessions: 0,
      conversation_seconds: 0,
      remaining_quota_seconds: 900,
      camp_enrolled: false,
      re_registered: false,
      deleted_at: '2026-12-24T06:00:00+00:00',
    },
  ]

  await page.route('**/api/v1/admin/users/analytics*', (route) => route.fulfill({
    json: {
      days: 14,
      total: 10,
      new_count: 0,
      today_count: 0,
      last_seen_at: '2026-12-25T00:00:00+00:00',
      dashboard: {
        as_of_date: '2026-12-25',
        checkin_date: '2026-12-25',
        total_users: 10,
        new_today: 0,
        new_yesterday: 0,
        new_7d: 2,
        new_30d: 10,
        checked_in_today: 0,
        checked_in_yesterday: 0,
        checked_in_7d_users: 0,
        total_checkin_users: 0,
        active_today: 0,
        active_yesterday: 0,
        active_7d: 0,
        streak_2_plus_users: 0,
        streak_3_plus_users: 0,
        streak_7_plus_users: 0,
        max_active_streak: 0,
        daily_trend: [],
      },
      survey_summary: {
        total_users: 10,
        completed_count: 0,
        skipped_count: 0,
        pending_count: 10,
        difficulty_counts: { beginner: 0, intermediate: 0, advanced: 0 },
        scenario_counts: { daily: 0, work: 0, drama: 0, study: 0, habit: 0 },
      },
      retention_cohorts: [],
      activity_breakdown: { active_today: 0, active_7d_only: 0, dormant: 10 },
      streak_breakdown: { zero: 10, one: 0, two_to_six: 0, seven_plus: 0 },
      version_health: { latest: 0, outdated_native: 0, outdated_ota: 0, pending_report: 10 },
      quota_buckets: { uninitialized: 0, zero: 0, low: 0, mid: 10, high: 0 },
      deletion_summary: deletionSummary,
    },
  }))

  const deletionRequests: string[] = []
  await page.route('**/api/v1/admin/users/deletions*', (route) => {
    const url = new URL(route.request().url())
    deletionRequests.push(url.search)
    const reasonParam = url.searchParams.get('reason')
    const qParam = (url.searchParams.get('q') ?? '').trim().toLowerCase()
    const filtered = allItems.filter((item) => {
      if (reasonParam === 'none' && item.reasons.length > 0) return false
      if (reasonParam && reasonParam !== 'none' && !item.reasons.includes(reasonParam)) return false
      if (qParam && !`${item.account_label} ${item.comment ?? ''}`.toLowerCase().includes(qParam)) return false
      return true
    })
    return route.fulfill({
      json: {
        total: allItems.length,
        filtered_total: filtered.length,
        page: 1,
        page_size: 20,
        pages: 1,
        summary: deletionSummary,
        items: filtered,
      },
    })
  })

  await page.goto('/admin')
  await page.getByRole('tab', { name: '用户管理' }).click()

  const analyticsCard = page.getByRole('article', { name: '账号注销与流失反馈' })
  await expect(analyticsCard).toBeVisible()
  await expect(analyticsCard).toContainText('累计注销')
  await expect(analyticsCard).toContainText('50% (1 人)')

  await analyticsCard.getByRole('button', { name: /AI 对话时长或额度不够用/ }).click()

  await expect(page.getByRole('tablist', { name: '用户管理视图' }).getByRole('tab', { name: /注销记录/ })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('table', { name: '账号注销记录列表' })).toContainText('sms:139****2222')
  await expect(page.getByRole('table', { name: '账号注销记录列表' })).toContainText('已回流重注')
  await expect(page.getByRole('table', { name: '账号注销记录列表' })).toContainText('最近比较忙，免费额度也有点少')
  await expect(page.getByRole('table', { name: '账号注销记录列表' })).not.toContainText('bo***@example.com')

  await page.getByRole('button', { name: '重置筛选' }).click()
  await expect(page.getByRole('table', { name: '账号注销记录列表' })).toContainText('bo***@example.com')

  await page.getByLabel('搜索注销记录').fill('免费额度')
  await expect(page.getByRole('table', { name: '账号注销记录列表' })).not.toContainText('bo***@example.com')
  expect(deletionRequests.some((qs) => qs.includes('reason=quota_or_cost'))).toBe(true)
  expect(deletionRequests.some((qs) => qs.includes('q='))).toBe(true)
})

import { expect, test, type Page } from '@playwright/test'
import { mockApp } from './fixtures'
import { TRIAL_PACKS } from '../src/lib/trialData'

interface CapturedFunnelEvent {
  event_id: string
  event: string
  occurred_at_ms: number
  learn_type?: string
  phase?: string
  item_index?: number
  item_total?: number
  metadata?: Record<string, boolean | number | string>
}

async function installInstantMedia(page: Page) {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.addInitScript(() => {
    HTMLMediaElement.prototype.play = function () {
      this.dispatchEvent(new Event('playing'))
      window.setTimeout(() => this.dispatchEvent(new Event('ended')), 20)
      return Promise.resolve()
    }
    HTMLMediaElement.prototype.pause = function () {
      this.dispatchEvent(new Event('pause'))
    }
  })
}

async function setupOnboardingHarness(page: Page) {
  await installInstantMedia(page)
  const calls = await mockApp(page)
  let needsOnboarding = true
  let savedTier: 'beginner' | 'intermediate' | 'advanced' = 'intermediate'
  const funnelEvents: CapturedFunnelEvent[] = []

  await page.route('**/api/v1/**', async (route) => {
    const req = route.request()
    const url = new URL(req.url())
    const path = url.pathname.replace('/api/v1', '')
    const json = (data: unknown, status = 200) => route.fulfill({ status, json: data })

    if (path === '/auth/me') {
      return json({
        authenticated: true,
        openid: 'sms:181****8678',
        account_type: 'sms',
        difficulty_preference: savedTier,
        effective_difficulty_today: savedTier,
        cefr_level: savedTier === 'beginner' ? 'A1-A2' : savedTier === 'advanced' ? 'C1-C2' : 'B1-B2',
        needs_onboarding: needsOnboarding,
      })
    }
    if (path === '/user/preferences' && req.method() === 'PUT') {
      const body = req.postDataJSON() as { difficulty_preference: 'beginner' | 'intermediate' | 'advanced' }
      savedTier = body.difficulty_preference
      needsOnboarding = false
      return json({
        difficulty_preference: savedTier,
        effective_difficulty_today: savedTier,
        cefr_level: savedTier === 'beginner' ? 'A1-A2' : savedTier === 'advanced' ? 'C1-C2' : 'B1-B2',
        onboarding_completed: true,
        needs_onboarding: false,
        learning_scenarios: [],
      })
    }
    if (path === '/user/onboarding/skip' && req.method() === 'POST') {
      needsOnboarding = false
      savedTier = 'intermediate'
      return json({
        difficulty_preference: 'intermediate',
        effective_difficulty_today: 'intermediate',
        cefr_level: 'B1-B2',
        onboarding_completed: true,
        needs_onboarding: false,
      })
    }
    if (path === '/learn/funnel-events' && req.method() === 'POST') {
      const body = req.postDataJSON() as { events?: CapturedFunnelEvent[] }
      funnelEvents.push(...(body.events ?? []))
      return json({ accepted: body.events?.length ?? 0 }, 202)
    }
    return route.fallback()
  })

  return { calls, funnelEvents }
}

async function advanceOnboardingToConfirm(
  page: Page,
  tier: 'beginner' | 'intermediate' | 'advanced' = 'beginner',
) {
  const onboarding = page.getByRole('dialog', { name: '选择每日推送难度' })
  await expect(onboarding).toBeVisible()
  await onboarding.getByRole('button', { name: '下一步：看看表达难度' }).click()
  await onboarding.getByRole('button', { name: '查看我的推荐等级' }).click()
  const tierLabel = tier === 'beginner' ? /初级/ : tier === 'advanced' ? /高级/ : /中级/
  await onboarding.getByRole('radio', { name: tierLabel }).click()
  await onboarding.getByRole('button', { name: '确认并完成设置' }).click()
  await expect(onboarding).toBeHidden()
}

test('skipping onboarding enters Home directly without showing trial lesson', async ({ page }) => {
  const { funnelEvents } = await setupOnboardingHarness(page)
  await page.goto('/')

  const onboarding = page.getByRole('dialog', { name: '选择每日推送难度' })
  await expect(onboarding).toBeVisible()
  await onboarding.getByRole('button', { name: '先跳过，默认中级' }).click()
  await expect(onboarding).toBeHidden()

  await expect(page.getByRole('dialog', { name: '新手体验课' })).toHaveCount(0)
  await expect(page.getByText('咖啡馆与寒暄')).toBeVisible()
  await page.waitForTimeout(200)
  expect(funnelEvents.some((e) => e.event === 'trial_offered')).toBe(false)
})

test('skipping trial on intro screen goes directly to Home with no re-entry prompt', async ({ page }) => {
  const { funnelEvents } = await setupOnboardingHarness(page)
  await page.goto('/')

  await advanceOnboardingToConfirm(page, 'beginner')

  const trial = page.getByRole('dialog', { name: '新手体验课' })
  await expect(trial).toBeVisible()
  await expect(trial).toContainText('先来一节 3 分钟体验课')
  await expect(trial).toContainText('A1–A2 · 初级')
  await expect(trial).toContainText('How much is it?')

  await trial.getByRole('button', { name: '跳过，直接进入首页' }).click()
  await expect(trial).toBeHidden()

  await expect(page.getByText('咖啡馆与寒暄')).toBeVisible()
  await expect(page.getByText(/重新体验/)).toHaveCount(0)

  await expect.poll(() => funnelEvents.map((e) => e.event)).toEqual(
    expect.arrayContaining(['trial_offered', 'trial_skipped']),
  )
  const skipped = funnelEvents.find((e) => e.event === 'trial_skipped')
  expect(skipped).toMatchObject({
    learn_type: 'trial',
    item_index: 0,
    item_total: 3,
    metadata: expect.objectContaining({
      difficulty: 'beginner',
      reason: 'intro_link',
    }),
  })
  expect(skipped?.phase).toBeUndefined()

  await page.reload()
  await expect(page.getByText('咖啡馆与寒暄')).toBeVisible()
  await expect(page.getByRole('dialog', { name: '新手体验课' })).toHaveCount(0)
})

test('skipping trial mid-lesson closes straight to Home without formal persistence', async ({ page }) => {
  const { calls, funnelEvents } = await setupOnboardingHarness(page)
  await page.goto('/')

  await advanceOnboardingToConfirm(page, 'intermediate')

  const trial = page.getByRole('dialog', { name: '新手体验课' })
  await expect(trial).toBeVisible()
  await trial.getByRole('button', { name: '开始体验' }).click()

  await expect(trial).toContainText('体验课 · 1/3')
  const nextBtn = trial.getByRole('button', { name: '下一步：快速测验' })
  await expect(nextBtn).toBeEnabled()
  await nextBtn.click()

  await expect(trial).toContainText('2/4 选中文意思')
  await trial.getByRole('button', { name: '跳过', exact: true }).click()

  await expect(trial).toBeHidden()
  await expect(page.getByText('咖啡馆与寒暄')).toBeVisible()
  await expect(page.getByText(/完成体验/)).toHaveCount(0)
  await expect(page.getByText(/重新体验/)).toHaveCount(0)

  await expect.poll(() => funnelEvents.map((e) => e.event)).toEqual(
    expect.arrayContaining(['trial_offered', 'trial_started', 'trial_skipped']),
  )
  expect(funnelEvents.find((e) => e.event === 'trial_skipped')).toMatchObject({
    learn_type: 'trial',
    phase: 'quiz',
    item_index: 0,
    item_total: 3,
    metadata: expect.objectContaining({
      difficulty: 'intermediate',
      reason: 'lesson_top',
      step: 2,
    }),
  })
  expect(calls.filter((c) => c.path === '/learn/progress' || c.path === '/learn/report')).toHaveLength(0)
})

test('completing 3-item trial lesson isolates check-in/learn records and opens formal phrase lesson at 375px', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const { calls, funnelEvents } = await setupOnboardingHarness(page)
  await page.goto('/')

  await advanceOnboardingToConfirm(page, 'beginner')

  const trial = page.getByRole('dialog', { name: '新手体验课' })
  await expect(trial).toBeVisible()
  expect(await trial.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)

  await trial.getByRole('button', { name: '开始体验' }).click()

  const pack = TRIAL_PACKS.beginner
  for (let i = 0; i < pack.items.length; i++) {
    const item = pack.items[i]
    await expect(trial).toContainText(`体验课 · ${i + 1}/3`)
    await expect(trial).toContainText(item.phrase)
    expect(await trial.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)

    const nextStageBtn = trial.getByRole('button', { name: '下一步：快速测验' })
    await expect(nextStageBtn).toBeEnabled()
    await nextStageBtn.click()

    // Stage 2: s2
    await expect(trial).toContainText('2/4 选中文意思')
    await trial.locator('.opt').filter({ hasText: item.meaning }).click()
    await trial.getByRole('button', { name: '确认答案', exact: true }).click()
    await expect(trial.getByText('回答正确')).toBeVisible()
    await trial.getByRole('button', { name: '继续：语境选词', exact: true }).click()

    // Stage 3: s3
    await expect(trial).toContainText('3/4 看中文选英文')
    await trial.locator('.opt').filter({ hasText: item.phrase }).click()
    await trial.getByRole('button', { name: '确认答案', exact: true }).click()
    await expect(trial.getByText('回答正确')).toBeVisible()
    await trial.getByRole('button', { name: '继续：词块拼写', exact: true }).click()

    // Stage 4: s4 word tiles
    await expect(trial).toContainText('4/4 词块拼写')
    for (const token of item.answerTiles) {
      await trial.locator('.tiles .tile:not([disabled])').filter({
        hasText: new RegExp(`^${token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`),
      }).first().click()
    }
    await trial.getByRole('button', { name: '提交拼写', exact: true }).click()
    await expect(trial.getByText('✓ 拼写正确！')).toBeVisible()
    await trial.getByRole('button', {
      name: i + 1 < pack.items.length ? '下一条表达' : '完成体验',
      exact: true,
    }).click()
  }

  await expect(trial.getByRole('heading', { name: '完成体验！' })).toBeVisible()
  await expect(trial).toContainText('正式课 10 个短语，学完短语课即可完成每日打卡')
  expect(await trial.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)

  await expect.poll(() =>
    funnelEvents.filter((e) => e.event !== 'home_viewed').map((e) => e.event),
  ).toEqual([
    'onboarding_viewed',
    'onboarding_completed',
    'trial_offered',
    'trial_started',
    'trial_completed',
  ])
  expect(calls.filter((c) => c.path === '/learn/progress' || c.path === '/learn/report')).toHaveLength(0)

  await trial.getByRole('button', { name: '开始今日短语课', exact: true }).click()
  await expect(trial).toBeHidden()
  await expect(page).toHaveURL(/\/learn\/1\/phrase$/)
})

test('all three trial lesson packs have aligned phrases and valid spelling tile pools', () => {
  expect(TRIAL_PACKS.intermediate.items.map((item) => item.phrase)).toEqual([
    'grab a coffee',
    'run late',
    'call it a day',
  ])
  expect(TRIAL_PACKS.advanced.items.map((item) => item.phrase)).toEqual([
    'cut to the chase',
    'bite the bullet',
    'a ballpark figure',
  ])

  for (const pack of Object.values(TRIAL_PACKS)) {
    expect(pack.items).toHaveLength(3)
    for (const item of pack.items) {
      const remaining = [...item.tiles]
      for (const token of item.answerTiles) {
        const idx = remaining.indexOf(token)
        expect(idx, `${item.id} missing tile "${token}"`).toBeGreaterThanOrEqual(0)
        remaining.splice(idx, 1)
      }
      expect(remaining.length, `${item.id} should include distractor tiles`).toBeGreaterThanOrEqual(1)
    }
  }
})

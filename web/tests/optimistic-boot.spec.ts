import { expect, test } from '@playwright/test'
import { content, mockApp } from './fixtures'

function makeTestJwt(sub: string): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url')
  const payload = Buffer.from(JSON.stringify({ sub })).toString('base64url')
  return `${header}.${payload}.sig`
}

function todayLocalStr(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function makeCachedToday() {
  const date = todayLocalStr()
  return {
    content: { ...content, date, theme_zh: '本地缓存主题' },
    progress: { phrases_learned: 1, phrases_total: 2, words_learned: 0, words_total: 1 },
    review: { due_count: 2 },
    availability: 'available',
    release_at: null,
    tomorrow: null,
  }
}

test('returning logged-in user enters Home at 0ms with cached snapshot and zero login flash under slow 3G', async ({ page }) => {
  const token = makeTestJwt('sms:13800138000')
  const today = todayLocalStr()
  const cachedToday = makeCachedToday()

  await page.addInitScript(({ token, today, cachedToday }) => {
    localStorage.setItem('easyspeak_token', token)
    const encodedSub = encodeURIComponent('sms:13800138000')
    localStorage.setItem(
      `easyspeak_activity:v2:${encodedSub}:home-today-snapshot`,
      JSON.stringify({ version: 1, date: today, difficulty: 'intermediate', savedAt: Date.now(), data: cachedToday }),
    )
  }, { token, today, cachedToday })

  await mockApp(page, { auth: false })
  let gateSeen = false
  page.on('framenavigated', () => {})

  await page.route('**/api/v1/auth/me', async (route) => {
    await new Promise((r) => setTimeout(r, 1500))
    await route.fulfill({ json: { authenticated: true, openid: 'sms:138****8000', cefr_level: 'B1-B2' } })
  })
  await page.route('**/api/v1/daily/today', async (route) => {
    await new Promise((r) => setTimeout(r, 1400))
    await route.fulfill({
      json: {
        content: { ...content, date: today, theme_zh: '最新云端主题' },
        progress: { phrases_learned: 2, phrases_total: 2, words_learned: 1, words_total: 1 },
        review: { due_count: 1 },
        availability: 'available',
        release_at: null,
        tomorrow: null,
      },
    })
  })

  await page.goto('/')
  // Cached snapshot renders immediately without AccessGate ever appearing
  await expect(page.locator('.push-card__zh')).toHaveText('本地缓存主题')
  gateSeen = (await page.locator('.gate').count()) > 0
  expect(gateSeen).toBe(false)

  // Slow-network sync notice appears after ~1s, then updates to fresh server data
  await expect(page.getByText('网络较慢，正在同步今日最新内容…')).toBeVisible({ timeout: 3000 })
  await expect(page.locator('.push-card__zh')).toHaveText('最新云端主题', { timeout: 4000 })
  await expect(page.locator('.gate')).toHaveCount(0)
})

test('offline boot with cached Today snapshot keeps Home readable with inline retry bar', async ({ page }) => {
  const token = makeTestJwt('sms:13800138000')
  const today = todayLocalStr()
  const cachedToday = makeCachedToday()

  await page.addInitScript(({ token, today, cachedToday }) => {
    localStorage.setItem('easyspeak_token', token)
    const encodedSub = encodeURIComponent('sms:13800138000')
    localStorage.setItem(
      `easyspeak_activity:v2:${encodedSub}:home-today-snapshot`,
      JSON.stringify({ version: 1, date: today, difficulty: 'intermediate', savedAt: Date.now(), data: cachedToday }),
    )
  }, { token, today, cachedToday })

  await mockApp(page, { auth: false })
  let offline = true
  await page.route('**/api/v1/auth/me', async (route) => {
    if (offline) return route.abort('failed')
    return route.fulfill({ json: { authenticated: true, openid: 'sms:138****8000' } })
  })
  await page.route('**/api/v1/daily/today', async (route) => {
    if (offline) return route.abort('failed')
    return route.fulfill({
      json: {
        content: { ...content, date: today, theme_zh: '恢复在线后内容' },
        progress: { phrases_learned: 0, phrases_total: 2, words_learned: 0, words_total: 1 },
        review: { due_count: 0 },
        availability: 'available',
        release_at: null,
        tomorrow: null,
      },
    })
  })

  await page.goto('/')
  await expect(page.locator('.gate')).toHaveCount(0)
  await expect(page.locator('.push-card__zh')).toHaveText('本地缓存主题')
  await expect(page.getByText('网络连接不稳定，当前展示已缓存内容')).toBeVisible()

  offline = false
  await page.getByRole('button', { name: '重试' }).click()
  await expect(page.locator('.push-card__zh')).toHaveText('恢复在线后内容')
  await expect(page.getByText('网络连接不稳定，当前展示已缓存内容')).toHaveCount(0)
})

test('cold cache under slow network shows structured HomeSkeleton instead of login gate', async ({ page }) => {
  const token = makeTestJwt('sms:13800138000')
  await page.addInitScript(({ token }) => {
    localStorage.setItem('easyspeak_token', token)
  }, { token })
  await mockApp(page, { auth: false })

  let releaseToday!: () => void
  const gatePromise = new Promise<void>((resolve) => { releaseToday = resolve })
  await page.route('**/api/v1/auth/me', (route) => route.fulfill({ json: { authenticated: true } }))
  await page.route('**/api/v1/daily/today', async (route) => {
    await gatePromise
    await route.fulfill({
      json: {
        content: { ...content, date: todayLocalStr(), theme_zh: '冷启动到达主题' },
        progress: { phrases_learned: 0, phrases_total: 2, words_learned: 0, words_total: 1 },
        review: { due_count: 0 },
        availability: 'available',
        release_at: null,
        tomorrow: null,
      },
    })
  })

  await page.goto('/')
  await expect(page.locator('.gate')).toHaveCount(0)
  await expect(page.locator('.home-skeleton')).toBeVisible()
  releaseToday()
  await expect(page.locator('.push-card__zh')).toHaveText('冷启动到达主题')
  await expect(page.locator('.home-skeleton')).toHaveCount(0)
})

test('expired token 401 reopens AccessGate with expiration notice and clears cached snapshot', async ({ page }) => {
  const token = makeTestJwt('sms:13800138000')
  const today = todayLocalStr()
  const cachedToday = makeCachedToday()
  const encodedSub = encodeURIComponent('sms:13800138000')
  const snapshotKey = `easyspeak_activity:v2:${encodedSub}:home-today-snapshot`

  await page.addInitScript(({ token, snapshotKey, today, cachedToday }) => {
    localStorage.setItem('easyspeak_token', token)
    localStorage.setItem(
      snapshotKey,
      JSON.stringify({ version: 1, date: today, difficulty: 'intermediate', savedAt: Date.now(), data: cachedToday }),
    )
  }, { token, snapshotKey, today, cachedToday })

  await mockApp(page, { auth: false })
  await page.route('**/api/v1/auth/me', (route) => route.fulfill({ status: 401, json: { detail: 'expired' } }))

  await page.goto('/')
  await expect(page.locator('.gate')).toBeVisible({ timeout: 5000 })
  await expect(page.locator('.gate__notice')).toContainText('登录状态已过期')
  expect(await page.evaluate((k) => ({
    token: localStorage.getItem('easyspeak_token'),
    snapshot: localStorage.getItem(k),
  }), snapshotKey)).toEqual({ token: null, snapshot: null })
})

test('first-time user without credentials sees AccessGate immediately without calling /auth/me', async ({ page }) => {
  await mockApp(page, { auth: false })
  let authMeCalls = 0
  await page.route('**/api/v1/auth/me', (route) => {
    authMeCalls += 1
    return route.fulfill({ status: 401, json: { detail: 'unauth' } })
  })
  await page.goto('/')
  await expect(page.locator('.gate')).toBeVisible()
  expect(authMeCalls).toBe(0)
})

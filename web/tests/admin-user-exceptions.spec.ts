import { test, expect, type Page } from '@playwright/test'
import { mockApp } from './fixtures'

const baseException = {
  event_id: 'evt-qwen-1',
  occurred_at: '2026-11-10T03:14:15',
  received_at: '2026-11-10T03:14:16',
  user_id: 'sms:18162628678',
  authenticated: true,
  account_type: 'sms',
  account_label: 'sms:181****8678',
  phone: '18162628678',
  source: 'browser',
  module: 'conversation',
  kind: 'system',
  severity: 'error',
  error_code: 'qwen.relay.upstream_initialization_rejected',
  reason: 'Qwen 上游拒绝初始化',
  request_id: 'request-qwen-1',
  session_id: 'c8a1a89d-6b98-4fd8-86cb-07ca92103fb3',
  method: null,
  route: '/conversation',
  status_code: null,
  app_version: '0.9.0',
  client_build: '2026-11-10T03:00:00Z',
}

const businessException = {
  ...baseException,
  event_id: 'evt-auth-2',
  occurred_at: '2026-11-10T03:10:00',
  user_id: null,
  authenticated: false,
  account_type: 'anonymous',
  account_label: '未登录',
  phone: '181****8678',
  source: 'server',
  module: 'auth',
  kind: 'business',
  severity: 'info',
  error_code: 'auth.sms.invalid_code',
  reason: '短信验证码错误或已过期',
  request_id: 'request-auth-2',
  session_id: null,
  method: 'POST',
  route: '/api/v1/auth/sms/login',
  status_code: 401,
}

async function mockExceptions(page: Page, degraded = false) {
  const requested: URL[] = []
  let pageTwo = false
  await page.route('**/api/v1/admin/user-exceptions**', async (route) => {
    const url = new URL(route.request().url())
    requested.push(url)
    if (url.pathname.endsWith('/health')) {
      return route.fulfill({
        json: {
          status: degraded ? 'degraded' : 'ok',
          queued: degraded ? 75 : 0,
          dropped_count: degraded ? 4 : 0,
          failed_batches: degraded ? 2 : 0,
          persisted_count: 18,
          last_success_at: degraded ? null : '2026-11-10T03:15:00Z',
          last_error_at: degraded ? '2026-11-10T03:14:30Z' : null,
          retained: 18,
          oldest_retained_at: '2026-11-03T00:00:00Z',
        },
      })
    }
    if (url.pathname.endsWith('/summary')) {
      return route.fulfill({
        json: {
          days: Number(url.searchParams.get('days') || '7'),
          total_events: 5,
          groups: [
            {
              error_code: 'browser.audio.playback_failed',
              stage: 'ios_sfx_decode',
              module: 'audio',
              severity: 'warning',
              reason: '浏览器音频播放失败',
              count: 4,
              users: 2,
              last_seen: '2026-11-10T03:14:15Z',
              context: {
                offline: 1,
                muted: 0,
                platforms: { ios: 4 },
                versions: ['0.28.10'],
              },
            },
          ],
        },
      })
    }
    if (/\/user-exceptions\/[^/]+$/.test(url.pathname)) {
      return route.fulfill({
        json: {
          ...baseException,
          metadata: {
            phase: 'initializing',
            provider: 'qwen',
            provider_model: 'qwen3.8-omni-flash-realtime',
            provider_region: 'cn-beijing',
            response_count: 3,
          },
        },
      })
    }
    pageTwo = url.searchParams.get('page') === '2'
    return route.fulfill({
      json: {
        total: 25,
        page: pageTwo ? 2 : 1,
        pages: 2,
        size: 20,
        system_count: 20,
        business_count: 5,
        items: pageTwo ? [businessException] : [baseException, businessException],
      },
    })
  })
  return requested
}

test('admin user exceptions default to seven-day system events, filter, paginate and inspect details', async ({ page }) => {
  await mockApp(page)
  await page.addInitScript(() => localStorage.setItem('easyspeak_admin_key', 'test-key'))
  const requested = await mockExceptions(page)

  await page.goto('/admin')
  await page.getByRole('tab', { name: '异常监控' }).click()
  await expect(page.locator('.admin-exception-health')).toContainText('异常采集正常')
  await expect(page.locator('.admin-exception-agg')).toContainText('iOS 用户听不到答对/答错音效')
  await expect(page.locator('.admin-exception-agg')).toContainText('离线 1')
  await expect(page.locator('.admin-exception-row')).toHaveCount(2)
  await expect(page.locator('.admin-exception-row').first()).toContainText('18162628678')
  await expect(page.locator('.admin-exception-row').first()).toContainText('Qwen 上游拒绝初始化')
  await expect(page.locator('.admin-exception-summary')).toContainText('系统异常 20')
  await expect(page.locator('.admin-exception-summary')).toContainText('业务拒绝 5')
  expect(requested.some((url) =>
    url.searchParams.get('days') === '7'
    && url.searchParams.get('kind') === 'system'
    && url.searchParams.get('page') === '1')).toBe(true)

  await page.getByLabel('异常类别').selectOption('business')
  await page.getByLabel('时间范围').selectOption('30')
  await expect.poll(() => requested.some((url) =>
    url.searchParams.get('days') === '30'
    && url.searchParams.get('kind') === 'business')).toBe(true)

  await page.getByLabel('严重级别').selectOption('error')
  await page.getByLabel('来源端').selectOption('browser')
  await page.getByLabel('来源模块').selectOption('conversation')
  await page.getByRole('button', { name: '搜索' }).click()
  await expect.poll(() => requested.some((url) =>
    url.searchParams.get('severity') === 'error'
    && url.searchParams.get('source') === 'browser'
    && url.searchParams.get('module') === 'conversation')).toBe(true)

  await page.getByRole('button', { name: '下一页' }).click()
  await expect.poll(() => requested.some((url) => url.searchParams.get('page') === '2')).toBe(true)

  await page.getByRole('button', { name: '查看详情' }).first().click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText('c8a1a89d-6b98-4fd8-86cb-07ca92103fb3')
  await expect(dialog).toContainText('qwen3.8-omni-flash-realtime')
  await expect(dialog).toContainText('response_count')
  await expect(dialog).not.toContainText('token')
  await expect(page.getByRole('button', { name: /删除异常|已读|标记已解决/ })).toHaveCount(0)
})

for (const width of [390, 1440]) {
  test(`admin user exceptions remain usable without horizontal overflow at ${width}px`, async ({ page }) => {
    await mockApp(page)
    await page.addInitScript(() => localStorage.setItem('easyspeak_admin_key', 'test-key'))
    await mockExceptions(page, true)
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/admin')
    await page.getByRole('tab', { name: '异常监控' }).click()

    await expect(page.locator('.admin-exception-health')).toContainText('异常采集已降级')
    await expect(page.locator('.admin-exception-row').first()).toContainText('Qwen 上游拒绝初始化')
    await page.getByRole('button', { name: '查看详情' }).first().click()
    await expect(page.getByRole('dialog')).toContainText('Qwen 上游拒绝初始化')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true)
  })
}

test('health failure does not block the exception list', async ({ page }) => {
  await mockApp(page)
  await page.addInitScript(() => localStorage.setItem('easyspeak_admin_key', 'test-key'))
  await page.route('**/api/v1/admin/user-exceptions/health', (route) => route.fulfill({
    status: 503,
    json: { detail: '健康状态暂不可用' },
  }))
  await page.route('**/api/v1/admin/user-exceptions?**', (route) => route.fulfill({
    json: {
      total: 1, page: 1, pages: 1, size: 20, system_count: 1, business_count: 0,
      items: [baseException],
    },
  }))

  await page.goto('/admin')
  await page.getByRole('tab', { name: '异常监控' }).click()
  await expect(page.locator('.admin-exception-health')).toContainText('健康状态暂不可用')
  await expect(page.locator('.admin-exception-row')).toHaveCount(1)
})

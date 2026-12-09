import { test, expect } from '@playwright/test'
import { mockApp } from './fixtures'

test('browser reporter batches fixed codes without messages, credentials or query strings', async ({ page }) => {
  await mockApp(page)
  const bodies: Array<{ events: Array<Record<string, unknown>> }> = []
  await page.route('**/api/v1/user-exceptions/client', async (route) => {
    bodies.push(route.request().postDataJSON())
    await route.fulfill({ status: 202, json: { accepted: 1 } })
  })
  await page.goto('/settings')

  await page.evaluate(async () => {
    const reporter = await import(/* @vite-ignore */ '/src/lib/userExceptionReporter.ts')
    reporter.resetUserExceptionReporterForTests()
    const error = new Error('secret error message')
    error.name = 'TypeError'
    error.stack = [
      'TypeError: secret error message',
      `    at probe (${window.location.origin}/src/probe.ts?token=secret-ticket:12:7)`,
      '    at vendor (https://cdn.example.com/private.js:4:2)',
    ].join('\n')
    window.dispatchEvent(new ErrorEvent('error', { error, message: 'secret error message' }))
    reporter.reportBrowserException('browser.websocket.connect_failed', {
      stage: 'connect',
      websocket_state: 3,
      api_status: 503,
    })
    reporter.reportBrowserException('browser.websocket.connect_failed', {
      stage: 'duplicate',
    })
    await reporter.flushUserExceptionReporter()
  })

  await expect.poll(() => bodies.length).toBe(1)
  expect(bodies[0].events).toHaveLength(2)
  expect(bodies[0].events[0]).toMatchObject({
    code: 'browser.page.unhandled_exception',
    page: '/settings',
    error_name: 'TypeError',
    details: {},
  })
  expect(bodies[0].events[0].frames).toEqual([
    { file: '/src/probe.ts', line: 12, column: 7 },
  ])
  expect(bodies[0].events[1]).toMatchObject({
    code: 'browser.websocket.connect_failed',
    details: { stage: 'connect', websocket_state: 3, api_status: 503 },
  })
  const serialized = JSON.stringify(bodies)
  expect(serialized).not.toContain('secret error message')
  expect(serialized).not.toContain('secret-ticket')
  expect(serialized).not.toContain('local-browser-test')
  expect(serialized).not.toContain('cdn.example.com')
})

test('browser reporter drops events without a token, retries failed flushes up to 3 times, and flushes offline queue on online', async ({ page }) => {
  await mockApp(page)
  let attempts = 0
  let shouldFail = true
  const bodies: Array<{ events: Array<Record<string, unknown>> }> = []
  await page.route('**/api/v1/user-exceptions/client', async (route) => {
    attempts++
    if (shouldFail) {
      await route.abort('failed')
      return
    }
    bodies.push(route.request().postDataJSON())
    await route.fulfill({ status: 202, json: { accepted: 1 } })
  })
  await page.goto('/settings')

  const result = await page.evaluate(async () => {
    const reporter = await import(/* @vite-ignore */ '/src/lib/userExceptionReporter.ts')
    reporter.resetUserExceptionReporterForTests()
    reporter.installGlobalExceptionHandlers()
    localStorage.removeItem('easyspeak_token')
    const noToken = reporter.reportBrowserException('browser.audio.playback_failed', { stage: 'no_token' })
    await reporter.flushUserExceptionReporter()

    localStorage.setItem('easyspeak_token', 'local-browser-test')
    const queued = reporter.reportBrowserException('browser.audio.playback_failed', { stage: 'network' })
    // 3 failed flushes exhaust retry budget (attempts=1, 2, 3) and drop the batch
    await reporter.flushUserExceptionReporter()
    const afterAttempt1 = reporter.queuedUserExceptionCountForTests()
    await reporter.flushUserExceptionReporter()
    await reporter.flushUserExceptionReporter()
    const afterAttempt3 = reporter.queuedUserExceptionCountForTests()

    // Offline enqueue persists in localStorage and flushes when online returns
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false })
    const queuedOffline = reporter.reportBrowserException('browser.learn.report_save_failed', {
      stage: 'save_session',
      learn_type: 'phrase',
      content_id: 1,
    })
    await reporter.flushUserExceptionReporter()
    const countWhileOffline = reporter.queuedUserExceptionCountForTests()
    const storedRaw = localStorage.getItem('easyspeak_exception_queue_v1')

    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true })
    return {
      noToken,
      queued,
      afterAttempt1,
      afterAttempt3,
      queuedOffline,
      countWhileOffline,
      hasStoredOffline: Boolean(storedRaw && storedRaw.includes('browser.learn.report_save_failed')),
    }
  })

  expect(result).toEqual({
    noToken: false,
    queued: true,
    afterAttempt1: 1,
    afterAttempt3: 0,
    queuedOffline: true,
    countWhileOffline: 1,
    hasStoredOffline: true,
  })
  expect(attempts).toBe(3)

  shouldFail = false
  await page.evaluate(() => {
    window.dispatchEvent(new Event('online'))
  })
  await expect.poll(() => bodies.length).toBe(1)
  expect(bodies[0].events[0]).toMatchObject({
    code: 'browser.learn.report_save_failed',
    details: { online: false, learn_type: 'phrase', content_id: 1 },
  })
})

test('browser reporter treats 401 as a discarded batch', async ({ page }) => {
  await mockApp(page)
  let attempts = 0
  await page.route('**/api/v1/user-exceptions/client', async (route) => {
    attempts++
    await route.fulfill({ status: 401, json: { detail: '未登录' } })
  })
  await page.goto('/settings')

  await page.evaluate(async () => {
    const reporter = await import(/* @vite-ignore */ '/src/lib/userExceptionReporter.ts')
    reporter.resetUserExceptionReporterForTests()
    reporter.reportBrowserException('browser.microphone.unavailable', { stage: 'permission' })
    await reporter.flushUserExceptionReporter()
    await new Promise((resolve) => setTimeout(resolve, 100))
  })

  expect(attempts).toBe(1)
})

test('browser reporter uses a valid UUID when randomUUID is unavailable', async ({ page }) => {
  await mockApp(page)
  const bodies: Array<{ events: Array<{ event_id: string }> }> = []
  await page.addInitScript(() => {
    Object.defineProperty(Crypto.prototype, 'randomUUID', {
      configurable: true,
      value: undefined,
    })
  })
  await page.route('**/api/v1/user-exceptions/client', async (route) => {
    bodies.push(route.request().postDataJSON())
    await route.fulfill({ status: 202, json: { accepted: 1 } })
  })
  await page.goto('/settings')

  await page.evaluate(async () => {
    const reporter = await import(/* @vite-ignore */ '/src/lib/userExceptionReporter.ts')
    reporter.resetUserExceptionReporterForTests()
    reporter.reportBrowserException('browser.audio.playback_failed', { stage: 'uuid_fallback' })
    await reporter.flushUserExceptionReporter()
  })

  await expect.poll(() => bodies.length).toBe(1)
  expect(bodies[0].events[0].event_id).toMatch(
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
  )
})

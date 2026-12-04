import { test, expect, type Page } from '@playwright/test'
import { mockApp } from './fixtures'
import { externalSDK, fakeAudioAndRelay } from './realtime-fixtures'


function eleven(id: string, token = `credential-${id}`) {
  return { version: 1, session_id: id, provider: 'elevenlabs', balance_seconds: 900, session_limit_seconds: 600,
    connection: { type: 'elevenlabs_webrtc', token, conversation_id: `provider-${id}` } }
}
function revoked(session_id: string | null, provider = 'elevenlabs') {
  return { session_id, provider, start_attempt_id: null, application_state: 'revoked', transport_state: 'unconfirmed', settlement_state: 'pending' }
}

async function start(page: Page) {
  await page.getByRole('button', { name: '开始对话', exact: true }).click()
  await expect(page.getByRole('button', { name: '结束对话', exact: true })).toBeVisible()
}

test('Stop fences pending bootstrap by UUID; late credentials cannot start A and fresh Start has a new attempt', async ({ page }) => {
  const calls = await mockApp(page)
  await externalSDK(page)
  let release!: () => void
  const pending = new Promise<void>((resolve) => { release = resolve })
  let requests = 0
  await page.route('**/api/v1/conversation/sessions', async (route) => {
    const index = ++requests
    if (index === 1) await pending
    await route.fulfill({ json: eleven(index === 1 ? 'A' : 'B') })
  })
  await page.goto('/conversation')
  await page.getByRole('button', { name: '开始对话', exact: true }).click()
  await expect.poll(() => requests).toBe(1)
  await page.getByRole('button', { name: '取消连接' }).click()
  await expect(page.getByRole('button', { name: '开始对话', exact: true })).toBeEnabled()
  const stop = calls.find((call) => call.path === '/conversation/sessions/terminate')?.body as { start_attempt_id: string }
  expect(stop.start_attempt_id).toMatch(/^[a-f0-9-]{36}$/)
  const next = page.waitForRequest((request) => request.url().endsWith('/conversation/sessions'))
  await start(page)
  expect((await next).postDataJSON().start_attempt_id).not.toBe(stop.start_attempt_id)
  release()
  await page.waitForTimeout(150)
  expect(await page.evaluate(() => Reflect.get(window, 'sdkTest').instances.length)).toBe(1)
  await expect(page.getByRole('status')).toHaveText('请说话')
})

test('pending SDK A is isolated: late permission/connect/disconnect/message cannot lock or alter fresh B', async ({ page }) => {
  await mockApp(page)
  await externalSDK(page)
  let count = 0
  await page.route('**/api/v1/conversation/sessions', (route) => route.fulfill({ json: eleven(++count === 1 ? 'A' : 'B') }))
  await page.goto('/conversation')
  await expect(page.getByRole('button', { name: '开始对话', exact: true })).toBeVisible()
  // The mock is loaded as a vendor module before Start, not as a substitute control implementation.
  await page.evaluate(() => { Reflect.get(window, 'sdkTest').defer = true })
  await page.getByRole('button', { name: '开始对话', exact: true }).click()
  await expect.poll(() => page.evaluate(() => Reflect.get(window, 'sdkTest').instances.length)).toBe(1)
  await page.getByRole('button', { name: '取消连接' }).click()
  await expect(page.getByText('其他设备的 ElevenLabs 连接及供应商停止计费尚未确认。', { exact: false })).toBeVisible()
  await page.evaluate(() => { Reflect.get(window, 'sdkTest').defer = false })
  await start(page)
  await page.evaluate(() => {
    const old = Reflect.get(window, 'sdkTest').instances[0]
    old.resolve(); old.message('stale A'); old.disconnect()
  })
  await expect(page.getByRole('status')).toHaveText('请说话')
  await expect(page.getByText('stale A')).toHaveCount(0)
  const state = await page.evaluate(() => Reflect.get(window, 'sdkTest').instances.map((item: { ends: number; live: boolean; starts: { conversationToken: string }[] }) => ({ ends: item.ends, live: item.live, token: item.starts[0].conversationToken })))
  expect(state).toHaveLength(2)
  expect(state[0].ends).toBeGreaterThan(0)
  expect(state[0].live).toBe(false)
  expect(state[1]).toMatchObject({ live: true, token: 'credential-B' })
})

for (const failure of ['offline', '500']) {
  test(`${failure} Stop silences local SDK but retains retriable account target until acknowledgment`, async ({ page }) => {
    await mockApp(page)
    await externalSDK(page)
    await page.route('**/api/v1/conversation/sessions', (route) => route.fulfill({ json: eleven('A') }))
    let tries = 0
    const targets: unknown[] = []
    await page.route('**/api/v1/conversation/sessions/terminate', (route) => {
      targets.push(route.request().postDataJSON())
      if (++tries === 1) return failure === 'offline' ? route.abort('internetdisconnected') : route.fulfill({ status: 500, json: { detail: 'temporary' } })
      return route.fulfill({ json: revoked('A') })
    })
    await page.goto('/conversation')
    await start(page)
    await page.getByRole('button', { name: '结束对话', exact: true }).click()
    await expect(page.getByText('本机媒体已停止，但账户结束尚未确认。', { exact: false })).toBeVisible()
    await expect(page.getByRole('button', { name: '开始对话', exact: true })).toHaveCount(0)
    expect(await page.evaluate(() => Reflect.get(window, 'sdkTest').instances[0].live)).toBe(false)
    await page.getByRole('button', { name: '结束账户当前对话' }).click()
    await expect(page.getByRole('button', { name: '开始对话', exact: true })).toBeEnabled()
    expect(targets).toEqual([{ session_id: 'A' }, { session_id: 'A' }])
  })
}

for (const entry of ['reload', '409']) {
  test(`${entry} discovers owner target, requires explicit end then fresh explicit Start`, async ({ page }) => {
    await mockApp(page)
    await externalSDK(page)
    let conflict = entry === 'reload'
    await page.route('**/api/v1/conversation/sessions/active', (route) => route.fulfill({ json: {
      ...revoked('old'), application_state: conflict ? 'expired' : 'none',
      session_id: conflict ? 'old' : null,
    } }))
    let requests = 0
    await page.route('**/api/v1/conversation/sessions', (route) => {
      if (entry === '409' && ++requests === 1) {
        conflict = true
        return route.fulfill({ status: 409, json: { detail: 'active call' } })
      }
      requests++
      return route.fulfill({ json: eleven('new') })
    })
    await page.goto('/conversation')
    if (entry === '409') await page.getByRole('button', { name: '开始对话', exact: true }).click()
    await expect(page.getByRole('button', { name: '结束账户当前对话' })).toBeVisible()
    await page.getByRole('button', { name: '结束账户当前对话' }).click()
    await expect(page.getByRole('button', { name: '开始对话', exact: true })).toBeEnabled()
    expect(await page.evaluate(() => Reflect.get(window, 'sdkTest').instances.length)).toBe(0)
    await start(page)
  })
}

test('cooperating old client closes only A on DB revocation/new B; checks stop on leaving page', async ({ page }) => {
  const calls = await mockApp(page)
  await externalSDK(page)
  await page.route('**/api/v1/conversation/sessions', (route) => route.fulfill({ json: eleven('A') }))
  let revokedByOther = false
  await page.route('**/api/v1/conversation/sessions/active', (route) => route.fulfill({ json: {
    ...revoked(revokedByOther ? 'B' : null), application_state: revokedByOther ? 'active' : 'none',
  } }))
  await page.goto('/conversation')
  await start(page)
  revokedByOther = true
  await expect(page.getByRole('button', { name: '开始对话', exact: true })).toBeEnabled({ timeout: 6000 })
  expect(calls.filter((call) => call.path === '/conversation/sessions/terminate').map((call) => call.body)).toEqual([{ session_id: 'A' }])
  await page.getByRole('button', { name: '返回', exact: true }).click()
  const previous = calls.filter((call) => call.path === '/conversation/sessions/active').length
  await page.waitForTimeout(2300)
  expect(calls.filter((call) => call.path === '/conversation/sessions/active')).toHaveLength(previous)
})

test('discovery errors are not empty-account success, and account change invalidates old pending SDK', async ({ page }) => {
  await mockApp(page)
  await externalSDK(page)
  let failed = true
  await page.route('**/api/v1/conversation/sessions/active', (route) => failed
    ? route.fulfill({ status: 500, json: { detail: 'unavailable' } })
    : route.fulfill({ json: { ...revoked(null), application_state: 'none' } }))
  await page.route('**/api/v1/conversation/sessions', (route) => route.fulfill({ json: eleven('A') }))
  await page.goto('/conversation')
  await expect(page.getByRole('button', { name: '开始对话', exact: true })).toBeDisabled()
  await expect(page.getByText('无法确认账户当前对话', { exact: false })).toBeVisible()
  failed = false
  await page.getByRole('button', { name: '重试检查账户对话' }).click()
  await page.evaluate(() => { Reflect.get(window, 'sdkTest').defer = true })
  await page.getByRole('button', { name: '开始对话', exact: true }).click()
  await expect.poll(() => page.evaluate(() => Reflect.get(window, 'sdkTest').instances.length)).toBe(1)
  await page.evaluate(async () => {
    // Exercise the actual account/session revision and auth notification, not a replacement control.
    const auth = await import('/src/lib/auth.ts')
    auth.logout()
    Reflect.get(window, 'sdkTest').instances[0].resolve()
  })
  expect(await page.evaluate(() => Reflect.get(window, 'sdkTest').instances[0].live)).toBe(false)
  await expect(page.getByRole('button', { name: '结束对话', exact: true })).toHaveCount(0)
})


test('fresh explicit starts select Eleven→Qwen→Qwen→Eleven with new credentials; late Qwen media cannot revive A', async ({ page }) => {
  await mockApp(page)
  await externalSDK(page)
  await fakeAudioAndRelay(page)
  const selected = ['elevenlabs', 'qwen', 'qwen', 'elevenlabs']
  let index = 0
  let current: string | null = null
  const attempts: string[] = []
  await page.route('**/api/v1/conversation/sessions', (route) => {
    attempts.push(route.request().postDataJSON().start_attempt_id)
    const provider = selected[index]
    current = `call-${index++}`
    return route.fulfill({ json: provider === 'elevenlabs' ? eleven(current) : {
      version: 1, session_id: current, provider, balance_seconds: 900, session_limit_seconds: 600,
      connection: { type: 'qwen_relay', path: '/api/v1/conversation/relay', ticket: `ticket-${current}`, expires_at: '2099-01-01T00:00:00Z' },
    } })
  })
  await page.route('**/api/v1/conversation/sessions/active', (route) => route.fulfill({ json: {
    ...revoked(current), application_state: current ? 'active' : 'none',
  } }))
  await page.goto('/conversation')
  for (let call = 0; call < selected.length; call++) {
    if (call === 2) await page.evaluate(() => { Reflect.get(window, 'audioTest').deferred = true })
    await page.getByRole('button', { name: '开始对话', exact: true }).click()
    if (call === 1) {
      await expect.poll(() => page.evaluate(() => Reflect.get(window, 'audioTest').sent.length)).toBe(1)
      await page.evaluate(() => Reflect.get(window, 'audioTest').socket.event({ type: 'ready' }))
    }
    if (call === 2) {
      await expect.poll(() => page.evaluate(() => !!Reflect.get(window, 'audioTest').resolveMedia)).toBe(true)
      await page.getByRole('button', { name: '取消连接' }).click()
    } else {
      await expect(page.getByRole('status')).toHaveText('请说话')
      if (call === 3) {
        await page.evaluate(() => Reflect.get(window, 'audioTest').resolveMedia())
        await expect.poll(() => page.evaluate(() => Reflect.get(window, 'audioTest').stopped)).toBe(2)
        expect(await page.evaluate(() => Reflect.get(window, 'sdkTest').instances.at(-1).live)).toBe(true)
        await expect(page.getByRole('status')).toHaveText('请说话')
      }
      await page.getByRole('button', { name: '结束对话', exact: true }).click()
    }
    await expect(page.getByRole('button', { name: '开始对话', exact: true })).toBeEnabled()
  }
  expect(new Set(attempts).size).toBe(4)
  expect(await page.evaluate(() => Reflect.get(window, 'sdkTest').instances.map((item: { starts: { conversationToken: string }[] }) => item.starts[0].conversationToken))).toEqual(['credential-call-0', 'credential-call-3'])
  expect(await page.evaluate(() => Reflect.get(window, 'audioTest').sent[0])).toBe(JSON.stringify({ type: 'authenticate', ticket: 'ticket-call-1' }))
})

test('hanging discovery times out honestly; late status cannot replace a successful retry', async ({ page }) => {
  await mockApp(page)
  await externalSDK(page)
  await page.clock.install()
  let hold = true
  let entered = 0
  let release!: () => void
  const pending = new Promise<void>((resolve) => { release = resolve })
  await page.route('**/api/v1/conversation/sessions/active', async (route) => {
    if (hold) {
      entered++
      await pending
      return route.fulfill({ json: { ...revoked('stale'), application_state: 'active' } })
    }
    return route.fulfill({ json: { ...revoked(null), application_state: 'none' } })
  })
  try {
    await page.goto('/conversation')
    await expect.poll(() => entered).toBeGreaterThan(0)
    await page.clock.fastForward(5100)
    await expect(page.getByText('无法确认账户当前对话', { exact: false })).toBeVisible()
    await expect(page.getByRole('button', { name: '开始对话', exact: true })).toBeDisabled()
    hold = false
    await page.getByRole('button', { name: '重试检查账户对话' }).click()
    await expect(page.getByRole('button', { name: '开始对话', exact: true })).toBeEnabled()
    release()
    await page.waitForTimeout(100)
    await expect(page.getByRole('button', { name: '结束账户当前对话' })).toHaveCount(0)
  } finally { release() }
})

import { test, expect, type Page, type Route } from '@playwright/test'
import { mockApp } from './fixtures'

type Auth = typeof import('../src/lib/auth')
type Http = typeof import('../src/lib/api')
declare global {
  interface Window {
    authTest: { auth: Auth; http: Http; gates: boolean[]; work: Record<string, Promise<unknown>>; results: Record<string, unknown> }
  }
}

async function modules(page: Page, token = 'old-token', code = 'saved-code') {
  await page.route('**/__auth_module_test__', route => route.fulfill({ contentType: 'text/html', body: '<html></html>' }))
  await page.goto('/__auth_module_test__')
  await page.evaluate(async ({ token, code }) => {
    localStorage.clear()
    if (token) localStorage.setItem('easyspeak_token', token)
    if (code) localStorage.setItem('easyspeak_access_code', code)
    const authPath = '/src/lib/auth.ts'
    const httpPath = '/src/lib/api.ts'
    const auth: Auth = await import(authPath)
    const http: Http = await import(httpPath)
    const gates: boolean[] = []
    auth.onGateChange(needed => gates.push(needed))
    window.authTest = { auth, http, gates, work: {}, results: {} }
  }, { token, code })
}

async function start(page: Page, name: string, operation: 'request' | 'ensure' | 'recover' | 'sms' | 'code' = 'request') {
  await page.evaluate(({ name, operation }) => {
    const t = window.authTest
    const promise = operation === 'request' ? t.http.api.get(`/protected/${name}`)
      : operation === 'ensure' ? t.auth.ensureAuth()
      : operation === 'recover' ? t.auth.silentRelogin()
      : operation === 'sms' ? t.auth.loginWithPhone('13800000000', '123456')
      : t.auth.loginWithCode('new-code')
    t.work[name] = promise.then(value => { t.results[name] = value; return value }, error => {
      const value = { error: error.status ?? error.message }
      t.results[name] = value
      return value
    })
  }, { name, operation })
}

async function finish(page: Page, name: string) {
  return page.evaluate(name => window.authTest.work[name], name)
}
async function state(page: Page) {
  return page.evaluate(() => ({ token: localStorage.getItem('easyspeak_token'), code: localStorage.getItem('easyspeak_access_code'), gates: window.authTest.gates }))
}
const denied = (route: Route) => route.fulfill({ status: 401, json: { detail: 'invalid' } })

for (const token of ['', 'invalid-token']) {
  test(`invalid saved code with ${token || 'no token'} is bounded at startup`, async ({ page }) => {
    await modules(page, token)
    const paths: string[] = []
    await page.route('**/api/v1/**', route => { paths.push(new URL(route.request().url()).pathname); return denied(route) })
    await start(page, 'startup', 'ensure')
    expect(await finish(page, 'startup')).toBe(false)
    expect(paths.filter(p => p.endsWith('web-login'))).toHaveLength(1)
    expect(paths).toHaveLength(token ? 2 : 1)
    expect((await state(page)).gates.at(-1)).toBe(true)
    expect((await state(page)).token).toBeNull()
  })
}

test('credential exchange 401 never recovers or changes a valid session', async ({ page }) => {
  await modules(page)
  let requests = 0
  await page.route('**/api/v1/**', route => { requests++; return denied(route) })
  await page.evaluate(async () => {
    const t = window.authTest
    for (const send of [() => t.http.api.login('bad'), () => t.http.api.smsLogin('13800000000', 'bad'), () => t.http.api.sendSmsCode('13800000000')]) {
      try { await send() } catch { /* expected HTTP 401 */ }
    }
  })
  expect(requests).toBe(3)
  expect((await state(page)).token).toBe('old-token')
  expect((await state(page)).gates).toEqual([true])
})

for (const recoverySucceeds of [false, true]) {
  test(`concurrent 401 coalesces recovery; recovery success=${recoverySucceeds}`, async ({ page }) => {
    await modules(page)
    let exchange: Route | undefined
    let exchanges = 0
    const attempts: Record<string, number> = {}
    await page.route('**/api/v1/**', route => {
      const path = new URL(route.request().url()).pathname
      if (path.endsWith('web-login')) { exchanges++; exchange = route; return }
      attempts[path] = (attempts[path] ?? 0) + 1
      if (route.request().headers().authorization === 'Bearer recovered') return route.fulfill({ json: { ok: true } })
      return denied(route)
    })
    await start(page, 'a'); await start(page, 'b')
    await expect.poll(() => Object.keys(attempts).length).toBe(2)
    await expect.poll(() => exchanges).toBe(1)
    // Both real requests have received 401 and joined the pending exchange.
    await page.waitForTimeout(100)
    if (recoverySucceeds) await exchange!.fulfill({ json: { token: 'recovered' } })
    else await denied(exchange!)
    expect(await finish(page, 'a')).toEqual(recoverySucceeds ? { ok: true } : { error: 401 })
    expect(await finish(page, 'b')).toEqual(recoverySucceeds ? { ok: true } : { error: 401 })
    expect(exchanges).toBe(1)
    expect(Object.values(attempts)).toEqual(recoverySucceeds ? [2, 2] : [1, 1])
    expect((await state(page)).token).toBe(recoverySucceeds ? 'recovered' : null)
  })
}

test('a retry that is also unauthorized fails closed without another recovery', async ({ page }) => {
  await modules(page)
  let exchanges = 0; let requests = 0
  await page.route('**/api/v1/**', route => {
    if (route.request().url().endsWith('web-login')) { exchanges++; return route.fulfill({ json: { token: 'recovered' } }) }
    requests++; return denied(route)
  })
  await start(page, 'a')
  expect(await finish(page, 'a')).toEqual({ error: 401 })
  expect([exchanges, requests]).toEqual([1, 2])
  expect((await state(page)).token).toBeNull()
  expect((await state(page)).gates.at(-1)).toBe(true)
})

for (const explicit of ['sms', 'code', 'logout'] as const) {
  for (const late of ['401', 'success', 'recovery401', 'recoverySuccess'] as const) {
    test(`late ${late} cannot mutate ${explicit} session`, async ({ page }) => {
      await modules(page)
      let pending: Route | undefined
      let exchanges = 0
      await page.route('**/api/v1/**', route => {
        const path = new URL(route.request().url()).pathname
        if (path.endsWith('sms/login')) return route.fulfill({ json: { token: 'new-sms' } })
        if (path.endsWith('web-login')) {
          const body = route.request().postDataJSON()
          if (body.access_code === 'new-code') return route.fulfill({ json: { token: 'new-code-token' } })
          exchanges++; pending = route; return
        }
        pending = route
      })
      await start(page, 'old', late.startsWith('recovery') ? 'recover' : 'request')
      await expect.poll(() => !!pending).toBe(true)
      if (explicit === 'logout') await page.evaluate(() => window.authTest.auth.logout())
      else { await start(page, 'explicit', explicit); await finish(page, 'explicit') }
      const before = await state(page)
      if (late.endsWith('401')) await denied(pending!)
      else await pending!.fulfill({ json: { token: 'stale-token', ok: true } })
      await finish(page, 'old')
      expect(await state(page)).toEqual(before)
      expect(before.token).toBe(explicit === 'sms' ? 'new-sms' : explicit === 'code' ? 'new-code-token' : null)
      expect(before.code).toBe(explicit === 'code' ? 'new-code' : null)
      expect(exchanges).toBe(late.startsWith('recovery') ? 1 : 0)
      if (explicit === 'logout') {
        expect(await page.evaluate(() => window.authTest.auth.silentRelogin())).toBe(false)
      }
    })
  }
}

for (const kind of ['sms', 'code'] as const) {
  test(`in-flight ${kind} login cannot resurrect after logout`, async ({ page }) => {
    await modules(page)
    let pending: Route | undefined
    await page.route('**/api/v1/**', route => { pending = route })
    await start(page, 'login', kind)
    await expect.poll(() => !!pending).toBe(true)
    await page.evaluate(() => window.authTest.auth.logout())
    await pending!.fulfill({ json: { token: 'too-late' } })
    expect(await finish(page, 'login')).toEqual({ error: 401 })
    expect((await state(page)).token).toBeNull()
    expect((await state(page)).gates.at(-1)).toBe(true)
  })
}

for (const failure of ['network', '503', 'recovery503'] as const) {
  test(`startup keeps existing token on ${failure}`, async ({ page }) => {
    await modules(page)
    await page.route('**/api/v1/**', route => {
      if (failure === 'network') return route.abort('failed')
      if (failure === 'recovery503' && route.request().url().endsWith('/auth/me')) return denied(route)
      return route.fulfill({ status: 503, json: { detail: 'unavailable' } })
    })
    await start(page, 'startup', 'ensure')
    expect(await finish(page, 'startup')).toBe(true)
    expect((await state(page)).token).toBe('old-token')
    expect((await state(page)).gates.at(-1)).toBe(false)
  })
}

for (const path of ['/profile', '/practice/review']) {
  test(`${path} opens optimistically with saved token while deferring favorites until /auth/me settles`, async ({ page }) => {
    const calls = await mockApp(page)
    let pending: Route | undefined
    await page.route('**/api/v1/auth/me', route => { pending = route })
    await page.goto(path)
    await expect.poll(() => !!pending).toBe(true)
    // Optimistic boot: never flashes OTP login gate while validating a saved token
    await expect(page.locator('.gate')).toHaveCount(0)
    await expect.poll(() => calls.some(c => path === '/profile' ? c.path === '/review/progress/summary' : c.path.startsWith('/review/'))).toBe(true)
    expect(calls.some(c => c.path === '/favorites/ids')).toBe(false)
    await pending!.fulfill({ json: { authenticated: true } })
    await expect(page.locator('.gate')).toHaveCount(0)
    await expect.poll(() => calls.some(c => c.path === '/favorites/ids')).toBe(true)
  })
}

test('legacy code without token shows BootSplash without flashing OTP gate or mounting protected routes', async ({ page }) => {
  const calls = await mockApp(page, { auth: false })
  await page.addInitScript(() => localStorage.setItem('easyspeak_access_code', 'legacy-code'))
  let pending: Route | undefined
  await page.route('**/api/v1/auth/web-login', route => { pending = route })
  await page.goto('/profile')
  await expect.poll(() => !!pending).toBe(true)
  await expect(page.locator('.boot-splash')).toBeVisible()
  await expect(page.locator('.gate')).toHaveCount(0)
  await page.waitForTimeout(150)
  expect(calls).toEqual([])
  await pending!.fulfill({ json: { token: 'recovered-token' } })
  await expect(page.locator('.boot-splash')).toHaveCount(0)
  await expect(page.locator('.gate')).toHaveCount(0)
  await expect.poll(() => calls.some(c => c.path === '/favorites/ids')).toBe(true)
})

test('SMS success animation gates favorites and old closeGate callback cannot unlock logout', async ({ page }) => {
  const calls = await mockApp(page, { auth: false })
  await page.addInitScript(() => localStorage.setItem('easyspeak_access_code', 'invalid-code'))
  await page.route('**/api/v1/auth/web-login', denied)
  await page.goto('/profile')
  await expect(page.locator('.gate')).toBeVisible()
  expect(calls).toEqual([])
  await page.getByLabel('手机号', { exact: true }).fill('13800000000')
  await page.getByRole('button', { name: '获取验证码' }).click()
  await page.getByLabel('第 1 位验证码').fill('123456')
  await expect(page.getByText('登录成功', { exact: true })).toBeVisible()
  expect(calls.filter(c => !c.path.startsWith('/auth/'))).toEqual([])
  expect(await page.evaluate(() => localStorage.getItem('easyspeak_access_code'))).toBeNull()
  await page.evaluate(async () => { const path = '/src/lib/auth.ts'; const auth: Auth = await import(path); auth.logout() })
  await expect(page.getByLabel('手机号', { exact: true })).toBeEditable()
  await expect(page.getByText('登录成功', { exact: true })).toHaveCount(0)
  await page.waitForTimeout(1200)
  await expect(page.locator('.gate')).toBeVisible()
  expect(calls.filter(c => !c.path.startsWith('/auth/'))).toEqual([])
  await page.getByRole('button', { name: '获取验证码' }).click()
  await page.getByLabel('第 1 位验证码').fill('654321')
  await expect(page.getByText('登录成功', { exact: true })).toBeVisible()
  await expect(page.locator('.gate')).toHaveCount(0)
  await expect.poll(() => calls.some(c => c.path === '/favorites/ids')).toBe(true)
})

for (const status of [401, 200]) {
  test(`startup response ${status} from old session preserves a new SMS success animation`, async ({ page }) => {
    const calls = await mockApp(page)
    let pending: Route | undefined
    await page.route('**/api/v1/auth/me', route => { pending = route })
    await page.route('**/api/v1/review/progress/summary', route => denied(route))
    await page.goto('/profile')
    await expect.poll(() => !!pending).toBe(true)
    await expect(page.locator('.gate')).toBeVisible()
    await page.getByLabel('手机号', { exact: true }).fill('13800000000')
    await page.getByRole('button', { name: '获取验证码' }).click()
    await page.getByLabel('第 1 位验证码').fill('123456')
    await expect(page.getByText('登录成功', { exact: true })).toBeVisible()
    const beforeFavs = calls.filter(c => c.path === '/favorites/ids').length
    await page.unroute('**/api/v1/review/progress/summary')
    await pending!.fulfill({ status, json: { authenticated: status === 200 } })
    await expect(page.getByText('登录成功', { exact: true })).toBeVisible()
    expect(calls.filter(c => c.path === '/favorites/ids').length).toBe(beforeFavs)
    await expect(page.locator('.gate')).toHaveCount(0)
    await expect.poll(() => calls.some(c => c.path === '/favorites/ids')).toBe(true)
    expect(await page.evaluate(() => localStorage.getItem('easyspeak_token'))).toBe('test-token')
  })
}

for (const oldLogin of ['sms', 'code'] as const) {
  test(`a newer explicit login wins over pending ${oldLogin} login`, async ({ page }) => {
    await modules(page)
    let pending: Route | undefined
    await page.route('**/api/v1/**', route => {
      if (!pending) { pending = route; return }
      return route.fulfill({ json: { token: 'latest' } })
    })
    await start(page, 'old', oldLogin)
    await expect.poll(() => !!pending).toBe(true)
    await start(page, 'new', oldLogin === 'sms' ? 'code' : 'sms')
    await finish(page, 'new')
    const before = await state(page)
    await pending!.fulfill({ json: { token: 'stale-explicit' } })
    expect(await finish(page, 'old')).toEqual({ error: 401 })
    expect(await state(page)).toEqual(before)
    expect(before.token).toBe('latest')
  })
}

test('offline legacy code without a token cannot mount an authenticated session', async ({ page }) => {
  await modules(page, '')
  await page.route('**/api/v1/**', route => route.abort('failed'))
  await start(page, 'startup', 'ensure')
  expect(await finish(page, 'startup')).toBe(false)
  expect((await state(page)).token).toBeNull()
  expect((await state(page)).gates.at(-1)).toBe(true)
})

test('late success cannot reopen a session invalidated by another request', async ({ page }) => {
  await modules(page, 'old-token', '')
  let pending: Route | undefined
  await page.route('**/api/v1/**', route => {
    if (route.request().url().endsWith('/auth/me')) { pending = route; return }
    return denied(route)
  })
  await start(page, 'startup', 'ensure')
  await expect.poll(() => !!pending).toBe(true)
  await start(page, 'invalid')
  await finish(page, 'invalid')
  await pending!.fulfill({ json: { authenticated: true } })
  expect(await finish(page, 'startup')).toBe(false)
  expect((await state(page)).token).toBeNull()
  expect((await state(page)).gates.at(-1)).toBe(true)
})

for (const login of ['sms', 'code'] as const) {
  for (const phase of ['old401-before-login-success', 'recovery-before-login-success', 'request-during-login'] as const) {
    test(`${phase} is isolated from explicit ${login} login`, async ({ page }) => {
      await modules(page)
      let old: Route | undefined
      let explicit: Route | undefined
      let exchanges = 0
      await page.route('**/api/v1/**', route => {
        const path = new URL(route.request().url()).pathname
        if (path.endsWith('/sms/login') || (path.endsWith('/web-login') && route.request().postDataJSON().access_code === 'new-code')) {
          explicit = route; return
        }
        if (path.endsWith('/web-login')) exchanges++
        old = route
      })
      if (phase !== 'request-during-login') {
        await start(page, 'old', phase === 'recovery-before-login-success' ? 'recover' : 'request')
        await expect.poll(() => !!old).toBe(true)
      }
      await start(page, 'explicit', login)
      await expect.poll(() => !!explicit).toBe(true)
      if (phase === 'request-during-login') {
        await start(page, 'old')
        await expect.poll(() => !!old).toBe(true)
        await explicit!.fulfill({ json: { token: 'latest' } })
        await finish(page, 'explicit')
        await denied(old!)
      } else {
        if (phase === 'recovery-before-login-success') await old!.fulfill({ json: { token: 'stale-recovery' } })
        else await denied(old!)
        await finish(page, 'old')
        expect((await state(page)).token).toBe('old-token')
        await explicit!.fulfill({ json: { token: 'latest' } })
      }
      await finish(page, 'explicit'); await finish(page, 'old')
      expect((await state(page)).token).toBe('latest')
      expect((await state(page)).gates.at(-1)).toBe(false)
      expect(exchanges).toBe(phase === 'recovery-before-login-success' ? 1 : 0)
    })
  }
}

test('late 401 for an already recovered token retries without a second exchange', async ({ page }) => {
  await modules(page)
  let delayed: Route | undefined
  let exchanges = 0
  await page.route('**/api/v1/**', route => {
    if (route.request().url().endsWith('/web-login')) {
      exchanges++; return route.fulfill({ json: { token: 'recovered' } })
    }
    if (route.request().headers().authorization === 'Bearer recovered') return route.fulfill({ json: { ok: true } })
    if (route.request().url().endsWith('/delayed')) { delayed = route; return }
    return denied(route)
  })
  await start(page, 'delayed')
  await expect.poll(() => !!delayed).toBe(true)
  await start(page, 'first')
  expect(await finish(page, 'first')).toEqual({ ok: true })
  await denied(delayed!)
  expect(await finish(page, 'delayed')).toEqual({ ok: true })
  expect(exchanges).toBe(1)
})

for (const startup of ['token', 'legacy-code'] as const) {
  for (const login of ['sms', 'code'] as const) {
    for (const lateStatus of [200, 401]) {
      test(`${login} mounts independently of unresolved ${startup} startup, late ${lateStatus}`, async ({ page }) => {
        const calls = await mockApp(page, { auth: startup === 'token' })
        if (startup === 'legacy-code') await page.addInitScript(() => localStorage.setItem('easyspeak_access_code', 'obsolete-code'))
        let pending: Route | undefined
        await page.route(startup === 'token' ? '**/api/v1/auth/me' : '**/api/v1/auth/web-login', route => {
          if (startup === 'legacy-code' && route.request().postDataJSON().access_code !== 'obsolete-code') return route.fallback()
          pending = route
        })
        if (startup === 'token' && login === 'sms') {
          await page.route('**/api/v1/review/progress/summary', route => denied(route))
        }
        const favoriteHeaders: string[] = []
        page.on('request', request => {
          if (request.url().endsWith('/favorites/ids')) favoriteHeaders.push(request.headers().authorization)
        })
        await page.goto('/profile')
        await expect.poll(() => !!pending).toBe(true)
        if (login === 'sms' && startup === 'token') {
          await expect(page.locator('.gate')).toBeVisible()
          await page.getByLabel('手机号', { exact: true }).fill('13800000000')
          await page.getByRole('button', { name: '获取验证码' }).click()
          await page.getByLabel('第 1 位验证码').fill('123456')
          await expect(page.getByText('登录成功', { exact: true })).toBeVisible()
          await page.waitForTimeout(200)
          await expect(page.getByText('登录成功', { exact: true })).toBeVisible()
        } else if (login === 'sms') {
          await page.evaluate(async () => { const path = '/src/lib/auth.ts'; const auth: Auth = await import(path); await auth.loginWithPhone('13800000000', '123456') })
        } else {
          await page.evaluate(async () => { const path = '/src/lib/auth.ts'; const auth: Auth = await import(path); await auth.loginWithCode('new-code') })
        }
        // Unpin summary 401 so reloaded profile route resolves cleanly after explicit login
        await page.unroute('**/api/v1/review/progress/summary')
        // The original startup response remains held until AFTER protected mounts/favorites.
        await expect(page.locator('.gate')).toHaveCount(0)
        await expect.poll(() => calls.some(c => c.path === '/review/progress/summary')).toBe(true)
        await expect.poll(() => favoriteHeaders).toEqual(['Bearer test-token'])
        await pending!.fulfill({ status: lateStatus, json: { token: 'obsolete-startup-token', authenticated: true } })
        // A subsequent real protected request proves late completion cannot close this session.
        const token = await page.evaluate(async () => {
          const path = '/src/lib/api.ts'; const http: Http = await import(path)
          await http.api.get('/quota/me')
          return http.storage.getToken()
        })
        expect(token).toBe('test-token')
        await expect(page.locator('.gate')).toHaveCount(0)
        expect(await page.evaluate(() => localStorage.getItem('easyspeak_access_code'))).toBe(login === 'code' ? 'new-code' : null)
      })
    }
  }
}

for (const login of ['sms', 'code'] as const) {
  for (const savedCode of [false, true]) {
    for (const ordering of ['protected-first', 'explicit-first'] as const) {
      for (const outcome of ['success', 'failure', 'logout'] as const) {
        test(`${login}, savedCode=${savedCode}, ${ordering}, ${outcome}: pending exchange owns replacement`, async ({ page }) => {
          await modules(page, 'old-token', savedCode ? 'saved-code' : '')
          let explicit: Route | undefined
          let protectedRequest: Route | undefined
          let recoveries = 0
          await page.route('**/api/v1/**', route => {
            const path = new URL(route.request().url()).pathname
            if (path.endsWith('/sms/login') || (path.endsWith('/web-login') && route.request().postDataJSON().access_code === 'new-code')) {
              explicit = route; return
            }
            if (path.endsWith('/web-login')) { recoveries++; return denied(route) }
            if (path.endsWith('/during')) { protectedRequest = route; return }
            return denied(route)
          })
          await start(page, 'explicit', login)
          await expect.poll(() => !!explicit).toBe(true)
          await start(page, 'during')
          await expect.poll(() => !!protectedRequest).toBe(true)
          if (ordering === 'protected-first') {
            const before = await state(page)
            await denied(protectedRequest!)
            expect(await finish(page, 'during')).toEqual({ error: 401 })
            expect(await state(page)).toEqual(before)
            expect(await page.evaluate(() => window.authTest.auth.silentRelogin())).toBe(false)
            expect(recoveries).toBe(0)
          }
          if (outcome === 'logout') await page.evaluate(() => window.authTest.auth.logout())
          if (outcome === 'failure') await denied(explicit!)
          else await explicit!.fulfill({ json: { token: 'replacement' } })
          const explicitResult = await finish(page, 'explicit')
          if (ordering === 'explicit-first') {
            await denied(protectedRequest!)
            expect(await finish(page, 'during')).toEqual({ error: 401 })
          }
          expect(explicitResult).toEqual(outcome === 'success' ? { token: 'replacement' } : { error: 401 })
          const current = await state(page)
          expect(current.token).toBe(outcome === 'success' ? 'replacement' : outcome === 'failure' ? 'old-token' : null)
          expect(recoveries).toBe(0)
          if (outcome === 'failure') {
            // Failure releases ownership: the next fresh protected request still recovers at most once.
            await start(page, 'after')
            expect(await finish(page, 'after')).toEqual({ error: 401 })
            expect(recoveries).toBe(savedCode ? 1 : 0)
            expect((await state(page)).token).toBeNull()
          }
        })
      }
    }
  }
}

for (const outcome of ['failure', 'success'] as const) {
  test(`a replacement ${outcome} cancels the old SMS animation and leaves usable auth UI`, async ({ page }) => {
    const calls = await mockApp(page, { auth: false })
    await page.goto('/profile')
    await page.getByLabel('手机号', { exact: true }).fill('13800000000')
    await page.getByRole('button', { name: '获取验证码' }).click()
    await page.getByLabel('第 1 位验证码').fill('123456')
    await expect(page.getByText('登录成功', { exact: true })).toBeVisible()
    let pending: Route | undefined
    await page.route('**/api/v1/auth/web-login', route => { pending = route })
    await page.evaluate(async () => {
      const path = '/src/lib/auth.ts'; const auth: Auth = await import(path)
      window.authTest = { auth, http: {} as Http, gates: [], results: {}, work: {} }
      window.authTest.work.replacement = auth.loginWithCode('replacement').catch(() => false)
    })
    await expect.poll(() => !!pending).toBe(true)
    await expect(page.getByLabel('手机号', { exact: true })).toBeEditable()
    await expect(page.getByText('登录成功', { exact: true })).toHaveCount(0)
    await page.waitForTimeout(1200)
    await expect(page.getByLabel('手机号', { exact: true })).toBeEditable()
    expect(calls.filter(c => !c.path.startsWith('/auth/'))).toEqual([])
    if (outcome === 'success') await pending!.fulfill({ json: { token: 'replacement' } })
    else await denied(pending!)
    await page.evaluate(() => window.authTest.work.replacement)
    if (outcome === 'failure') {
      await page.getByRole('button', { name: '获取验证码' }).click()
      await page.getByLabel('第 1 位验证码').fill('654321')
      await expect(page.getByText('登录成功', { exact: true })).toBeVisible()
    }
    await expect(page.locator('.gate')).toHaveCount(0)
    await expect.poll(() => calls.some(c => c.path === '/favorites/ids')).toBe(true)
  })
}

test('an immediate stale open-gate snapshot cannot bypass pending startup validation', async ({ page }) => {
  await modules(page)
  const calls = await mockApp(page)
  await start(page, 'authenticated', 'code')
  await finish(page, 'authenticated')
  expect((await state(page)).gates.at(-1)).toBe(false)
  let pendingLogin: Route | undefined
  const startup: Route[] = []
  await page.route('**/api/v1/auth/sms/login', route => { pendingLogin = route })
  await page.route('**/api/v1/auth/me', route => { startup.push(route) })
  await start(page, 'replacement', 'sms')
  await expect.poll(() => !!pendingLogin).toBe(true)
  // This blank module document bypasses Vite's index.html transform; install its standard preamble.
  await page.addScriptTag({ type: 'module', content: `
    import RefreshRuntime from '/@react-refresh'
    RefreshRuntime.injectIntoGlobalHook(window)
    window.$RefreshReg$ = () => {}
    window.$RefreshSig$ = () => type => type
    window.__vite_plugin_react_preamble_installed__ = true
  ` })
  await page.evaluate(async () => {
    history.replaceState(null, '', '/profile')
    const root = document.createElement('div')
    root.id = 'root'
    document.body.append(root)
    const main = '/src/main.tsx'
    await import(main)
  })
  await expect.poll(() => startup.length).toBeGreaterThan(0)
  await expect(page.locator('.gate')).toBeVisible()
  await page.waitForTimeout(150)
  expect(calls.filter(c => !c.path.startsWith('/auth/'))).toEqual([])
  await pendingLogin!.fulfill({ json: { token: 'replacement' } })
  await finish(page, 'replacement')
  await expect(page.locator('.gate')).toHaveCount(0)
  await expect.poll(() => calls.some(c => c.path === '/favorites/ids')).toBe(true)
  for (const route of startup) await denied(route)
  expect((await state(page)).token).toBe('replacement')
  await expect(page.locator('.gate')).toHaveCount(0)
})

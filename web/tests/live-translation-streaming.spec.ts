import { expect, test } from '@playwright/test'
import { mockApp } from './fixtures'
import { fakeAudioAndRelay } from './realtime-fixtures'

const duplexBootstrap = {
  version: 1,
  session_id: 'exp-duplex-1',
  provider: 'gemini_duplex',
  mode: 'free',
  correction_mode: 'immersive',
  policy_version: 'conv-policy-2026-12-v1',
  session_features: {
    correction_mode: 'immersive',
    translation_enabled: true,
    show_translation_toggle: true,
    supports_hints: true,
    supports_interrupt: true,
    supports_wrap: true,
    server_managed_wrap: true,
    full_duplex: true,
  },
  hint_fallback: [],
  balance_seconds: 900,
  session_limit_seconds: 600,
  connection: {
    type: 'gemini_duplex_relay',
    path: '/api/v1/conversation/relay',
    ticket: 'duplex-ticket',
    expires_at: '2099-01-01T00:00:00Z',
  },
}

test('live WS translation streams while agent is speaking and skips REST HTTP call', async ({ page }) => {
  await mockApp(page)
  await fakeAudioAndRelay(page)
  await page.route('**/api/v1/conversation/preferences', (route) => route.fulfill({
    json: { correction_mode: 'immersive', show_translation_toggle: true, translation_enabled: true },
  }))
  await page.route('**/api/v1/conversation/sessions', (route) => route.fulfill({ json: duplexBootstrap }))

  let httpTranslationCalls = 0
  await page.route('**/api/v1/conversation/sessions/exp-duplex-1/translations', (route) => {
    httpTranslationCalls += 1
    return route.fulfill({ json: { session_id: 'exp-duplex-1', target_lang: 'zh-CN', items: [] } })
  })

  await page.goto('/conversation')
  await page.getByRole('button', { name: '开始对话' }).click()
  await expect.poll(() => page.evaluate(() => Boolean(Reflect.get(window, 'audioTest').socket))).toBe(true)

  await page.evaluate(() => {
    const state = Reflect.get(window, 'audioTest')
    state.socket.event({ type: 'ready', full_duplex: true, live_translation: true })
    state.socket.event({ type: 'transcript', role: 'agent', item_id: 'a-1', text: 'Sounds great to me! What did you do', final: false })
    state.socket.event({ type: 'translation', item_id: 'a-1', status: 'streaming', text: '听起来不错！' })
  })

  // Must NOT auto-send translation_pref on ready (keeps startup sent frame count == 1).
  expect(await page.evaluate(() => Reflect.get(window, 'audioTest').sent.length)).toBe(1)

  // Streaming translation is visible even before the AI turn is finalized.
  const trBox = page.locator('.conversation-line--agent .conversation-line__translation')
  await expect(trBox).toContainText('听起来不错！')
  await expect(trBox.locator('.conversation-tr-cursor')).toBeVisible()

  await page.evaluate(() => {
    const state = Reflect.get(window, 'audioTest')
    state.socket.event({ type: 'transcript', role: 'agent', item_id: 'a-1', text: 'Sounds great to me! What did you do next?', final: true })
    state.socket.event({ type: 'translation', item_id: 'a-1', status: 'ready', text: '听起来不错！后来你做了什么？' })
  })

  await expect(trBox).toContainText('听起来不错！后来你做了什么？')
  await expect(trBox.locator('.conversation-tr-cursor')).toHaveCount(0)
  await page.waitForTimeout(300)
  expect(httpTranslationCalls).toBe(0)
})

test('toggling translation mid-call sends WS translation_pref and backfills older turns via REST', async ({ page }) => {
  await mockApp(page)
  await fakeAudioAndRelay(page)
  await page.route('**/api/v1/conversation/preferences', (route) => route.fulfill({
    json: { correction_mode: 'immersive', show_translation_toggle: true, translation_enabled: route.request().method() === 'PUT' },
  }))
  await page.route('**/api/v1/conversation/sessions', (route) => route.fulfill({
    json: { ...duplexBootstrap, session_features: { ...duplexBootstrap.session_features, translation_enabled: false } },
  }))

  let restBackfillIds: string[] = []
  await page.route('**/api/v1/conversation/sessions/exp-duplex-1/translations', (route) => {
    const body = route.request().postDataJSON() as { items: Array<{ message_id: string; text: string }> }
    restBackfillIds = body.items.map((item) => item.message_id)
    return route.fulfill({
      json: {
        session_id: 'exp-duplex-1',
        target_lang: 'zh-CN',
        items: body.items.map((item) => ({ message_id: item.message_id, status: 'ready', translation: '补翻：欢迎回来' })),
      },
    })
  })

  await page.goto('/conversation')
  await page.getByRole('button', { name: '开始对话' }).click()
  await expect.poll(() => page.evaluate(() => Boolean(Reflect.get(window, 'audioTest').socket))).toBe(true)

  await page.evaluate(() => {
    const state = Reflect.get(window, 'audioTest')
    state.socket.event({ type: 'ready', full_duplex: true, live_translation: true })
    state.socket.event({ type: 'transcript', role: 'agent', item_id: 'a-old', text: 'Welcome back!', final: true })
  })

  await page.getByRole('button', { name: 'AI 译文' }).click()

  await expect(page.locator('.conversation-line--agent .conversation-line__translation')).toContainText('补翻：欢迎回来')
  expect(restBackfillIds).toEqual(['a-old'])
  const sentStrings = await page.evaluate(() => Reflect.get(window, 'audioTest').sent.filter((x: unknown) => typeof x === 'string'))
  expect(sentStrings).toContain(JSON.stringify({ type: 'translation_pref', enabled: true }))
})

test('falls back to REST translation when WS live translation produces no event within timeout', async ({ page }) => {
  await mockApp(page)
  await fakeAudioAndRelay(page)
  await page.route('**/api/v1/conversation/preferences', (route) => route.fulfill({
    json: { correction_mode: 'immersive', show_translation_toggle: true, translation_enabled: true },
  }))
  await page.route('**/api/v1/conversation/sessions', (route) => route.fulfill({ json: duplexBootstrap }))

  let fallbackCalls = 0
  await page.route('**/api/v1/conversation/sessions/exp-duplex-1/translations', (route) => {
    fallbackCalls += 1
    const body = route.request().postDataJSON() as { items: Array<{ message_id: string }> }
    return route.fulfill({
      json: {
        session_id: 'exp-duplex-1',
        target_lang: 'zh-CN',
        items: body.items.map((item) => ({ message_id: item.message_id, status: 'ready', translation: '兜底译文成功' })),
      },
    })
  })

  await page.goto('/conversation')
  await page.getByRole('button', { name: '开始对话' }).click()
  await expect.poll(() => page.evaluate(() => Boolean(Reflect.get(window, 'audioTest').socket))).toBe(true)

  await page.evaluate(() => {
    const state = Reflect.get(window, 'audioTest')
    state.socket.event({ type: 'ready', full_duplex: true, live_translation: true })
    state.socket.event({ type: 'transcript', role: 'agent', item_id: 'a-miss', text: 'Let us try again.', final: true })
  })

  // Should NOT fire REST immediately while waiting for WS live translation
  await page.waitForTimeout(300)
  expect(fallbackCalls).toBe(0)

  // After ~1.8s fallback fires automatically
  await expect(page.locator('.conversation-line--agent .conversation-line__translation')).toContainText('兜底译文成功', { timeout: 4000 })
  expect(fallbackCalls).toBe(1)
})

test('shows waiting cursor immediately on live delta and reveals burst sentence progressively like a typewriter', async ({ page }) => {
  await mockApp(page)
  await fakeAudioAndRelay(page)
  await page.route('**/api/v1/conversation/preferences', (route) => route.fulfill({
    json: { correction_mode: 'immersive', show_translation_toggle: true, translation_enabled: true },
  }))
  await page.route('**/api/v1/conversation/sessions', (route) => route.fulfill({ json: duplexBootstrap }))

  await page.goto('/conversation')
  await page.getByRole('button', { name: '开始对话' }).click()
  await expect.poll(() => page.evaluate(() => Boolean(Reflect.get(window, 'audioTest').socket))).toBe(true)

  const trBox = page.locator('.conversation-line--agent .conversation-line__translation')
  await page.evaluate(() => {
    const state = Reflect.get(window, 'audioTest')
    state.socket.event({ type: 'ready', full_duplex: true, live_translation: true })
    state.socket.event({ type: 'transcript', role: 'agent', item_id: 'a-tw', text: 'Oh, nice!', final: false })
  })

  await expect(trBox.locator('.conversation-tr-streaming.is-waiting .conversation-tr-cursor')).toBeVisible()

  const burstText = '哦，不错！网球是很好的锻炼方式，非常解压。'
  const immediateLength = await page.evaluate((text) => {
    const state = Reflect.get(window, 'audioTest')
    state.socket.event({ type: 'translation', item_id: 'a-tw', status: 'streaming', text })
    const el = document.querySelector('.conversation-line--agent .conversation-line__translation')
    return Array.from(el?.textContent ?? '').length
  }, burstText)

  expect(immediateLength).toBeLessThan(Array.from(burstText).length)
  await expect(trBox.locator('.conversation-tr-cursor')).toBeVisible()
  await expect(trBox).toContainText(burstText, { timeout: 1500 })

  await page.evaluate((text) => {
    const state = Reflect.get(window, 'audioTest')
    state.socket.event({ type: 'transcript', role: 'agent', item_id: 'a-tw', text: 'Oh, nice! Tennis is a great workout and very relaxing.', final: true })
    state.socket.event({ type: 'translation', item_id: 'a-tw', status: 'ready', text })
  }, burstText)

  await expect(trBox.locator('.conversation-tr-cursor')).toHaveCount(0)
})

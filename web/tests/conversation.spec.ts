import { test, expect, type Page } from '@playwright/test'
import { mockApp } from './fixtures'

// End while mocked API routes still exist; teardown pagehide must not hit Vite's proxy.
test.afterEach(async ({ page }) => {
  const end = page.getByRole('button', { name: '结束对话', exact: true })
  if (await end.isVisible()) await end.click()
  await page.goto('about:blank')
})

// Replace only the paid SDK boundary; exercise the application provider adapter.
async function mockConversationSdk(page: Page) {
  await page.route('**/src/lib/elevenLabsConversation.ts*', async (route) => {
    const source = await page.request.get('/src/pages/Conversation.tsx')
    const reactPath = (await source.text()).match(/from "(\/node_modules\/\.vite\/deps\/react\.js[^"]*)"/)?.[1]
    if (!reactPath) throw new Error('Could not locate the app React module')
    await route.fulfill({
      contentType: 'application/javascript',
      body: `
        import React from ${JSON.stringify(reactPath)};
        const { useState, useRef, useCallback } = React;
        export function ConversationProvider({ children }) { return children; }
        export function useConversation(callbacks) {
          const callbacksRef = useRef(callbacks);
          callbacksRef.current = callbacks;
          const [status, setStatus] = useState('disconnected');
          const [isMuted, setMuted] = useState(false);
          const [isSpeaking, setSpeaking] = useState(false);
          const live = useRef(false);
          const startSession = useCallback((options) => {
            window.voice.starts.push(options);
            setMuted(false);
            setSpeaking(false);
            if (window.voice.failure) {
              setStatus('error');
              const error = new DOMException('Permission denied', 'NotAllowedError');
              callbacksRef.current.onError(error.message, error);
              return;
            }
            live.current = true;
            setStatus('connected');
            callbacksRef.current.onConnect({ conversationId: 'test-conversation' });
          }, []);
          const endSession = useCallback(() => {
            window.voice.ends++;
            if (!live.current) return;
            live.current = false;
            setStatus('disconnected');
            callbacksRef.current.onDisconnect({ reason: 'user' });
          }, []);
          window.voice.message = (message, source, event_id) =>
            callbacksRef.current.onMessage({ message, source, event_id });
          window.voice.speaking = setSpeaking;
          return { status, isMuted, isSpeaking, setMuted, startSession, endSession };
        }
      `,
    })
  })
  await page.addInitScript(() => {
    Object.assign(window, { voice: { starts: [], ends: 0, failure: false } })
  })
}

async function voiceState(page: Page) {
  return page.evaluate(() => Reflect.get(window, 'voice') as {
    starts: Record<string, unknown>[]
    ends: number
    failure: boolean
  })
}

test('unauthenticated visitors cannot enter voice or request tokens', async ({ page }) => {
  const calls = await mockApp(page, { auth: false })
  await page.goto('/conversation')
  await expect(page.locator('.gate__form')).toBeVisible()
  await expect(page.getByRole('button', { name: '开始对话' })).toHaveCount(0)
  expect(calls.some(({ path }) => path === '/conversation/sessions')).toBe(false)
})

test('real SDK page shows missing configuration and retries authenticated token fetch', async ({ page }) => {
  await mockApp(page)
  let attempts = 0
  await page.route('**/api/v1/conversation/sessions', (route) => {
    attempts++
    expect(route.request().headers().authorization).toBe('Bearer local-browser-test')
    return route.fulfill({ status: 503, json: { detail: '实时对话尚未配置' } })
  })
  await page.goto('/conversation')
  await expect(page.getByRole('button', { name: '开始对话' })).toBeEnabled()
  await expect(page.getByRole('region', { name: '对话记录' })).toHaveCount(0)
  await page.getByRole('button', { name: '开始对话' }).click()
  await expect(page.getByRole('alert')).toContainText('实时对话尚未配置')
  await page.getByRole('button', { name: '重试', exact: true }).click()
  await expect.poll(() => attempts).toBe(2)
  await page.locator('.tabbar__links a[href="/"]').click()
  await expect(page).toHaveURL('/')
})

test('provider choice requires explicit start, recovers from stale policy, and locks the next selection until stop', async ({ page }) => {
  await mockApp(page)
  await mockConversationSdk(page)
  let discoveries = 0
  const starts: string[] = []
  await page.route('**/api/v1/conversation/providers', (route) => {
    discoveries++
    return route.fulfill({ json: discoveries === 1
      ? { default_provider: 'qwen', providers: ['qwen', 'elevenlabs'], history_view: 'unified' }
      : { default_provider: 'elevenlabs', providers: ['elevenlabs'], history_view: 'unified' } })
  })
  await page.route('**/api/v1/conversation/sessions', (route) => {
    const { provider } = route.request().postDataJSON()
    starts.push(provider)
    if (provider === 'qwen') return route.fulfill({ status: 409, json: { detail: 'provider_unavailable' } })
    return route.fulfill({ json: { version: 1, session_id: 'choice-call', provider: 'elevenlabs',
      connection: { type: 'elevenlabs_webrtc', token: 'test-choice', conversation_id: 'choice-call' },
      balance_seconds: 900, session_limit_seconds: 600 } })
  })
  await page.goto('/conversation')
  const picker = page.getByRole('combobox', { name: '下次对话供应商' })
  const start = page.getByRole('button', { name: '开始对话' })
  await expect(picker).toHaveValue('')
  await picker.selectOption('qwen')
  expect(starts).toEqual([])
  await start.click()
  await expect(page.getByRole('alert')).toContainText('所选语音供应商已不可用')
  await expect(picker).toBeEnabled()
  await expect(picker).toHaveValue('')
  await expect(start).toBeDisabled()
  expect(starts).toEqual(['qwen'])
  await picker.selectOption('elevenlabs')
  expect(starts).toEqual(['qwen'])
  await start.click()
  await expect(page.getByText('本次：ElevenLabs')).toBeVisible()
  await expect(picker).toHaveCount(0)
  expect(starts).toEqual(['qwen', 'elevenlabs'])
  await expect.poll(async () => (await voiceState(page)).starts.length).toBe(1)
  await page.getByRole('button', { name: '结束对话', exact: true }).click()
  await expect(picker).toBeEnabled()
})

test('setup stays locked until account discovery and stopping a discovered call are confirmed', async ({ page }) => {
  const calls = await mockApp(page)
  await page.route('**/api/v1/conversation/providers', (route) => route.fulfill({ json: {
    default_provider: 'elevenlabs', providers: ['elevenlabs'], history_view: 'unified',
  } }))
  let discovered!: () => void
  const pending = new Promise<void>((resolve) => { discovered = resolve })
  await page.route('**/api/v1/conversation/sessions/active', async (route) => {
    await pending
    return route.fulfill({ json: { session_id: 'old-call', provider: 'elevenlabs',
      application_state: 'expired', transport_state: 'unconfirmed', settlement_state: 'pending' } })
  })
  await page.goto('/conversation')
  const picker = page.getByRole('combobox', { name: '下次对话供应商' })
  const start = page.getByRole('button', { name: '开始对话' })
  await expect(page.getByText('正在检查账户对话…')).toBeVisible()
  await expect(picker).toHaveCount(0)
  await expect(start).toBeDisabled()
  discovered()
  await expect(page.getByRole('status')).toHaveText('账户有未结束的对话')
  await expect(picker).toHaveCount(0)
  await expect(start).toHaveCount(0)
  await page.getByRole('button', { name: '结束账户当前对话' }).click()
  await expect(picker).toBeEnabled()
  await expect(start).toBeEnabled()
  expect(calls.find(({ path }) => path === '/conversation/sessions/terminate')?.body).toEqual({ session_id: 'old-call' })
  expect(calls.some(({ path }) => path === '/conversation/sessions')).toBe(false)
})

test('short setup allows a provider refresh without offering an unavailable Start', async ({ page }) => {
  const calls = await mockApp(page)
  await page.setViewportSize({ width: 360, height: 300 })
  let refreshes = 0
  await page.route('**/api/v1/conversation/providers', (route) => {
    if (++refreshes === 1) return route.fulfill({ status: 503, json: { detail: 'unavailable' } })
    return route.fulfill({ json: { default_provider: 'elevenlabs',
      providers: refreshes === 2 ? [] : ['fish_audio'], history_view: 'unified' } })
  })
  await page.goto('/conversation')
  const picker = page.getByRole('combobox', { name: '下次对话供应商' })
  const start = page.getByRole('button', { name: '开始对话', exact: true })
  const retry = page.getByRole('button', { name: '语音供应商加载失败，重试' })
  await expect(start).toBeDisabled()
  await expect(picker).toHaveCount(0)
  await retry.click()
  await expect(page.getByText('目前没有可用的语音供应商。')).toBeVisible()
  await expect(start).toBeDisabled()
  await expect(picker).toHaveCount(0)
  await page.getByRole('button', { name: '重新检查语音供应商' }).click()
  await expect(picker.locator('option:disabled')).toHaveText('请选择语音供应商')
  await expect(start).toBeDisabled()
  await picker.selectOption('fish_audio')
  await expect(start).toBeEnabled()
  expect(calls.some(({ path }) => path === '/conversation/sessions')).toBe(false)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true)
})

test('default Start does not pin the provider shown at discovery', async ({ page }) => {
  await mockApp(page)
  await mockConversationSdk(page)
  await page.route('**/api/v1/conversation/providers', (route) => route.fulfill({ json: {
    default_provider: 'qwen', providers: ['qwen', 'elevenlabs'], history_view: 'unified',
  } }))
  await page.route('**/api/v1/conversation/sessions', (route) => {
    expect(route.request().postDataJSON()).not.toHaveProperty('provider')
    return route.fulfill({ json: { version: 1, session_id: 'updated-default', provider: 'elevenlabs',
      connection: { type: 'elevenlabs_webrtc', token: 'test-default', conversation_id: 'updated-default' },
      balance_seconds: 900, session_limit_seconds: 600 } })
  })
  await page.goto('/conversation')
  const picker = page.getByRole('combobox', { name: '下次对话供应商' })
  await expect(picker.locator('option:checked')).toHaveText('使用默认供应商 · Qwen')
  await page.getByRole('button', { name: '开始对话' }).click()
  await expect(page.getByText('本次：ElevenLabs')).toBeVisible()
  await expect.poll(async () => (await voiceState(page)).starts.length).toBe(1)
})

test('unified history shows metadata and speech separately and deletes only the local copy', async ({ page }) => {
  await mockApp(page)
  const qwen = { session_id: 'qwen-history', provider: 'qwen', started_at: '2026-11-18T01:00:00Z',
    ended_at: '2026-11-18T01:01:00Z', duration_seconds: 60, transcript_status: 'partial',
    message_count: 2, model_ids: ['recorded-qwen-model'], model_attribution_complete: true }
  const eleven = { ...qwen, session_id: 'eleven-history', provider: 'elevenlabs', ended_at: null,
    duration_seconds: null, transcript_status: 'unavailable', message_count: 0, model_ids: [], model_attribution_complete: false }
  let deleted = false
  await page.route('**/api/v1/conversation/providers', (route) => route.fulfill({
    json: { default_provider: 'fish_audio', providers: ['fish_audio'], history_view: 'unified' },
  }))
  await page.route('**/api/v1/conversation/history**', (route) => {
    const url = new URL(route.request().url())
    expect(url.searchParams.get('view')).toBe('unified')
    expect(route.request().headers().authorization).toBe('Bearer local-browser-test')
    if (url.pathname.endsWith('/qwen-history')) {
      if (route.request().method() === 'DELETE') { deleted = true; return route.fulfill({ json: { deleted } }) }
      return route.fulfill({ json: { ...qwen, messages: [
        { role: 'user', text: '你好，世界', interrupted: false }, { role: 'agent', text: 'Good morning!', interrupted: true },
      ] } })
    }
    const items = deleted ? [eleven] : [qwen, eleven]
    return route.fulfill({ json: { items, total: items.length, page: 1, size: 20, pages: 1 } })
  })
  await page.goto('/conversation/history')
  await expect(page.getByText('recorded-qwen-model')).toBeVisible()
  await expect(page.getByText('模型未记录')).toBeVisible()
  await expect(page.getByText('时长未记录')).toBeVisible()
  await expect(page.getByText('你好，世界')).toHaveCount(0)
  await page.getByRole('link', { name: /Qwen/ }).click()
  await expect(page.getByText('你好，世界')).toBeVisible()
  await expect(page.getByText('Good morning!（已打断）')).toBeVisible()
  page.once('dialog', async (dialog) => {
    expect(dialog.message()).toContain('不会删除供应商端记录')
    await dialog.accept()
  })
  await page.getByRole('button', { name: /删除/ }).click()
  await expect(page).toHaveURL('/conversation/history')
  await expect(page.getByText('模型未记录')).toBeVisible()
  await expect(page.getByText('recorded-qwen-model')).toHaveCount(0)
  expect(deleted).toBe(true)
})

test('SDK permission failure remains retryable without reloading', async ({ page }) => {
  await mockApp(page)
  await mockConversationSdk(page)
  await page.route('**/api/v1/conversation/sessions', (route) => route.fulfill({
    json: { version: 1, session_id: 'conv-perm', provider: 'elevenlabs', connection: { type: 'elevenlabs_webrtc', token: 'test-token', conversation_id: 'conv-perm' }, balance_seconds: 900, session_limit_seconds: 600 },
  }))
  await page.goto('/conversation')
  await page.evaluate(() => { Reflect.get(window, 'voice').failure = true })
  await page.getByRole('button', { name: '开始对话' }).click()
  await expect(page.getByRole('alert')).toContainText('麦克风权限未开启')
  await expect(page.getByRole('button', { name: '开始对话' })).toBeEnabled()
  await page.evaluate(() => { Reflect.get(window, 'voice').failure = false })
  await page.getByRole('button', { name: '重试', exact: true }).click()
  await expect(page.getByRole('status')).toHaveText('请说话')
  expect((await voiceState(page)).starts).toHaveLength(2)
})

for (const action of ['cancel', 'navigate', 'pagehide'] as const) {
  test(`late token cannot start a session after ${action}`, async ({ page }) => {
    await mockApp(page)
    await mockConversationSdk(page)
    await page.route('**/api/v1/conversation/providers', (route) => route.fulfill({ json: {
      default_provider: 'elevenlabs', providers: ['elevenlabs'], history_view: 'unified',
    } }))
    let release!: () => void
    const held = new Promise<void>((resolve) => { release = resolve })
    let requested = false
    await page.route('**/api/v1/conversation/sessions', async (route) => {
      requested = true
      await held
      await route.fulfill({ json: { version: 1, session_id: 'conv-late', provider: 'elevenlabs', connection: { type: 'elevenlabs_webrtc', token: 'late-token', conversation_id: 'conv-late' }, balance_seconds: 900, session_limit_seconds: 600 } })
    })
    await page.goto('/conversation')
    await page.getByRole('button', { name: '开始对话' }).click()
    await expect.poll(() => requested).toBe(true)
    await expect(page.getByRole('status')).toHaveText('正在连接')
    await expect(page.getByRole('combobox', { name: '下次对话供应商' })).toHaveCount(0)
    if (action === 'cancel') {
      await page.getByRole('button', { name: '取消连接' }).click()
      await expect(page.getByRole('status')).toHaveText('本次对话已结束')
    } else if (action === 'navigate') {
      await page.locator('.tabbar__links a[href="/"]').click()
      await expect(page).toHaveURL('/')
    } else {
      await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
      await expect(page.getByRole('status')).toHaveText('本次对话已结束')
      await expect(page.getByRole('button', { name: '开始对话' })).toBeEnabled()
    }
    const received = page.waitForResponse('**/api/v1/conversation/sessions')
    release()
    await received
    // Flush the pending fetch handler before inspecting the SDK call count.
    await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 50)))
    expect((await voiceState(page)).starts).toHaveLength(0)
  })
}

test('speaking, mute, transcript updates, empty end and route cleanup work', async ({ page }) => {
  await mockApp(page)
  await mockConversationSdk(page)
  await page.route('**/api/v1/conversation/sessions', (route) => route.fulfill({
    json: { version: 1, session_id: 'conv-main', provider: 'elevenlabs', connection: { type: 'elevenlabs_webrtc', token: 'test-token', conversation_id: 'conv-main' }, balance_seconds: 900, session_limit_seconds: 600 },
  }))
  await page.goto('/conversation')
  await page.getByRole('button', { name: '开始对话' }).click()
  await expect(page.getByRole('status')).toHaveText('请说话')
  expect((await voiceState(page)).starts[0]).toEqual({ conversationToken: 'test-token', connectionType: 'webrtc' })
  await page.evaluate(() => Reflect.get(window, 'voice').speaking(true))
  await expect(page.getByRole('status')).toHaveText('AI 正在说话')
  await page.getByRole('button', { name: '静音', exact: true }).click()
  await expect(page.getByRole('status')).toHaveText('已静音')
  await page.getByRole('button', { name: '打开麦克风' }).click()
  await page.getByRole('button', { name: '结束对话' }).click()
  await expect(page.getByRole('status')).toHaveText('本次对话已结束')
  await page.getByRole('button', { name: '开始对话' }).click()
  await expect(page.getByRole('status')).toHaveText('请说话')
  await page.evaluate(() => {
    const voice = Reflect.get(window, 'voice')
    voice.message('Hello', 'user', 1)
    voice.message('Hi there', 'ai', 2)
    voice.message('Hi there!', 'ai', 2)
  })
  await expect(page.locator('.conversation-line')).toHaveCount(2)
  await expect(page.locator('.conversation-line--user')).toHaveText('你Hello')
  await expect(page.locator('.conversation-line--agent')).toContainText('Hi there!')
  await page.evaluate(() => Reflect.get(window, 'voice').message('Hello again', 'ai', 1))
  await expect(page.locator('.conversation-line')).toHaveCount(3)
  await expect(page.locator('.conversation-line--user')).toContainText('Hello')
  const before = (await voiceState(page)).ends
  await page.locator('.tabbar__links a[href="/"]').click()
  await expect.poll(async () => (await voiceState(page)).ends).toBeGreaterThan(before)
})

test('only the transcript scrolls and every new message stays in view', async ({ page }) => {
  await mockApp(page)
  await mockConversationSdk(page)
  await page.route('**/api/v1/conversation/sessions', (route) => route.fulfill({
    json: { version: 1, session_id: 'conv-scroll', provider: 'elevenlabs', connection: { type: 'elevenlabs_webrtc', token: 'test-token', conversation_id: 'conv-scroll' }, balance_seconds: 900, session_limit_seconds: 600 },
  }))
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/conversation')
  await page.getByRole('button', { name: '开始对话' }).click()
  await expect(page.getByRole('status')).toHaveText('请说话')
  const headerBefore = await page.locator('.page-heading').boundingBox()
  await page.evaluate(() => {
    const voice = Reflect.get(window, 'voice')
    Array.from({ length: 24 }, (_, index) => voice.message(
      `This is message number ${index + 1} with enough text to make the transcript taller than the viewport.`,
      index % 2 ? 'ai' : 'user',
      index + 10,
    ))
  })
  await expect(page.locator('.conversation-line')).toHaveCount(24)
  const layout = await page.evaluate(() => {
    const transcript = document.querySelector<HTMLElement>('.conversation-transcript')!
    const pageEl = document.querySelector<HTMLElement>('.conversation-page')!
    return {
      pageDoesNotScroll: pageEl.scrollHeight <= pageEl.clientHeight + 1,
      transcriptOverflow: getComputedStyle(transcript).overflowY,
      atBottom: Math.abs(transcript.scrollTop + transcript.clientHeight - transcript.scrollHeight) <= 2,
    }
  })
  expect(layout.pageDoesNotScroll).toBe(true)
  expect(layout.transcriptOverflow).toMatch(/auto|scroll/)
  expect(layout.atBottom).toBe(true)
  await expect(page.locator('.page-heading')).toBeVisible()
  const headerAfter = await page.locator('.page-heading').boundingBox()
  expect(headerAfter!.y).toBe(headerBefore!.y)
  await page.screenshot({ path: 'test-results/conversation-autoscroll-390.png', animations: 'disabled' })
  const transcript = page.getByRole('region', { name: '对话记录' })
  const newest = transcript.getByText(/^This is message number 24 /)
  await page.setViewportSize({ width: 360, height: 380 })
  await expect(newest).toBeInViewport({ ratio: 1 })
  await page.getByRole('button', { name: '结束对话', exact: true }).click()
  await expect(page.getByRole('status')).toHaveText('本次对话已结束')
  await expect(page.getByText('本次消耗 1:05，剩余额度 11:25')).toBeVisible()
  await expect(newest).toBeInViewport({ ratio: 1 })
  await page.getByRole('button', { name: '设置新对话' }).click()
  await expect(transcript).toHaveCount(0)
  await page.getByRole('button', { name: '开始对话' }).click()
  await expect(page.getByRole('status')).toHaveText('请说话')
  await expect(newest).toHaveCount(0)
  await page.evaluate(() => {
    const voice = Reflect.get(window, 'voice')
    for (let id = 1; id <= 16; id++) voice.message(`Fresh call message ${id}`, 'ai', id)
  })
  await expect(transcript.getByText('Fresh call message 16', { exact: true })).toBeInViewport({ ratio: 1 })
})

for (const width of [360, 390, 768, 1024, 1440, 1920]) {
  test(`conversation transcript scroll stays contained at ${width}px`, async ({ page }) => {
    await mockApp(page)
    await mockConversationSdk(page)
    await page.route('**/api/v1/conversation/sessions', (route) => route.fulfill({
      json: { version: 1, session_id: 'conv-width', provider: 'elevenlabs', connection: { type: 'elevenlabs_webrtc', token: 'test-token', conversation_id: 'conv-width' }, balance_seconds: 900, session_limit_seconds: 600 },
    }))
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/conversation')
    await page.getByRole('button', { name: '开始对话' }).click()
    await page.evaluate(() => {
      const voice = Reflect.get(window, 'voice')
      Array.from({ length: 16 }, (_, index) => voice.message(
        `Transcript message ${index + 1} stays inside the dedicated conversation scroller.`,
        index % 2 ? 'ai' : 'user',
        index + 100,
      ))
    })
    await expect(page.locator('.conversation-line')).toHaveCount(16)
    await expect.poll(() => page.locator('.conversation-transcript').evaluate(el =>
      Math.abs(el.scrollTop + el.clientHeight - el.scrollHeight),
    )).toBeLessThanOrEqual(2)
    const state = await page.evaluate(() => {
      const transcript = document.querySelector<HTMLElement>('.conversation-transcript')!
      return {
        atBottom: Math.abs(transcript.scrollTop + transcript.clientHeight - transcript.scrollHeight) <= 2,
        overflow: getComputedStyle(transcript).overflowY,
        horizontal: document.documentElement.scrollWidth <= innerWidth + 1,
      }
    })
    expect(state.overflow).toMatch(/auto|scroll/)
    expect(state.atBottom).toBe(true)
    expect(state.horizontal).toBe(true)
    await expect(page.getByRole('button', { name: '结束对话' })).toBeVisible()
  })
}

test('session stops at the ten-minute limit', async ({ page }) => {
  await mockApp(page)
  await mockConversationSdk(page)
  await page.route('**/api/v1/conversation/sessions', (route) => route.fulfill({
    json: { version: 1, session_id: 'conv-limit', provider: 'elevenlabs', connection: { type: 'elevenlabs_webrtc', token: 'test-token', conversation_id: 'conv-limit' }, balance_seconds: 900, session_limit_seconds: 600 },
  }))
  await page.clock.install()
  await page.goto('/conversation')
  await page.getByRole('button', { name: '开始对话' }).click()
  await expect(page.getByRole('status')).toHaveText('请说话')
  const before = (await voiceState(page)).ends
  await page.clock.fastForward(600_000)
  await expect(page.getByRole('alert')).toContainText('10 分钟上限')
  await expect(page.getByRole('button', { name: '开始对话' })).toBeEnabled()
  expect((await voiceState(page)).ends).toBeGreaterThan(before)
})

test('session limit follows the balance and ends with the quota message', async ({ page }) => {
  await mockApp(page)
  await mockConversationSdk(page)
  // 无 session_limit_seconds：前端按 min(600, max(60, balance)) 推导 → 300s
  await page.route('**/api/v1/conversation/sessions', (route) => route.fulfill({
    json: { version: 1, session_id: 'conv-300', provider: 'elevenlabs', connection: { type: 'elevenlabs_webrtc', token: 'test-token', conversation_id: 'conv-300' }, balance_seconds: 300, session_limit_seconds: 300 },
  }))
  await page.clock.install()
  await page.goto('/conversation')
  await page.getByRole('button', { name: '开始对话' }).click()
  await expect(page.getByRole('status')).toHaveText('请说话')
  await expect(page.locator('.conversation-status__timer')).toHaveText('0:00 / 5:00')
  const before = (await voiceState(page)).ends
  await page.clock.fastForward(300_000)
  await expect(page.getByRole('alert')).toContainText('本次对话已达到额度时长上限')
  await expect(page.getByRole('button', { name: '开始对话' })).toBeEnabled()
  expect((await voiceState(page)).ends).toBeGreaterThan(before)
})

test('session-end is reported with conversation id and client duration', async ({ page }) => {
  const calls = await mockApp(page)
  await mockConversationSdk(page)
  await page.route('**/api/v1/conversation/sessions', (route) => route.fulfill({
    json: { version: 1, session_id: 'conv-report', provider: 'elevenlabs', connection: { type: 'elevenlabs_webrtc', token: 'test-token', conversation_id: 'conv-report' }, balance_seconds: 900, session_limit_seconds: 600 },
  }))
  await page.clock.install()
  await page.goto('/conversation')
  await page.getByRole('button', { name: '开始对话' }).click()
  await expect(page.getByRole('status')).toHaveText('请说话')
  await page.clock.fastForward(65_000)
  await page.getByRole('button', { name: '结束对话' }).click()
  // 结算返回 consumed 65s / balance 685s（fixtures）→ 内联提示 + 额度卡片刷新
  await expect(page.locator('.conversation-summary')).toHaveText('本次消耗 1:05，剩余额度 11:25')
  await expect(page.getByTestId('quota-balance')).toHaveText('11:25')
  const report = calls.find(({ path }) => path === '/conversation/sessions/conv-report/end')
  expect(report?.body).toEqual({ client_duration_seconds: 65 })
})

test('pagehide ends a connected session', async ({ page }) => {
  const calls = await mockApp(page)
  await mockConversationSdk(page)
  await page.route('**/api/v1/conversation/sessions', (route) => route.fulfill({
    json: { version: 1, session_id: 'conv-hide', provider: 'elevenlabs', connection: { type: 'elevenlabs_webrtc', token: 'test-token', conversation_id: 'conv-hide' }, balance_seconds: 900, session_limit_seconds: 600 },
  }))
  await page.goto('/conversation')
  await page.getByRole('button', { name: '开始对话' }).click()
  await expect(page.getByRole('status')).toHaveText('请说话')
  const before = (await voiceState(page)).ends
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
  await expect.poll(async () => (await voiceState(page)).ends).toBeGreaterThan(before)
  await expect(page.getByRole('status')).toHaveText('本次对话已结束')
  // pagehide 用 fetch keepalive 上报结算（失败静默，由对账兜底）
  await expect.poll(() => calls.some(({ path }) => path === '/conversation/sessions/conv-hide/end')).toBe(true)
})

test('quota card renders balance, gift progress and links to recharge', async ({ page }) => {
  await mockApp(page)
  await page.goto('/conversation')
  await expect(page.locator('.conversation-quota')).toContainText('剩余对话额度')
  await expect(page.getByTestId('quota-balance')).toHaveText('12:30')
  await expect(page.locator('.conversation-quota__sub')).toHaveText('内测赠送 15 分钟 · 已用 2:30')
  // 750/900 ≈ 83%
  await expect(page.locator('.conversation-quota__track')).toHaveAttribute('aria-valuenow', '83')
  await expect(page.locator('.conversation-quota')).not.toHaveClass(/is-low/)
  await page.getByRole('button', { name: /明细/ }).click()
  await expect(page).toHaveURL('/recharge')
})

test('low balance shows the warning style but keeps start enabled', async ({ page }) => {
  await mockApp(page)
  await page.route('**/api/v1/quota/me', (route) => route.fulfill({
    json: { balance_seconds: 150, gifted_seconds: 900, consumed_seconds: 750, gift_minutes: 15, transactions: [] },
  }))
  await page.goto('/conversation')
  await expect(page.getByTestId('quota-balance')).toHaveText('2:30')
  await expect(page.locator('.conversation-quota')).toHaveClass(/is-low/)
  // 150s ≥ 60s 开话门槛：不阻塞开始按钮，由 token 端点硬校验
  await expect(page.getByRole('button', { name: '开始对话' })).toBeEnabled()
})

test('quota fetch failure degrades to a placeholder card', async ({ page }) => {
  await mockApp(page)
  await page.route('**/api/v1/quota/me', (route) => route.fulfill({ status: 500, json: { detail: 'boom' } }))
  await page.goto('/conversation')
  await expect(page.getByTestId('quota-balance')).toHaveText('--:--')
  await expect(page.locator('.conversation-quota__sub')).toContainText('额度暂不可用')
  await expect(page.getByRole('button', { name: '开始对话' })).toBeEnabled()
})

test('402 quota_exhausted guides to recharge and disables start', async ({ page }) => {
  await mockApp(page)
  await mockConversationSdk(page)
  await page.route('**/api/v1/conversation/sessions', (route) => route.fulfill({
    status: 402,
    json: { detail: { message: '对话额度已用完，充值后可继续口语对话', code: 'quota_exhausted', balance_seconds: 30 } },
  }))
  await page.goto('/conversation')
  await page.getByRole('button', { name: '开始对话' }).click()
  // dict detail 的 message 透出到错误区，并给出「去充值」入口
  await expect(page.getByRole('alert')).toContainText('对话额度已用完，充值后可继续口语对话')
  await expect(page.getByRole('button', { name: /去充值/ })).toBeVisible()
  // 开始按钮进入禁用态「额度不足」，卡片余额同步为 402 携带的值
  await expect(page.getByRole('button', { name: '额度不足' })).toBeDisabled()
  await expect(page.getByTestId('quota-balance')).toHaveText('0:30')
  await page.getByRole('button', { name: /去充值/ }).click()
  await expect(page).toHaveURL('/recharge')
})

for (const width of [360, 390, 768, 1024, 1440, 1920]) {
  test(`voice page fits at ${width}px without browser errors`, async ({ page }) => {
    await mockApp(page)
    await page.setViewportSize({ width, height: 900 })
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto('/conversation')
    await expect(page.getByRole('button', { name: '开始对话' })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true)
    await page.screenshot({ path: `test-results/conversation-${width}.png`, animations: 'disabled', fullPage: true })
    expect(errors).toEqual([])
  })
}

for (const viewport of [
  { width: 360, height: 640, theme: 'light' },
  { width: 390, height: 844, theme: 'dark' },
] as const) {
  test(`${viewport.width}×${viewport.height} ${viewport.theme} setup, call, and review stay usable`, async ({ page }) => {
    const calls = await mockApp(page)
    const admissions: string[] = []
    page.on('request', (request) => {
      if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/v1/conversation/sessions') {
        admissions.push(request.postDataJSON().start_attempt_id)
      }
    })
    await mockConversationSdk(page)
    await page.setViewportSize({ width: viewport.width, height: viewport.height })
    await page.addInitScript((theme) => localStorage.setItem('easyspeak_theme', theme), viewport.theme)
    await page.route('**/api/v1/conversation/providers', (route) => route.fulfill({ json: {
      default_provider: 'elevenlabs', providers: ['elevenlabs', 'fish_audio'], history_view: 'unified',
    } }))
    let connect!: () => void
    const connectPending = new Promise<void>((resolve) => { connect = resolve })
    await page.route('**/api/v1/conversation/sessions', async (route) => {
      await connectPending
      return route.fulfill({ json: { version: 1, session_id: 'mobile-call', provider: 'elevenlabs',
        connection: { type: 'elevenlabs_webrtc', token: 'test-mobile', conversation_id: 'mobile-call' },
        balance_seconds: 900, session_limit_seconds: 600 } })
    })
    let acknowledge!: () => void
    const stopPending = new Promise<void>((resolve) => { acknowledge = resolve })
    let settle!: () => void
    const settlementPending = new Promise<void>((resolve) => { settle = resolve })
    let settlementRequests = 0
    await page.route('**/api/v1/conversation/sessions/mobile-call/end', async (route) => {
      settlementRequests++
      await settlementPending
      await route.fallback()
    })
    let stopAttempts = 0
    await page.route('**/api/v1/conversation/sessions/terminate', async (route) => {
      if (++stopAttempts === 1) {
        await stopPending
        return route.fulfill({ status: 503, json: { detail: 'try again' } })
      }
      return route.fulfill({ json: { session_id: 'mobile-call', provider: 'elevenlabs',
        application_state: 'revoked', transport_state: 'unconfirmed', settlement_state: 'pending' } })
    })
    await page.goto('/conversation')
    await expect(page.locator('html')).toHaveAttribute('data-theme', viewport.theme)
    const picker = page.getByRole('combobox', { name: '下次对话供应商' })
    const start = page.getByRole('button', { name: '开始对话' })
    const transcript = page.getByRole('region', { name: '对话记录' })
    const aboveNavigation = async (selector: string) => page.locator(selector).evaluate((el) => {
      const bounds = el.getBoundingClientRect()
      return bounds.top >= 0 && bounds.bottom <= document.querySelector('.tabbar')!.getBoundingClientRect().top
    })
    await expect(start).toBeEnabled()
    await expect(transcript).toHaveCount(0)
    for (const selector of ['.conversation-quota', '.conversation-provider-choice', '.conversation-start']) {
      expect(await aboveNavigation(selector)).toBe(true)
    }
    await page.screenshot({ path: `test-results/conversation-${viewport.theme}-setup.png`, animations: 'disabled' })
    const privacy = page.locator('.conversation-note summary')
    await privacy.focus()
    await page.keyboard.press('Enter')
    await expect(page.getByText(/供应商可能保留记录/)).toBeVisible()
    await page.keyboard.press('Enter')
    await start.focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('status')).toHaveText('正在连接')
    await expect(transcript).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(page.getByRole('button', { name: '取消连接' })).toBeFocused()
    await expect(picker).toHaveCount(0)
    await expect(start).toHaveCount(0)
    connect()
    const mute = page.getByRole('button', { name: '静音', exact: true })
    const end = page.getByRole('button', { name: '结束对话', exact: true })
    await expect(end).toBeFocused()
    await expect(mute).toBeInViewport({ ratio: 1 })
    await expect(end).toBeInViewport({ ratio: 1 })
    await expect(picker).toHaveCount(0)
    const muteBox = (await mute.boundingBox())!
    const endBox = (await end.boundingBox())!
    expect(muteBox.y).toBe(endBox.y)
    expect(muteBox.x + muteBox.width).toBeLessThan(endBox.x)
    expect(await aboveNavigation('.conversation-actions')).toBe(true)
    expect((await transcript.boundingBox())!.height).toBeGreaterThan(viewport.height / 2)
    await page.evaluate(() => {
      const voice = Reflect.get(window, 'voice')
      voice.message('Hey! What’s one small thing that made you smile today?', 'ai', 1)
      voice.message('I found a little coffee shop near my office.', 'user', 2)
      voice.message('That sounds lovely. What did you order?', 'ai', 3)
      voice.message('An iced latte. I sat by the window and watched the rain.', 'user', 4)
      voice.message('Nice! Was it a busy place, or was it pretty quiet?', 'ai', 5)
    })
    await expect(transcript.getByText('An iced latte. I sat by the window and watched the rain.')).toBeInViewport()
    await expect(transcript.getByText('Nice! Was it a busy place, or was it pretty quiet?')).toBeInViewport({ ratio: 1 })
    await page.screenshot({ path: `test-results/conversation-${viewport.theme}-call.png`, animations: 'disabled' })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true)
    await page.keyboard.press('Enter')
    const stopInProgress = page.getByRole('button', { name: '正在确认结束…' })
    await expect(stopInProgress).toBeDisabled()
    await expect(stopInProgress).toBeFocused()
    await expect.poll(() => stopAttempts).toBe(1)
    await page.keyboard.press('Enter')
    await expect(page.getByRole('status')).toHaveText('正在确认结束')
    await expect(picker).toHaveCount(0)
    await expect(start).toHaveCount(0)
    expect(admissions).toHaveLength(1)
    acknowledge()
    await expect(page.getByText(/本机媒体已停止，但账户结束尚未确认/)).toBeInViewport()
    await expect(page.getByRole('status')).toHaveText('账户结束尚未确认')
    await expect(picker).toHaveCount(0)
    await expect(start).toHaveCount(0)
    expect(admissions).toHaveLength(1)
    expect(stopAttempts).toBe(1)
    expect(settlementRequests).toBe(0)
    await expect(page.getByRole('button', { name: '结束账户当前对话' })).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('status')).toHaveText('本次对话已结束')
    await expect(page.getByText('正在结算本次对话…')).toBeVisible()
    await expect(transcript).toContainText('I found a little coffee shop near my office.')
    await expect(transcript).toContainText('Nice! Was it a busy place, or was it pretty quiet?')
    await expect(start).toHaveCount(0)
    await expect(page.getByRole('button', { name: '设置新对话' })).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('region', { name: '开始前设置' })).toBeFocused()
    await expect(picker).toBeEnabled()
    await expect(start).toBeEnabled()
    settle()
    await expect(page.getByText('本次消耗 1:05，剩余额度 11:25')).toBeVisible()
    await expect(page.getByTestId('quota-balance')).toHaveText('11:25')
    expect(stopAttempts).toBe(2)
    expect((await voiceState(page)).starts).toHaveLength(1)
    expect(calls.filter(({ path }) => path === '/conversation/sessions/mobile-call/end')).toHaveLength(1)
  })
}

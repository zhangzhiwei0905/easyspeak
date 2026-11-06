import { test, expect, type Page } from '@playwright/test'
import { mockApp } from './fixtures'

// Replace only the paid SDK boundary; keep routing, auth and token fetch real.
async function mockConversationSdk(page: Page) {
  await page.route('**/node_modules/.vite/deps/@elevenlabs_react.js*', async (route) => {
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
  expect(calls.some(({ path }) => path === '/conversation/token')).toBe(false)
})

test('real SDK page shows missing configuration and retries authenticated token fetch', async ({ page }) => {
  await mockApp(page)
  let attempts = 0
  await page.route('**/api/v1/conversation/token', (route) => {
    attempts++
    expect(route.request().headers().authorization).toBe('Bearer local-browser-test')
    return route.fulfill({ status: 503, json: { detail: '实时对话尚未配置' } })
  })
  await page.goto('/conversation')
  await expect(page.getByRole('status')).toHaveText('准备开始')
  await page.getByRole('button', { name: '开始对话' }).click()
  await expect(page.getByRole('alert')).toContainText('实时对话尚未配置')
  await page.getByRole('button', { name: '重试', exact: true }).click()
  await expect.poll(() => attempts).toBe(2)
  await page.locator('.tabbar__links a[href="/"]').click()
  await expect(page).toHaveURL('/')
})

test('SDK permission failure remains retryable without reloading', async ({ page }) => {
  await mockApp(page)
  await mockConversationSdk(page)
  await page.route('**/api/v1/conversation/token', (route) => route.fulfill({ json: { token: 'test-token' } }))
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
    let release!: () => void
    const held = new Promise<void>((resolve) => { release = resolve })
    let requested = false
    await page.route('**/api/v1/conversation/token', async (route) => {
      requested = true
      await held
      await route.fulfill({ json: { token: 'late-token' } })
    })
    await page.goto('/conversation')
    await page.getByRole('button', { name: '开始对话' }).click()
    await expect.poll(() => requested).toBe(true)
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
    const received = page.waitForResponse('**/api/v1/conversation/token')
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
  await page.route('**/api/v1/conversation/token', (route) => route.fulfill({ json: { token: 'test-token' } }))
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
  await page.route('**/api/v1/conversation/token', (route) => route.fulfill({ json: { token: 'test-token' } }))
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
      pageOverflow: getComputedStyle(pageEl).overflowY,
      transcriptOverflow: getComputedStyle(transcript).overflowY,
      atBottom: Math.abs(transcript.scrollTop + transcript.clientHeight - transcript.scrollHeight) <= 2,
      viewportHeight: innerHeight,
      pageHeight: pageEl.getBoundingClientRect().height,
      tabbarHeight: document.querySelector('.tabbar')?.getBoundingClientRect().height ?? 0,
    }
  })
  expect(layout.pageOverflow).toBe('hidden')
  expect(layout.transcriptOverflow).toMatch(/auto|scroll/)
  expect(layout.atBottom).toBe(true)
  expect(Math.round(layout.pageHeight + layout.tabbarHeight)).toBeLessThanOrEqual(layout.viewportHeight + 2)
  await expect(page.locator('.page-heading')).toBeVisible()
  const headerAfter = await page.locator('.page-heading').boundingBox()
  expect(headerAfter!.y).toBe(headerBefore!.y)
  await page.screenshot({ path: 'test-results/conversation-autoscroll-390.png', animations: 'disabled' })
})

for (const width of [360, 390, 768, 1024, 1440, 1920]) {
  test(`conversation transcript scroll stays contained at ${width}px`, async ({ page }) => {
    await mockApp(page)
    await mockConversationSdk(page)
    await page.route('**/api/v1/conversation/token', (route) => route.fulfill({ json: { token: 'test-token' } }))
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
  await page.route('**/api/v1/conversation/token', (route) => route.fulfill({ json: { token: 'test-token' } }))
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

test('pagehide ends a connected session', async ({ page }) => {
  await mockApp(page)
  await mockConversationSdk(page)
  await page.route('**/api/v1/conversation/token', (route) => route.fulfill({ json: { token: 'test-token' } }))
  await page.goto('/conversation')
  await page.getByRole('button', { name: '开始对话' }).click()
  await expect(page.getByRole('status')).toHaveText('请说话')
  const before = (await voiceState(page)).ends
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
  await expect.poll(async () => (await voiceState(page)).ends).toBeGreaterThan(before)
  await expect(page.getByRole('status')).toHaveText('本次对话已结束')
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

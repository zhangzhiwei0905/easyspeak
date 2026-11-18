import { expect, test, type Page } from '@playwright/test'
import { mockApp } from './fixtures'

const bootstrap = {
  version: 1,
  session_id: 'fish-app-session',
  provider: 'fish_audio',
  balance_seconds: 900,
  session_limit_seconds: 600,
  connection: {
    type: 'fish_audio_webrtc',
    session_token: {
      session_id: 'fish-upstream-session', expires_at: '2099-01-01T00:00:00Z',
      max_duration_seconds: 600, transport: 'livekit',
      livekit_url: 'wss://livekit.example.invalid', token: 'short-lived-participant-token',
    },
  },
}

async function mockFishSdk(page: Page) {
  await page.addInitScript(() => { Reflect.set(window, 'fishFailure', null) })
  await page.route('**/node_modules/.vite/deps/@fishaudio_agent-client.js*', (route) => route.fulfill({
    contentType: 'application/javascript',
    body: `
      window.fishTest = { starts: [], ends: 0, muted: [], audioStarts: 0, session: null, fail: null };
      export class FishAgentError extends Error {
        constructor(code, message) { super(message); this.code = code; this.name = 'FishAgentError'; }
      }
      export class AgentSession {
        static async start(options) {
          window.fishTest.starts.push(options);
          const session = new AgentSession(options.callbacks);
          window.fishTest.session = session;
          if (window.fishStartGate) await window.fishStartGate;
          if (window.fishFailure) throw window.fishFailure;
          session.callbacks.onConnect?.({ sessionId: options.sessionToken.session_id });
          session.callbacks.onStatusChange?.('connected');
          return session;
        }
        constructor(callbacks) { this.callbacks = callbacks; this.snapshot = []; }
        getTranscript() { return this.snapshot; }
        async setMicMuted(muted) { window.fishTest.muted.push(muted); }
        async startAudio() {
          window.fishTest.audioStarts++;
          if (window.fishAudioFailure) throw window.fishAudioFailure;
        }
        async end() { window.fishTest.ends++; }
      }
      window.fishTest.FishAgentError = FishAgentError;
    `,
  }))
}

test('Fish adapter handles live text, mute, reconnect snapshots and fresh restart', async ({ page }) => {
  await mockApp(page)
  await mockFishSdk(page)
  await page.route('**/api/v1/conversation/sessions', (route) => route.fulfill({ json: bootstrap }))
  await page.goto('/conversation')
  await page.getByRole('button', { name: '对话历史' }).waitFor()
  await page.getByRole('button', { name: '开始对话' }).click()
  await expect(page.getByRole('status')).toHaveText('请说话')
  const start = await page.evaluate(() => Reflect.get(window, 'fishTest').starts[0])
  expect(start.sessionToken).toEqual(bootstrap.connection.session_token)
  expect(start.toolEvents).toBe(false)
  await page.evaluate(() => {
    const { callbacks } = Reflect.get(window, 'fishTest').session
    callbacks.onUserTranscript({ segmentId: 'u1', text: 'Hel', final: false })
    callbacks.onUserTranscript({ segmentId: 'u1', text: 'Hello.', final: true })
    callbacks.onAgentResponseDelta({ segmentId: 'a1', delta: 'Hi', text: 'Hi' })
    callbacks.onAgentResponse({ segmentId: 'a1', text: 'Hi! How are you?' })
    callbacks.onModeChange('speaking')
  })
  await expect(page.locator('.conversation-line')).toHaveCount(2)
  await expect(page.locator('.conversation-line--agent')).toContainText('Hi! How are you?')
  await expect(page.getByRole('status')).toHaveText('AI 正在说话')
  await page.getByRole('button', { name: '静音', exact: true }).click()
  await expect(page.getByRole('status')).toHaveText('已静音')
  expect(await page.evaluate(() => Reflect.get(window, 'fishTest').muted)).toEqual([true])
  await page.evaluate(() => {
    const session = Reflect.get(window, 'fishTest').session
    session.snapshot = [
      { segmentId: 'u1', role: 'user', text: 'Hello.', final: true },
      { segmentId: 'a1', role: 'agent', text: 'Hi! How are you?', final: true },
      { segmentId: 'u2', role: 'user', text: 'I am well.', final: true },
    ]
    session.callbacks.onStatusChange('reconnecting')
    session.callbacks.onStatusChange('connected')
  })
  await expect(page.locator('.conversation-line')).toHaveCount(3)
  await expect(page.locator('.conversation-line--user').last()).toContainText('I am well.')
  await page.getByRole('button', { name: '结束对话' }).click()
  await expect(page.getByRole('region', { name: '对话记录' })).toContainText('I am well.')
  await page.getByRole('button', { name: '设置新对话' }).click()
  await expect(page.locator('.conversation-note')).toContainText('不保存录音')
  await expect(page.getByRole('button', { name: '开始对话' })).toBeEnabled()
  await page.getByRole('button', { name: '开始对话' }).click()
  await expect.poll(() => page.evaluate(() => Reflect.get(window, 'fishTest').starts.length)).toBe(2)
  await expect(page.getByRole('status')).toHaveText('请说话')
  expect(await page.evaluate(() => Reflect.get(window, 'fishTest').muted)).toEqual([true])
})

test('Fish permission and SDK failures remain retryable without exposing credentials', async ({ page }) => {
  await mockApp(page)
  await mockFishSdk(page)
  await page.route('**/api/v1/conversation/sessions', (route) => route.fulfill({ json: bootstrap }))
  await page.goto('/conversation')
  await page.evaluate(() => {
    Reflect.set(window, 'fishFailure', { name: 'FishAgentError', code: 'mic_permission_denied', message: 'secret upstream detail' })
  })
  await page.getByRole('button', { name: '开始对话' }).click()
  await expect(page.getByRole('alert')).toContainText('麦克风权限未开启')
  await expect(page.getByRole('alert')).not.toContainText('secret upstream detail')
  await page.evaluate(() => { Reflect.set(window, 'fishFailure', null) })
  await page.getByRole('button', { name: '重试', exact: true }).click()
  await expect(page.getByRole('status')).toHaveText('请说话')
})

test('Fish late SDK start cannot revive a cancelled session', async ({ page }) => {
  await mockApp(page)
  await mockFishSdk(page)
  await page.route('**/api/v1/conversation/sessions', (route) => route.fulfill({ json: bootstrap }))
  await page.goto('/conversation')
  await page.evaluate(() => {
    Reflect.set(window, 'fishStartGate', new Promise((resolve) => Reflect.set(window, 'fishReleaseStart', resolve)))
  })
  await page.getByRole('button', { name: '开始对话' }).click()
  await page.waitForFunction(() => Reflect.get(window, 'fishTest')?.starts?.length === 1)
  await page.getByRole('button', { name: '取消连接' }).click()
  await expect(page.getByRole('button', { name: '开始对话' })).toBeEnabled()
  await page.evaluate(() => Reflect.get(window, 'fishReleaseStart')())
  await expect.poll(() => page.evaluate(() => Reflect.get(window, 'fishTest').ends)).toBe(1)
  expect(await page.evaluate(() => Reflect.get(window, 'fishTest').audioStarts)).toBe(0)
  await page.evaluate(() => { Reflect.set(window, 'fishStartGate', null) })
  await page.getByRole('button', { name: '开始对话' }).click()
  await expect(page.getByRole('status')).toHaveText('请说话')
  expect(await page.evaluate(() => Reflect.get(window, 'fishTest').starts.length)).toBe(2)
})

test('Fish autoplay rejection stays private and retryable', async ({ page }) => {
  await mockApp(page)
  await mockFishSdk(page)
  await page.route('**/api/v1/conversation/sessions', (route) => route.fulfill({ json: bootstrap }))
  await page.goto('/conversation')
  await page.evaluate(() => {
    Reflect.set(window, 'fishAudioFailure', { code: 'connection_failed', message: 'secret playback detail' })
  })
  await page.getByRole('button', { name: '开始对话' }).click()
  await expect(page.getByRole('alert')).toContainText('实时对话连接失败')
  await expect(page.getByRole('alert')).not.toContainText('secret playback detail')
  await page.evaluate(() => { Reflect.set(window, 'fishAudioFailure', null) })
  await page.getByRole('button', { name: '重试', exact: true }).click()
  await expect(page.getByRole('status')).toHaveText('请说话')
})

const historyItem = {
  session_id: 'fish-app-session', provider: 'fish_audio',
  started_at: '2026-11-13T01:00:00Z', ended_at: '2026-11-13T01:00:12Z',
  duration_seconds: 12, transcript_status: 'ready', message_count: 2, preview: 'Hello.',
}

test('history list/detail is responsive, read-only and deletes only the local review', async ({ page }) => {
  await mockApp(page)
  let deleted = false
  await page.route('**/api/v1/conversation/history**', async (route) => {
    const request = route.request()
    if (request.method() === 'DELETE') {
      deleted = true
      return route.fulfill({ json: { deleted: true } })
    }
    if (new URL(request.url()).pathname.endsWith('/fish-app-session')) {
      return route.fulfill({ json: { ...historyItem, messages: [
        { sequence: 0, turn_id: 1, role: 'user', text: 'Hello.', created_at: historyItem.started_at },
        { sequence: 1, turn_id: 1, role: 'agent', text: 'Hi! How are you?', created_at: historyItem.started_at },
      ] } })
    }
    return route.fulfill({ json: { items: deleted ? [] : [historyItem], total: deleted ? 0 : 1, page: 1, size: 20, pages: deleted ? 0 : 1 } })
  })
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 844 })
    await page.goto('/conversation/history')
    await expect(page.getByRole('heading', { name: '对话复盘' })).toBeVisible()
    await expect(page.locator('.conversation-history-row')).toHaveCount(1)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  }
  await page.locator('.conversation-history-row').click()
  await expect(page.locator('.conversation-history-message')).toHaveCount(2)
  await expect(page.getByRole('button', { name: /恢复|继续对话/ })).toHaveCount(0)
  page.once('dialog', (dialog) => dialog.accept())
  await page.getByRole('button', { name: '删除这条复盘记录' }).click()
  await expect(page).toHaveURL('/conversation/history')
  await expect(page.getByText('还没有对话记录')).toBeVisible()
  expect(deleted).toBe(true)
})

test('history empty and deleted direct URL have honest states', async ({ page }) => {
  await mockApp(page)
  await page.route('**/api/v1/conversation/history**', (route) => {
    if (new URL(route.request().url()).pathname.endsWith('/deleted-id')) {
      return route.fulfill({ status: 404, json: { detail: '对话记录不存在' } })
    }
    return route.fulfill({ json: { items: [], total: 0, page: 1, size: 20, pages: 0 } })
  })
  await page.goto('/conversation/history')
  await expect(page.getByText('还没有对话记录')).toBeVisible()
  await page.goto('/conversation/history/deleted-id')
  await expect(page.getByRole('alert')).toContainText('对话记录不存在')
})

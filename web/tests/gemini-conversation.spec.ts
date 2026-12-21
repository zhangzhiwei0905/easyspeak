import { test, expect } from '@playwright/test'
import { mockApp } from './fixtures'
import { fakeAudioAndRelay } from './realtime-fixtures'

const geminiBootstrap = {
  version: 1,
  session_id: 'gemini-app-id',
  provider: 'gemini',
  balance_seconds: 900,
  session_limit_seconds: 600,
  connection: {
    type: 'gemini_relay',
    path: '/api/v1/conversation/relay',
    ticket: 'gemini-one-time-ticket',
    expires_at: '2099-01-01T00:00:00Z',
  },
}

test('Gemini Live session connects over relay, plays audio, handles barge-in and settles', async ({ page }) => {
  const calls = await mockApp(page)
  await fakeAudioAndRelay(page)
  await page.route('**/api/v1/conversation/providers', (route) => route.fulfill({
    json: { available: true, default_provider: 'gemini', providers: ['gemini'], history_view: 'unified' },
  }))
  await page.route('**/api/v1/conversation/sessions', (route) => route.fulfill({ json: geminiBootstrap }))

  await page.goto('/conversation')
  await page.getByRole('button', { name: '开始对话' }).click()
  await expect.poll(() => page.evaluate(() => Reflect.get(window, 'audioTest').sent.length)).toBe(1)

  const initial = await page.evaluate(() => {
    const state = Reflect.get(window, 'audioTest')
    state.worklet.port.onmessage({ data: new ArrayBuffer(640) })
    return { sent: state.sent, url: String(state.socket.url) }
  })
  expect(initial.sent).toEqual([JSON.stringify({ type: 'authenticate', ticket: 'gemini-one-time-ticket' })])
  expect(initial.url).toContain('/api/v1/conversation/relay')
  expect(initial.url).not.toContain('ticket')

  await page.evaluate(() => Reflect.get(window, 'audioTest').socket.event({ type: 'ready' }))
  await expect(page.getByRole('status')).toHaveText('请说话')

  await page.evaluate(() => {
    const state = Reflect.get(window, 'audioTest')
    state.socket.event({ type: 'transcript', role: 'user', item_id: 'u-1', text: 'Good morning', final: true })
    state.socket.event({ type: 'transcript', role: 'agent', item_id: 'a-1', text: 'Morning! How is your day?' })
    state.socket.event({ type: 'audio', epoch: 0, response_id: 'g-1', sample_rate: 24000, audio: btoa('\0'.repeat(4800)) })
    state.context.currentTime = 0.025
    state.socket.event({ type: 'interrupted', epoch: 1 })
  })

  await expect(page.getByText('Good morning', { exact: true })).toHaveCount(1)
  await expect(page.getByText('Morning! How is your day?', { exact: false })).toBeVisible()
  await expect(page.getByText('已打断')).toBeVisible()

  await page.getByRole('button', { name: '静音', exact: true }).click()
  expect(await page.evaluate(() => Reflect.get(window, 'audioTest').ports.at(-1))).toEqual({ muted: true })

  await page.getByRole('button', { name: '结束对话' }).click()
  await expect.poll(() => calls.some(({ path }) => path === '/conversation/sessions/gemini-app-id/end')).toBe(true)
  expect(await page.evaluate(() => {
    const state = Reflect.get(window, 'audioTest')
    return { stopped: state.stopped, closed: state.closed, disconnected: state.captureDisconnected }
  })).toEqual({ stopped: 1, closed: 1, disconnected: 1 })
})

test('admin voice panel switches to Gemini Live when ready and disables when omitted by older backend', async ({ page }) => {
  await mockApp(page)
  await page.addInitScript(() => localStorage.setItem('easyspeak_admin_key', 'test-key'))
  let policy = { provider: 'elevenlabs', enabled_providers: ['elevenlabs'] }
  const saved: typeof policy[] = []
  let omitGemini = false

  await page.route('**/api/v1/admin/conversation/config', (route) => {
    if (route.request().method() === 'PUT') {
      policy = route.request().postDataJSON()
      saved.push(policy)
    }
    const providers: Record<string, unknown> = {
      elevenlabs: { ready: true, model: 'agent-1' },
      qwen: { ready: true, model: 'qwen3.8-omni-flash-realtime', region: 'cn-beijing' },
      fish_audio: { ready: false, model: 'live3' },
    }
    if (!omitGemini) {
      providers.gemini = { ready: true, model: 'gemini-live-1', region: null }
    }
    return route.fulfill({ json: { ...policy, source: 'database', providers } })
  })

  await page.goto('/admin')
  await page.getByRole('tab', { name: '语音对话' }).click()
  const panel = page.getByRole('region', { name: '语音对话供应商' })
  await expect(panel.getByRole('radio', { name: /Gemini Live 1/ })).toBeEnabled()
  await expect(panel.getByRole('radio', { name: /Gemini Live Duplex 1/ })).toBeDisabled()

  await panel.getByRole('radio', { name: /Gemini Live 1/ }).click()
  const switchBtn = panel.getByRole('button', { name: '切换为 Gemini Live 1' })
  await expect(switchBtn).toBeEnabled()
  await switchBtn.click()
  await expect(panel.getByRole('status')).toContainText('已切换为 Gemini Live 1')
  expect(saved).toEqual([{ provider: 'gemini', enabled_providers: ['gemini'] }])

  omitGemini = true
  await panel.getByRole('button', { name: '刷新语音配置' }).click()
  await expect(panel.getByRole('radio', { name: /Gemini Live 1/ })).toBeDisabled()
})

test('admin voice test studio isolates live sandbox from active provider and supports Gemini prompt editing', async ({ page }) => {
  await mockApp(page)
  await fakeAudioAndRelay(page)
  await page.addInitScript(() => localStorage.setItem('easyspeak_admin_key', 'test-key'))

  let currentPrompt = 'You are EasySpeak default tutor.'
  let isCustom = false
  const configSaves: unknown[] = []
  const promptSaves: unknown[] = []
  const testStarts: unknown[] = []
  const testEnds: string[] = []

  await page.route('**/api/v1/admin/conversation/config', (route) => {
    if (route.request().method() === 'PUT') configSaves.push(route.request().postDataJSON())
    return route.fulfill({
      json: {
        provider: 'elevenlabs',
        enabled_providers: ['elevenlabs'],
        source: 'database',
        gemini_system_prompt: currentPrompt,
        gemini_system_prompt_default: 'You are EasySpeak default tutor.',
        gemini_system_prompt_is_custom: isCustom,
        providers: {
          elevenlabs: { ready: true, model: 'agent-1', region: null },
          qwen: { ready: true, model: 'qwen3.8-omni-flash-realtime', region: 'cn-beijing' },
          fish_audio: { ready: false, model: 'live3', region: null },
          gemini: { ready: true, model: 'gemini-4-live', region: null },
        },
      },
    })
  })

  await page.route('**/api/v1/admin/conversation/gemini-prompt', (route) => {
    const body = route.request().postDataJSON()
    promptSaves.push(body)
    if (!body.system_prompt) {
      currentPrompt = 'You are EasySpeak default tutor.'
      isCustom = false
    } else {
      currentPrompt = body.system_prompt
      isCustom = true
    }
    return route.fulfill({
      json: {
        provider: 'elevenlabs',
        enabled_providers: ['elevenlabs'],
        source: 'database',
        gemini_system_prompt: currentPrompt,
        gemini_system_prompt_default: 'You are EasySpeak default tutor.',
        gemini_system_prompt_is_custom: isCustom,
        providers: {
          elevenlabs: { ready: true, model: 'agent-1', region: null },
          qwen: { ready: true, model: 'qwen3.8-omni-flash-realtime', region: 'cn-beijing' },
          fish_audio: { ready: false, model: 'live3', region: null },
          gemini: { ready: true, model: 'gemini-4-live', region: null },
        },
      },
    })
  })

  await page.route('**/api/v1/admin/conversation/test-sessions', (route) => {
    testStarts.push(route.request().postDataJSON())
    return route.fulfill({
      json: {
        version: 1,
        session_id: 'admin-test-gemini-1',
        provider: 'gemini',
        balance_seconds: 180,
        session_limit_seconds: 180,
        connection: {
          type: 'gemini_relay',
          path: '/api/v1/conversation/relay',
          ticket: 'admin-test-ticket',
          expires_at: '2099-01-01T00:00:00Z',
        },
      },
    })
  })

  await page.route('**/api/v1/admin/conversation/test-sessions/*/end', (route) => {
    testEnds.push(route.request().url())
    return route.fulfill({ json: { ended: true, session_id: 'admin-test-gemini-1' } })
  })

  await page.goto('/admin')
  await page.getByRole('tab', { name: '语音对话' }).click()
  const panel = page.getByRole('region', { name: '语音对话供应商' })

  // Select Gemini Live 1 without switching live users, edit draft prompt, and open test studio.
  await panel.getByRole('radio', { name: /Gemini Live 1/ }).click()
  const promptInput = panel.getByLabel('Gemini 系统提示词输入框')
  await expect(promptInput).toHaveValue('You are EasySpeak default tutor.')
  await promptInput.fill('Draft prompt for travel practice.')

  await panel.getByRole('button', { name: '在线试测 Gemini Live 1' }).click()
  const studio = panel.getByRole('region', { name: '在线试测 Gemini Live 1' })
  await expect(studio).toContainText('线上当前仍为 ElevenLabs')
  await studio.getByRole('button', { name: '开始试聊' }).click()

  await expect.poll(() => testStarts.length).toBe(1)
  expect(testStarts[0]).toEqual({ provider: 'gemini', system_prompt: 'Draft prompt for travel practice.' })
  expect(configSaves).toEqual([])

  await expect.poll(() => page.evaluate(() => Reflect.get(window, 'audioTest').sent.length)).toBe(1)
  await page.evaluate(() => {
    const state = Reflect.get(window, 'audioTest')
    state.socket.event({ type: 'ready' })
    state.socket.event({ type: 'transcript', role: 'agent', item_id: 'a-1', text: 'Ready to practice travel English!', final: true })
  })
  await expect(studio.getByRole('status')).toHaveText('请说话')
  await expect(studio.getByText('Ready to practice travel English!')).toBeVisible()

  await studio.getByRole('button', { name: '静音', exact: true }).click()
  await expect(studio.getByRole('status')).toHaveText('已静音')

  await studio.getByRole('button', { name: '结束试聊' }).click()
  await expect.poll(() => testEnds.length).toBe(1)
  await expect(studio.getByRole('status')).toHaveText('试测已结束')

  // Save draft prompt and reset to default.
  await panel.getByRole('button', { name: '保存提示词' }).click()
  await expect.poll(() => promptSaves.length).toBe(1)
  expect(promptSaves[0]).toEqual({ system_prompt: 'Draft prompt for travel practice.' })
  await expect(panel.getByText('已自定义')).toBeVisible()

  await panel.getByRole('button', { name: '恢复默认' }).click()
  await expect.poll(() => promptSaves.length).toBe(2)
  expect(promptSaves[1]).toEqual({ system_prompt: null })
  await expect(panel.getByText('默认提示词')).toBeVisible()
})

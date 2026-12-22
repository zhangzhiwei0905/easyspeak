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

test('admin full prompt manager previews live edits, saves batch, resets item, and tests duplex draft', async ({ page }) => {
  await mockApp(page)
  await fakeAudioAndRelay(page)
  await page.addInitScript(() => localStorage.setItem('easyspeak_admin_key', 'test-key'))

  const initialPrompts = [
    {
      key: 'gemini_duplex_system_prompt',
      label: 'Gemini Live Duplex 1（全双工）基础提示词',
      group: 'core',
      group_label: '核心模型提示词',
      description: '全双工专用提示词。',
      placeholders: [],
      value: 'DEFAULT_DUPLEX_PROMPT',
      default: 'DEFAULT_DUPLEX_PROMPT',
      is_custom: false,
    },
    {
      key: 'gemini_system_prompt',
      label: 'Gemini Live 1 基础提示词',
      group: 'core',
      group_label: '核心模型提示词',
      description: '标准模型提示词。',
      placeholders: [],
      value: 'DEFAULT_GEMINI_PROMPT',
      default: 'DEFAULT_GEMINI_PROMPT',
      is_custom: false,
    },
    {
      key: 'output_rules',
      label: '通用输出与篇幅控制 [Output Rules]',
      group: 'rules',
      group_label: '篇幅与对话规则',
      description: '末尾最高优先级输出规则。',
      placeholders: [],
      value: '[Output Rules]\nDEFAULT_OUTPUT_RULES',
      default: '[Output Rules]\nDEFAULT_OUTPUT_RULES',
      is_custom: false,
    },
    {
      key: 'difficulty_intermediate',
      label: '难度适配：中级（B1–B2）',
      group: 'difficulty',
      group_label: '难度等级适配',
      description: '中级难度适配规则。',
      placeholders: [],
      value: 'DEFAULT_INTERMEDIATE_GUIDE',
      default: 'DEFAULT_INTERMEDIATE_GUIDE',
      is_custom: false,
    },
    {
      key: 'opening_topic',
      label: '场景实战开场白模板',
      group: 'opening',
      group_label: '开场白指令',
      description: '场景开场模板。',
      placeholders: ['{theme_en}', '{cefr}'],
      value: "Begin '{theme_en}' at {cefr}.",
      default: "Begin '{theme_en}' at {cefr}.",
      is_custom: false,
    },
    {
      key: 'coach_rules',
      label: '实时教练纠错规则 [Coach]',
      group: 'rules',
      group_label: '篇幅与对话规则',
      description: '教练规则。',
      placeholders: [],
      value: '[Correction Mode: Real-time Coach]\nDEFAULT_COACH',
      default: '[Correction Mode: Real-time Coach]\nDEFAULT_COACH',
      is_custom: false,
    },
    {
      key: 'immersive_rules',
      label: '沉浸畅聊模式规则 [Immersive]',
      group: 'rules',
      group_label: '篇幅与对话规则',
      description: '沉浸规则。',
      placeholders: [],
      value: '[Correction Mode: Immersive]\nDEFAULT_IMMERSIVE',
      default: '[Correction Mode: Immersive]\nDEFAULT_IMMERSIVE',
      is_custom: false,
    },
    {
      key: 'roleplay_rules',
      label: '场景实战角色扮演规则 [Role-Play]',
      group: 'rules',
      group_label: '篇幅与对话规则',
      description: '角色扮演规则。',
      placeholders: [],
      value: '[Role-Play Rules]\nDEFAULT_ROLEPLAY',
      default: '[Role-Play Rules]\nDEFAULT_ROLEPLAY',
      is_custom: false,
    },
    {
      key: 'hint_rules',
      label: '表达提示规则 [Hint]',
      group: 'rules',
      group_label: '篇幅与对话规则',
      description: '提示规则。',
      placeholders: [],
      value: '[Hint Rule]\nDEFAULT_HINT',
      default: '[Hint Rule]\nDEFAULT_HINT',
      is_custom: false,
    },
    {
      key: 'wrap_rules',
      label: '结束收尾规则 [Wrap-up]',
      group: 'rules',
      group_label: '篇幅与对话规则',
      description: '收尾规则。',
      placeholders: [],
      value: '[Wrap-up Rule]\nDEFAULT_WRAP',
      default: '[Wrap-up Rule]\nDEFAULT_WRAP',
      is_custom: false,
    },
    {
      key: 'opening_free_intermediate',
      label: '自由对话开场白：中级',
      group: 'opening',
      group_label: '开场白指令',
      description: '中级自由开场。',
      placeholders: [],
      value: 'DEFAULT_FREE_OPENING',
      default: 'DEFAULT_FREE_OPENING',
      is_custom: false,
    },
  ]
  const promptsState = initialPrompts.map((item) => ({ ...item }))
  const batchSaves: unknown[] = []
  const testStarts: unknown[] = []

  const buildConfig = () => {
    const duplex = promptsState.find((i) => i.key === 'gemini_duplex_system_prompt')!
    const gemini = promptsState.find((i) => i.key === 'gemini_system_prompt')!
    return {
      provider: 'gemini',
      enabled_providers: ['gemini'],
      source: 'database',
      gemini_system_prompt: gemini.value,
      gemini_system_prompt_default: gemini.default,
      gemini_system_prompt_is_custom: gemini.is_custom,
      gemini_duplex_system_prompt: duplex.value,
      gemini_duplex_system_prompt_default: duplex.default,
      gemini_duplex_system_prompt_is_custom: duplex.is_custom,
      prompts: promptsState.map((i) => ({ ...i })),
      providers: {
        elevenlabs: { ready: false, model: null, region: null },
        qwen: { ready: false, model: 'qwen3.8-omni-flash-realtime', region: 'cn-beijing' },
        fish_audio: { ready: false, model: 'live3', region: null },
        gemini: { ready: true, model: 'gemini-live-1', region: null },
        gemini_duplex: { ready: true, model: 'gemini-live-duplex-1', region: null },
      },
    }
  }

  await page.route('**/api/v1/admin/conversation/config', (route) => route.fulfill({ json: buildConfig() }))
  await page.route('**/api/v1/admin/conversation/prompts', (route) => {
    const body = route.request().postDataJSON() as { prompts: Record<string, string | null> }
    batchSaves.push(body)
    for (const [k, v] of Object.entries(body.prompts)) {
      const target = promptsState.find((i) => i.key === k)
      if (!target) continue
      const cleaned = (v ?? '').trim()
      target.value = cleaned || target.default
      target.is_custom = Boolean(cleaned)
    }
    return route.fulfill({ json: buildConfig() })
  })
  await page.route('**/api/v1/admin/conversation/test-sessions', (route) => {
    testStarts.push(route.request().postDataJSON())
    return route.fulfill({
      json: {
        version: 1,
        session_id: 'admin-test-duplex-1',
        provider: 'gemini_duplex',
        balance_seconds: 180,
        session_limit_seconds: 180,
        connection: {
          type: 'gemini_relay',
          path: '/api/v1/conversation/relay',
          ticket: 'admin-duplex-ticket',
          expires_at: '2099-01-01T00:00:00Z',
        },
      },
    })
  })
  await page.route('**/api/v1/admin/conversation/test-sessions/*/end', (route) => (
    route.fulfill({ json: { ended: true, session_id: 'admin-test-duplex-1' } })
  ))

  await page.goto('/admin')
  await page.getByRole('tab', { name: '语音对话' }).click()
  const panel = page.getByRole('region', { name: '语音对话供应商' })
  const promptsSection = panel.getByRole('region', { name: '对话提示词配置' })

  await expect(promptsSection).toBeVisible()
  const duplexInput = promptsSection.getByLabel('Gemini 全双工系统提示词输入框')
  const outputInput = promptsSection.getByLabel('通用输出与篇幅控制 [Output Rules]输入框')
  await expect(duplexInput).toHaveValue('DEFAULT_DUPLEX_PROMPT')

  // Edit duplex prompt and output rules, verify live assembled preview reflects unsaved drafts
  await duplexInput.fill('SHORT_DUPLEX_DRAFT')
  await outputInput.fill('[Output Rules]\nMAX_20_WORDS_DRAFT')
  await promptsSection.getByRole('button', { name: '查看完整拼接预览' }).click()
  const preview = promptsSection.getByLabel('完整拼接效果预览')
  await expect(preview).toContainText('SHORT_DUPLEX_DRAFT')
  await expect(preview).toContainText('MAX_20_WORDS_DRAFT')

  // Filter group pills
  await promptsSection.getByRole('button', { name: /核心模型提示词/ }).click()
  await expect(promptsSection.getByLabel('Gemini 全双工系统提示词输入框')).toBeVisible()
  await expect(promptsSection.getByLabel('通用输出与篇幅控制 [Output Rules]输入框')).toHaveCount(0)
  await promptsSection.getByRole('button', { name: /^全部（/ }).click()

  // Switch provider radio to Gemini Live Duplex 1 and confirm live test sends the duplex draft
  await panel.getByRole('radio', { name: /Gemini Live Duplex 1/ }).click()
  await panel.getByRole('button', { name: '在线试测 Gemini Live Duplex 1' }).click()
  const studio = panel.getByRole('region', { name: '在线试测 Gemini Live Duplex 1' })
  await studio.getByRole('button', { name: '开始试聊' }).click()
  await expect.poll(() => testStarts.length).toBe(1)
  expect(testStarts[0]).toEqual({ provider: 'gemini_duplex', system_prompt: 'SHORT_DUPLEX_DRAFT' })
  await studio.getByRole('button', { name: '收起试测' }).click()

  // Save batch edits
  await promptsSection.getByRole('button', { name: '保存全部改动（2）' }).click()
  await expect.poll(() => batchSaves.length).toBe(1)
  expect(batchSaves[0]).toEqual({
    prompts: {
      gemini_duplex_system_prompt: 'SHORT_DUPLEX_DRAFT',
      output_rules: '[Output Rules]\nMAX_20_WORDS_DRAFT',
    },
  })
  await expect(promptsSection.getByText('已自定义 2 项')).toBeVisible()

  // Reset duplex item back to default
  const duplexCard = promptsSection.getByRole('article', { name: 'Gemini Live Duplex 1（全双工）基础提示词' })
  await duplexCard.getByRole('button', { name: '还原默认' }).click()
  await expect.poll(() => batchSaves.length).toBe(2)
  expect(batchSaves[1]).toEqual({ prompts: { gemini_duplex_system_prompt: null } })
  await expect(duplexInput).toHaveValue('DEFAULT_DUPLEX_PROMPT')
})

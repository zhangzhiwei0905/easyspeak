import { expect, test } from '@playwright/test'
import { mockApp } from './fixtures'
import { fakeAudioAndRelay } from './realtime-fixtures'

const qwenBootstrap = {
  version: 1,
  session_id: 'exp-qwen-1',
  provider: 'qwen',
  mode: 'free',
  correction_mode: 'immersive',
  policy_version: 'conv-policy-2026-12-v1',
  session_features: {
    correction_mode: 'immersive',
    translation_enabled: false,
    show_translation_toggle: true,
    supports_hints: true,
    supports_interrupt: true,
    supports_wrap: true,
    server_managed_wrap: true,
  },
  hint_fallback: [
    {
      main: 'Could you give me a quick example?',
      zh: '能给我举个简单的例子吗？',
      chunks: ['give me', 'a quick example'],
      starter: 'Could you give me...',
    },
    {
      main: 'I usually enjoy relaxing after work.',
      zh: '我通常下班后喜欢放松一下',
      chunks: ['usually enjoy', 'after work'],
      starter: 'I usually...',
    },
  ],
  balance_seconds: 900,
  session_limit_seconds: 600,
  connection: {
    type: 'qwen_relay',
    path: '/api/v1/conversation/relay',
    ticket: 'exp-ticket',
    expires_at: '2099-01-01T00:00:00Z',
  },
}

const fullRecapPayload = {
  version: 2,
  variant: 'full',
  tier: 'full',
  date: '2026-12-16',
  mode: 'topic',
  duration_seconds: 600,
  correction_mode: 'immersive',
  theme: { en: 'Warehouse Club Haul', zh: '会员店囤货' },
  summary_zh: '聊了早高峰通勤、会员店囤货比价与下班听慢歌放松。',
  headline: {
    en: 'I usually go for a quick walk after lunch.',
    zh: '我通常午饭后会出去散一小会儿步。',
    highlights: ['go for a quick walk'],
  },
  upgrades: [
    { you_said: 'driving to the company', better: 'I am driving to work.', note: '表示开车上班习惯说 drive to work。' },
    { you_said: 'traffic is busy', better: 'Traffic is really heavy this morning.', note: '形容堵车常用 heavy traffic。' },
    { you_said: 'lie on the bed', better: 'I just want to lie down for a bit.', note: '日常口语里常说 lie down 休息一下。' },
    { you_said: 'favorite songs of them', better: 'I love many of their songs.', note: '用 their songs 比 songs of them 更顺口。' },
  ],
  vocab: [
    { term: 'go halves on', zh: '对半平摊费用' },
    { term: 'unwind', zh: '忙完后放松解压' },
  ],
  expressions: [
    { en: 'take a breather', zh: '喘口气休息一下', source_type: 'transcript', based_on: null },
    { en: 'grab an iced coffee', zh: '买一杯冰咖啡', source_type: 'upgrade', based_on: null },
  ],
  next_try: { en: 'What helps you unwind on busy days?', zh: '忙碌的时候什么能帮你放松下来？' },
  starters: [],
  coach: null,
  light: null,
  note: null,
  evidence: { user_turn_count: 14, substantive_user_turns: 10 },
}

const variantPayloads = [
  fullRecapPayload,
  {
    ...fullRecapPayload,
    version: 2,
    variant: 'coach',
    mode: 'free',
    theme: null,
    correction_mode: 'coach',
    headline: {
      en: 'I grabbed an iced coffee with my colleague.',
      zh: '用 grab an iced coffee 更口语自然。',
      highlights: ['grabbed an iced coffee'],
    },
    upgrades: [
      {
        you_said: 'I drank iced coffee with my friend yesterday noon.',
        better: 'I grabbed an iced coffee with my colleague yesterday afternoon.',
        note: '口语里点饮料常说 grab a coffee。',
      },
    ],
    coach: {
      you_said: 'I drank iced coffee with my friend yesterday noon.',
      better: 'I grabbed an iced coffee with my colleague yesterday afternoon.',
      note: '口语里点饮料常说 grab a coffee。',
    },
    expressions: [{ en: 'grab an iced coffee', zh: '顺手买杯冰咖啡', source_type: 'upgrade', based_on: null }],
  },
  {
    ...fullRecapPayload,
    variant: 'light',
    tier: 'light',
    headline: {
      en: 'It felt good to get some fresh air today.',
      zh: '今天出去透透气感觉真不错。',
      highlights: ['get some fresh air'],
    },
    upgrades: [],
    light: { based_on: 'walk outside good' },
    expressions: [{ en: 'get some fresh air', zh: '出去透透气', source_type: 'upgrade', based_on: null }],
    next_try: null,
    note: '今天勇敢开口了，下次试着用整句表达感受。',
  },
  {
    ...fullRecapPayload,
    version: 1,
    variant: 'open_mic',
    tier: 'open_mic',
    headline: null,
    upgrades: [],
    vocab: [],
    expressions: [],
    next_try: null,
    starters: [
      { en: 'How has your week been going so far?', zh: '这周目前过得怎么样？' },
      { en: 'I tried something new earlier today.', zh: '我今天早些时候尝试了新事物。' },
    ],
    note: '保持节奏，明天再多聊两轮。',
  },
]

test('settings hides conversation preferences while pre-call correction mode persists', async ({ page }) => {
  const calls = await mockApp(page)
  await page.goto('/settings')

  await expect(page.getByRole('radiogroup', { name: 'AI 对话纠错方式' })).toHaveCount(0)
  await expect(page.getByRole('radiogroup', { name: '对话页显示 AI 译文开关' })).toHaveCount(0)

  await page.goto('/conversation')
  const preCallGroup = page.getByRole('radiogroup', { name: '纠错方式' })
  await expect(preCallGroup.getByRole('radio', { name: '沉浸畅聊' })).toHaveAttribute('aria-checked', 'true')

  await preCallGroup.getByRole('radio', { name: '实时教练' }).click()
  await expect.poll(() => calls.some((c) => c.path === '/conversation/preferences' && (c.body as { correction_mode?: string })?.correction_mode === 'coach')).toBe(true)

  await page.goto('/settings')
  await page.goto('/conversation')
  await expect(preCallGroup.getByRole('radio', { name: '实时教练' })).toHaveAttribute('aria-checked', 'true')

  await preCallGroup.getByRole('radio', { name: '沉浸畅聊' }).click()
  await expect(preCallGroup.getByRole('radio', { name: '沉浸畅聊' })).toHaveAttribute('aria-checked', 'true')
})

test('live hints open under 100ms, prefetch after 200ms debounce, support cycling, and live AI translation translates only agent turns', async ({ page }) => {
  const calls = await mockApp(page)
  await fakeAudioAndRelay(page)
  await page.route('**/api/v1/conversation/sessions', (route) => route.fulfill({ json: qwenBootstrap }))

  let hintCalls = 0
  await page.route('**/api/v1/conversation/sessions/exp-qwen-1/hints', async (route) => {
    hintCalls += 1
    const body = route.request().postDataJSON() as { anchor_message_id: string; exclude_main?: string[] }
    await new Promise((resolve) => setTimeout(resolve, 120))
    await route.fulfill({
      json: {
        anchor_message_id: body.anchor_message_id,
        hints: body.exclude_main?.length
          ? [{
              main: 'On weekends I love visiting a quiet coffee shop.',
              zh: '周末我喜欢找一家安静的咖啡馆坐坐',
              chunks: ['on weekends', 'quiet coffee shop'],
              starter: 'On weekends...',
            }]
          : [
              {
                main: 'I usually go for a relaxing walk around the lake.',
                zh: '我通常会去湖边散散步放松一下',
                chunks: ['go for a relaxing walk', 'around the lake'],
                starter: 'I usually...',
              },
              {
                main: 'Reading before bed really helps me unwind.',
                zh: '睡前看会儿书真的很解压',
                chunks: ['before bed', 'helps me unwind'],
                starter: 'Reading before bed...',
              },
            ],
        source: 'model',
        fallback_used: false,
        expires_in_seconds: 120,
      },
    })
  })

  await page.setViewportSize({ width: 360, height: 800 })
  await page.goto('/conversation')
  await page.getByRole('button', { name: '开始对话' }).click()
  await expect.poll(() => page.evaluate(() => Boolean(Reflect.get(window, 'audioTest').socket))).toBe(true)

  // Verify actions bar fits cleanly above bottom navigation on 360px viewport and no timer element exists.
  const layoutOk = await page.evaluate(() => {
    const actions = document.querySelector('.conversation-actions')?.getBoundingClientRect()
    const nav = document.querySelector('.bottom-nav, nav[aria-label]')?.getBoundingClientRect()
    return {
      hasTimer: document.querySelectorAll('.conversation-status__timer').length,
      aboveNav: actions && nav ? actions.bottom <= nav.top + 2 : Boolean(actions),
    }
  })
  expect(layoutOk.hasTimer).toBe(0)
  expect(layoutOk.aboveNav).toBe(true)

  await page.evaluate(() => {
    const state = Reflect.get(window, 'audioTest')
    state.socket.event({ type: 'ready' })
    state.socket.event({ type: 'transcript', role: 'user', item_id: 'u1', text: 'I finished work early today.', final: true })
    state.socket.event({ type: 'transcript', role: 'agent', item_id: 'a1', text: 'Nice! What do you usually do to unwind after work?', final: true })
  })

  // Open hints immediately before model completes -> must render instant fallback (<100ms), then upgrade cleanly.
  const t0 = Date.now()
  await page.getByRole('button', { name: '提示' }).click()
  const dialog = page.getByRole('dialog', { name: '表达提示' })
  await expect(dialog).toBeVisible()
  expect(Date.now() - t0).toBeLessThan(100)

  await expect(dialog).toContainText('I usually go for a relaxing walk around the lake.')
  await expect(dialog).toContainText('贴合本轮对话')

  // Clicking "换一个" cycles to cached alternative and fetches exclude_main without touching transcript or WS.
  await dialog.getByRole('button', { name: '换一个' }).click()
  await expect(dialog).toContainText('Reading before bed really helps me unwind.')
  await dialog.getByRole('button', { name: '换一个' }).click()
  await expect(dialog).toContainText('On weekends I love visiting a quiet coffee shop.')
  expect(hintCalls).toBeGreaterThanOrEqual(2)
  await dialog.getByRole('button', { name: '关闭表达提示' }).click()

  // Toggle "AI 译文" top-right pill: translates AI lines ONLY, never user lines.
  await page.getByRole('button', { name: 'AI 译文' }).click()
  await expect(page.locator('.conversation-line--agent .conversation-line__translation')).toContainText('译文：Nice! What do you usually do to unwind after work?')
  await expect(page.locator('.conversation-line--user .conversation-line__translation')).toHaveCount(0)

  // Verify zero hint/translation contamination in transcript or upstream WebSocket trace.
  const sentStrings = await page.evaluate(() => Reflect.get(window, 'audioTest').sent.filter((x: unknown) => typeof x === 'string'))
  expect(JSON.stringify(sentStrings)).not.toContain('On weekends I love')
  expect(await page.locator('.conversation-transcript__lines').innerText()).not.toContain('On weekends I love')
  expect(calls.some((c) => c.path === '/conversation/sessions/exp-qwen-1/translations')).toBe(true)
})

test('hidden wrap cue, non-blocking hangup, async recap auto-open, 1080x1350 card variants and history translation', async ({ page }) => {
  await page.addInitScript(() => {
    Object.assign(window, { __wrapTestCaptured: [] as string[], __downloadNames: [] as string[] })
    const origClick = HTMLAnchorElement.prototype.click
    HTMLAnchorElement.prototype.click = function () {
      if (this.download) {
        ;(window as unknown as { __downloadNames: string[] }).__downloadNames.push(this.download)
        return
      }
      return origClick.call(this)
    }
  })

  await page.route('**/node_modules/.vite/deps/@elevenlabs_react.js*', (route) => route.fulfill({
    contentType: 'application/javascript',
    body: `
      import React from '/node_modules/.vite/deps/react.js';
      const { createContext, createElement, useContext, useState } = React;
      const Context = createContext(null);
      window.sdkTest = { instances: [] };
      export function ConversationProvider({ children }) {
        const [state, setState] = useState({ status: 'disconnected', isSpeaking: false, isMuted: false });
        const [instance] = useState(() => {
          const item = {
            starts: [],
            ends: 0,
            callbacks: {},
            startSession(options) {
              window.sdkTest.instances.push(item);
              item.starts.push(options);
              setState({ status: 'connected', isSpeaking: false, isMuted: false });
              item.callbacks.onConnect?.();
            },
            endSession() {
              item.ends++;
              setState({ status: 'disconnected', isSpeaking: false, isMuted: false });
              item.callbacks.onDisconnect?.({ reason: 'user' });
            },
            setMuted(isMuted) { setState(s => ({ ...s, isMuted })); },
            sendContextualUpdate(text) { window.__wrapTestCaptured.push(text); },
            sendUserMessage(text) {
              window.__wrapTestCaptured.push(text);
              item.callbacks.onMessage?.({ message: text, source: 'user', event_id: 'wrap-u' });
              item.callbacks.onMessage?.({ message: 'Great chat today, see you next time!', source: 'agent', event_id: 'wrap-a' });
            },
          };
          return item;
        });
        return createElement(Context.Provider, { value: { state, instance } }, children);
      }
      export function useConversation(callbacks) {
        const { state, instance } = useContext(Context);
        instance.callbacks = callbacks;
        return {
          ...state,
          startSession: instance.startSession,
          endSession: instance.endSession,
          setMuted: instance.setMuted,
          sendContextualUpdate: instance.sendContextualUpdate,
          sendUserMessage: instance.sendUserMessage,
        };
      }
    `,
  }))

  const calls = await mockApp(page)
  let recapPollCount = 0

  await page.route('**/api/v1/conversation/sessions', (route) => route.fulfill({
    json: {
      version: 1,
      session_id: 'el-wrap-1',
      provider: 'elevenlabs',
      mode: 'free',
      correction_mode: 'immersive',
      balance_seconds: 600,
      session_limit_seconds: 300,
      connection: {
        type: 'elevenlabs_webrtc',
        token: 'el-token',
        conversation_id: 'conv-el-wrap',
        overrides: { agent: { prompt: { prompt: 'Tutor prompt' }, firstMessage: 'Hi!' } },
      },
    },
  }))
  await page.route('**/api/v1/conversation/sessions/el-wrap-1/connected', (route) => route.fulfill({
    json: {
      session_id: 'el-wrap-1',
      connected_at: '2026-12-16T00:00:00Z',
      session_limit_seconds: 300,
      wrap_after_seconds: 240,
      wrap_at: '2026-12-16T00:04:00Z',
      server_managed: false,
    },
  }))
  await page.route('**/api/v1/conversation/sessions/el-wrap-1/recap', (route) => {
    recapPollCount += 1
    return route.fulfill({
      json: recapPollCount === 1
        ? { status: 'pending', payload: null, retryable: false, error_code: null }
        : { status: 'ready', payload: fullRecapPayload, retryable: false, error_code: null },
    })
  })

  await page.clock.install()
  await page.goto('/conversation')
  await page.getByRole('button', { name: '开始对话' }).click()
  await expect(page.getByRole('status')).toHaveText('请说话')
  await expect(page.locator('.conversation-status__timer')).toHaveCount(0)

  // Fast-forward to wrap window (240s) -> hidden wrap cue triggers and internal control text is filtered out of UI transcript!
  await page.clock.fastForward(240_500)
  await expect.poll(() => page.evaluate(() => (window as unknown as { __wrapTestCaptured: string[] }).__wrapTestCaptured.length)).toBeGreaterThan(0)
  await expect(page.locator('.conversation-transcript__lines')).toContainText('Great chat today, see you next time!')
  expect(await page.locator('.conversation-transcript__lines').innerText()).not.toContain('EASYESPEAK_WRAP_CUE')

  await page.clock.fastForward(2_000)
  // Hang up before 300s hard cap -> preserves exact .conversation-summary text, renders inline Plan A recap, opens 1080x1350 card dialog on click.
  await page.getByRole('button', { name: '结束对话' }).click()
  await expect(page.locator('.conversation-summary')).toHaveText('本次消耗 1:05，剩余额度 11:25')
  const recapSection = page.locator('.conversation-recap-entry')
  await expect(recapSection).toBeVisible()

  await page.clock.fastForward(1100)
  await expect(recapSection).toContainText('本场对话深度复盘')
  await expect(recapSection).toContainText('话题脉络总结')
  await expect(recapSection).toContainText('你的原话 → 地道升级')
  await expect(recapSection).toContainText('本场实用词汇 / 追问词')
  expect(await recapSection.innerText()).not.toContain('[object Object]')
  await expect(recapSection.getByRole('button', { name: '展开全部 4 组升级' })).toBeVisible()
  await recapSection.getByRole('button', { name: '展开全部 4 组升级' }).click()
  await expect(recapSection).toContainText('I love many of their songs.')

  await recapSection.getByRole('button', { name: '查看今日复盘卡' }).click()
  const modal = page.getByRole('dialog', { name: '今日开口复盘卡' })
  await expect(modal).toBeVisible()
  const img = modal.locator('img')
  await expect.poll(async () => img.evaluate((el: HTMLImageElement) => ({
    complete: el.complete,
    w: el.naturalWidth,
    h: el.naturalHeight,
  }))).toEqual({ complete: true, w: 1080, h: 1350 })

  await modal.getByRole('button', { name: '保存图片' }).click()
  await expect(modal.getByRole('status')).toContainText('已下载复盘卡图片')
  await expect.poll(() => page.evaluate(() => (window as unknown as { __downloadNames: string[] }).__downloadNames[0])).toBe('easyspeak-recap-2026-12-16-full.png')
  await modal.getByRole('button', { name: '关闭复盘卡' }).click()

  // History list badge + all 4 card variants + history AI translation toggle.
  await page.route('**/api/v1/conversation/history**', (route) => {
    const url = new URL(route.request().url())
    if (url.pathname.endsWith('/history')) {
      return route.fulfill({
        json: {
          items: variantPayloads.map((p, idx) => ({
            session_id: `hist-${p.variant}-${idx}`,
            provider: 'qwen',
            mode: 'free',
            scenario: null,
            started_at: '2026-12-16T10:00:00Z',
            ended_at: '2026-12-16T10:03:00Z',
            duration_seconds: 180,
            transcript_status: 'ready',
            message_count: 2,
            recap_status: 'ready',
            recap_variant: p.variant,
            correction_mode: p.correction_mode,
          })),
          total: 4,
          page: 1,
          size: 20,
          pages: 1,
        },
      })
    }
    const sid = url.pathname.split('/').pop() || ''
    return route.fulfill({
      json: {
        session_id: sid,
        provider: 'qwen',
        mode: 'free',
        scenario: null,
        started_at: '2026-12-16T10:00:00Z',
        ended_at: '2026-12-16T10:03:00Z',
        duration_seconds: 180,
        transcript_status: 'ready',
        message_count: 2,
        messages: [
          { role: 'agent', text: 'What helped you relax this week?', interrupted: false },
          { role: 'user', text: 'I walked outside and grabbed coffee.', interrupted: false },
        ],
      },
    })
  })

  for (let i = 0; i < variantPayloads.length; i++) {
    const variantPayload = variantPayloads[i]
    const sid = `hist-${variantPayload.variant}-${i}`
    await page.route(`**/api/v1/conversation/sessions/${sid}/recap`, (route) => route.fulfill({
      json: { status: 'ready', payload: variantPayload, retryable: false, error_code: null },
    }))
  }

  await page.goto('/conversation/history')
  await expect(page.locator('.conversation-history-recap-badge')).toHaveCount(4)

  for (let i = 0; i < variantPayloads.length; i++) {
    const variantPayload = variantPayloads[i]
    const sid = `hist-${variantPayload.variant}-${i}`
    await page.goto(`/conversation/history/${sid}`)
    await expect(page.getByRole('button', { name: '查看今日复盘卡' })).toBeVisible()
    await page.getByRole('button', { name: '查看今日复盘卡' }).click()
    const cardDialog = page.getByRole('dialog', { name: '今日开口复盘卡' })
    await expect(cardDialog).toBeVisible()
    await expect.poll(async () => cardDialog.locator('img').evaluate((el: HTMLImageElement) => (
      el.complete ? `${el.naturalWidth}x${el.naturalHeight}` : 'loading'
    ))).toBe('1080x1350')
    await cardDialog.getByRole('button', { name: '关闭复盘卡' }).click()
  }

  // History detail translation translates AI lines only.
  await page.getByRole('button', { name: 'AI 译文' }).click()
  await expect(page.locator('.conversation-history-message--agent .conversation-history-message__translation')).toContainText('译文：What helped you relax this week?')
  await expect(page.locator('.conversation-history-message--user .conversation-history-message__translation')).toHaveCount(0)
  expect(calls.some((c) => c.path.startsWith('/conversation/sessions/hist-') && c.path.endsWith('/translations'))).toBe(true)
})

test('streaming transcript updates do not duplicate inflight translations and 429 shows rate-limit message', async ({ page }) => {
  await mockApp(page)
  await fakeAudioAndRelay(page)
  await page.route('**/api/v1/conversation/sessions', (route) => route.fulfill({ json: qwenBootstrap }))

  const seenBatches: string[][] = []
  let returnRateLimit = false
  await page.route('**/api/v1/conversation/sessions/exp-qwen-1/translations', async (route) => {
    const body = route.request().postDataJSON() as { items: Array<{ message_id: string; text: string }> }
    seenBatches.push(body.items.map((item) => item.message_id))
    if (returnRateLimit) {
      await route.fulfill({ status: 429, json: { detail: '请求过于频繁，请稍后再试' } })
      return
    }
    await new Promise((resolve) => setTimeout(resolve, 300))
    await route.fulfill({
      json: {
        session_id: 'exp-qwen-1',
        target_lang: 'zh-CN',
        items: body.items.map((item) => ({
          message_id: item.message_id,
          status: 'ready',
          translation: `译文：${item.text}`,
        })),
      },
    })
  })

  await page.goto('/conversation')
  await page.getByRole('button', { name: '开始对话' }).click()
  await expect.poll(() => page.evaluate(() => Boolean(Reflect.get(window, 'audioTest').socket))).toBe(true)

  await page.evaluate(() => {
    const state = Reflect.get(window, 'audioTest')
    state.socket.event({ type: 'ready' })
    state.socket.event({ type: 'transcript', role: 'agent', item_id: 'a1', text: 'How is your week going?', final: true })
  })

  await page.getByRole('button', { name: 'AI 译文' }).click()
  await expect.poll(() => seenBatches.length).toBe(1)

  // Emit streaming transcript chunks while a1 translation is still inflight (300ms delay).
  await page.evaluate(() => {
    const state = Reflect.get(window, 'audioTest')
    state.socket.event({ type: 'transcript', role: 'user', item_id: 'u1', text: 'Pretty', final: false })
    state.socket.event({ type: 'transcript', role: 'user', item_id: 'u1', text: 'Pretty busy', final: false })
    state.socket.event({ type: 'transcript', role: 'user', item_id: 'u1', text: 'Pretty busy this week.', final: true })
  })

  await expect(page.locator('.conversation-line--agent .conversation-line__translation').first()).toContainText('译文：How is your week going?')
  expect(seenBatches).toEqual([['a1']])

  // Verify 429 displays explicit rate-limit copy instead of generic failure text.
  returnRateLimit = true
  await page.evaluate(() => {
    const state = Reflect.get(window, 'audioTest')
    state.socket.event({ type: 'transcript', role: 'agent', item_id: 'a2', text: 'Hope you get some rest soon.', final: true })
  })
  await expect(page.locator('.conversation-line--agent .conversation-line__translation').nth(1)).toContainText('请求过快，请稍后重试')
})

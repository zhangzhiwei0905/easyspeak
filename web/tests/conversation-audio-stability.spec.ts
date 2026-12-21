import { expect, test } from '@playwright/test'
import { mockApp } from './fixtures'
import { fakeAudioAndRelay } from './realtime-fixtures'

const qwenBootstrap = {
  version: 1,
  session_id: 'audio-stab-qwen',
  provider: 'qwen',
  balance_seconds: 900,
  session_limit_seconds: 600,
  session_features: {
    correction_mode: 'immersive',
    translation_enabled: false,
    show_translation_toggle: true,
    supports_hints: true,
    supports_interrupt: true,
    supports_wrap: true,
    server_managed_wrap: true,
  },
  connection: {
    type: 'qwen_relay',
    path: '/api/v1/conversation/relay',
    ticket: 'stab-ticket',
    expires_at: '2099-01-01T00:00:00Z',
  },
}

test('speakerphone echo_safe on qwen zeros capture during AI speech and 250ms tail without showing interrupt button, and server interrupted stops playback immediately', async ({ page }) => {
  const calls = await mockApp(page)
  await fakeAudioAndRelay(page)
  await page.route('**/api/v1/conversation/sessions', (route) => route.fulfill({ json: qwenBootstrap }))

  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/conversation')
  await page.getByRole('button', { name: '开始对话' }).click()
  await expect.poll(() => page.evaluate(() => Boolean(Reflect.get(window, 'audioTest').socket))).toBe(true)

  await page.evaluate(() => {
    const state = Reflect.get(window, 'audioTest')
    state.socket.event({ type: 'ready' })
    state.socket.event({
      type: 'audio',
      epoch: 0,
      response_id: 'resp-1',
      sample_rate: 24000,
      audio: btoa('\0'.repeat(9600)),
    })
  })

  await expect(page.getByRole('status')).toHaveText('AI 正在说话')
  await expect(page.getByRole('button', { name: '打断' })).toHaveCount(0)

  // Echo gate zeroes loud speaker bleed frames while AI is speaking.
  const gatedSample = await page.evaluate(() => {
    const state = Reflect.get(window, 'audioTest')
    const loud = new Int16Array(320).fill(4200)
    state.worklet.port.onmessage({ data: loud.buffer })
    const sent = state.sent.at(-1) as ArrayBuffer
    return Array.from(new Int16Array(sent)).every((s) => s === 0)
  })
  expect(gatedSample).toBe(true)

  // Server-side interrupted stops local playback immediately and records response_cancelled_during_ai.
  await page.evaluate(() => {
    const state = Reflect.get(window, 'audioTest')
    state.socket.event({ type: 'interrupted', epoch: 1 })
  })

  const afterInterrupt = await page.evaluate(() => {
    const state = Reflect.get(window, 'audioTest')
    return {
      sourceStopped: Boolean(state.sources[0]?.stopped),
    }
  })
  expect(afterInterrupt).toEqual({ sourceStopped: true })

  // AI resumes on epoch 1, then finishes naturally -> still gated inside 250ms tail, opens after 280ms.
  await page.evaluate(() => {
    const state = Reflect.get(window, 'audioTest')
    state.socket.event({
      type: 'audio',
      epoch: 1,
      response_id: 'resp-2',
      sample_rate: 24000,
      audio: btoa('\0'.repeat(9600)),
    })
    state.sources.at(-1).onended?.()
  })

  const insideTailZero = await page.evaluate(() => {
    const state = Reflect.get(window, 'audioTest')
    const voice = new Int16Array(320).fill(1500)
    state.worklet.port.onmessage({ data: voice.buffer })
    return Array.from(new Int16Array(state.sent.at(-1) as ArrayBuffer)).every((s) => s === 0)
  })
  expect(insideTailZero).toBe(true)

  await page.waitForTimeout(280)
  const afterTailSample = await page.evaluate(() => {
    const state = Reflect.get(window, 'audioTest')
    const voice = new Int16Array(320).fill(1500)
    state.worklet.port.onmessage({ data: voice.buffer })
    return new Int16Array(state.sent.at(-1) as ArrayBuffer)[0]
  })
  expect(afterTailSample).toBe(1500)

  await page.getByRole('button', { name: '结束对话' }).click()
  await expect.poll(() => calls.some((c) => c.path === '/conversation/sessions/audio-stab-qwen/audio-diagnostics')).toBe(true)
  const diagCall = calls.find((c) => c.path === '/conversation/sessions/audio-stab-qwen/audio-diagnostics')
  const diagBody = diagCall?.body as Record<string, unknown>
  expect(diagBody.gate_mode).toBe('echo_safe')
  expect(diagBody.provider).toBe('qwen')
  expect(diagBody.response_cancelled_during_ai).toBe(true)
  expect(Number(diagBody.gate_blocked_audio_ms)).toBeGreaterThan(0)
  expect(diagBody.transcript_overlap_suspected).toBe(false)
  expect(Object.keys(diagBody)).not.toContain('transcript')
  expect(Object.keys(diagBody)).not.toContain('raw_pcm')
})

test('iOS wired headset enables full_duplex without per-utterance AVAudioSession churn', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'userAgent', {
      value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
      configurable: true,
    })
    const nativeCalls = { voiceSessionCount: 0, ambientCount: 0 }
    const win = window as typeof window & {
      __nativeAudioSpy?: typeof nativeCalls
      webkit?: { messageHandlers?: { bridge?: Record<string, unknown> } }
      Capacitor?: Record<string, unknown>
    }
    win.__nativeAudioSpy = nativeCalls
    win.webkit = { messageHandlers: { bridge: {} } }
    win.Capacitor = {
      PluginHeaders: [
        {
          name: 'NativeAudio',
          methods: [
            { name: 'getAudioRoute', rtype: 'promise' },
            { name: 'setVoiceSession', rtype: 'promise' },
            { name: 'setAmbientSession', rtype: 'promise' },
            { name: 'getMuteState', rtype: 'promise' },
            { name: 'openNotificationSettings', rtype: 'promise' },
            { name: 'addListener', rtype: 'callback' },
          ],
        },
        {
          name: 'App',
          methods: [{ name: 'addListener', rtype: 'callback' }],
        },
      ],
      nativeCallback: () => 'cb',
      nativePromise: async (pluginName: string, methodName: string) => {
        if (pluginName === 'NativeAudio') {
          if (methodName === 'getAudioRoute') {
            return { route: 'wired_headset', voiceSessionConfigCount: 1 }
          }
          if (methodName === 'setVoiceSession') {
            nativeCalls.voiceSessionCount += 1
            return {
              configured: nativeCalls.voiceSessionCount === 1,
              count: 1,
              route: 'wired_headset',
            }
          }
          if (methodName === 'setAmbientSession') {
            nativeCalls.ambientCount += 1
            return {}
          }
          if (methodName === 'getMuteState') {
            return { muted: false }
          }
        }
        return {}
      },
    }
  })

  const calls = await mockApp(page)
  await fakeAudioAndRelay(page)
  await page.route('**/api/v1/conversation/sessions', (route) => route.fulfill({ json: qwenBootstrap }))

  await page.goto('/conversation')
  await expect.poll(async () => {
    await page.getByRole('button', { name: '开始对话' }).click()
    return true
  }).toBe(true)

  await expect.poll(() => page.evaluate(() => Boolean(Reflect.get(window, 'audioTest').socket))).toBe(true)
  await page.evaluate(() => Reflect.get(window, 'audioTest').socket.event({ type: 'ready' }))

  // Multiple AI playback segments must NOT call setVoiceSession repeatedly.
  const result = await page.evaluate(() => {
    const state = Reflect.get(window, 'audioTest')
    const spy = (window as unknown as { __nativeAudioSpy: { voiceSessionCount: number } }).__nativeAudioSpy
    const callsBeforePlayback = spy.voiceSessionCount
    for (let i = 0; i < 3; i++) {
      state.socket.event({
        type: 'audio',
        epoch: 0,
        response_id: `r-${i}`,
        sample_rate: 24000,
        audio: btoa('\0'.repeat(4800)),
      })
      state.sources.at(-1).onended?.()
    }
    state.socket.event({
      type: 'audio',
      epoch: 0,
      response_id: 'r-active',
      sample_rate: 24000,
      audio: btoa('\0'.repeat(4800)),
    })
    const voice = new Int16Array(320).fill(1400)
    state.worklet.port.onmessage({ data: voice.buffer })
    return {
      callsBeforePlayback,
      callsAfterPlayback: spy.voiceSessionCount,
      passedSample: new Int16Array(state.sent.at(-1) as ArrayBuffer)[0],
    }
  })

  expect(result.callsBeforePlayback).toBeGreaterThanOrEqual(1)
  expect(result.callsAfterPlayback).toBe(result.callsBeforePlayback)
  expect(result.passedSample).toBe(1400)

  await page.getByRole('button', { name: '结束对话' }).click()
  await expect.poll(() => calls.some((c) => c.path === '/conversation/sessions/audio-stab-qwen/audio-diagnostics')).toBe(true)
  const diag = calls.find((c) => c.path === '/conversation/sessions/audio-stab-qwen/audio-diagnostics')?.body as Record<string, unknown>
  expect(diag.gate_mode).toBe('full_duplex')
  expect(diag.route_after).toBe('wired_headset')
  expect(diag.voice_session_config_count).toBe(1)
})

const makeGeminiBootstrap = (sessionId: string) => ({
  version: 1,
  session_id: sessionId,
  provider: 'gemini',
  balance_seconds: 900,
  session_limit_seconds: 600,
  session_features: {
    correction_mode: 'immersive',
    translation_enabled: false,
    show_translation_toggle: true,
    supports_hints: true,
    supports_interrupt: true,
    supports_wrap: true,
    server_managed_wrap: true,
  },
  connection: {
    type: 'gemini_relay',
    path: '/api/v1/conversation/relay',
    ticket: 'gemini-ticket',
    expires_at: '2099-01-01T00:00:00Z',
  },
})

const installAndroidNativeMock = (
  page: import('@playwright/test').Page,
  voiceSessionResponse: { configured: boolean; count?: number; route: string; voiceAecSupported?: boolean; voiceSessionConfigCount?: number },
) => page.addInitScript((resp) => {
  Object.defineProperty(navigator, 'userAgent', {
    value: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/128.0.0.0 Mobile Safari/537.36',
    configurable: true,
  })
  const nativeCalls = { voiceSessionCount: 0, ambientCount: 0 }
  const win = window as typeof window & {
    __nativeAudioSpy?: typeof nativeCalls
    androidBridge?: Record<string, unknown>
    Capacitor?: Record<string, unknown>
  }
  win.__nativeAudioSpy = nativeCalls
  win.androidBridge = {}
  win.Capacitor = {
    PluginHeaders: [
      {
        name: 'NativeAudio',
        methods: [
          { name: 'getAudioRoute', rtype: 'promise' },
          { name: 'setVoiceSession', rtype: 'promise' },
          { name: 'setAmbientSession', rtype: 'promise' },
          { name: 'getMuteState', rtype: 'promise' },
          { name: 'openNotificationSettings', rtype: 'promise' },
          { name: 'addListener', rtype: 'callback' },
        ],
      },
      {
        name: 'App',
        methods: [{ name: 'addListener', rtype: 'callback' }],
      },
    ],
    nativeCallback: () => 'cb',
    nativePromise: async (pluginName: string, methodName: string) => {
      if (pluginName === 'NativeAudio') {
        if (methodName === 'getAudioRoute') {
          return { route: resp.route, voiceSessionConfigCount: resp.voiceSessionConfigCount ?? 0 }
        }
        if (methodName === 'setVoiceSession') {
          nativeCalls.voiceSessionCount += 1
          return resp
        }
        if (methodName === 'setAmbientSession') {
          nativeCalls.ambientCount += 1
          return { muted: false }
        }
        if (methodName === 'getMuteState') {
          return { muted: false, mediaMuted: false, outputVolume: 0.7 }
        }
      }
      return {}
    },
  }
}, voiceSessionResponse)

test('gemini-live-1 speakerphone on web enables full_duplex barge-in and hides interrupt button', async ({ page }) => {
  const calls = await mockApp(page)
  await fakeAudioAndRelay(page)
  await page.route('**/api/v1/conversation/sessions', (route) => route.fulfill({ json: makeGeminiBootstrap('audio-stab-gemini-web') }))

  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/conversation')
  await page.getByRole('button', { name: '开始对话' }).click()
  await expect.poll(() => page.evaluate(() => Boolean(Reflect.get(window, 'audioTest').socket))).toBe(true)

  await page.evaluate(() => {
    const state = Reflect.get(window, 'audioTest')
    state.socket.event({ type: 'ready' })
    state.socket.event({
      type: 'audio',
      epoch: 0,
      response_id: 'g-1',
      sample_rate: 24000,
      audio: btoa('\0'.repeat(9600)),
    })
  })

  await expect(page.getByRole('status')).toHaveText('AI 正在说话')
  await expect(page.getByRole('button', { name: '打断' })).toHaveCount(0)

  const passedSample = await page.evaluate(() => {
    const state = Reflect.get(window, 'audioTest')
    const speech = new Int16Array(320).fill(1800)
    state.worklet.port.onmessage({ data: speech.buffer })
    return new Int16Array(state.sent.at(-1) as ArrayBuffer)[0]
  })
  expect(passedSample).toBe(1800)

  await page.getByRole('button', { name: '结束对话' }).click()
  await expect.poll(() => calls.some((c) => c.path === '/conversation/sessions/audio-stab-gemini-web/audio-diagnostics')).toBe(true)
  const diag = calls.find((c) => c.path === '/conversation/sessions/audio-stab-gemini-web/audio-diagnostics')?.body as Record<string, unknown>
  expect(diag.gate_mode).toBe('full_duplex')
  expect(diag.provider).toBe('gemini')
})

test('android native gemini-live-1 upgrades to full_duplex when setVoiceSession configures hardware AEC', async ({ page }) => {
  await installAndroidNativeMock(page, {
    configured: true,
    count: 1,
    route: 'speaker',
    voiceAecSupported: true,
  })
  const calls = await mockApp(page)
  await fakeAudioAndRelay(page)
  await page.route('**/api/v1/conversation/sessions', (route) => route.fulfill({ json: makeGeminiBootstrap('audio-stab-gemini-android-aec') }))

  await page.goto('/conversation')
  await page.getByRole('button', { name: '开始对话' }).click()
  await expect.poll(() => page.evaluate(() => Boolean(Reflect.get(window, 'audioTest').socket))).toBe(true)
  await expect.poll(() => page.evaluate(() => (window as unknown as { __nativeAudioSpy: { voiceSessionCount: number } }).__nativeAudioSpy.voiceSessionCount)).toBeGreaterThanOrEqual(1)

  await page.evaluate(() => {
    const state = Reflect.get(window, 'audioTest')
    state.socket.event({ type: 'ready' })
    state.socket.event({
      type: 'audio',
      epoch: 0,
      response_id: 'ga-1',
      sample_rate: 24000,
      audio: btoa('\0'.repeat(9600)),
    })
  })

  await expect(page.getByRole('status')).toHaveText('AI 正在说话')
  await expect(page.getByRole('button', { name: '打断' })).toHaveCount(0)

  await expect.poll(() => page.evaluate(() => {
    const state = Reflect.get(window, 'audioTest')
    const speech = new Int16Array(320).fill(1800)
    state.worklet.port.onmessage({ data: speech.buffer })
    return new Int16Array(state.sent.at(-1) as ArrayBuffer)[0]
  })).toBe(1800)

  await page.getByRole('button', { name: '结束对话' }).click()
  await expect.poll(() => calls.some((c) => c.path === '/conversation/sessions/audio-stab-gemini-android-aec/audio-diagnostics')).toBe(true)
  const diag = calls.find((c) => c.path === '/conversation/sessions/audio-stab-gemini-android-aec/audio-diagnostics')?.body as Record<string, unknown>
  expect(diag.gate_mode).toBe('full_duplex')
  expect(diag.platform).toBe('android_native')
  await expect.poll(() => page.evaluate(() => (window as unknown as { __nativeAudioSpy: { ambientCount: number } }).__nativeAudioSpy.ambientCount)).toBeGreaterThanOrEqual(1)
})

test('android native gemini-live-1 falls back to echo_safe on legacy shell without hardware AEC', async ({ page }) => {
  await installAndroidNativeMock(page, {
    configured: false,
    route: 'speaker',
    voiceSessionConfigCount: 0,
  })
  const calls = await mockApp(page)
  await fakeAudioAndRelay(page)
  await page.route('**/api/v1/conversation/sessions', (route) => route.fulfill({ json: makeGeminiBootstrap('audio-stab-gemini-android-legacy') }))

  await page.goto('/conversation')
  await page.getByRole('button', { name: '开始对话' }).click()
  await expect.poll(() => page.evaluate(() => Boolean(Reflect.get(window, 'audioTest').socket))).toBe(true)
  await expect.poll(() => page.evaluate(() => (window as unknown as { __nativeAudioSpy: { voiceSessionCount: number } }).__nativeAudioSpy.voiceSessionCount)).toBeGreaterThanOrEqual(1)

  await page.evaluate(() => {
    const state = Reflect.get(window, 'audioTest')
    state.socket.event({ type: 'ready' })
    state.socket.event({
      type: 'audio',
      epoch: 0,
      response_id: 'gl-1',
      sample_rate: 24000,
      audio: btoa('\0'.repeat(9600)),
    })
  })

  await expect(page.getByRole('status')).toHaveText('AI 正在说话')
  await expect(page.getByRole('button', { name: '打断' })).toHaveCount(0)

  const gatedZero = await page.evaluate(() => {
    const state = Reflect.get(window, 'audioTest')
    const speech = new Int16Array(320).fill(1800)
    state.worklet.port.onmessage({ data: speech.buffer })
    return Array.from(new Int16Array(state.sent.at(-1) as ArrayBuffer)).every((s) => s === 0)
  })
  expect(gatedZero).toBe(true)

  await page.getByRole('button', { name: '结束对话' }).click()
  await expect.poll(() => calls.some((c) => c.path === '/conversation/sessions/audio-stab-gemini-android-legacy/audio-diagnostics')).toBe(true)
  const diag = calls.find((c) => c.path === '/conversation/sessions/audio-stab-gemini-android-legacy/audio-diagnostics')?.body as Record<string, unknown>
  expect(diag.gate_mode).toBe('echo_safe')
  expect(diag.platform).toBe('android_native')
})

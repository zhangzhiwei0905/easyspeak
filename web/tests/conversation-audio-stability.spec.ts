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

test('speakerphone echo_safe zeros capture during AI speech and 250ms tail, while tap interrupt sends interrupt control and opens gate immediately', async ({ page }) => {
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
  await expect(page.getByRole('button', { name: '打断' })).toBeVisible()

  // Echo gate zeroes loud speaker bleed frames while AI is speaking.
  const gatedSample = await page.evaluate(() => {
    const state = Reflect.get(window, 'audioTest')
    const loud = new Int16Array(320).fill(4200)
    state.worklet.port.onmessage({ data: loud.buffer })
    const sent = state.sent.at(-1) as ArrayBuffer
    return Array.from(new Int16Array(sent)).every((s) => s === 0)
  })
  expect(gatedSample).toBe(true)

  // Explicit tap interrupt stops local playback, sends {type:"interrupt"}, and opens gate immediately without waiting 250ms.
  await page.getByRole('button', { name: '打断' }).click()
  await expect.poll(() => page.evaluate(() => {
    const state = Reflect.get(window, 'audioTest')
    return state.trace.some((entry: { event?: { type?: string } }) => entry.event?.type === 'interrupt')
  })).toBe(true)

  const afterInterrupt = await page.evaluate(() => {
    const state = Reflect.get(window, 'audioTest')
    const speech = new Int16Array(320).fill(1800)
    state.worklet.port.onmessage({ data: speech.buffer })
    const forwarded = new Int16Array(state.sent.at(-1) as ArrayBuffer)
    return {
      sourceStopped: Boolean(state.sources[0]?.stopped),
      firstSample: forwarded[0],
    }
  })
  expect(afterInterrupt).toEqual({ sourceStopped: true, firstSample: 1800 })

  // AI resumes again, then finishes naturally -> still gated inside 250ms tail, opens after 270ms.
  await page.evaluate(() => {
    const state = Reflect.get(window, 'audioTest')
    state.socket.event({
      type: 'audio',
      epoch: 0,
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
  expect(Number(diagBody.user_tap_interrupt_count)).toBeGreaterThanOrEqual(1)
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

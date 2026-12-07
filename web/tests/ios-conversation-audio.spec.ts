import { expect, test } from '@playwright/test'
import { mockApp } from './fixtures'
import { fakeAudioAndRelay } from './realtime-fixtures'

test('iOS WKWebView switches navigator.audioSession from ambient to play-and-record before getUserMedia and restores on end', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'userAgent', {
      value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
      configurable: true,
    })
    let sessionType = 'auto'
    const history: string[] = []
    Object.defineProperty(navigator, 'audioSession', {
      configurable: true,
      value: {
        get type() {
          return sessionType
        },
        set type(next: string) {
          sessionType = next
          history.push(next)
        },
      },
    })
    Object.assign(window, {
      __iosAudioSessionHistory: history,
      __getUserMediaSessionTypes: [] as string[],
    })
  })

  await fakeAudioAndRelay(page)

  await page.addInitScript(() => {
    const baseGetUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      configurable: true,
      value: async (constraints: MediaStreamConstraints) => {
        const currentType = (navigator as Navigator & { audioSession?: { type: string } }).audioSession?.type ?? 'missing'
        ;(window as unknown as { __getUserMediaSessionTypes: string[] }).__getUserMediaSessionTypes.push(currentType)
        if (currentType === 'ambient') {
          throw new DOMException('Invalid state: ambient audio session cannot record', 'InvalidStateError')
        }
        return baseGetUserMedia(constraints)
      },
    })
  })

  await mockApp(page)
  await page.route('**/api/v1/conversation/sessions', (route) => route.fulfill({
    json: {
      version: 1,
      session_id: 'ios-gemini-session',
      provider: 'gemini',
      balance_seconds: 900,
      session_limit_seconds: 600,
      connection: {
        type: 'gemini_relay',
        path: '/api/v1/conversation/relay',
        ticket: 'ios-ticket',
        expires_at: '2099-01-01T00:00:00Z',
      },
    },
  }))

  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/conversation')

  // Simulate user tap inside page before starting call (audio.ts switches audioSession -> 'ambient')
  await page.locator('.conversation-note').click()
  await expect.poll(() => page.evaluate(() => (navigator as Navigator & { audioSession?: { type: string } }).audioSession?.type)).toBe('ambient')

  await page.getByRole('button', { name: '开始对话' }).click()
  await expect.poll(() => page.evaluate(() => Boolean(Reflect.get(window, 'audioTest').socket))).toBe(true)
  await page.evaluate(() => Reflect.get(window, 'audioTest').socket.event({ type: 'ready' }))
  await expect(page.getByRole('status')).toHaveText('请说话')

  // Tapping mute during the call must NOT let onIOSGesture revert audioSession back to 'ambient'
  await page.getByRole('button', { name: '静音', exact: true }).click()
  expect(await page.evaluate(() => (navigator as Navigator & { audioSession?: { type: string } }).audioSession?.type)).toBe('play-and-record')
  expect(await page.evaluate(() => (window as unknown as { __getUserMediaSessionTypes: string[] }).__getUserMediaSessionTypes)).toEqual(['play-and-record'])

  // Ending the call restores ambient mode
  await page.getByRole('button', { name: '结束对话' }).click()
  await expect.poll(() => page.evaluate(() => (navigator as Navigator & { audioSession?: { type: string } }).audioSession?.type)).toBe('ambient')
})

test('iOS loudspeaker echo gate suppresses AI opening speaker bleed and restores full mic capture after AI finishes', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'userAgent', {
      value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
      configurable: true,
    })
  })

  await fakeAudioAndRelay(page)
  await mockApp(page)
  await page.route('**/api/v1/conversation/sessions', (route) => route.fulfill({
    json: {
      version: 1,
      session_id: 'ios-echo-session',
      provider: 'gemini',
      balance_seconds: 900,
      session_limit_seconds: 600,
      connection: {
        type: 'gemini_relay',
        path: '/api/v1/conversation/relay',
        ticket: 'ios-echo-ticket',
        expires_at: '2099-01-01T00:00:00Z',
      },
    },
  }))

  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/conversation')
  await page.getByRole('button', { name: '开始对话' }).click()
  await expect.poll(() => page.evaluate(() => Boolean(Reflect.get(window, 'audioTest').socket))).toBe(true)
  await page.evaluate(() => Reflect.get(window, 'audioTest').socket.event({ type: 'ready' }))
  await expect(page.getByRole('status')).toHaveText('请说话')

  // Simulate AI speaking ("Attention please..."): moderate speaker bleed (amplitude 2500 -> RMS ~0.076) must be zeroed out
  const duringAi = await page.evaluate(() => {
    const state = Reflect.get(window, 'audioTest')
    state.socket.event({ type: 'audio', epoch: 0, response_id: 'g-1', sample_rate: 24000, audio: btoa('\0'.repeat(9600)) })
    const bleed = new Int16Array(320).fill(2500)
    state.worklet.port.onmessage({ data: bleed.buffer })
    const forwarded = state.sent.at(-1) as ArrayBuffer
    const samples = Array.from(new Int16Array(forwarded))
    return { allZero: samples.every((s) => s === 0), byteLength: forwarded.byteLength }
  })
  expect(duringAi).toEqual({ allZero: true, byteLength: 640 })

  // Finish AI playback and wait past 240ms acoustic tail: quiet user reply (amplitude 1200) must pass unmodified
  await page.evaluate(() => {
    const state = Reflect.get(window, 'audioTest')
    for (const src of state.sources) src.onended?.()
  })
  await page.waitForTimeout(280)

  const afterAi = await page.evaluate(() => {
    const state = Reflect.get(window, 'audioTest')
    const quietVoice = new Int16Array(320).fill(1200)
    state.worklet.port.onmessage({ data: quietVoice.buffer })
    const forwarded = state.sent.at(-1) as ArrayBuffer
    const samples = Array.from(new Int16Array(forwarded))
    return { firstSample: samples[0], allMatch: samples.every((s) => s === 1200) }
  })
  expect(afterAi).toEqual({ firstSample: 1200, allMatch: true })
})


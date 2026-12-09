import { expect, test, type Page } from '@playwright/test'
import { choice, mockApp } from './fixtures'

function makeTestWav(): Buffer {
  const rate = 24000
  const samples = Math.round(rate * 0.2)
  const wav = Buffer.alloc(44 + samples * 2)
  wav.write('RIFF', 0)
  wav.writeUInt32LE(wav.length - 8, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(rate, 24)
  wav.writeUInt32LE(rate * 2, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(samples * 2, 40)
  for (let i = 0; i < samples; i++) {
    wav.writeInt16LE(Math.round(5000 * Math.sin((2 * Math.PI * 440 * i) / rate)), 44 + i * 2)
  }
  return wav
}

interface MockAudioOptions {
  initialState?: 'running' | 'suspended' | 'interrupted'
  rejectResumeUntilClick?: boolean
  freezeClock?: boolean
  capacitorStatusZeroAudio?: boolean
}

async function installIOSAudioHarness(page: Page, opts: MockAudioOptions = {}) {
  await page.addInitScript((cfg: MockAudioOptions) => {
    Object.defineProperty(navigator, 'userAgent', {
      configurable: true,
      get: () =>
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
    })

    const state = {
      resumeCalls: 0,
      silentTicks: 0,
      startedSounds: [] as { length: number; duration: number; gain: number }[],
      fallbackPlays: [] as string[],
      contextsCreated: 0,
      canResume: !cfg.rejectResumeUntilClick,
      nextContextIndex: 0,
    }
    Object.assign(window, { __iosAudioProbe: state })

    if (cfg.rejectResumeUntilClick) {
      document.addEventListener(
        'click',
        () => {
          state.canResume = true
        },
        { capture: true },
      )
    }

    if (cfg.capacitorStatusZeroAudio) {
      const origFetch = window.fetch.bind(window)
      window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input)
        const resp = await origFetch(input, init)
        if (url.includes('/audio/')) {
          const buf = await resp.arrayBuffer()
          return {
            ok: false,
            status: 0,
            statusText: '',
            headers: new Headers(),
            arrayBuffer: async () => buf.slice(0),
          } as unknown as Response
        }
        return resp
      }
    }

    const origPlay = HTMLMediaElement.prototype.play
    HTMLMediaElement.prototype.play = function () {
      const src = this.currentSrc || this.src
      if (src.includes('/tts?') || src.includes('/audio/')) {
        state.fallbackPlays.push(src)
        this.dispatchEvent(new Event('playing'))
        window.setTimeout(() => this.dispatchEvent(new Event('ended')), 40)
        return Promise.resolve()
      }
      return origPlay.call(this)
    }

    class MockAudioContext {
      state: string
      currentTime = 0
      sampleRate = 44100
      destination = {}
      private clockFrozen: boolean
      private listeners = new Set<() => void>()
      private tickTimer: number | null = null

      constructor() {
        const idx = state.nextContextIndex++
        state.contextsCreated += 1
        this.state = idx === 0 ? (cfg.initialState ?? 'suspended') : 'running'
        this.clockFrozen = Boolean(cfg.freezeClock && idx === 0)
        if (this.state === 'running' && !this.clockFrozen) {
          this.startClock()
        }
      }

      private startClock() {
        if (this.tickTimer !== null || this.clockFrozen) return
        this.tickTimer = window.setInterval(() => {
          if (this.state === 'running') this.currentTime += 0.02
        }, 20)
      }

      addEventListener(type: string, fn: () => void) {
        if (type === 'statechange') this.listeners.add(fn)
      }

      removeEventListener(type: string, fn: () => void) {
        if (type === 'statechange') this.listeners.delete(fn)
      }

      createGain() {
        const gainNode = {
          gain: { value: 1 },
          connect: () => gainNode,
        }
        return gainNode
      }

      createBuffer(channels: number, length: number, sampleRate: number) {
        return {
          numberOfChannels: channels,
          length,
          sampleRate,
          duration: length / sampleRate,
        }
      }

      createBufferSource() {
        let connectedGain = 1
        const node = {
          buffer: null as { length: number; duration: number } | null,
          onended: null as null | (() => void),
          connect(target: { gain?: { value: number } }) {
            if (target?.gain) connectedGain = target.gain.value
            return target
          },
          disconnect() {},
          stop() {},
          start: () => {
            const len = node.buffer?.length ?? 0
            const dur = node.buffer?.duration ?? 0.2
            if (len === 1) {
              state.silentTicks += 1
              return
            }
            state.startedSounds.push({ length: len, duration: dur, gain: connectedGain })
            if (!this.clockFrozen) {
              window.setTimeout(() => node.onended?.(), Math.max(25, Math.round(dur * 80)))
            }
          },
        }
        return node
      }

      async decodeAudioData(
        _raw: ArrayBuffer,
        okCb?: (b: AudioBuffer) => void,
      ): Promise<AudioBuffer> {
        const fake = {
          numberOfChannels: 1,
          length: 4800,
          sampleRate: 24000,
          duration: 0.2,
        } as unknown as AudioBuffer
        okCb?.(fake)
        return fake
      }

      async resume() {
        state.resumeCalls += 1
        if (!state.canResume) {
          throw new DOMException('User gesture required', 'NotAllowedError')
        }
        this.state = 'running'
        if (!this.clockFrozen) this.startClock()
        this.listeners.forEach((fn) => fn())
      }

      async close() {
        this.state = 'closed'
        if (this.tickTimer !== null) {
          window.clearInterval(this.tickTimer)
          this.tickTimer = null
        }
        this.listeners.forEach((fn) => fn())
      }
    }

    Object.defineProperty(window, 'AudioContext', {
      configurable: true,
      writable: true,
      value: MockAudioContext,
    })
  }, opts)
}

test('Capacitor iOS accepts status=0 URLResponse for /audio/*.mp3 SFX without decode error', async ({ page }) => {
  await installIOSAudioHarness(page, { initialState: 'running', capacitorStatusZeroAudio: true })
  await mockApp(page)
  const exceptionBatches: Array<{ events: Array<Record<string, unknown>> }> = []
  await page.route('**/api/v1/user-exceptions/client', async (route) => {
    exceptionBatches.push(route.request().postDataJSON())
    await route.fulfill({ status: 202, json: { accepted: 1 } })
  })

  await page.goto('/')
  await page.evaluate(async () => {
    const audio = await import('/src/lib/audio.ts')
    await audio.playSfx('correct')
    const reporter = await import('/src/lib/userExceptionReporter.ts')
    await reporter.flushUserExceptionReporter()
  })

  const probe = await page.evaluate(() => (window as unknown as { __iosAudioProbe: { startedSounds: Array<{ gain: number }> } }).__iosAudioProbe)
  expect(probe.startedSounds.length).toBe(1)
  expect(probe.startedSounds[0].gain).toBeCloseTo(0.22, 2)
  expect(exceptionBatches).toHaveLength(0)
})

test('iOS interrupted AudioContext resumes via gesture, plays TTS + SFX, and resolves playAnswerAudio promptly', async ({ page }) => {
  await installIOSAudioHarness(page, { initialState: 'interrupted' })
  await mockApp(page)
  await page.route('**/api/v1/tts?*', (route) =>
    route.fulfill({ contentType: 'audio/wav', body: makeTestWav() }),
  )
  await page.route('**/api/v1/quiz/generate', (route) =>
    route.fulfill({ json: [choice, { ...choice, question_id: 2 }] }),
  )

  await page.goto('/quiz-play?mode=theme&category=life')
  const startedAt = Date.now()
  await page.locator('.opt').first().click()
  await page.getByRole('button', { name: '确认答案', exact: true }).click()
  await expect(page.getByRole('button', { name: '下一题', exact: true })).toBeVisible()
  await expect.poll(async () => {
    const p = await page.evaluate(() => (window as unknown as { __iosAudioProbe: { startedSounds: unknown[] } }).__iosAudioProbe)
    return p.startedSounds.length
  }).toBeGreaterThanOrEqual(2)
  await page.getByRole('button', { name: '下一题', exact: true }).click()
  await expect(page.locator('.qplay-meta')).toContainText('2 / 2')
  expect(Date.now() - startedAt).toBeLessThan(3000)

  const probe = await page.evaluate(() => (window as unknown as {
    __iosAudioProbe: { resumeCalls: number; silentTicks: number; startedSounds: unknown[]; fallbackPlays: string[] }
  }).__iosAudioProbe)
  expect(probe.resumeCalls).toBeGreaterThanOrEqual(1)
  expect(probe.silentTicks).toBeGreaterThanOrEqual(1)
  expect(probe.startedSounds.length).toBeGreaterThanOrEqual(2)
  expect(probe.fallbackPlays).toHaveLength(0)
})

test('scroll touchend rejection does not disarm iOS AudioContext unlock on subsequent real tap', async ({ page }) => {
  await installIOSAudioHarness(page, { initialState: 'suspended', rejectResumeUntilClick: true })
  await mockApp(page)
  await page.route('**/api/v1/tts?*', (route) =>
    route.fulfill({ contentType: 'audio/wav', body: makeTestWav() }),
  )

  await page.goto('/')
  await page.evaluate(() => {
    document.dispatchEvent(new Event('touchend', { bubbles: true }))
  })

  await page.getByRole('button', { name: /播放.*发音/ }).first().click()
  await expect.poll(async () => {
    const probe = await page.evaluate(() => (window as unknown as { __iosAudioProbe: { startedSounds: unknown[]; resumeCalls: number } }).__iosAudioProbe)
    return { sounds: probe.startedSounds.length, resumes: probe.resumeCalls }
  }).toMatchObject({ sounds: 1 })
})

test('frozen iOS AudioContext clock is detected, recycled, and falls back to HTMLAudioElement on user tap', async ({ page }) => {
  await installIOSAudioHarness(page, { initialState: 'running', freezeClock: true })
  await mockApp(page)
  await page.route('**/api/v1/tts?*', (route) =>
    route.fulfill({ contentType: 'audio/wav', body: makeTestWav() }),
  )

  await page.goto('/')
  await page.getByRole('button', { name: /播放.*发音/ }).first().click()

  await expect.poll(async () => {
    const probe = await page.evaluate(() => (window as unknown as {
      __iosAudioProbe: { contextsCreated: number; fallbackPlays: string[] }
    }).__iosAudioProbe)
    return probe
  }, { timeout: 3000 }).toMatchObject({
    contextsCreated: 2,
    fallbackPlays: [expect.stringContaining('/tts?')],
  })
})

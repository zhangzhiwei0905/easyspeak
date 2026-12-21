import { expect, test, type Page } from '@playwright/test'
import { mockApp } from './fixtures'

function makeTestWav(): Buffer {
  const rate = 24000
  const samples = Math.round(rate * 0.12)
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

async function installNonIOSMediaSpy(page: Page) {
  await page.addInitScript(() => {
    const spy = {
      ttsPlays: [] as string[],
      sfxPlays: [] as string[],
      toasts: [] as string[],
    }
    Object.assign(window, { __mediaSpy: spy })

    const observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        for (const node of m.addedNodes) {
          if (node instanceof HTMLElement) {
            if (node.classList.contains('toast') && node.textContent) {
              spy.toasts.push(node.textContent)
            }
            node.querySelectorAll?.('.toast').forEach((el) => {
              if (el.textContent) spy.toasts.push(el.textContent)
            })
          }
        }
      }
    })
    document.addEventListener('DOMContentLoaded', () => {
      observer.observe(document.body, { childList: true, subtree: true })
    })

    const origPlay = HTMLMediaElement.prototype.play
    HTMLMediaElement.prototype.play = function () {
      const src = this.currentSrc || this.src || ''
      if (src.includes('/tts?')) {
        spy.ttsPlays.push(src)
        this.dispatchEvent(new Event('playing'))
        window.setTimeout(() => this.dispatchEvent(new Event('ended')), 25)
        return Promise.resolve()
      }
      if (src.includes('/audio/')) {
        spy.sfxPlays.push(src)
        this.dispatchEvent(new Event('playing'))
        window.setTimeout(() => this.dispatchEvent(new Event('ended')), 25)
        return Promise.resolve()
      }
      return origPlay.call(this)
    }
  })
}

async function installAndroidNativeMock(
  page: Page,
  cfg: {
    muteState: Record<string, unknown>
    playbackResult?: Record<string, unknown>
    rejectPlaybackUnimplemented?: boolean
  },
) {
  await page.addInitScript((options) => {
    const calls: Array<{ method: string; args?: unknown }> = []
    const win = window as typeof window & {
      __androidNativeCalls?: typeof calls
      androidBridge?: { postMessage: (msg: string) => void }
      Capacitor?: Record<string, unknown>
    }
    win.__androidNativeCalls = calls
    win.androidBridge = { postMessage: () => {} }
    win.Capacitor = {
      PluginHeaders: [
        {
          name: 'NativeAudio',
          methods: [
            { name: 'setAmbientSession', rtype: 'promise' },
            { name: 'setPlaybackSession', rtype: 'promise' },
            { name: 'setVoiceSession', rtype: 'promise' },
            { name: 'getAudioRoute', rtype: 'promise' },
            { name: 'getMuteState', rtype: 'promise' },
            { name: 'openNotificationSettings', rtype: 'promise' },
            { name: 'addListener', rtype: 'callback' },
          ],
        },
      ],
      nativeCallback: () => 'cb',
      nativePromise: async (pluginName: string, methodName: string, data?: unknown) => {
        if (pluginName === 'NativeAudio') {
          calls.push({ method: methodName, args: data })
          if (methodName === 'getAudioRoute') return { route: 'speaker', voiceSessionConfigCount: 0 }
          if (methodName === 'getMuteState') return options.muteState
          if (methodName === 'setPlaybackSession') {
            if (options.rejectPlaybackUnimplemented) {
              throw new Error('NativeAudio.setPlaybackSession() is not implemented on android')
            }
            return options.playbackResult ?? options.muteState
          }
          if (methodName === 'setAmbientSession') return {}
        }
        return {}
      },
    }
  }, cfg)
}

interface IOSMockOptions {
  outputVolume: number
  mediaMuted: boolean
}

async function installIOSNativeAudioMock(page: Page, opts?: IOSMockOptions) {
  await page.addInitScript((cfg: IOSMockOptions | undefined) => {
    Object.defineProperty(navigator, 'userAgent', {
      configurable: true,
      get: () =>
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
    })

    let sessionType = 'auto'
    const timeline: Array<{ event: string; value?: string }> = []
    const nativeCalls: Array<{ method: string; args?: unknown }> = []
    const toasts: string[] = []
    const state = {
      timeline,
      nativeCalls,
      toasts,
      ttsStarted: 0,
      sfxStarted: 0,
      get sessionType() {
        return sessionType
      },
    }
    Object.assign(window, { __iosChannelProbe: state })

    const observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        for (const node of m.addedNodes) {
          if (node instanceof HTMLElement) {
            if (node.classList.contains('toast') && node.textContent) {
              toasts.push(node.textContent)
            }
            node.querySelectorAll?.('.toast').forEach((el) => {
              if (el.textContent) toasts.push(el.textContent)
            })
          }
        }
      }
    })
    document.addEventListener('DOMContentLoaded', () => {
      observer.observe(document.body, { childList: true, subtree: true })
    })

    Object.defineProperty(navigator, 'audioSession', {
      configurable: true,
      value: {
        get type() {
          return sessionType
        },
        set type(next: string) {
          sessionType = next
          timeline.push({ event: 'audioSession', value: next })
        },
      },
    })

    if (cfg) {
      const win = window as typeof window & {
        webkit?: { messageHandlers?: { bridge?: Record<string, unknown> } }
        Capacitor?: Record<string, unknown>
      }
      win.webkit = { messageHandlers: { bridge: {} } }
      win.Capacitor = {
        PluginHeaders: [
          {
            name: 'NativeAudio',
            methods: [
              { name: 'setAmbientSession', rtype: 'promise' },
              { name: 'setPlaybackSession', rtype: 'promise' },
              { name: 'setVoiceSession', rtype: 'promise' },
              { name: 'getAudioRoute', rtype: 'promise' },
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
        nativePromise: async (pluginName: string, methodName: string, data?: unknown) => {
          if (pluginName === 'NativeAudio') {
            nativeCalls.push({ method: methodName, args: data })
            if (methodName === 'getAudioRoute') return { route: 'speaker', voiceSessionConfigCount: 0 }
            if (methodName === 'getMuteState') {
              return { muted: false, outputVolume: cfg.outputVolume, mediaMuted: cfg.mediaMuted }
            }
            if (methodName === 'setPlaybackSession') {
              timeline.push({ event: 'native:setPlaybackSession' })
              return {
                configured: true,
                outputVolume: cfg.outputVolume,
                mediaMuted: cfg.mediaMuted,
                route: 'speaker',
              }
            }
            if (methodName === 'setAmbientSession') {
              timeline.push({
                event: 'native:setAmbientSession',
                value: JSON.stringify(data ?? {}),
              })
              return { outputVolume: cfg.outputVolume, mediaMuted: cfg.mediaMuted }
            }
          }
          return {}
        },
      }
    }

    let nextBufferTag = 'tts'
    const origFetch = window.fetch.bind(window)
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input)
      if (url.includes('/audio/')) {
        nextBufferTag = 'sfx'
        return new Response(new ArrayBuffer(128), { status: 200 })
      }
      if (url.includes('/tts?')) {
        nextBufferTag = 'tts'
        return new Response(new ArrayBuffer(256), { status: 200 })
      }
      return origFetch(input, init)
    }

    class MockAudioContext {
      state = 'running'
      currentTime = 0
      sampleRate = 44100
      destination = {}
      private listeners = new Set<() => void>()

      constructor() {
        window.setInterval(() => {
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
          __kind: 'silent',
        }
      }

      createBufferSource() {
        const node = {
          buffer: null as { length: number; duration: number; __kind?: string } | null,
          playbackRate: { value: 1 },
          onended: null as null | (() => void),
          connect: (target: unknown) => target,
          disconnect() {},
          stop() {},
          start: () => {
            const len = node.buffer?.length ?? 0
            if (len === 1) return
            const kind = node.buffer?.__kind ?? 'tts'
            if (kind === 'sfx') {
              state.sfxStarted += 1
              timeline.push({ event: 'sfx:start', value: sessionType })
              window.setTimeout(() => {
                timeline.push({ event: 'sfx:end', value: sessionType })
                node.onended?.()
              }, 45)
            } else {
              state.ttsStarted += 1
              timeline.push({ event: 'tts:start', value: sessionType })
              window.setTimeout(() => {
                timeline.push({ event: 'tts:end', value: sessionType })
                node.onended?.()
              }, 45)
            }
          },
        }
        return node
      }

      async decodeAudioData(
        raw: ArrayBuffer,
        okCb?: (b: AudioBuffer) => void,
      ): Promise<AudioBuffer> {
        const kind = raw.byteLength === 128 ? 'sfx' : raw.byteLength === 256 ? 'tts' : nextBufferTag
        const fake = {
          numberOfChannels: 1,
          length: 4800,
          sampleRate: 24000,
          duration: 0.2,
          __kind: kind,
        } as unknown as AudioBuffer
        okCb?.(fake)
        return fake
      }

      async resume() {
        this.state = 'running'
        this.listeners.forEach((fn) => fn())
      }

      async close() {
        this.state = 'closed'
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

test('Android vibrate mode plays TTS on media channel while keeping SFX muted', async ({ page }) => {
  await installNonIOSMediaSpy(page)
  await installAndroidNativeMock(page, {
    muteState: {
      muted: true,
      ringerMode: 1,
      mediaVolume: 8,
      mediaMaxVolume: 15,
      outputVolume: 0.533,
      mediaMuted: false,
    },
  })
  await mockApp(page)
  await page.route('**/api/v1/tts?*', (route) =>
    route.fulfill({ contentType: 'audio/wav', body: makeTestWav() }),
  )

  await page.goto('/')
  await expect.poll(async () => page.evaluate(async () => {
    const audio = await import('/src/lib/audio.ts')
    return {
      tts: audio.effectiveTtsVolume(),
      correct: audio.effectiveSfxVolume('correct'),
      wrong: audio.effectiveSfxVolume('wrong'),
      completion: audio.effectiveSfxVolume('completion'),
    }
  })).toEqual({ tts: 1, correct: 0, wrong: 0, completion: 0 })

  await page.getByRole('button', { name: /播放.*发音/ }).first().click()
  await expect.poll(async () => page.evaluate(() =>
    (window as unknown as { __mediaSpy: { ttsPlays: string[] } }).__mediaSpy.ttsPlays.length,
  )).toBe(1)

  const nativeCalls = await page.evaluate(() =>
    (window as unknown as { __androidNativeCalls: Array<{ method: string }> }).__androidNativeCalls,
  )
  expect(nativeCalls.some((c) => c.method === 'setPlaybackSession')).toBe(true)

  await page.evaluate(async () => {
    const audio = await import('/src/lib/audio.ts')
    audio.sfxCorrect()
    audio.sfxWrong()
    await audio.playSfx('correct')
  })
  const spy = await page.evaluate(() =>
    (window as unknown as { __mediaSpy: { sfxPlays: string[]; toasts: string[] } }).__mediaSpy,
  )
  expect(spy.sfxPlays).toHaveLength(0)
  expect(spy.toasts).toHaveLength(0)
})

test('Android zero media volume plays TTS and shows zero-volume toast', async ({ page }) => {
  await installNonIOSMediaSpy(page)
  await installAndroidNativeMock(page, {
    muteState: {
      muted: false,
      ringerMode: 2,
      mediaVolume: 0,
      mediaMaxVolume: 15,
      outputVolume: 0,
      mediaMuted: true,
    },
  })
  await mockApp(page)
  await page.route('**/api/v1/tts?*', (route) =>
    route.fulfill({ contentType: 'audio/wav', body: makeTestWav() }),
  )

  await page.goto('/')
  await page.getByRole('button', { name: /播放.*发音/ }).first().click()
  await expect.poll(async () => page.evaluate(() =>
    (window as unknown as { __mediaSpy: { ttsPlays: string[]; toasts: string[] } }).__mediaSpy,
  )).toMatchObject({
    ttsPlays: [expect.stringContaining('/tts?')],
    toasts: ['当前媒体音量为 0，请按音量+键调大声音'],
  })
})

test('iOS native keeps SFX on ambient, switches TTS to playback, finishes SFX before playback, and restores ambient', async ({ page }) => {
  await installIOSNativeAudioMock(page, { outputVolume: 0.6, mediaMuted: false })
  await mockApp(page)

  await page.goto('/')
  await page.evaluate(async () => {
    const audio = await import('/src/lib/audio.ts')
    await audio.playSfx('correct')
  })
  const afterSfx = await page.evaluate(() =>
    (window as unknown as { __iosChannelProbe: { sessionType: string; nativeCalls: Array<{ method: string }>; sfxStarted: number } }).__iosChannelProbe,
  )
  expect(afterSfx.sfxStarted).toBe(1)
  expect(afterSfx.sessionType).toBe('ambient')
  expect(afterSfx.nativeCalls.filter((c) => c.method === 'setPlaybackSession')).toHaveLength(0)

  // SpeakButton playback transitions ambient -> playback -> ambient (notifyOthers: false)
  await page.getByRole('button', { name: /播放.*发音/ }).first().click()
  await expect.poll(async () => page.evaluate(() => {
    const p = (window as unknown as { __iosChannelProbe: { ttsStarted: number; sessionType: string; timeline: Array<{ event: string; value?: string }> } }).__iosChannelProbe
    return {
      ttsStarted: p.ttsStarted,
      sessionType: p.sessionType,
      ambientRestores: p.timeline.filter((e) => e.event === 'native:setAmbientSession').length,
    }
  })).toEqual({ ttsStarted: 1, sessionType: 'ambient', ambientRestores: 1 })

  const speakTimeline = await page.evaluate(() =>
    (window as unknown as { __iosChannelProbe: { timeline: Array<{ event: string; value?: string }> } }).__iosChannelProbe.timeline,
  )
  expect(speakTimeline.some((e) => e.event === 'native:setPlaybackSession')).toBe(true)
  expect(speakTimeline.some((e) => e.event === 'tts:start' && e.value === 'playback')).toBe(true)
  expect(speakTimeline.some((e) => e.event === 'native:setAmbientSession' && e.value === '{"notifyOthers":false}')).toBe(true)

  // Stopping TTS mid-flight restores ambient immediately
  await page.evaluate(async () => {
    const p = (window as unknown as { __iosChannelProbe: { timeline: Array<{ event: string; value?: string }> } }).__iosChannelProbe
    p.timeline.length = 0
    const audio = await import('/src/lib/audio.ts')
    audio.speak('coffee please', 2)
    audio.stopAudio()
  })
  await expect.poll(async () => page.evaluate(() => {
    const p = (window as unknown as { __iosChannelProbe: { sessionType: string; timeline: Array<{ event: string; value?: string }> } }).__iosChannelProbe
    return {
      sessionType: p.sessionType,
      hasAmbientRestore: p.timeline.some((e) => e.event === 'native:setAmbientSession' && e.value === '{"notifyOthers":false}'),
    }
  })).toEqual({ sessionType: 'ambient', hasAmbientRestore: true })

  // playAnswerAudio must finish ambient SFX before entering playback for TTS, then restore ambient
  await page.evaluate(async () => {
    const p = (window as unknown as { __iosChannelProbe: { timeline: Array<{ event: string; value?: string }> } }).__iosChannelProbe
    p.timeline.length = 0
    const audio = await import('/src/lib/audio.ts')
    const controller = new AbortController()
    await audio.playAnswerAudio(true, 'barista', controller.signal)
  })
  const answerTimeline = await page.evaluate(() =>
    (window as unknown as { __iosChannelProbe: { sessionType: string; timeline: Array<{ event: string; value?: string }> } }).__iosChannelProbe,
  )
  const sfxEndIdx = answerTimeline.timeline.findIndex((e) => e.event === 'sfx:end')
  const playbackIdx = answerTimeline.timeline.findIndex((e) => e.event === 'audioSession' && e.value === 'playback')
  const ttsStartIdx = answerTimeline.timeline.findIndex((e) => e.event === 'tts:start')
  expect(sfxEndIdx).toBeGreaterThanOrEqual(0)
  expect(playbackIdx).toBeGreaterThan(sfxEndIdx)
  expect(ttsStartIdx).toBeGreaterThan(playbackIdx)
  expect(answerTimeline.timeline[sfxEndIdx].value).toBe('ambient')
  expect(answerTimeline.timeline[ttsStartIdx].value).toBe('playback')
  expect(answerTimeline.sessionType).toBe('ambient')
})

test('iOS native zero outputVolume shows zero-volume toast', async ({ page }) => {
  await installIOSNativeAudioMock(page, { outputVolume: 0, mediaMuted: true })
  await mockApp(page)

  await page.goto('/')
  await page.getByRole('button', { name: /播放.*发音/ }).first().click()
  await expect.poll(async () => page.evaluate(() =>
    (window as unknown as { __iosChannelProbe: { ttsStarted: number; toasts: string[] } }).__iosChannelProbe,
  )).toMatchObject({
    ttsStarted: 1,
    toasts: ['当前媒体音量为 0，请按音量+键调大声音'],
  })
})

test('iOS Safari without native volume sensor shows mute hint once on 3rd repeat tap', async ({ page }) => {
  await installIOSNativeAudioMock(page)
  await mockApp(page)

  await page.goto('/')
  const btn = page.locator('.speak-btn').first()
  for (let i = 1; i <= 5; i++) {
    await btn.click()
    await expect.poll(async () => page.evaluate(() =>
      (window as unknown as { __iosChannelProbe: { ttsStarted: number } }).__iosChannelProbe.ttsStarted,
    )).toBe(i)
    await expect(btn).toHaveAttribute('aria-pressed', 'false')
    if (i < 3) {
      const toasts = await page.evaluate(() =>
        (window as unknown as { __iosChannelProbe: { toasts: string[] } }).__iosChannelProbe.toasts,
      )
      expect(toasts).toHaveLength(0)
    }
  }

  await expect.poll(async () => page.evaluate(() =>
    (window as unknown as { __iosChannelProbe: { toasts: string[] } }).__iosChannelProbe.toasts,
  )).toEqual(['没听到声音？请检查手机侧边静音开关或按音量+键调大媒体音量'])
})

test('Desktop Web shows fallback mute hint once on 3rd repeat tap', async ({ page }) => {
  await installNonIOSMediaSpy(page)
  await mockApp(page)
  await page.route('**/api/v1/tts?*', (route) =>
    route.fulfill({ contentType: 'audio/wav', body: makeTestWav() }),
  )

  await page.goto('/')
  const btn = page.locator('.speak-btn').first()
  for (let i = 1; i <= 4; i++) {
    await btn.click()
    await expect.poll(async () => page.evaluate(() =>
      (window as unknown as { __mediaSpy: { ttsPlays: string[] } }).__mediaSpy.ttsPlays.length,
    )).toBe(i)
    await expect(btn).toHaveAttribute('aria-pressed', 'false')
    if (i < 3) {
      const toasts = await page.evaluate(() =>
        (window as unknown as { __mediaSpy: { toasts: string[] } }).__mediaSpy.toasts,
      )
      expect(toasts).toHaveLength(0)
    }
  }

  await expect.poll(async () => page.evaluate(() =>
    (window as unknown as { __mediaSpy: { toasts: string[] } }).__mediaSpy.toasts,
  )).toEqual(['没听到声音？请检查设备静音设置或调大媒体音量'])
})

test('Legacy Android native shell without setPlaybackSession still plays TTS and triggers repeat-tap hint', async ({ page }) => {
  await installNonIOSMediaSpy(page)
  await installAndroidNativeMock(page, {
    muteState: { muted: true, ringerMode: 1 },
    rejectPlaybackUnimplemented: true,
  })
  await mockApp(page)
  await page.route('**/api/v1/tts?*', (route) =>
    route.fulfill({ contentType: 'audio/wav', body: makeTestWav() }),
  )

  await page.goto('/')
  const btn = page.locator('.speak-btn').first()
  for (let i = 1; i <= 3; i++) {
    await btn.click()
    await expect.poll(async () => page.evaluate(() =>
      (window as unknown as { __mediaSpy: { ttsPlays: string[] } }).__mediaSpy.ttsPlays.length,
    )).toBe(i)
    await expect(btn).toHaveAttribute('aria-pressed', 'false')
  }

  const ttsPlays = await page.evaluate(() =>
    (window as unknown as { __mediaSpy: { ttsPlays: string[] } }).__mediaSpy.ttsPlays,
  )
  expect(ttsPlays).toHaveLength(3)
  await expect.poll(async () => page.evaluate(() =>
    (window as unknown as { __mediaSpy: { toasts: string[] } }).__mediaSpy.toasts,
  )).toEqual(['没听到声音？请检查设备静音设置或调大媒体音量'])
})

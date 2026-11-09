import { test, expect, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { mockApp } from './fixtures'

async function fakeAudioAndRelay(page: Page) {
  await page.addInitScript(() => {
    const state = { sent: [] as unknown[], sources: [] as { stopped: boolean }[], stopped: 0, captureDisconnected: 0,
      trace: [] as { at: number; event: unknown }[], closed: 0, denied: false, deferred: false, resolveMedia: null as null | (() => void), ports: [] as unknown[], socket: null as unknown, context: null as unknown, worklet: null as unknown }
    class AudioContextMock {
      currentTime = 0
      destination = {}
      sampleRate = 48000
      audioWorklet = { addModule: async () => {} }
      constructor() { state.context = this }
      async resume() {}
      async close() { state.closed++ }
      createMediaStreamSource() { return { connect() {}, disconnect() {} } }
      createBuffer(_channels: number, samples: number, rate: number) {
        return { duration: samples / rate, getChannelData: () => new Float32Array(samples) }
      }
      createBufferSource() {
        const source = { stopped: false, buffer: null, onended: null, connect() {}, disconnect() {},
          start() {}, stop() { source.stopped = true } }
        state.sources.push(source)
        return source
      }
    }
    class WorkletMock {
      port = { onmessage: null as unknown, postMessage: (data: unknown) => state.ports.push(data) }
      constructor() { state.worklet = this }
      connect() {}
      disconnect() { state.captureDisconnected++ }
    }
    class SocketMock {
      static OPEN = 1
      readyState = 1
      bufferedAmount = 0
      onopen: (() => void) | null = null
      onmessage: ((event: { data: string }) => void) | null = null
      onclose: (() => void) | null = null
      onerror: (() => void) | null = null
      constructor(public url: string) {
        if (String(url).includes('/api/v1/conversation/relay')) state.socket = this
        setTimeout(() => this.onopen?.(), 0)
      }
      send(data: unknown) {
        if (!String(this.url).includes('/api/v1/conversation/relay')) return
        state.sent.push(data)
        if (typeof data === 'string') {
          const event = JSON.parse(data)
          if (event.type !== 'authenticate') state.trace.push({ at: performance.now(), event })
        }
      }
      close() { this.readyState = 3 }
      event(event: unknown) { this.onmessage?.({ data: JSON.stringify(event) }) }
    }
    Object.assign(window, { audioTest: state, AudioContext: AudioContextMock, AudioWorkletNode: WorkletMock, WebSocket: SocketMock })
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async () => {
      if (state.denied) throw new DOMException('Permission denied', 'NotAllowedError')
      if (state.deferred) await new Promise<void>((resolve) => { state.resolveMedia = resolve })
      return { getTracks: () => [{ stop: () => state.stopped++ }] }
    } })
  })
}

const bootstrap = { version: 1, session_id: 'qwen-app-id', provider: 'qwen', balance_seconds: 900, session_limit_seconds: 600,
  connection: { type: 'qwen_relay', path: '/api/v1/conversation/relay', ticket: 'one-time-ticket', expires_at: '2099-01-01T00:00:00Z' } }

test('Qwen page waits for readiness, keeps capture during barge-in, discards stale audio and cleans up', async ({ page }) => {
  const calls = await mockApp(page)
  await fakeAudioAndRelay(page)
  await page.route('**/api/v1/conversation/sessions', (route) => route.fulfill({ json: bootstrap }))
  await page.goto('/conversation')
  await page.getByRole('button', { name: '开始对话' }).click()
  await expect.poll(() => page.evaluate(() => Reflect.get(window, 'audioTest').sent.length)).toBe(1)
  const initial = await page.evaluate(() => {
    const state = Reflect.get(window, 'audioTest')
    state.worklet.port.onmessage({ data: new ArrayBuffer(640) })
    return { sent: state.sent, url: String(state.socket.url) }
  })
  expect(initial.sent).toEqual([JSON.stringify({ type: 'authenticate', ticket: 'one-time-ticket' })])
  expect(initial.url).not.toContain('ticket')
  await page.evaluate(() => Reflect.get(window, 'audioTest').socket.event({ type: 'ready' }))
  await expect(page.getByRole('status')).toHaveText('请说话')
  await expect(page.locator('.conversation-note')).toHaveText('对话由 Qwen 提供，请勿分享敏感信息。')
  await expect(page.locator('.conversation-note')).not.toContainText('ElevenLabs')
  await page.evaluate(() => {
    const state = Reflect.get(window, 'audioTest')
    state.socket.event({ type: 'transcript', role: 'user', item_id: 'u1', text: 'Hi' })
    state.socket.event({ type: 'transcript', role: 'user', item_id: 'u1', text: 'Hi there', final: true })
    state.socket.event({ type: 'transcript', role: 'agent', item_id: 'a1', text: 'Hello there' })
    state.socket.event({ type: 'audio', epoch: 0, response_id: 'r1', sample_rate: 24000, audio: btoa('\0'.repeat(4800)) })
    state.context.currentTime = 0.025
    state.worklet.port.onmessage({ data: new ArrayBuffer(640) })
    state.socket.event({ type: 'interrupted', epoch: 1 })
    state.socket.event({ type: 'audio', epoch: 0, response_id: 'r1', sample_rate: 24000, audio: btoa('\0'.repeat(4800)) })
  })
  await expect(page.getByText('Hi there', { exact: true })).toHaveCount(1)
  await expect(page.getByText('Hello there', { exact: false })).toBeVisible()
  await expect(page.getByText('已打断')).toBeVisible()
  const interrupted = await page.evaluate(() => {
    const state = Reflect.get(window, 'audioTest')
    return { stopped: state.stopped, disconnected: state.captureDisconnected, sources: state.sources, sent: state.sent.filter((x: unknown) => typeof x === 'string').map(JSON.parse) }
  })
  expect(interrupted.stopped).toBe(0)
  expect(interrupted.disconnected).toBe(0)
  expect(interrupted.sources).toHaveLength(1)
  expect(interrupted.sources[0].stopped).toBe(true)
  await expect.poll(() => page.evaluate(() => Reflect.get(window, 'audioTest').sent.map((x: unknown) =>
    typeof x === 'string' ? JSON.parse(x) : null).find((event: { type: string } | null) => event?.type === 'playback')))
    .toEqual({ type: 'playback', response_id: 'r1', played_samples: 600 })
  await page.getByRole('button', { name: '静音', exact: true }).click()
  expect(await page.evaluate(() => Reflect.get(window, 'audioTest').ports.at(-1))).toEqual({ muted: true })
  await page.getByRole('button', { name: '结束对话' }).click()
  await expect.poll(() => calls.some(({ path }) => path === '/conversation/sessions/qwen-app-id/end')).toBe(true)
  expect(await page.evaluate(() => {
    const state = Reflect.get(window, 'audioTest')
    return { stopped: state.stopped, closed: state.closed, disconnected: state.captureDisconnected }
  })).toEqual({ stopped: 1, closed: 1, disconnected: 1 })
})

test('exported Qwen transport fails closed on output backlog', async ({ page }) => {
  await mockApp(page)
  await fakeAudioAndRelay(page)
  await page.goto('/conversation')
  const result = await page.evaluate(async (bootstrap) => {
    const path = '/src/lib/qwenConversation.ts'
    const { QwenConversation } = await import(/* @vite-ignore */ path)
    const events: unknown[] = []
    const transport = new QwenConversation(() => ({ onState: (value: unknown) => events.push(value), onConnect() {}, onDisconnect() {},
      onMessage() {}, onError: (value: unknown) => events.push(value) }))
    await transport.start(bootstrap)
    await new Promise((resolve) => setTimeout(resolve, 10))
    const state = Reflect.get(window, 'audioTest')
    state.socket.event({ type: 'ready' })
    for (let i = 0; i < 3; i++) state.socket.event({ type: 'audio', epoch: 0, response_id: 'r1', sample_rate: 24000, audio: btoa('\0'.repeat(48000)) })
    return { events, stopped: state.stopped, closed: state.closed }
  }, bootstrap)
  expect(result.events).toContain('Audio output overload')
  expect(result.stopped).toBe(1)
  expect(result.closed).toBe(1)
})

test('Qwen permission failure closes context, releases app session and retries without reload', async ({ page }) => {
  const calls = await mockApp(page)
  await fakeAudioAndRelay(page)
  await page.route('**/api/v1/conversation/sessions', (route) => route.fulfill({ json: bootstrap }))
  await page.goto('/conversation')
  await page.evaluate(() => { Reflect.get(window, 'audioTest').denied = true })
  await page.getByRole('button', { name: '开始对话' }).click()
  await expect(page.getByText('麦克风权限未开启，请在系统设置中允许麦克风权限后重试')).toBeVisible()
  await expect.poll(() => calls.filter((call) => call.path.endsWith('/qwen-app-id/end')).length).toBe(1)
  expect(await page.evaluate(() => Reflect.get(window, 'audioTest').closed)).toBe(1)
  await page.evaluate(() => { Reflect.get(window, 'audioTest').denied = false })
  await page.getByRole('button', { name: '开始对话' }).click()
  await expect.poll(() => page.evaluate(() => Boolean(Reflect.get(window, 'audioTest').socket))).toBe(true)
  await page.evaluate(() => Reflect.get(window, 'audioTest').socket.event({ type: 'ready' }))
  await page.getByRole('button', { name: '结束对话', exact: true }).click()
  await expect.poll(() => calls.filter((call) => call.path.endsWith('/qwen-app-id/end')).length).toBe(2)
  await page.goto('about:blank')
})

test('Qwen cancelled pending microphone grant stops late tracks without opening a socket', async ({ page }) => {
  await mockApp(page)
  await fakeAudioAndRelay(page)
  await page.goto('/conversation')
  const result = await page.evaluate(async (bootstrap) => {
    const path = '/src/lib/qwenConversation.ts'
    const { QwenConversation } = await import(/* @vite-ignore */ path)
    const state = Reflect.get(window, 'audioTest')
    state.deferred = true
    const events: unknown[] = []
    const transport = new QwenConversation(() => ({ onState() {}, onConnect: () => events.push('connected'),
      onDisconnect() {}, onMessage() {}, onError: (value: unknown) => events.push(value) }))
    const pending = transport.start(bootstrap)
    while (!state.resolveMedia) await new Promise((resolve) => setTimeout(resolve, 0))
    transport.end()
    state.resolveMedia()
    await pending
    return { events, stopped: state.stopped, closed: state.closed, socket: state.socket }
  }, bootstrap)
  expect(result).toEqual({ events: [], stopped: 1, closed: 1, socket: null })
})

for (const rate of [44100, 48000]) {
  test(`AudioWorklet resamples ${rate}Hz stereo to exact mono PCM16LE16k frames and mutes without stopping`, async ({ page }) => {
    await mockApp(page)
    await page.goto('/')
    const result = await page.evaluate(async (rate) => {
      const source = await (await fetch('/conversation-pcm.js')).text()
      const messages: ArrayBuffer[] = []
      let Processor: new () => { process: (input: Float32Array[][], output: Float32Array[][]) => void; port: { onmessage: (event: { data: unknown }) => void } }
      class Base { port = { postMessage: (data: ArrayBuffer) => messages.push(data), onmessage: null } }
      new Function('AudioWorkletProcessor', 'sampleRate', 'registerProcessor', source)(Base, rate, (_name: string, value: typeof Processor) => { Processor = value })
      const processor = new Processor!()
      const run = () => {
        let remaining = rate
        while (remaining) {
          const length = Math.min(128, remaining)
          processor.process([[new Float32Array(length).fill(1), new Float32Array(length).fill(0)]], [[new Float32Array(length)]])
          remaining -= length
        }
      }
      run()
      const firstCount = messages.length
      const first = new DataView(messages[0])
      processor.port.onmessage({ data: { muted: true } })
      run()
      return { firstCount, total: messages.length, lengths: [...new Set(messages.map((m) => m.byteLength))],
        sample: first.getInt16(0, true), muted: Array.from(new Int16Array(messages.at(-1)!)).every((value) => value === 0) }
    }, rate)
    expect(result.firstCount).toBe(50)
    expect(result.total).toBe(100)
    expect(result.lengths).toEqual([640])
    expect(result.sample).toBe(16384)
    expect(result.muted).toBe(true)
  })
}

test('admin independent voice selector shows readiness, authenticates save and preserves text settings', async ({ page }) => {
  await mockApp(page)
  await page.addInitScript(() => localStorage.setItem('easyspeak_admin_key', 'test-key'))
  let provider = 'elevenlabs'
  const saves: unknown[] = []
  await page.route('**/api/v1/admin/conversation/config', (route) => {
    expect(route.request().headers()['x-api-key']).toBe('test-key')
    if (route.request().method() === 'PUT') { const body = route.request().postDataJSON(); saves.push(body); provider = body.provider }
    return route.fulfill({ json: { provider, source: 'database', providers: {
      elevenlabs: { ready: true }, qwen: { ready: true, model: 'qwen3.8-omni-flash-realtime', region: 'cn-beijing' },
    } } })
  })
  await page.goto('/admin')
  await page.getByRole('tab', { name: 'AI 设置' }).click()
  await expect(page.getByRole('region', { name: '语音对话供应商' })).toBeVisible()
  await page.getByLabel('语音供应商', { exact: true }).selectOption('qwen')
  await page.getByRole('button', { name: '保存语音供应商' }).click()
  await expect(page.getByRole('status')).toContainText('仅影响新对话')
  expect(saves).toEqual([{ provider: 'qwen' }])
})

for (const mode of ['interrupted', 'completed', 'ended', 'failure'] as const) {
  test(`Qwen ${mode} coalesces actual chunk acknowledgments inside the real relay control envelope`, async ({ page }) => {
    await mockApp(page)
    await fakeAudioAndRelay(page)
    await page.goto('/conversation')
    const result = await page.evaluate(async ({ bootstrap, mode }) => {
      const path = '/src/lib/qwenConversation.ts'
      const { QwenConversation } = await import(/* @vite-ignore */ path)
      const transport = new QwenConversation(() => ({ onState() {}, onConnect() {}, onDisconnect() {}, onMessage() {}, onError() {} }))
      await transport.start(bootstrap)
      await new Promise((resolve) => setTimeout(resolve, 10))
      const state = Reflect.get(window, 'audioTest')
      state.socket.event({ type: 'ready' })
      const started = performance.now()
      for (let i = 0; i < 42; i++) state.socket.event({ type: 'audio', epoch: 0,
        response_id: i < 21 ? 'r1' : 'r2', sample_rate: 24000, audio: btoa('\0'.repeat(960)) })
      if (mode === 'completed') {
        state.context.currentTime = 0.84
        for (const source of state.sources) { const ended = source.onended; ended?.(); ended?.() }
      } else {
        state.context.currentTime = 0.025
        state.socket.event({ type: mode === 'failure' ? 'error' : mode, epoch: 1 })
      }
      await new Promise((resolve) => setTimeout(resolve, 350))
      if (mode === 'completed' || mode === 'interrupted') transport.end()
      const trace = state.trace.map((frame: { at: number; event: unknown }) => ({ ...frame, at: frame.at - started }))
      const sentAtEnd = state.sent.length
      await new Promise((resolve) => setTimeout(resolve, 250))
      const noLateControls = sentAtEnd === state.sent.length
      // Starting another session must not inherit pending response positions.
      await transport.start(bootstrap)
      await new Promise((resolve) => setTimeout(resolve, 150))
      const noStalePlayback = !state.sent.slice(sentAtEnd).some((raw: string) => JSON.parse(raw).type === 'playback')
      transport.end()
      return { trace, noLateControls, noStalePlayback }
    }, { bootstrap, mode })
    expect(result.noLateControls).toBe(true)
    expect(result.noStalePlayback).toBe(true)
    const playback = result.trace.filter(({ event }: { event: { type: string } }) => event.type === 'playback')
    if (mode === 'completed') expect(playback.map(({ event }: { event: unknown }) => event)).toEqual([
      { type: 'playback', response_id: 'r1', played_samples: 10080 },
      { type: 'playback', response_id: 'r2', played_samples: 10080 },
    ])
    if (mode === 'interrupted') expect(playback.map(({ event }: { event: unknown }) => event)).toEqual([
      { type: 'playback', response_id: 'r1', played_samples: 600 },
      { type: 'playback', response_id: 'r2', played_samples: 0 },
    ])
    expect(result.trace.at(-1)?.event).toEqual({ type: 'stop' })
    // This is not a duplicated JS limit: the actual backend relay receives the
    // adapter's controls with their captured spacing and must end without error.
    const backend = fileURLToPath(new URL('../../backend/', import.meta.url))
    const output = execFileSync(`${backend}.venv/bin/python`, ['-m', 'tests.replay_qwen_controls'], {
      cwd: backend, input: JSON.stringify(result.trace), encoding: 'utf8', timeout: 15000,
    })
    expect(output).toContain('Actual relay accepted')
  })
}

const finalSettlement = { session_id: 'qwen-app-id', provider: 'qwen', duration_source: 'relay_clock', status: 'settled',
  consumed_seconds: 7, verified: true, balance_seconds: 743 }

async function startQwenPage(page: Page) {
  await fakeAudioAndRelay(page)
  await page.route('**/api/v1/conversation/sessions', (route) => route.fulfill({ json: bootstrap }))
  await page.goto('/conversation')
  await page.getByRole('button', { name: '开始对话' }).click()
  await expect.poll(() => page.evaluate(() => Boolean(Reflect.get(window, 'audioTest').socket?.onmessage))).toBe(true)
  await page.evaluate(() => Reflect.get(window, 'audioTest').socket.event({ type: 'ready' }))
  await expect(page.getByRole('status')).toHaveText('请说话')
}

test('Qwen pending stop is not final: poll once settled and refetch authoritative quota exactly once', async ({ page }) => {
  await mockApp(page)
  let reports = 0
  let settled = false
  let quotaReads = 0
  await page.route('**/api/v1/quota/me', (route) => {
    quotaReads++
    return route.fulfill({ json: { balance_seconds: settled ? 743 : 750, consumed_seconds: settled ? 157 : 150,
      gifted_seconds: 900, gift_minutes: 15, transactions: [] } })
  })
  await page.route('**/api/v1/conversation/sessions/*/end', (route) => {
    reports++
    if (reports > 1) settled = true
    return route.fulfill({ json: settled ? finalSettlement : { ...finalSettlement, status: 'pending', consumed_seconds: 0, balance_seconds: 750 } })
  })
  await startQwenPage(page)
  const initialQuotaReads = quotaReads
  await page.clock.install()
  await page.getByRole('button', { name: '结束对话' }).click()
  await expect(page.getByText('正在结算本次对话…')).toBeVisible()
  await expect(page.locator('.conversation-summary')).toHaveCount(0)
  await expect(page.getByTestId('quota-balance')).toHaveText('12:30')
  await page.clock.runFor(1100)
  await expect(page.locator('.conversation-summary')).toHaveText('本次消耗 0:07，剩余额度 12:23')
  await expect(page.getByTestId('quota-balance')).toHaveText('12:23')
  await expect(page.locator('.conversation-quota__sub')).toContainText('已用 2:37')
  await page.clock.runFor(20000)
  expect(reports).toBe(2)
  expect(quotaReads).toBe(initialQuotaReads + 1)
})

for (const response of ['pending', 'error'] as const) {
  test(`Qwen ${response} settlement retries are bounded and never show a pending zero summary`, async ({ page }) => {
    await mockApp(page)
    let reports = 0
    await page.route('**/api/v1/conversation/sessions/*/end', (route) => {
      reports++
      return route.fulfill(response === 'error' ? { status: 503, json: { detail: 'retry later' } }
        : { json: { ...finalSettlement, status: 'pending', consumed_seconds: 0 } })
    })
    await startQwenPage(page)
    await page.clock.install()
    await page.getByRole('button', { name: '结束对话' }).click()
    for (let i = 1; i <= 10; i++) {
      await expect.poll(() => reports).toBe(i)
      // Allow the response continuation to install its next timer.
      await page.waitForTimeout(25)
      await page.clock.runFor(1000)
    }
    await expect(page.getByText('结算暂未完成，请稍后查看额度')).toBeVisible()
    await page.clock.runFor(30000)
    expect(reports).toBe(10)
    await expect(page.locator('.conversation-summary')).toHaveCount(0)
  })
}

test('Qwen hanging settlement has a session deadline and late final results cannot overwrite a new call', async ({ page }) => {
  await mockApp(page)
  let release: (() => void) | undefined
  let reports = 0
  await page.route('**/api/v1/conversation/sessions/*/end', async (route) => {
    reports++
    await new Promise<void>((resolve) => { release = resolve })
    await route.fulfill({ json: finalSettlement })
  })
  await startQwenPage(page)
  await page.clock.install()
  await page.getByRole('button', { name: '结束对话' }).click()
  await expect.poll(() => reports).toBe(1)
  await page.clock.runFor(15100)
  await expect(page.getByText('结算暂未完成，请稍后查看额度')).toBeVisible()
  // Give B a genuinely different app identity; A's final response arrives after B starts.
  await page.route('**/api/v1/conversation/sessions', (route) => route.fulfill({ json: { ...bootstrap, session_id: 'session-B' } }))
  await page.getByRole('button', { name: '开始对话' }).click()
  await expect(page.getByRole('status')).toHaveText('正在连接')
  release!()
  await page.waitForTimeout(30)
  await expect(page.locator('.conversation-summary')).toHaveCount(0)
  await expect(page.getByTestId('quota-balance')).toHaveText('12:30')
  expect(reports).toBe(1)
})

for (const leave of ['pagehide', 'unmount', 'new-session'] as const) {
  test(`Qwen ${leave} cancels pending settlement timers and ignores stale callbacks`, async ({ page }) => {
    await mockApp(page)
    let reports = 0
    await page.route('**/api/v1/conversation/sessions/*/end', (route) => {
      reports++
      return route.fulfill({ json: { ...finalSettlement, status: 'pending', consumed_seconds: 0 } })
    })
    await startQwenPage(page)
    await page.clock.install()
    await page.getByRole('button', { name: '结束对话' }).click()
    await expect(page.getByText('正在结算本次对话…')).toBeVisible()
    if (leave === 'pagehide') await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
    if (leave === 'unmount') await page.getByRole('button', { name: '返回', exact: true }).click()
    if (leave === 'new-session') {
      await page.route('**/api/v1/conversation/sessions', (route) => route.fulfill({ json: { ...bootstrap, session_id: 'session-B' } }))
      await page.getByRole('button', { name: '开始对话' }).click()
    }
    await page.waitForTimeout(50)
    const afterLeaving = reports
    await page.clock.runFor(20000)
    expect(reports).toBe(afterLeaving)
    await expect(page.locator('.conversation-summary')).toHaveCount(0)
  })
}

for (const delayed of ['end-result', 'quota-refresh'] as const) {
  test(`Qwen old session ${delayed} cannot update session B before the retry deadline`, async ({ page }) => {
    await mockApp(page)
    let release: (() => void) | undefined
    let delayQuota = false
    await page.route('**/api/v1/quota/me', async (route) => {
      if (delayQuota) {
        await new Promise<void>((resolve) => { release = resolve })
        await route.fulfill({ json: { balance_seconds: 1, consumed_seconds: 899, gifted_seconds: 900, gift_minutes: 15, transactions: [] } })
      } else await route.fulfill({ json: { balance_seconds: 750, consumed_seconds: 150, gifted_seconds: 900, gift_minutes: 15, transactions: [] } })
    })
    await page.route('**/api/v1/conversation/sessions/*/end', async (route) => {
      if (delayed === 'end-result') await new Promise<void>((resolve) => { release = resolve })
      else delayQuota = true
      await route.fulfill({ json: finalSettlement })
    })
    await startQwenPage(page)
    await page.getByRole('button', { name: '结束对话' }).click()
    await expect.poll(() => Boolean(release)).toBe(true)
    const balanceBeforeB = await page.getByTestId('quota-balance').textContent()
    await page.route('**/api/v1/conversation/sessions', (route) => route.fulfill({ json: { ...bootstrap, session_id: 'session-B' } }))
    await page.getByRole('button', { name: '开始对话' }).click()
    await expect(page.getByRole('status')).toHaveText('正在连接')
    release!()
    await page.waitForTimeout(100)
    await expect(page.locator('.conversation-summary')).toHaveCount(0)
    await expect(page.getByTestId('quota-balance')).toHaveText(balanceBeforeB!)
    await page.evaluate(() => Reflect.get(window, 'audioTest').socket.event({ type: 'ready' }))
    await expect(page.getByRole('status')).toHaveText('请说话')
    await expect(page.locator('.conversation-summary')).toHaveCount(0)
  })
}

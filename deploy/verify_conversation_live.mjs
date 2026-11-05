import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, expect, request } from '../web/node_modules/@playwright/test/index.mjs'

if (!process.argv.includes('--allow-paid-session')) {
  throw new Error('Pass --allow-paid-session to allow one short real Agent call')
}
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const origin = 'http://127.0.0.1:5174'
const code = randomUUID()
const report = { isolated_database: true, physical_microphone_tested: false, calls_started: 0 }
const backend = spawn(path.join(root, 'backend/.venv/bin/python'), ['tests/serve_conversation_smoke.py'], {
  cwd: path.join(root, 'backend'),
  env: { ...process.env, EASYSPEAK_VOICE_SMOKE_CODE: code },
  stdio: 'ignore',
})
const backendExit = new Promise((resolve) => backend.once('exit', resolve))
let browser
let context
const http = await request.newContext({ baseURL: origin })
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const sanitize = (message) => String(message)
  .replace(/sk_[a-zA-Z0-9]+/g, '[key]')
  .replace(/eyJ[a-zA-Z0-9_.-]+/g, '[token]')
  .replace(/([?&](?:token|access_token)=)[^&\s]+/g, '$1[redacted]')

try {
  await expect.poll(async () => {
    try {
      return (await (await http.get('/api/v1/health', { timeout: 1000 })).json()).isolated_voice_smoke
    } catch { return false }
  }, { timeout: 15000 }).toBe(true)
  const login = await http.post('/api/v1/auth/web-login', { data: { access_code: code } })
  expect(login.status()).toBe(200)
  const { token } = await login.json()
  report.real_login = true
  console.log('Isolated backend login passed')
  const forbidden = await http.get('/api/v1/conversation/token', {
    headers: { Authorization: 'Bearer deliberately-invalid' },
  })
  expect(forbidden.status()).toBe(401)
  report.invalid_auth_rejected = true
  browser = await chromium.launch({
    channel: 'chrome', headless: true,
    args: [
      '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
      '--autoplay-policy=no-user-gesture-required',
      ...(process.env.VOICE_SMOKE_WAV
        ? [`--use-file-for-fake-audio-capture=${process.env.VOICE_SMOKE_WAV}`] : []),
    ],
  })
  context = await browser.newContext({ permissions: ['microphone'], timezoneId: 'Asia/Shanghai' })
  await context.addInitScript((sessionToken) => {
    localStorage.setItem('easyspeak_token', sessionToken)
    const evidence = { tracks: [], plays: 0, audible: false, statuses: [], contexts: [] }
    window.__voiceEvidence = evidence
    const getUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
    navigator.mediaDevices.getUserMedia = async (...args) => {
      const stream = await getUserMedia(...args)
      evidence.tracks.push(...stream.getAudioTracks())
      return stream
    }
    const play = HTMLMediaElement.prototype.play
    HTMLMediaElement.prototype.play = function (...args) {
      const result = play.apply(this, args)
      result?.then(() => { evidence.plays++ }).catch(() => {})
      return result
    }
    const descriptor = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'srcObject')
    Object.defineProperty(HTMLMediaElement.prototype, 'srcObject', {
      ...descriptor,
      set(stream) {
        descriptor.set.call(this, stream)
        if (!(stream instanceof MediaStream) || !stream.getAudioTracks().length) return
        const audio = new AudioContext()
        evidence.contexts.push(audio)
        const analyser = audio.createAnalyser()
        audio.createMediaStreamSource(stream).connect(analyser)
        const samples = new Float32Array(analyser.fftSize)
        const timer = setInterval(() => {
          analyser.getFloatTimeDomainData(samples)
          if (samples.some((sample) => Math.abs(sample) > 0.002)) evidence.audible = true
          if (audio.state === 'closed') clearInterval(timer)
        }, 50)
      },
    })
    setInterval(() => {
      const text = document.querySelector('.conversation-card__status')?.textContent
      if (text && !evidence.statuses.includes(text)) evidence.statuses.push(text)
    }, 50)
  }, token)
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(sanitize(error.message)))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(sanitize(message.text()).slice(0, 350))
  })
  page.on('response', async (response) => {
    if (new URL(response.url()).pathname !== '/api/v1/conversation/token') return
    report.token_status = response.status()
    report.token_not_cached = response.headers()['cache-control'] === 'no-store'
    if (response.ok()) {
      const data = await response.json()
      report.conversation_id = data.conversation_id
    }
  })
  await page.goto(`${origin}/conversation`)
  await expect(page.getByRole('button', { name: '开始对话' })).toBeVisible()
  report.page_loaded = true
  await page.getByRole('button', { name: '开始对话' }).click()
  report.calls_started++
  console.log('Starting one bounded voice connection')
  // Always close the page on timeout, even if the SDK never connects.
  const cutoff = setTimeout(() => { void page.close() }, 20000)
  try {
    await expect(page.getByRole('button', { name: '结束对话' })).toBeVisible({ timeout: 12000 })
    report.connected = true
    await expect(page.locator('.conversation-line--agent')).not.toHaveCount(0, { timeout: 6000 })
    await expect.poll(() => page.evaluate(() => window.__voiceEvidence.audible), {
      timeout: 4000,
    }).toBe(true)
    report.remote_audio_signal = true
    report.agent_transcript = await page.locator('.conversation-line--agent').first().innerText()
    await page.getByRole('button', { name: '静音', exact: true }).click()
    await expect(page.getByRole('status')).toHaveText('已静音')
    report.mute = true
    await page.getByRole('button', { name: '打开麦克风' }).click()
    report.unmute = true
    await page.getByRole('button', { name: '结束对话' }).click()
    await expect(page.getByRole('status')).toHaveText('本次对话已结束')
    await expect.poll(() => page.evaluate(() =>
      window.__voiceEvidence.tracks.length > 0
      && window.__voiceEvidence.tracks.every((track) => track.readyState === 'ended')),
    ).toBe(true)
    report.microphone_released = true
    report.user_transcript_count = await page.locator('.conversation-line--user').count()
    report.observed_statuses = await page.evaluate(() => window.__voiceEvidence.statuses)
    await mkdir(path.join(root, 'screenshots/voice-live'), { recursive: true })
    await page.screenshot({ path: path.join(root, 'screenshots/voice-live/session-ended.png'), fullPage: true })
  } finally {
    clearTimeout(cutoff)
  }
  report.browser_errors = errors
} catch (error) {
  report.failure = sanitize(error.message).slice(0, 900)
  process.exitCode = 1
} finally {
  if (context) {
    for (const page of context.pages()) {
      if (!page.isClosed()) {
        report.final_status = await page.locator('.conversation-card__status').textContent().catch(() => null)
        report.page_alert = await page.getByRole('alert').count()
          ? await page.getByRole('alert').textContent() : null
        await page.evaluate(() => {
          for (const audio of window.__voiceEvidence?.contexts ?? []) void audio.close()
        }).catch(() => {})
      }
    }
  }
  await browser?.close()
  await http.dispose()
  if (backend.exitCode === null && backend.signalCode === null) backend.kill('SIGTERM')
  await Promise.race([backendExit, sleep(5000)])
  if (backend.exitCode === null && backend.signalCode === null) {
    backend.kill('SIGKILL')
    await backendExit
  }
  console.log(JSON.stringify(report, null, 2))
}

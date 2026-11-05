import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, request, expect } from '../web/node_modules/@playwright/test/index.mjs'
import ts from '../web/node_modules/typescript/lib/typescript.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const origin = 'https://easyspeak.amazingzz.xyz'
const evidence = path.join(root, '.stitch/deployments/20261105-175044')
const digest = (value) => createHash('sha256').update(value).digest('hex')
const http = await request.newContext({ baseURL: origin, timeout: 20000 })
let browser
const result = { origin, production_data_writes: false, paid_calls: 0 }
try {
  const manifest = JSON.parse(await readFile(path.join(evidence, 'manifest.json'), 'utf8'))
  const entry = await http.get('/')
  expect(entry.status()).toBe(200)
  expect(digest(await entry.body())).toBe(manifest.web_index)
  result.index_sha256 = digest(await entry.body())
  const health = await http.get('/api/v1/health')
  expect((await health.json()).status).toBe('ok')
  result.health = 'ok'
  const schema = await http.get('/openapi.json')
  // Nginx may reserve /openapi.json for SPA; route check is also done on server.
  result.public_openapi_json = schema.headers()['content-type']?.includes('application/json') ?? false
  const invalid = await http.get('/api/v1/conversation/token', {
    headers: { Authorization: 'Bearer invalid-release-test' },
  })
  expect(invalid.status()).toBe(401)
  result.invalid_auth_rejected = true
  const missing = await http.get('/api/v1/conversation/token')
  expect([401, 403, 422]).toContain(missing.status())
  result.missing_auth_rejected = true
  const sw = await http.get('/sw.js')
  expect(sw.status()).toBe(200)
  const swSource = await sw.text()
  expect(swSource).toContain('/api/v1/conversation/')
  expect(swSource).toContain('NetworkOnly')
  expect(sw.headers()['cache-control']).toContain('no-cache')
  result.pwa_token_network_only = true
  const dist = path.join(root, 'web/dist')
  const resources = [
    ...(await readFile(path.join(dist, 'index.html'), 'utf8')).matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g),
  ].map((match) => match[1])
  for (const resource of resources) {
    const response = await http.get(resource)
    expect(response.status()).toBe(200)
    expect(digest(await response.body())).toBe(digest(await readFile(path.join(dist, resource))))
  }
  result.entry_assets_verified = resources
  for (const resource of ['/assets/index-ZJmYKYBn.js', '/assets/index-DRsMZ0Qr.css']) {
    const response = await http.get(resource)
    expect(response.status()).toBe(200)
    expect(response.headers()['content-type']).not.toContain('text/html')
  }
  result.previous_assets_retained = true

  const fixture = ts.transpileModule(await readFile(path.join(root, 'web/tests/fixtures.ts'), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText
  const { mockApp } = await import(`data:text/javascript;base64,${Buffer.from(fixture).toString('base64')}`)
  browser = await chromium.launch({ channel: 'chrome', headless: true })
  const errors = []
  for (const width of [390, 1440]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, serviceWorkers: 'block' })
    const page = await context.newPage()
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto(`${origin}/conversation`)
    await expect(page.locator('.gate__form')).toBeVisible()
    await mockApp(page)
    await page.goto(`${origin}/profile`)
    await page.getByRole('button', { name: /口语对话/ }).click()
    await expect(page).toHaveURL(`${origin}/conversation`)
    await expect(page.getByRole('button', { name: '开始对话' })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true)
    await page.screenshot({ path: path.join(evidence, `live-conversation-${width}.png`), fullPage: true })
    await context.close()
  }
  expect(errors).toEqual([])
  result.browser_errors = errors
  result.browser_widths = [390, 1440]
  result.authenticated_ui_uses_mock_data = true
  await writeFile(path.join(evidence, 'public-verification.json'), `${JSON.stringify(result, null, 2)}\n`)
  console.log(JSON.stringify(result, null, 2))
} finally {
  await browser?.close()
  await http.dispose()
}

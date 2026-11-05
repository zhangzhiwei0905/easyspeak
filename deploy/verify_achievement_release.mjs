import { readFile, readdir, mkdir } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, request, expect } from '../web/node_modules/@playwright/test/index.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const origin = 'https://easyspeak.amazingzz.xyz'
const checksum = (bytes) => createHash('sha256').update(bytes).digest('hex')
const http = await request.newContext({ baseURL: origin, timeout: 20000 })
let browser

try {
  const index = await http.get('/')
  expect(index.status()).toBe(200)
  expect(checksum(await index.body())).toBe(checksum(await readFile(path.join(root, 'web/dist/index.html'))))
  const health = await http.get('/api/v1/health')
  expect(health.status()).toBe(200)
  expect((await health.json()).status).toBe('ok')
  const manifest = await http.get('/manifest.webmanifest')
  expect(manifest.status()).toBe(200)
  expect((await manifest.json()).icons.every((icon) => icon.src.includes('app-20261103-'))).toBe(true)

  const resources = [
    ...['180', '192', '512', 'maskable-512'].map((size) => `/icons/app-20261103-${size}.png`),
    ...(await readdir(path.join(root, 'web/public/achievements/fresh')))
      .filter((name) => name.endsWith('.webp'))
      .map((name) => `/achievements/fresh/${name}`),
  ]
  for (const resource of resources) {
    const response = await http.get(resource)
    expect(response.status(), resource).toBe(200)
    expect(checksum(await response.body()), resource)
      .toBe(checksum(await readFile(path.join(root, 'web/public', resource))))
  }
  const unauthenticated = await http.get('/api/v1/user/achievements')
  if (unauthenticated.status() === 422) {
    const validation = await unauthenticated.json()
    expect(validation.detail).toHaveLength(1)
    expect(validation.detail[0].loc.map((part) => String(part).toLowerCase())).toEqual(['header', 'authorization'])
    expect(validation.detail[0].type).toBe('missing')
  } else {
    expect([401, 403]).toContain(unauthenticated.status())
  }
  const invalidToken = await http.get('/api/v1/user/achievements', {
    headers: { Authorization: 'Bearer invalid-release-verification-token' },
  })
  expect(invalidToken.status()).toBe(401)

  browser = await chromium.launch({ channel: 'chrome', headless: true })
  const context = await browser.newContext({ timezoneId: 'Asia/Shanghai' })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  const screenshots = path.join(root, 'design/achievement-redesign/screenshots')
  await mkdir(screenshots, { recursive: true })
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: width < 768 ? 844 : 1000 })
    await page.goto(origin, { waitUntil: 'networkidle' })
    const logo = page.locator('.gate__logo')
    await expect(logo).toHaveAttribute('src', '/icons/app-20261103-192.png')
    await expect.poll(() => logo.evaluate((image) => image.complete && image.naturalWidth === 192)).toBe(true)
    await expect(page.getByLabel('手机号', { exact: true })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true)
    await page.screenshot({ path: path.join(screenshots, `live-sign-in-${width}.png`), animations: 'disabled' })
  }
  expect(errors).toEqual([])
  console.log(JSON.stringify({
    origin, index_sha256: checksum(await index.body()), health: 'ok',
    resources_verified: resources.length, authenticated_route_protected: true,
    live_browser_widths: [390, 1440], page_errors: errors,
    production_account_writes: false,
  }, null, 2))
} finally {
  await browser?.close()
  await http.dispose()
}

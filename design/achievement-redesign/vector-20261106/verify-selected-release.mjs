import { createServer } from 'node:http'
import { readFile, mkdir } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from '../../../web/node_modules/typescript/lib/typescript.js'
import { chromium, expect, request } from '../../../web/node_modules/@playwright/test/index.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '../../..')
const target = process.argv[2]
if (!target) throw new Error('Pass a dist directory or live https origin')
const dist = path.resolve(process.argv[3] || target)
const live = target.startsWith('https://')
let server
let browser
let http
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const report = { production_user_writes: false, resource_hashes: 0, widths: [], page_errors: [] }
const screenshots = path.join(here, 'release-checks', live ? 'live' : 'built')
const selected = JSON.parse(await readFile(path.join(here, 'concept-selected/manifest.json'), 'utf8'))
const fixturesCode = ts.transpileModule(await readFile(path.join(root, 'web/tests/fixtures.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2023 },
}).outputText
const { mockApp } = await import(`data:text/javascript;base64,${Buffer.from(fixturesCode).toString('base64')}`)
const awards = selected.achievements.map((item, index) => {
  const category = item.id === 'first_learn' || item.id.startsWith('learn_') ? 'learning' : item.id.split('_')[0]
  const targetValue = item.id === 'first_learn' ? 1 : item.id === 'quiz_accuracy' ? 80 : Number(item.id.split('_')[1])
  return {
    id: item.id, name: item.name, desc: item.description, category, category_zh: category,
    target: targetValue, progress: index % 2 === 0 ? targetValue : 0,
    unlocked: index % 2 === 0, unlocked_at: index % 2 === 0 ? '2026-11-06T01:00:00Z' : null,
    suffix: category === 'streak' ? '天' : category === 'word' ? '词' : category === 'phrase' ? '条' : '',
    icon: '',
  }
})

try {
  let origin = target
  if (!live) {
    server = createServer(async (req, res) => {
      try {
        const urlPath = decodeURIComponent(new URL(req.url, 'http://localhost').pathname)
        const pathname = urlPath === '/' ? '/index.html' : urlPath
        const file = path.resolve(dist, '.' + pathname)
        if (!file.startsWith(dist + path.sep)) throw new Error('Invalid path')
        let data
        let extension = path.extname(file)
        try { data = await readFile(file) } catch {
          if (extension) throw new Error('Missing static file')
          data = await readFile(path.join(dist, 'index.html'))
          extension = '.html'
        }
        const types = { '.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css',
          '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' }
        res.writeHead(200, { 'Content-Type': types[extension] || 'application/octet-stream' })
        res.end(data)
      } catch { res.writeHead(404); res.end() }
    })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    origin = `http://127.0.0.1:${server.address().port}`
  }
  report.origin = origin
  http = await request.newContext({ baseURL: origin })
  const index = await http.get('/')
  expect(index.status()).toBe(200)
  expect(digest(await index.body())).toBe(digest(await readFile(path.join(dist, 'index.html'))))
  const manifest = await http.get('/manifest.webmanifest')
  expect((await manifest.json()).icons.every(icon => icon.src.includes('app-20261106-'))).toBe(true)
  const resources = [
    ...selected.assets.map(asset => `/achievements/concept-20261106/${asset.name}.svg`),
    '/achievements/concept-20261106/comeback.svg', '/icons/app-20261106.svg',
    ...['180', '192', '512', 'maskable-512'].map(size => `/icons/app-20261106-${size}.png`),
  ]
  for (const resource of resources) {
    const response = await http.get(resource)
    expect(response.status(), resource).toBe(200)
    expect(digest(await response.body()), resource)
      .toBe(digest(await readFile(path.join(dist, resource))))
    report.resource_hashes++
  }
  const health = live ? await (await http.get('/api/v1/health')).json() : { status: 'ok', version: '0.3.6' }
  expect(health.status).toBe('ok')
  expect(health.version).toBe('0.3.6')
  report.api_version = health.version
  await mkdir(screenshots, { recursive: true })
  browser = await chromium.launch({ channel: 'chrome' })
  const context = await browser.newContext({ serviceWorkers: 'block', timezoneId: 'Asia/Shanghai' })
  const page = await context.newPage()
  page.on('pageerror', error => report.page_errors.push(error.message))
  await mockApp(page, { auth: false })
  await page.goto(origin)
  await expect(page.locator('.gate__logo')).toHaveAttribute('src', '/icons/app-20261106-192.png')
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 })
    await page.screenshot({ path: path.join(screenshots, `gate-${width}.png`) })
  }
  await mockApp(page)
  await page.route('**/api/v1/health', route => route.fulfill({ json: health }))
  await page.route('**/api/v1/user/achievements', route => route.fulfill({ json: { achievements: awards } }))
  for (const width of [360, 390, 768, 1024, 1440, 1920]) {
    await page.setViewportSize({ width, height: width < 768 ? 844 : 1000 })
    for (const theme of ['light', 'dark']) {
      await page.evaluate(value => localStorage.setItem('easyspeak_theme', value), theme)
      await page.goto(`${origin}/achievement-wall`)
      await expect(page.locator('.wall-tile')).toHaveCount(17)
      for (const item of selected.achievements) {
        const tile = page.locator('.wall-tile').filter({ has: page.getByRole('heading', { name: item.name, exact: true }) })
        const img = tile.locator('img')
        await expect(img).toHaveAttribute('src', `/achievements/concept-20261106/${path.basename(item.svg)}`)
        await expect.poll(() => img.evaluate(image => image.complete && image.naturalWidth > 0)).toBe(true)
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true)
      await page.screenshot({ path: path.join(screenshots, `wall-${width}-${theme}.png`), fullPage: true })
    }
    report.widths.push(width)
  }
  await page.goto(`${origin}/settings`)
  await expect(page.locator('.changelog-item').first()).toContainText('v0.3.6')
  await expect(page.locator('.changelog-item').first()).toContainText('封面素材')
  await expect(page.locator('.version-info')).toContainText('后端 v0.3.6')
  await page.screenshot({ path: path.join(screenshots, 'settings.png'), fullPage: true })
  expect(report.page_errors).toEqual([])
  console.log(JSON.stringify(report, null, 2))
} finally {
  await browser?.close()
  await http?.dispose()
  if (server) await new Promise(resolve => server.close(resolve))
}

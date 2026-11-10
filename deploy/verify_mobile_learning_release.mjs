import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, expect, request } from '../web/node_modules/@playwright/test/index.mjs'
import ts from '../web/node_modules/typescript/lib/typescript.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const [origin, folder] = process.argv.slice(2)
if (!origin || !folder) throw new Error('Usage: node verify_mobile_learning_release.mjs <origin> <artifact-folder>')
const evidence = path.resolve(folder)
const manifest = JSON.parse(await readFile(path.join(evidence, 'manifest.json'), 'utf8'))
const changelogSource = ts.transpileModule(await readFile(path.join(root, 'web/src/lib/changelog.ts'), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
}).outputText
const { LATEST_CHANGELOG } = await import(`data:text/javascript;base64,${Buffer.from(changelogSource).toString('base64')}`)
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
const result = { origin, release: manifest.release, production_writes: 0, paid_calls: 0 }
const http = await request.newContext({ baseURL: origin, timeout: 30000 })
let browser
try {
  for (const [relative, checksum] of Object.entries(manifest.files)) {
    const response = await http.get('/' + relative)
    expect(response.status(), relative).toBe(200)
    expect(digest(await response.body()), relative).toBe(checksum)
  }
  result.verified_resources = Object.keys(manifest.files).length
  const sw = await http.get('/sw.js')
  const source = await sw.text()
  expect(source.indexOf('NetworkOnly')).toBeLessThan(source.indexOf('cacheName:"api-cache"'))
  if (origin.startsWith('https://')) {
    expect(sw.headers()['cache-control']).toContain('no-cache')
    const health = await http.get('/api/v1/health')
    expect((await health.json()).status).toBe('ok')
    result.health = 'ok'
    const liveVersion = (await health.json()).version
    expect(liveVersion).toBe(LATEST_CHANGELOG.version)
    result.backend_version = liveVersion
    const invalid = await http.get('/api/v1/conversation/token', {
      headers: { Authorization: 'Bearer invalid-release-check' },
    })
    expect(invalid.status()).toBe(401)
    result.invalid_voice_auth_rejected = true
  }
  const fixture = ts.transpileModule(await readFile(path.join(root, 'web/tests/fixtures.ts'), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText
  const { mockApp } = await import(`data:text/javascript;base64,${Buffer.from(fixture).toString('base64')}`)
  browser = await chromium.launch({ channel: 'chrome', headless: true })
  const errors = []
  const widths = [390, 1440]
  for (const width of widths) {
    const context = await browser.newContext({
      baseURL: origin, viewport: { width, height: 900 }, serviceWorkers: 'block',
      hasTouch: width === 390, timezoneId: 'Asia/Shanghai',
    })
    const page = await context.newPage()
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto('/vocab')
    await expect(page.locator('.gate__form')).toBeVisible()
    await mockApp(page)
    await page.goto('/vocab?type=word')
    const input = page.getByRole('textbox', { name: '搜索收藏的内容' })
    await input.fill('咖啡')
    await input.dispatchEvent('compositionstart', { bubbles: true, data: '' })
    await input.fill('咖啡师')
    expect(new URL(page.url()).searchParams.get('q')).toBe('咖啡')
    await input.dispatchEvent('compositionend', { bubbles: true, data: '师' })
    await expect.poll(() => new URL(page.url()).searchParams.get('q')).toBe('咖啡师')
    await expect(page.getByRole('button', { name: '查看 barista', exact: true })).toBeVisible()
    await page.screenshot({ path: path.join(evidence, `vocab-ime-${width}.png`), animations: 'disabled' })
    await page.goto('/detail/1')
    const card = page.locator('.phrase-card').first()
    await card.getByRole('button', { name: '展开', exact: true }).click()
    const word = card.locator('.word-lookup').filter({ hasText: /^For$/ }).first()
    if (width === 390) await word.tap()
    else await word.click()
    const dialog = page.getByRole('dialog', { name: '词典 for', exact: true })
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: '加入生词本' }).click()
    await expect(dialog.getByRole('button', { name: '已在生词本' })).toBeVisible()
    await page.screenshot({ path: path.join(evidence, `dictionary-${width}.png`), animations: 'disabled' })
    await page.getByRole('button', { name: '关闭词典' }).click()
    await page.goto('/search')
    const search = page.getByRole('textbox', { name: '搜索短语、单词或主题' })
    await search.fill('coffee')
    await search.press('Enter')
    await expect(page.locator('.search-result-item')).toBeVisible()
    await page.goto('/learn/1/phrase')
    const english = page.locator('.learn-card__en')
    await expect(english).toBeVisible()
    await english.click()
    await expect(page.locator('.dict-pop')).toHaveCount(0)
    await english.dblclick({ position: { x: 12, y: 20 } })
    if (width === 390) {
      await expect(page.locator('.dict-pop')).toHaveCount(0)
    } else {
      const lookup = page.getByRole('dialog', { name: '词典 for', exact: true })
      await expect(lookup).toBeVisible()
      await expect(lookup).toContainText('咖啡师')
      await page.getByRole('button', { name: '关闭词典', exact: true }).click()
      await expect(page.locator('.dict-pop')).toHaveCount(0)
    }
    await page.goto('/conversation')
    await expect(page.getByRole('button', { name: '开始对话' })).toBeVisible()
    await expect(page.locator('body')).not.toContainText('浏览器')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true)
    await page.screenshot({ path: path.join(evidence, `conversation-${width}.png`), animations: 'disabled' })
    await page.goto('/settings')
    await expect(page.getByText('当前版本', { exact: true })).toBeVisible()
    await expect(page.locator('.changelog-current-version')).toHaveText(`v${LATEST_CHANGELOG.version}`)
    await expect(page.locator('.changelog-item')).toHaveCount(0)
    await page.screenshot({ path: path.join(evidence, `settings-current-version-${width}.png`), animations: 'disabled', fullPage: true })

    await page.evaluate(() => localStorage.setItem('easyspeak_admin_key', 'test-key'))
    await page.route('**/api/v1/admin/conversation/config', (route) => route.fulfill({
      json: {
        provider: 'elevenlabs',
        source: 'database',
        providers: {
          elevenlabs: { ready: true },
          qwen: { ready: true, model: 'qwen3.8-omni-flash-realtime', region: 'cn-beijing' },
        },
      },
    }))
    await page.route('**/api/v1/admin/ai/config', (route) => route.fulfill({
      json: {
        base_url: 'https://relay.example.com/v1',
        model: 'test-model',
        temperature: 0.8,
        api_key_set: true,
        api_key_preview: 'sk-****test',
        sources: { api_key: 'database' },
        prompts: [],
        image: {
          base_url: '',
          model: '',
          size: '',
          api_key_set: false,
          api_key_preview: '',
          enabled: false,
          sources: { base_url: 'inherit', api_key: 'inherit' },
        },
      },
    }))
    await page.goto('/admin')
    await page.getByRole('tab', { name: '系统设置' }).click()
    await expect(page.getByText('更新日志', { exact: true })).toBeVisible()
    const latest = page.locator('.changelog-item').first()
    await expect(latest.locator('.changelog-item__ver')).toHaveText(`v${LATEST_CHANGELOG.version}`)
    await expect(latest.locator('.changelog-item__date')).toHaveText(LATEST_CHANGELOG.date)
    await expect(latest.locator('.changelog-item__summary')).toHaveText(LATEST_CHANGELOG.summary)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true)
    await page.screenshot({ path: path.join(evidence, `admin-changelog-${width}.png`), animations: 'disabled', fullPage: true })
    await context.close()
  }
  expect(errors).toEqual([])
  result.browser_widths = widths
  result.page_errors = errors
  result.authenticated_ui = 'isolated mocked API; real deployed bundle'
  result.visible_changelog = LATEST_CHANGELOG
  await mkdir(evidence, { recursive: true })
  await writeFile(path.join(evidence, 'verification.json'), JSON.stringify(result, null, 2) + '\n')
  console.log(JSON.stringify(result, null, 2))
} finally {
  await browser?.close()
  await http.dispose()
}

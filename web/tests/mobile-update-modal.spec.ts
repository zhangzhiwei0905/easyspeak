import { expect, test } from '@playwright/test'
import { mockApp } from './fixtures'

test('native mobile shell shows OTA modal with admin release notes and can reopen from settings', async ({ page }) => {
  await page.addInitScript(() => {
    const calls: string[] = []
    const win = window as typeof window & {
      __otaCalls?: string[]
      webkit?: { messageHandlers?: { bridge?: Record<string, unknown> } }
      Capacitor?: Record<string, unknown>
    }
    win.__otaCalls = calls
    win.webkit = { messageHandlers: { bridge: {} } }
    win.Capacitor = {
      PluginHeaders: [
        {
          name: 'App',
          methods: [
            { name: 'getInfo', rtype: 'promise' },
            { name: 'addListener', rtype: 'callback' },
          ],
        },
        {
          name: 'CapacitorUpdater',
          methods: [
            { name: 'notifyAppReady', rtype: 'promise' },
            { name: 'current', rtype: 'promise' },
            { name: 'list', rtype: 'promise' },
            { name: 'download', rtype: 'promise' },
            { name: 'next', rtype: 'promise' },
            { name: 'delete', rtype: 'promise' },
            { name: 'set', rtype: 'promise' },
          ],
        },
      ],
      nativePromise: async (pluginName: string, method: string, options?: Record<string, unknown>) => {
        calls.push(`${pluginName}.${method}`)
        if (pluginName === 'App' && method === 'getInfo') {
          return { version: '0.26.1', build: '5' }
        }
        if (pluginName === 'CapacitorUpdater') {
          if (method === 'current') return { bundle: { id: 'builtin', version: '0.26.1' } }
          if (method === 'list') return { bundles: [] }
          if (method === 'download') {
            return { id: 'bundle-0277', version: String(options?.version || '0.27.7'), status: 'downloaded' }
          }
          return {}
        }
        return {}
      },
      nativeCallback: () => 'cb-1',
    }
  })

  await mockApp(page)
  await page.route('**/api/v1/app/update-check*', (route) => route.fulfill({
    json: {
      action: 'ota_update',
      mandatory: false,
      ota: {
        version: '0.27.7',
        url: 'https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.27.7.zip',
        sha256: 'a'.repeat(64),
        min_native_version: '0.26.1',
        min_native_build: 4,
        notes: '- 管理员亲笔编写的热更新说明第一条\n- 优化长按选词查释义体验',
        mandatory: false,
        published_at: '2026-12-04T09:30:00+00:00',
      },
      native: null,
    },
  }))

  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')

  const modal = page.getByRole('dialog', { name: '发现新版本' })
  await expect(modal).toBeVisible({ timeout: 6000 })
  await expect(modal).toContainText('v0.27.7')
  await expect(modal).toContainText('管理员亲笔编写的热更新说明第一条')
  await expect(modal).toContainText('优化长按选词查释义体验')

  await modal.getByRole('button', { name: '稍后更新' }).last().click()
  await expect(modal).toHaveCount(0)

  await page.getByRole('link', { name: '我的' }).click()
  await page.getByRole('button', { name: '打开设置' }).click()
  await page.getByRole('button', { name: /重启应用以更新到 v0\.27\.7/ }).click()
  await expect(page.getByRole('dialog', { name: '发现新版本' })).toBeVisible()
  await page.getByRole('button', { name: '立即重启更新' }).click()
  await expect.poll(() => page.evaluate(() => (window as typeof window & { __otaCalls: string[] }).__otaCalls.includes('CapacitorUpdater.set'))).toBe(true)
})

test('clicking current version on settings opens admin OTA release notes from v0.27.7', async ({ page }) => {
  await mockApp(page)
  await page.route('**/api/v1/app/release-notes*', (route) => route.fulfill({
    json: {
      min_version: '0.27.7',
      items: [
        {
          version: '0.27.8',
          notes: '- 点击版本号可查看热更新说明\n- 优化更新记录排版',
          mandatory: true,
          published_at: '2026-12-04T11:20:00+00:00',
        },
        {
          version: '0.27.7',
          notes: '- 移动端长按查词不再与系统菜单重叠\n- 个人中心反馈入口新增未读数字提示',
          mandatory: false,
          published_at: '2026-12-04T09:30:00+00:00',
        },
      ],
    },
  }))

  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/settings')

  await page.getByRole('button', { name: /当前版本/ }).click()
  const dialog = page.getByRole('dialog', { name: '版本更新记录' })
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText('展示 v0.27.7 起的热更新日志')

  const cards = dialog.locator('.release-notes-item')
  await expect(cards).toHaveCount(2)
  await expect(cards.nth(0)).toContainText('v0.27.8')
  await expect(cards.nth(0)).toContainText('重要更新')
  await expect(cards.nth(0)).toContainText('点击版本号可查看热更新说明')
  await expect(cards.nth(1)).toContainText('v0.27.7')
  await expect(cards.nth(1)).toContainText('移动端长按查词不再与系统菜单重叠')

  await dialog.getByRole('button', { name: '我知道了' }).click()
  await expect(dialog).toHaveCount(0)
})

test('clicking current version shows empty hint before v0.27.7 OTA notes are published', async ({ page }) => {
  await mockApp(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/settings')

  await page.getByRole('button', { name: /当前版本/ }).click()
  const dialog = page.getByRole('dialog', { name: '版本更新记录' })
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText('暂未发布 v0.27.7 及以后的热更新日志')

  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
})

test('settings version stays on last published OTA version when code version is ahead', async ({ page }) => {
  await mockApp(page)
  await page.route('**/api/v1/app/release-notes*', (route) => route.fulfill({
    json: {
      min_version: '0.27.7',
      current_version: '0.27.7',
      items: [
        {
          version: '0.27.7',
          notes: '- 已正式发布的热更新说明',
          mandatory: false,
          published_at: '2026-12-04T10:39:33+00:00',
        },
      ],
    },
  }))

  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/settings')
  await expect(page.locator('.changelog-current-version')).toHaveText('v0.27.7')
})

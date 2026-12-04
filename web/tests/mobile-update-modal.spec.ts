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

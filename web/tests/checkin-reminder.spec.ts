import { test, expect } from '@playwright/test'
import { mockApp } from './fixtures'

test('settings reminder controls persist without email options and zero em-dashes', async ({ context, page }) => {
  await context.grantPermissions(['notifications'])
  await mockApp(page)
  let savedSettings: Record<string, unknown> | null = null
  let currentSettings: Record<string, unknown> = {
    reminder_enabled: false,
    reminder_time: '09:00',
    evening_nudge_enabled: true,
    evening_nudge_time: '20:30',
  }

  await page.route('**/api/v1/user/reminder-settings', (route) => {
    if (route.request().method() === 'PUT') {
      savedSettings = route.request().postDataJSON() as Record<string, unknown>
      currentSettings = savedSettings
      return route.fulfill({ json: currentSettings })
    }
    return route.fulfill({ json: currentSettings })
  })
  await page.route('**/api/v1/checkin/reminder-plan', (route) => route.fulfill({
    json: {
      today: '2026-12-07',
      now_time: '10:00',
      checked_in_today: false,
      streak_day: 1,
      reward_seconds: 180,
      next_reward_seconds: 180,
      settings: currentSettings,
      days: [],
    },
  }))

  await page.goto('/settings')
  const section = page.getByRole('region', { name: '打卡提醒' })
  await expect(section).toBeVisible()
  await expect(page.getByText(/邮件提醒|发送提醒邮件/)).toHaveCount(0)

  const toggleGroup = section.getByRole('radiogroup', { name: '每日打卡提醒开关' })
  await toggleGroup.getByRole('radio', { name: '开启' }).click()
  await expect.poll(() => savedSettings?.reminder_enabled).toBe(true)
  expect(savedSettings).toEqual({
    reminder_enabled: true,
    reminder_time: '09:00',
    evening_nudge_enabled: true,
    evening_nudge_time: '20:30',
  })

  await section.getByRole('button', { name: '08:00' }).click()
  await expect.poll(() => savedSettings?.reminder_time).toBe('08:00')

  await section.getByRole('switch').click()
  await expect.poll(() => savedSettings?.evening_nudge_enabled).toBe(false)

  await expect(section.getByRole('button', { name: '发送测试通知' })).toBeVisible()
  const sectionText = await section.innerText()
  expect(sectionText).not.toContain('—')
  expect(sectionText).not.toContain('–')
})

test('before-release screen shows Duolingo-style 09:00 reminder preprompt without crashing in web mode', async ({ page }) => {
  await mockApp(page, { beforeRelease: true })
  await page.goto('/')

  await expect(page.getByRole('heading', { name: '今日内容将在 09:00 解锁' })).toBeVisible()
  const preprompt = page.getByRole('region', { name: '开启每日打卡提醒' })
  await expect(preprompt).toBeVisible()
  await expect(preprompt.getByRole('button', { name: '开启 09:00 提醒' })).toBeVisible()
  const text = await preprompt.innerText()
  expect(text).not.toContain('—')
  expect(text).not.toContain('–')

  await preprompt.getByRole('button', { name: '暂不需要' }).click()
  await expect(preprompt).toHaveCount(0)
})

test('home renders in-app streak nudge when unchecked after 09:00 and allows daily dismissal', async ({ page }) => {
  await page.addInitScript(() => {
    // Freeze Date so Shanghai hour is 19:00 during the test
    const RealDate = Date
    const fixed = new RealDate('2026-12-07T11:00:00.000Z').getTime()
    class MockDate extends RealDate {
      constructor(...args: unknown[]) {
        if (args.length === 0) super(fixed)
        else super(...(args as [number]))
      }
      static now() {
        return fixed
      }
    }
    Object.assign(window, { Date: MockDate })
  })

  await mockApp(page, { todayDone: false })
  await page.goto('/')

  const nudge = page.getByRole('region', { name: '今日打卡提醒' })
  await expect(nudge).toBeVisible()
  await nudge.getByRole('button', { name: '今日不再提醒' }).click()
  await expect(nudge).toHaveCount(0)
})

test('web mode does not auto-prompt OS notifications while native shell auto-prompts once on launch and enables 09:00', async ({ page }) => {
  let webPromptCalls = 0
  await page.addInitScript(() => {
    const win = window as typeof window & { __webNotifPrompts?: number }
    win.__webNotifPrompts = 0
    if ('Notification' in window) {
      window.Notification.requestPermission = async () => {
        win.__webNotifPrompts = (win.__webNotifPrompts ?? 0) + 1
        return 'denied'
      }
    }
  })
  await mockApp(page)
  await page.goto('/')
  await page.waitForTimeout(800)
  webPromptCalls = await page.evaluate(() => Reflect.get(window, '__webNotifPrompts') as number)
  expect(webPromptCalls).toBe(0)

  // Now simulate native Capacitor iOS shell updating to Build 7 and launching fresh
  const pageNative = await page.context().newPage()
  let savedReminder: Record<string, unknown> | null = null
  let currentSettings: Record<string, unknown> = {
    reminder_enabled: false,
    reminder_time: '09:00',
    evening_nudge_enabled: true,
    evening_nudge_time: '20:30',
  }

  await pageNative.addInitScript(() => {
    const pluginCalls: string[] = []
    let permState = 'prompt'
    const win = window as typeof window & {
      __nativeNotifCalls?: string[]
      webkit?: { messageHandlers?: { bridge?: Record<string, unknown> } }
      Capacitor?: Record<string, unknown>
    }
    win.__nativeNotifCalls = pluginCalls
    win.webkit = { messageHandlers: { bridge: {} } }
    win.Capacitor = {
      PluginHeaders: [
        { name: 'App', methods: [{ name: 'getInfo', rtype: 'promise' }, { name: 'addListener', rtype: 'callback' }] },
        { name: 'Preferences', methods: [{ name: 'get', rtype: 'promise' }, { name: 'set', rtype: 'promise' }, { name: 'remove', rtype: 'promise' }] },
        {
          name: 'LocalNotifications',
          methods: [
            { name: 'checkPermissions', rtype: 'promise' },
            { name: 'requestPermissions', rtype: 'promise' },
            { name: 'schedule', rtype: 'promise' },
            { name: 'cancel', rtype: 'promise' },
            { name: 'createChannel', rtype: 'promise' },
            { name: 'addListener', rtype: 'callback' },
          ],
        },
      ],
      nativePromise: async (pluginName: string, method: string) => {
        pluginCalls.push(`${pluginName}.${method}`)
        if (pluginName === 'Preferences' && method === 'get') return { value: null }
        if (pluginName === 'LocalNotifications') {
          if (method === 'checkPermissions') return { display: permState }
          if (method === 'requestPermissions') {
            permState = 'granted'
            return { display: 'granted' }
          }
          return { notifications: [] }
        }
        return {}
      },
      nativeCallback: () => 'cb-1',
    }
  })

  await mockApp(pageNative)
  await pageNative.route('**/api/v1/user/reminder-settings', (route) => {
    if (route.request().method() === 'PUT') {
      savedReminder = route.request().postDataJSON() as Record<string, unknown>
      currentSettings = savedReminder
      return route.fulfill({ json: currentSettings })
    }
    return route.fulfill({ json: currentSettings })
  })
  await pageNative.route('**/api/v1/checkin/reminder-plan', (route) => route.fulfill({
    json: {
      today: '2026-12-07',
      now_time: '10:00',
      checked_in_today: false,
      streak_day: 1,
      reward_seconds: 300,
      next_reward_seconds: 360,
      settings: currentSettings,
      days: [{ date: '2026-12-07', theme_zh: '机场值机', category_zh: '旅行', is_today: true }],
    },
  }))

  await pageNative.goto('/')
  await expect.poll(async () => {
    const calls = await pageNative.evaluate(() => Reflect.get(window, '__nativeNotifCalls') as string[])
    return calls.filter((c) => c === 'LocalNotifications.requestPermissions').length
  }).toBe(1)
  await expect.poll(() => savedReminder?.reminder_enabled).toBe(true)
  expect(savedReminder).toEqual({
    reminder_enabled: true,
    reminder_time: '09:00',
    evening_nudge_enabled: true,
    evening_nudge_time: '20:30',
  })
  await pageNative.close()
})

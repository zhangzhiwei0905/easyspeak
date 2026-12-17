import { test, expect } from '@playwright/test'
import { mockApp } from './fixtures'

test('settings reminder controls persist 09:00 theme, personal check-in time, and AI practice toggles with zero em-dashes', async ({ context, page }) => {
  await context.grantPermissions(['notifications'])
  await mockApp(page)
  let savedSettings: Record<string, unknown> | null = null
  let currentSettings: Record<string, unknown> = {
    reminder_enabled: false,
    morning_reminder_enabled: true,
    reminder_time: '09:00',
    evening_nudge_enabled: true,
    evening_nudge_time: '20:30',
    ai_practice_reminder_enabled: true,
    guide_completed: false,
  }

  await page.route('**/api/v1/user/reminder-settings', (route) => {
    if (route.request().method() === 'PUT') {
      savedSettings = route.request().postDataJSON() as Record<string, unknown>
      currentSettings = { ...currentSettings, ...savedSettings }
      return route.fulfill({ json: currentSettings })
    }
    return route.fulfill({ json: currentSettings })
  })
  await page.route('**/api/v1/checkin/reminder-plan', (route) => route.fulfill({
    json: {
      today: '2026-12-07',
      checked_in_today: false,
      streak_day: 1,
      consecutive_checkin_days: 3,
      days_since_last_checkin: 1,
      practiced_ai_today: false,
      reward_seconds: 300,
      next_reward_seconds: 360,
      settings: currentSettings,
      days: [],
    },
  }))

  await page.goto('/settings')
  await expect(page.getByRole('switch')).toHaveCount(0)

  const trigger = page.getByRole('button', { name: /打卡提醒/ })
  await expect(trigger).toBeVisible()
  await expect(trigger).toContainText('已关闭')
  await expect(page.getByText(/邮件提醒|发送提醒邮件/)).toHaveCount(0)

  const versionRow = page.getByRole('button', { name: /当前版本/ })
  const logoutBtn = page.getByRole('button', { name: '退出登录' })
  const versionBox = await versionRow.boundingBox()
  const logoutBox = await logoutBtn.boundingBox()
  expect(versionBox).not.toBeNull()
  expect(logoutBox).not.toBeNull()
  expect(logoutBox!.y).toBeGreaterThan(versionBox!.y)

  await trigger.click()
  const dialog = page.getByRole('dialog', { name: '打卡提醒' })
  await expect(dialog).toBeVisible()

  const toggleGroup = dialog.getByRole('radiogroup', { name: '每日打卡提醒开关' })
  await toggleGroup.getByRole('radio', { name: '开启' }).click()
  await expect.poll(() => savedSettings?.reminder_enabled).toBe(true)

  await dialog.getByRole('button', { name: '18:30' }).click()
  await expect.poll(() => savedSettings?.evening_nudge_time).toBe('18:30')

  await dialog.getByRole('switch', { name: '打卡后 AI 场景实战提醒' }).click()
  await expect.poll(() => savedSettings?.ai_practice_reminder_enabled).toBe(false)

  await dialog.getByRole('switch', { name: '09:00 每日新主题推送' }).click()
  await expect.poll(() => savedSettings?.morning_reminder_enabled).toBe(false)

  await expect(dialog.getByRole('button', { name: '发送测试通知' })).toBeVisible()
  const dialogText = await dialog.innerText()
  expect(dialogText).not.toContain('—')
  expect(dialogText).not.toContain('–')

  await dialog.getByRole('button', { name: '完成' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(trigger).toContainText('18:30')

  const triggerText = await trigger.innerText()
  expect(triggerText).not.toContain('—')
  expect(triggerText).not.toContain('–')
})

test('before-release screen stays simplified and post-checkin preprompt opens preference guide modal and supports dismissal', async ({ page }) => {
  await mockApp(page, { beforeRelease: true })
  await page.goto('/')

  await expect(page.getByRole('heading', { name: '今日内容将在 09:00 推送' })).toBeVisible()
  await expect(page.getByText('今日主题预览')).toBeVisible()
  await expect(page.getByRole('region', { name: '开启每日打卡提醒' })).toHaveCount(0)

  await mockApp(page)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.addInitScript(() => {
    HTMLMediaElement.prototype.play = function () {
      this.dispatchEvent(new Event('playing'))
      window.setTimeout(() => this.dispatchEvent(new Event('ended')), 15)
      return Promise.resolve()
    }
    HTMLMediaElement.prototype.pause = function () {
      this.dispatchEvent(new Event('pause'))
    }
  })
  await page.goto('/learn/1/word')
  await page.getByRole('button', { name: '继续', exact: true }).click()
  for (let stage = 0; stage < 2; stage++) {
    await page.locator('.opt').filter({ hasText: '咖啡师' }).click()
    await page.locator('.focus-actions button').click()
    await page.locator('.focus-actions button').click()
  }
  await page.getByRole('button', { name: '揭示答案', exact: true }).click()
  await page.getByRole('button', { name: '记住了', exact: true }).click()

  const preprompt = page.getByRole('region', { name: '开启每日打卡提醒' })
  await expect(preprompt).toBeVisible()
  const text = await preprompt.innerText()
  expect(text).not.toContain('—')
  expect(text).not.toContain('–')

  await preprompt.getByRole('button', { name: '设置并开启提醒' }).click()
  const guide = page.getByRole('dialog', { name: '配置每日学习通知' })
  await expect(guide).toBeVisible()
  await expect(guide.getByRole('radiogroup', { name: '是否接收通知提醒' })).toBeVisible()
  await expect(guide.getByRole('switch')).toHaveCount(0)
  const guideText = await guide.innerText()
  expect(guideText).not.toContain('—')
  expect(guideText).not.toContain('–')
  await guide.getByRole('button', { name: '暂不开启通知' }).click()
  await expect(guide).toHaveCount(0)

  await preprompt.getByRole('button', { name: '暂不需要' }).click()
  await expect(preprompt).toHaveCount(0)
})

test('home renders in-app streak nudge when unchecked after 09:00 and allows daily dismissal', async ({ page }) => {
  await page.addInitScript(() => {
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

test('native launch shows user-controlled preference guide modal, schedules fixed 09:00 + priority-based reminders, and syncs queue', async ({ page }) => {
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
  await page.waitForTimeout(500)
  const webPromptCalls = await page.evaluate(() => Reflect.get(window, '__webNotifPrompts') as number)
  expect(webPromptCalls).toBe(0)
  await expect(page.getByRole('dialog', { name: '配置每日学习通知' })).toHaveCount(0)

  // Simulate native Capacitor Android shell launching fresh at 14:00 local time
  const pageNative = await page.context().newPage()
  let savedReminder: Record<string, unknown> | null = null
  let syncedQueue: Array<{ kind: string; title: string; body: string; scheduled_at: string }> = []
  let currentSettings: Record<string, unknown> = {
    reminder_enabled: false,
    morning_reminder_enabled: true,
    reminder_time: '09:00',
    evening_nudge_enabled: true,
    evening_nudge_time: '20:30',
    ai_practice_reminder_enabled: true,
    guide_completed: false,
  }

  await pageNative.addInitScript(() => {
    const RealDate = Date
    const fixed = new RealDate(2026, 11, 7, 14, 0, 0, 0).getTime()
    class MockDate extends RealDate {
      constructor(...args: unknown[]) {
        if (args.length === 0) super(fixed)
        else if (args.length === 1) super(args[0] as number)
        else super(
          args[0] as number,
          args[1] as number,
          (args[2] as number) ?? 1,
          (args[3] as number) ?? 0,
          (args[4] as number) ?? 0,
          (args[5] as number) ?? 0,
          (args[6] as number) ?? 0,
        )
      }
      static now() {
        return fixed
      }
    }
    Object.assign(window, { Date: MockDate })

    const pluginCalls: string[] = []
    let permState = 'prompt'
    const win = window as typeof window & {
      __nativeNotifCalls?: string[]
      androidBridge?: { postMessage: (msg: string) => void }
      webkit?: { messageHandlers?: { bridge?: Record<string, unknown> } }
      Capacitor?: Record<string, unknown>
    }
    win.__nativeNotifCalls = pluginCalls
    win.webkit = undefined
    win.androidBridge = { postMessage: () => {} }
    win.Capacitor = {
      PluginHeaders: [
        { name: 'App', methods: [{ name: 'getInfo', rtype: 'promise' }, { name: 'addListener', rtype: 'callback' }] },
        { name: 'Preferences', methods: [{ name: 'get', rtype: 'promise' }, { name: 'set', rtype: 'promise' }, { name: 'remove', rtype: 'promise' }] },
        {
          name: 'LocalNotifications',
          methods: [
            { name: 'checkPermissions', rtype: 'promise' },
            { name: 'requestPermissions', rtype: 'promise' },
            { name: 'getDeliveredNotifications', rtype: 'promise' },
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
      currentSettings = { ...currentSettings, ...savedReminder, guide_completed: true }
      return route.fulfill({ json: currentSettings })
    }
    return route.fulfill({ json: currentSettings })
  })
  await pageNative.route('**/api/v1/checkin/reminder-sync', (route) => {
    const body = route.request().postDataJSON() as { scheduled?: typeof syncedQueue }
    syncedQueue = body.scheduled ?? []
    return route.fulfill({ json: { status: 'ok', scheduled_count: syncedQueue.length } })
  })
  await pageNative.route('**/api/v1/checkin/reminder-plan', (route) => route.fulfill({
    json: {
      today: '2026-12-07',
      checked_in_today: true,
      streak_day: 1,
      consecutive_checkin_days: 5,
      days_since_last_checkin: 0,
      practiced_ai_today: false,
      reward_seconds: 300,
      next_reward_seconds: 360,
      settings: currentSettings,
      days: [
        { date: '2026-12-07', theme_zh: '机场值机', category_zh: '旅行', introduction: '学会值机选座和行李托运表达。', is_today: true },
        { date: '2026-12-08', theme_zh: '餐厅点餐', category_zh: '生活', introduction: '学习餐厅加菜与礼貌沟通用语。', is_today: false },
        { date: '2026-12-09', theme_zh: '酒店入住', category_zh: '旅行', is_today: false },
        { date: '2026-12-10', theme_zh: null, category_zh: null, is_today: false },
      ],
    },
  }))

  await pageNative.goto('/')
  const guide = pageNative.getByRole('dialog', { name: '配置每日学习通知' })
  await expect(guide).toBeVisible()

  // Does NOT call requestPermissions until user explicitly clicks Enable!
  const beforeClickPermCalls = await pageNative.evaluate(() => (
    (Reflect.get(window, '__nativeNotifCalls') as string[])
      .filter((c) => c === 'LocalNotifications.requestPermissions').length
  ))
  expect(beforeClickPermCalls).toBe(0)

  // User customizes check-in reminder time to 21:30 and clicks Enable
  await expect(guide.getByRole('switch')).toHaveCount(0)
  await guide.getByRole('button', { name: '21:30' }).click()
  await guide.getByRole('button', { name: '开启通知并保存' }).click()

  await expect(guide).toHaveCount(0)
  expect(savedReminder).toMatchObject({
    reminder_enabled: true,
    morning_reminder_enabled: true,
    evening_nudge_enabled: true,
    evening_nudge_time: '21:30',
    ai_practice_reminder_enabled: true,
    mark_guide_completed: true,
  })

  await expect.poll(() => syncedQueue.length).toBeGreaterThanOrEqual(5)
  // Today is checked in -> tonight 21:30 schedules AI Scenario Practice reminder!
  expect(syncedQueue[0]).toMatchObject({
    kind: 'ai_practice',
    title: '今日打卡已完成，来场 AI 场景实战？',
  })
  // Tomorrow 09:00 schedules friendly, count-free theme intro push
  const tomorrowMorning = syncedQueue.find((n) => n.kind === 'morning_theme' && n.title === '今日新主题：餐厅点餐')
  expect(tomorrowMorning).toMatchObject({
    title: '今日新主题：餐厅点餐',
    body: '学习餐厅加菜与礼貌沟通用语。快来轻松开口练一练吧～',
  })
  expect(tomorrowMorning?.body).not.toContain('5 个')
  // Day without explicit introduction uses warm category-based copy without hardcoded counts
  const categoryMorning = syncedQueue.find((n) => n.kind === 'morning_theme' && n.title === '今日新主题：酒店入住')
  expect(categoryMorning?.body).toContain('酒店入住')
  expect(categoryMorning?.body).not.toContain('5 个')
  // Tomorrow 21:30 protects true 5-day cross-week streak; D+2 transitions to streak_broken; D+3 to inactive_nudge!
  expect(syncedQueue.find((n) => n.kind === 'streak_guard')?.title).toContain('已连续打卡 5 天')
  expect(syncedQueue.find((n) => n.kind === 'streak_broken')?.title).toContain('昨天错过了打卡')
  expect(syncedQueue.find((n) => n.kind === 'inactive_nudge')?.title).toContain('已经 2 天没来打卡啦')

  await pageNative.close()
})

test('web mode never posts empty reminder-sync to server', async ({ page }) => {
  await mockApp(page)
  let planCalls = 0
  let syncCalls = 0

  await page.route('**/api/v1/user/reminder-settings', (route) => route.fulfill({
    json: {
      reminder_enabled: true,
      morning_reminder_enabled: true,
      evening_nudge_enabled: true,
      evening_nudge_time: '21:15',
      ai_practice_reminder_enabled: true,
      guide_completed: true,
    },
  }))
  await page.route('**/api/v1/checkin/reminder-plan', (route) => {
    planCalls++
    return route.fulfill({
      json: {
        today: '2026-12-07',
        checked_in_today: false,
        streak_day: 1,
        consecutive_checkin_days: 0,
        days_since_last_checkin: null,
        practiced_ai_today: false,
        reward_seconds: 0,
        next_reward_seconds: 300,
        settings: {
          reminder_enabled: true,
          morning_reminder_enabled: true,
          evening_nudge_enabled: true,
          evening_nudge_time: '21:15',
          ai_practice_reminder_enabled: true,
          guide_completed: true,
        },
        days: [{ date: '2026-12-07', theme_zh: '机场值机', category_zh: '旅行', is_today: true }],
      },
    })
  })
  await page.route('**/api/v1/checkin/reminder-sync', (route) => {
    syncCalls++
    return route.fulfill({ json: { status: 'ok', scheduled_count: 0 } })
  })

  await page.goto('/')
  await expect.poll(() => planCalls).toBeGreaterThanOrEqual(1)
  await page.waitForTimeout(150)
  expect(syncCalls).toBe(0)
})

test('native delivered notifications and localNotificationReceived backfill preserve schedule', async ({ browser }) => {
  const ctx = await browser.newContext()
  const page = await ctx.newPage()
  const syncRequests: Array<{
    platform?: string
    preserve_schedule?: boolean
    delivered_items?: Array<{ slot_id?: number; kind: string; title: string; body: string }>
    scheduled?: Array<{ slot_id: number; kind: string; title: string }>
  }> = []

  await page.addInitScript(() => {
    const RealDate = Date
    const fixed = new RealDate(2026, 11, 7, 14, 0, 0, 0).getTime()
    class MockDate extends RealDate {
      constructor(...args: unknown[]) {
        if (args.length === 0) super(fixed)
        else if (args.length === 1) super(args[0] as number)
        else super(
          args[0] as number,
          args[1] as number,
          (args[2] as number) ?? 1,
          (args[3] as number) ?? 0,
          (args[4] as number) ?? 0,
          (args[5] as number) ?? 0,
          (args[6] as number) ?? 0,
        )
      }
      static now() { return fixed }
    }
    Object.assign(window, { Date: MockDate })

    const listeners: Record<string, (data: unknown) => void> = {}
    const win = window as typeof window & {
      __notifCallbacks?: Record<string, (data: unknown) => void>
      androidBridge?: { postMessage: (msg: string) => void }
      webkit?: { messageHandlers?: { bridge?: Record<string, unknown> } }
      Capacitor?: Record<string, unknown>
    }
    win.__notifCallbacks = listeners
    win.webkit = undefined
    win.androidBridge = { postMessage: () => {} }
    win.Capacitor = {
      PluginHeaders: [
        { name: 'App', methods: [{ name: 'getInfo', rtype: 'promise' }, { name: 'addListener', rtype: 'callback' }] },
        { name: 'Preferences', methods: [{ name: 'get', rtype: 'promise' }, { name: 'set', rtype: 'promise' }, { name: 'remove', rtype: 'promise' }] },
        {
          name: 'LocalNotifications',
          methods: [
            { name: 'checkPermissions', rtype: 'promise' },
            { name: 'requestPermissions', rtype: 'promise' },
            { name: 'getDeliveredNotifications', rtype: 'promise' },
            { name: 'schedule', rtype: 'promise' },
            { name: 'cancel', rtype: 'promise' },
            { name: 'createChannel', rtype: 'promise' },
            { name: 'addListener', rtype: 'callback' },
          ],
        },
      ],
      nativePromise: async (pluginName: string, method: string) => {
        if (pluginName === 'Preferences' && method === 'get') return { value: null }
        if (pluginName === 'LocalNotifications') {
          if (method === 'checkPermissions') return { display: 'granted' }
          if (method === 'getDeliveredNotifications') {
            return {
              notifications: [
                {
                  id: 10201,
                  title: '今日打卡已完成，来场 AI 场景实战？',
                  body: '趁热和 AI 聊两分钟',
                  extra: { kind: 'ai_practice', scheduled_at: '2026-12-07T12:30:00.000Z' },
                },
              ],
            }
          }
          return { notifications: [] }
        }
        return {}
      },
      nativeCallback: (pluginName: string, method: string, options: { eventName?: string }, callback: (d: unknown) => void) => {
        if (pluginName === 'LocalNotifications' && method === 'addListener' && options?.eventName) {
          listeners[options.eventName] = callback
        }
        return `cb-${pluginName}-${method}`
      },
    }
  })

  await mockApp(page)
  const settings = {
    reminder_enabled: true,
    morning_reminder_enabled: true,
    evening_nudge_enabled: true,
    evening_nudge_time: '21:30',
    ai_practice_reminder_enabled: true,
    guide_completed: true,
  }
  await page.route('**/api/v1/user/reminder-settings', (route) => route.fulfill({ json: settings }))
  await page.route('**/api/v1/checkin/reminder-plan', (route) => route.fulfill({
    json: {
      today: '2026-12-07',
      checked_in_today: true,
      streak_day: 1,
      consecutive_checkin_days: 5,
      days_since_last_checkin: 0,
      practiced_ai_today: false,
      reward_seconds: 300,
      next_reward_seconds: 360,
      settings,
      days: [
        { date: '2026-12-07', theme_zh: '机场值机', category_zh: '旅行', is_today: true },
        { date: '2026-12-08', theme_zh: '餐厅点餐', category_zh: '生活', is_today: false },
      ],
    },
  }))
  await page.route('**/api/v1/checkin/reminder-sync', (route) => {
    syncRequests.push(route.request().postDataJSON() as (typeof syncRequests)[number])
    return route.fulfill({ json: { status: 'ok', scheduled_count: 1 } })
  })

  await page.goto('/')
  await expect.poll(() => syncRequests.some((r) =>
    (r.delivered_items ?? []).some((d) => d.title === '今日打卡已完成，来场 AI 场景实战？'),
  )).toBe(true)

  await page.evaluate(() => {
    const callbacks = Reflect.get(window, '__notifCallbacks') as Record<string, (d: unknown) => void> | undefined
    callbacks?.localNotificationReceived?.({
      id: 10102,
      title: '今日新主题：餐厅点餐',
      body: '学习餐厅加菜与礼貌沟通用语。快来轻松开口练一练吧～',
      extra: { kind: 'morning_theme', scheduled_at: '2026-12-08T01:00:00.000Z' },
    })
  })

  await expect.poll(() => syncRequests.some((r) =>
    r.preserve_schedule === true
    && (r.delivered_items ?? []).some((d) => d.kind === 'morning_theme' && d.title === '今日新主题：餐厅点餐'),
  )).toBe(true)

  await ctx.close()
})

test('practiced_ai_today=true omits tonight ai_practice notification from native schedule', async ({ browser }) => {
  const ctx = await browser.newContext()
  const page = await ctx.newPage()
  let syncedQueue: Array<{ kind: string; title: string; body: string }> = []

  await page.addInitScript(() => {
    const RealDate = Date
    const fixed = new RealDate(2026, 11, 7, 14, 0, 0, 0).getTime()
    class MockDate extends RealDate {
      constructor(...args: unknown[]) {
        if (args.length === 0) super(fixed)
        else if (args.length === 1) super(args[0] as number)
        else super(
          args[0] as number,
          args[1] as number,
          (args[2] as number) ?? 1,
          (args[3] as number) ?? 0,
          (args[4] as number) ?? 0,
          (args[5] as number) ?? 0,
          (args[6] as number) ?? 0,
        )
      }
      static now() { return fixed }
    }
    Object.assign(window, { Date: MockDate })

    const win = window as typeof window & {
      androidBridge?: { postMessage: (msg: string) => void }
      webkit?: { messageHandlers?: { bridge?: Record<string, unknown> } }
      Capacitor?: Record<string, unknown>
    }
    win.webkit = undefined
    win.androidBridge = { postMessage: () => {} }
    win.Capacitor = {
      PluginHeaders: [
        { name: 'App', methods: [{ name: 'getInfo', rtype: 'promise' }, { name: 'addListener', rtype: 'callback' }] },
        { name: 'Preferences', methods: [{ name: 'get', rtype: 'promise' }, { name: 'set', rtype: 'promise' }, { name: 'remove', rtype: 'promise' }] },
        {
          name: 'LocalNotifications',
          methods: [
            { name: 'checkPermissions', rtype: 'promise' },
            { name: 'requestPermissions', rtype: 'promise' },
            { name: 'getDeliveredNotifications', rtype: 'promise' },
            { name: 'schedule', rtype: 'promise' },
            { name: 'cancel', rtype: 'promise' },
            { name: 'createChannel', rtype: 'promise' },
            { name: 'addListener', rtype: 'callback' },
          ],
        },
      ],
      nativePromise: async (pluginName: string, method: string) => {
        if (pluginName === 'Preferences' && method === 'get') return { value: null }
        if (pluginName === 'LocalNotifications') {
          if (method === 'checkPermissions') return { display: 'granted' }
          return { notifications: [] }
        }
        return {}
      },
      nativeCallback: () => 'cb-1',
    }
  })

  await mockApp(page)
  const settings = {
    reminder_enabled: true,
    morning_reminder_enabled: true,
    evening_nudge_enabled: true,
    evening_nudge_time: '21:30',
    ai_practice_reminder_enabled: true,
    guide_completed: true,
  }
  await page.route('**/api/v1/user/reminder-settings', (route) => route.fulfill({ json: settings }))
  await page.route('**/api/v1/checkin/reminder-plan', (route) => route.fulfill({
    json: {
      today: '2026-12-07',
      checked_in_today: true,
      streak_day: 1,
      consecutive_checkin_days: 5,
      days_since_last_checkin: 0,
      practiced_ai_today: true,
      reward_seconds: 300,
      next_reward_seconds: 360,
      settings,
      days: [
        { date: '2026-12-07', theme_zh: '机场值机', category_zh: '旅行', is_today: true },
        { date: '2026-12-08', theme_zh: '餐厅点餐', category_zh: '生活', is_today: false },
        { date: '2026-12-09', theme_zh: '酒店入住', category_zh: '旅行', is_today: false },
      ],
    },
  }))
  await page.route('**/api/v1/checkin/reminder-sync', (route) => {
    const body = route.request().postDataJSON() as { scheduled?: typeof syncedQueue }
    syncedQueue = body.scheduled ?? []
    return route.fulfill({ json: { status: 'ok', scheduled_count: syncedQueue.length } })
  })

  await page.goto('/')
  await expect.poll(() => syncedQueue.length).toBeGreaterThanOrEqual(3)
  expect(syncedQueue.some((n) => n.kind === 'ai_practice')).toBe(false)
  expect(syncedQueue.some((n) => n.kind === 'morning_theme')).toBe(true)

  await ctx.close()
})

test('android undated notification tray leaves sent_at omitted while scheduled payload recovers canonical sent_at', async ({ browser }) => {
  const ctx = await browser.newContext()
  const page = await ctx.newPage()
  const syncRequests: Array<{
    platform?: string
    delivered_items?: Array<{ slot_id?: number; kind: string; title: string; sent_at?: string }>
  }> = []

  await page.addInitScript(() => {
    const RealDate = Date
    const fixed = new RealDate(2026, 11, 7, 14, 0, 0, 0).getTime()
    class MockDate extends RealDate {
      constructor(...args: unknown[]) {
        if (args.length === 0) super(fixed)
        else super(...(args as [number]))
      }
      static now() { return fixed }
    }
    Object.assign(window, { Date: MockDate })

    const win = window as typeof window & {
      androidBridge?: { postMessage: (msg: string) => void }
      webkit?: { messageHandlers?: { bridge?: Record<string, unknown> } }
      Capacitor?: Record<string, unknown>
    }
    win.webkit = undefined
    win.androidBridge = { postMessage: () => {} }
    win.Capacitor = {
      PluginHeaders: [
        { name: 'App', methods: [{ name: 'getInfo', rtype: 'promise' }, { name: 'addListener', rtype: 'callback' }] },
        { name: 'Preferences', methods: [{ name: 'get', rtype: 'promise' }, { name: 'set', rtype: 'promise' }, { name: 'remove', rtype: 'promise' }] },
        {
          name: 'LocalNotifications',
          methods: [
            { name: 'checkPermissions', rtype: 'promise' },
            { name: 'requestPermissions', rtype: 'promise' },
            { name: 'getDeliveredNotifications', rtype: 'promise' },
            { name: 'schedule', rtype: 'promise' },
            { name: 'cancel', rtype: 'promise' },
            { name: 'createChannel', rtype: 'promise' },
            { name: 'addListener', rtype: 'callback' },
          ],
        },
      ],
      nativePromise: async (pluginName: string, method: string) => {
        if (pluginName === 'Preferences' && method === 'get') return { value: null }
        if (pluginName === 'LocalNotifications') {
          if (method === 'checkPermissions') return { display: 'granted' }
          if (method === 'getDeliveredNotifications') {
            return {
              notifications: [
                {
                  id: 10101,
                  title: '今日新主题：机场值机',
                  body: 'Android tray without extra',
                  data: {},
                },
                {
                  id: 10102,
                  title: '今日新主题：餐厅点餐',
                  body: 'Android schedule.at recovery',
                  schedule: { at: '2026-12-07T01:00:00.000Z' },
                },
              ],
            }
          }
          return { notifications: [] }
        }
        return {}
      },
      nativeCallback: () => 'cb-1',
    }
  })

  await mockApp(page)
  const settings = {
    reminder_enabled: true,
    morning_reminder_enabled: true,
    evening_nudge_enabled: true,
    evening_nudge_time: '21:30',
    ai_practice_reminder_enabled: true,
    guide_completed: true,
  }
  await page.route('**/api/v1/user/reminder-settings', (route) => route.fulfill({ json: settings }))
  await page.route('**/api/v1/checkin/reminder-plan', (route) => route.fulfill({
    json: {
      today: '2026-12-07',
      checked_in_today: true,
      streak_day: 1,
      consecutive_checkin_days: 1,
      days_since_last_checkin: 0,
      practiced_ai_today: true,
      reward_seconds: 300,
      next_reward_seconds: 360,
      settings,
      days: [{ date: '2026-12-07', theme_zh: '机场值机', category_zh: '旅行', is_today: true }],
    },
  }))
  await page.route('**/api/v1/checkin/reminder-sync', (route) => {
    syncRequests.push(route.request().postDataJSON() as (typeof syncRequests)[number])
    return route.fulfill({ json: { status: 'ok', scheduled_count: 1 } })
  })

  await page.goto('/')
  await expect.poll(() => syncRequests.length).toBeGreaterThanOrEqual(1)
  const delivered = syncRequests[0].delivered_items ?? []
  const androidItem = delivered.find((d) => d.title === '今日新主题：机场值机')
  const iosItem = delivered.find((d) => d.title === '今日新主题：餐厅点餐')
  expect(androidItem).toBeDefined()
  expect(androidItem?.sent_at).toBeUndefined()
  expect(iosItem?.sent_at).toBe('2026-12-07T01:00:00.000Z')

  await ctx.close()
})

test('ios pure APNs shell uses PushNotifications exclusively without LocalNotifications', async ({ browser }) => {
  const ctx = await browser.newContext()
  const page = await ctx.newPage()
  const apnsTokenUpper = 'A1B2C3D4'.repeat(8)
  const apnsTokenLower = apnsTokenUpper.toLowerCase()

  let savedReminder: Record<string, unknown> | null = null
  const pushTokenPayloads: Array<Record<string, unknown>> = []
  const syncRequests: Array<{
    platform?: string
    permission_state?: string
    scheduled?: unknown[]
  }> = []
  let testPushCalls = 0
  let currentSettings: Record<string, unknown> = {
    reminder_enabled: false,
    morning_reminder_enabled: true,
    reminder_time: '09:00',
    evening_nudge_enabled: true,
    evening_nudge_time: '20:30',
    ai_practice_reminder_enabled: true,
    guide_completed: false,
  }

  await page.addInitScript((tokenHex) => {
    const permStorageKey = '__mock_ios_apns_perm'
    const listeners: Record<string, (data: unknown) => void> = {}
    const pluginCalls: string[] = []
    const win = window as typeof window & {
      __iosPluginCalls?: string[]
      __pushCallbacks?: Record<string, (data: unknown) => void>
      webkit?: { messageHandlers?: { bridge?: Record<string, unknown> } }
      Capacitor?: Record<string, unknown>
    }
    win.__iosPluginCalls = pluginCalls
    win.__pushCallbacks = listeners
    win.webkit = { messageHandlers: { bridge: {} } }
    win.Capacitor = {
      PluginHeaders: [
        { name: 'App', methods: [{ name: 'getInfo', rtype: 'promise' }, { name: 'addListener', rtype: 'callback' }] },
        { name: 'Preferences', methods: [{ name: 'get', rtype: 'promise' }, { name: 'set', rtype: 'promise' }, { name: 'remove', rtype: 'promise' }] },
        {
          name: 'NativeAudio',
          methods: [
            { name: 'setAmbientSession', rtype: 'promise' },
            { name: 'setVoiceSession', rtype: 'promise' },
            { name: 'getMuteState', rtype: 'promise' },
            { name: 'openNotificationSettings', rtype: 'promise' },
            { name: 'getApnsEnvironment', rtype: 'promise' },
            { name: 'addListener', rtype: 'callback' },
          ],
        },
        {
          name: 'PushNotifications',
          methods: [
            { name: 'checkPermissions', rtype: 'promise' },
            { name: 'requestPermissions', rtype: 'promise' },
            { name: 'register', rtype: 'promise' },
            { name: 'unregister', rtype: 'promise' },
            { name: 'addListener', rtype: 'callback' },
          ],
        },
      ],
      nativePromise: async (pluginName: string, method: string) => {
        pluginCalls.push(`${pluginName}.${method}`)
        if (pluginName === 'Preferences' && method === 'get') return { value: null }
        if (pluginName === 'NativeAudio' && method === 'getApnsEnvironment') {
          return { environment: 'production' }
        }
        if (pluginName === 'PushNotifications') {
          if (method === 'checkPermissions') {
            return { receive: window.sessionStorage.getItem(permStorageKey) || 'prompt' }
          }
          if (method === 'requestPermissions') {
            window.sessionStorage.setItem(permStorageKey, 'granted')
            return { receive: 'granted' }
          }
          if (method === 'register') {
            window.setTimeout(() => {
              listeners.registration?.({ value: tokenHex })
            }, 15)
            return {}
          }
        }
        return {}
      },
      nativeCallback: (
        pluginName: string,
        method: string,
        options: { eventName?: string },
        callback: (data: unknown) => void,
      ) => {
        pluginCalls.push(`${pluginName}.${method}`)
        if (pluginName === 'PushNotifications' && method === 'addListener' && options?.eventName) {
          listeners[options.eventName] = callback
        }
        return `cb-${pluginName}-${method}`
      },
    }
  }, apnsTokenUpper)

  await mockApp(page)
  await page.route('**/api/v1/user/reminder-settings', (route) => {
    if (route.request().method() === 'PUT') {
      savedReminder = route.request().postDataJSON() as Record<string, unknown>
      currentSettings = { ...currentSettings, ...savedReminder, guide_completed: true }
      return route.fulfill({ json: currentSettings })
    }
    return route.fulfill({ json: currentSettings })
  })
  await page.route('**/api/v1/checkin/reminder-plan', (route) => route.fulfill({
    json: {
      today: '2026-12-07',
      checked_in_today: false,
      streak_day: 1,
      consecutive_checkin_days: 4,
      days_since_last_checkin: 1,
      practiced_ai_today: false,
      apns_enabled: true,
      reward_seconds: 300,
      next_reward_seconds: 360,
      settings: currentSettings,
      days: [{ date: '2026-12-07', theme_zh: '机场值机', category_zh: '旅行', is_today: true }],
    },
  }))
  await page.route('**/api/v1/checkin/reminder-sync', (route) => {
    syncRequests.push(route.request().postDataJSON() as (typeof syncRequests)[number])
    return route.fulfill({ json: { status: 'ok', scheduled_count: 0 } })
  })
  await page.route('**/api/v1/user/push-token', (route) => {
    pushTokenPayloads.push(route.request().postDataJSON() as Record<string, unknown>)
    return route.fulfill({ json: { status: 'ok', apns_configured: true, remote_push_active: true } })
  })
  await page.route('**/api/v1/user/push-token/test', (route) => {
    testPushCalls++
    return route.fulfill({ json: { ok: true, sent_count: 1, detail: null } })
  })
  await page.route('**/api/v1/feedback/mine', (route) => route.fulfill({
    json: {
      items: [
        {
          id: 42,
          content: '测试反馈内容',
          image_urls: [],
          status: 'pending',
          reward_seconds: 0,
          admin_note: null,
          messages: [
            {
              id: 1,
              sender_role: 'admin',
              content: '已优化，感谢反馈',
              image_urls: [],
              created_at: '2026-12-10T01:00:00Z',
            },
          ],
          user_unread_count: 1,
          admin_unread_count: 0,
          last_sender_role: 'admin',
          last_message_at: '2026-12-10T01:00:00Z',
          created_at: '2026-12-09T10:00:00Z',
          reviewed_at: null,
        },
      ],
      unread_count: 1,
      reward_minutes: 10,
    },
  }))
  await page.route('**/api/v1/feedback/42/read', (route) => route.fulfill({
    json: { ok: true, unread_count: 0 },
  }))

  await page.goto('/')
  const guide = page.getByRole('dialog', { name: '配置每日学习通知' })
  await expect(guide).toBeVisible()
  await guide.getByRole('button', { name: '开启通知并保存' }).click()
  await expect(guide).toHaveCount(0)

  await expect.poll(() => pushTokenPayloads.length).toBeGreaterThanOrEqual(1)
  expect(savedReminder).toMatchObject({ reminder_enabled: true, mark_guide_completed: true })
  expect(pushTokenPayloads[0]).toMatchObject({
    platform: 'ios',
    token: apnsTokenLower,
    apns_env: 'production',
    permission_state: 'granted',
  })
  await expect.poll(() => syncRequests.length).toBeGreaterThanOrEqual(1)
  for (const req of syncRequests) {
    expect(req.platform).toBe('ios')
    expect(req.scheduled ?? []).toEqual([])
  }

  // Navigate to Settings via notification action tap deep link and trigger APNs test push
  await page.evaluate(() => {
    const callbacks = Reflect.get(window, '__pushCallbacks') as Record<string, (d: unknown) => void> | undefined
    callbacks?.pushNotificationActionPerformed?.({
      actionId: 'tap',
      notification: {
        id: 'fb-42',
        data: { kind: 'feedback_reply', route: '/settings?feedback=42' },
      },
    })
  })
  await expect(page).toHaveURL(/\/settings\?feedback=42$/)
  const feedbackDialog = page.getByRole('dialog', { name: '意见反馈' })
  await expect(feedbackDialog).toBeVisible()
  await feedbackDialog.getByRole('button', { name: '关闭' }).click()
  await expect(feedbackDialog).toHaveCount(0)

  await page.getByRole('button', { name: /打卡提醒/ }).click()
  const reminderDialog = page.getByRole('dialog', { name: '打卡提醒' })
  await expect(reminderDialog).toBeVisible()
  await reminderDialog.getByRole('button', { name: '发送测试通知' }).click()
  await expect.poll(() => testPushCalls).toBe(1)
  await expect(page.getByText('已发送远程测试推送，请留意系统通知栏')).toBeVisible()

  const pluginCalls = await page.evaluate(() => Reflect.get(window, '__iosPluginCalls') as string[])
  expect(pluginCalls).toContain('PushNotifications.requestPermissions')
  expect(pluginCalls).toContain('PushNotifications.register')
  expect(pluginCalls.some((c) => c.startsWith('LocalNotifications.'))).toBe(false)

  await ctx.close()
})

for (const theme of ['light', 'dark'] as const) {
  for (const width of [360, 390, 1440] as const) {
    test(`settings page and reminder modal fit without clipping at ${width}px in ${theme}`, async ({ page }) => {
      await mockApp(page)
      await page.addInitScript((appearance) => localStorage.setItem('easyspeak_theme', appearance), theme)
      await page.route('**/api/v1/checkin/reminder-plan', (route) => route.fulfill({
        json: {
          today: '2026-12-07',
          checked_in_today: false,
          streak_day: 1,
          consecutive_checkin_days: 3,
          days_since_last_checkin: 1,
          practiced_ai_today: false,
          reward_seconds: 300,
          next_reward_seconds: 360,
          settings: {
            reminder_enabled: true,
            morning_reminder_enabled: true,
            reminder_time: '09:00',
            evening_nudge_enabled: true,
            evening_nudge_time: '20:30',
            ai_practice_reminder_enabled: true,
            guide_completed: true,
          },
          days: [],
        },
      }))
      await page.setViewportSize({ width, height: 844 })
      await page.goto('/settings')

      await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
      const logoutBtn = page.getByRole('button', { name: '退出登录' })
      await expect(logoutBtn).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true)

      const clippedPageButtons = await page.locator('button:visible').evaluateAll((elements) => (
        elements
          .filter((el) => !!el.textContent?.trim() && el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 2)
          .map((el) => el.textContent?.trim())
      ))
      expect(clippedPageButtons).toEqual([])

      const contrastRatio = await logoutBtn.evaluate((button) => {
        const rgb = (color: string) => (color.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number)
        const luminance = (color: string) => rgb(color).map((value) => {
          const channel = value / 255
          return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
        }).reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0)
        const styles = getComputedStyle(button)
        const l1 = luminance(styles.color)
        const l2 = luminance(styles.backgroundColor)
        return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
      })
      expect(contrastRatio).toBeGreaterThan(4.5)

      await page.getByRole('button', { name: /打卡提醒/ }).click()
      const dialog = page.getByRole('dialog', { name: '打卡提醒' })
      await expect(dialog).toBeVisible()
      await expect(dialog.getByRole('button', { name: '发送测试通知' })).toBeVisible()
      const clippedDialogButtons = await dialog.locator('button:visible').evaluateAll((elements) => (
        elements
          .filter((el) => !!el.textContent?.trim() && el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 2)
          .map((el) => el.textContent?.trim())
      ))
      expect(clippedDialogButtons).toEqual([])
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true)
    })
  }
}

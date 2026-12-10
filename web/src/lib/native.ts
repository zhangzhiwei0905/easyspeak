/** Capacitor 原生壳集成。Web 端（浏览器/PWA）全部为 no-op。
 *
 * 1. 凭证恢复：iOS 可能回收 WKWebView 的 localStorage，启动时从原生
 *    Preferences（UserDefaults/SharedPreferences）回填，见 api.ts 的镜像写入。
 * 2. Android 返回键：react-router 的 history 会在 state.idx 记录栈深，
 *    不在栈底则后退，在栈底退出应用。
 */
import { Capacitor } from '@capacitor/core'
import { App as CapApp } from '@capacitor/app'
import { LocalNotifications } from '@capacitor/local-notifications'
import { Preferences } from '@capacitor/preferences'
import { storage } from './api'
import { initIosPushNotifications, reportDeliveredNotification, syncReminderSchedule } from './reminders'

async function restoreCredentials() {
  if (!storage.getToken()) {
    const { value } = await Preferences.get({ key: 'easyspeak_token' })
    if (value) storage.setToken(value)
  }
  if (!storage.getAccessCode()) {
    const { value } = await Preferences.get({ key: 'easyspeak_access_code' })
    if (value) storage.setAccessCode(value)
  }
  if (!storage.getPhone()) {
    const { value } = await Preferences.get({ key: 'easyspeak_phone' })
    if (value) storage.setPhone(value)
  }
}

/** main.tsx 在首帧渲染前 await：晚了会与 ensureAuth 竞态，闪出登录门 */
export async function initNative(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return
  await restoreCredentials()

  if (Capacitor.getPlatform() === 'ios' && Capacitor.isPluginAvailable('PushNotifications')) {
    initIosPushNotifications()
  }

  if (Capacitor.getPlatform() === 'android' && Capacitor.isPluginAvailable('LocalNotifications')) {
    void LocalNotifications.addListener('localNotificationReceived', (notification) => {
      void reportDeliveredNotification(notification)
    })
    void LocalNotifications.addListener('localNotificationActionPerformed', (event) => {
      void reportDeliveredNotification(event.notification)
      const route = typeof event.notification?.extra?.route === 'string'
        ? event.notification.extra.route
        : '/'
      window.dispatchEvent(new CustomEvent('easyspeak:navigate', { detail: { route } }))
    })
  }

  CapApp.addListener('appStateChange', ({ isActive }) => {
    if (isActive && storage.getToken()) {
      void syncReminderSchedule()
    }
  })

  CapApp.addListener('backButton', () => {
    const idx = (window.history.state as { idx?: number } | null)?.idx
    const atHomeRoot = window.location.pathname === '/'
    const canGoBack = !atHomeRoot && (idx !== undefined ? idx > 0 : window.history.length > 1)
    if (canGoBack) {
      window.history.back()
    } else {
      CapApp.exitApp()
    }
  })
}

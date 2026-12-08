import { Capacitor } from '@capacitor/core'
import { api } from './api'
import type { AppDownloadsResponse } from '../types/api'

export const DEFAULT_ANDROID_APK_URL = 'https://easyspeak.amazingzz.xyz/downloads/easyspeak-latest.apk'
export const DEFAULT_IOS_TESTFLIGHT_URL = 'https://testflight.apple.com/join/Cn6PTJf7'

export const DEFAULT_APP_DOWNLOADS: AppDownloadsResponse = {
  android: {
    url: DEFAULT_ANDROID_APK_URL,
    latest_version: null,
    notes: '',
    channel: 'apk',
  },
  ios: {
    url: DEFAULT_IOS_TESTFLIGHT_URL,
    latest_version: null,
    notes: '',
    channel: 'testflight',
  },
}

let cachedDownloads: AppDownloadsResponse | null = null
let inflightDownloads: Promise<AppDownloadsResponse> | null = null

/** 仅网页端（含桌面与移动浏览器）显示下载入口；原生 Android/iOS App 隐藏。 */
export function isWebAppDownloadVisible(): boolean {
  return !__MOBILE_BUILD__ && !Capacitor.isNativePlatform()
}

export type WebDeviceOS = 'ios' | 'android' | 'desktop'

export function detectWebDeviceOS(): WebDeviceOS {
  if (typeof navigator === 'undefined') return 'desktop'
  const ua = navigator.userAgent || ''
  if (/android/i.test(ua)) return 'android'
  if (/iphone|ipad|ipod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) {
    return 'ios'
  }
  return 'desktop'
}

export async function fetchAppDownloads(): Promise<AppDownloadsResponse> {
  if (cachedDownloads) return cachedDownloads
  if (!inflightDownloads) {
    inflightDownloads = api
      .get<AppDownloadsResponse>('/app/downloads')
      .then((res) => {
        if (res?.android?.url && res?.ios?.url) {
          cachedDownloads = res
          return res
        }
        return DEFAULT_APP_DOWNLOADS
      })
      .catch(() => DEFAULT_APP_DOWNLOADS)
      .finally(() => {
        inflightDownloads = null
      })
  }
  return inflightDownloads
}

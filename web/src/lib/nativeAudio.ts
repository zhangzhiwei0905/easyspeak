import { App } from '@capacitor/app'
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core'

interface MuteStateResult {
  muted: boolean
  ringerMode?: number
}

interface NativeAudioPlugin {
  setAmbientSession(): Promise<void>
  setVoiceSession(): Promise<void>
  getMuteState(): Promise<MuteStateResult>
  openNotificationSettings(): Promise<{ opened?: boolean }>
  getApnsEnvironment?: () => Promise<{ environment?: 'sandbox' | 'production' }>
  addListener(
    eventName: 'muteStateChanged',
    listenerFunc: (state: MuteStateResult) => void,
  ): Promise<PluginListenerHandle>
}

const NativeAudio = registerPlugin<NativeAudioPlugin>('NativeAudio')

let deviceRingerMuted = false
const muteListeners = new Set<(muted: boolean) => void>()
const iosAudioSessionRefreshListeners = new Set<() => void>()

function setDeviceRingerMuted(muted: boolean) {
  if (deviceRingerMuted === muted) return
  deviceRingerMuted = muted
  muteListeners.forEach((listener) => listener(muted))
}

function notifyIOSAudioSessionRefresh() {
  iosAudioSessionRefreshListeners.forEach((listener) => {
    try {
      listener()
    } catch {
      /* ignore */
    }
  })
}

function syncAndroidMuteState() {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') return
  void NativeAudio.getMuteState()
    .then((res) => {
      if (typeof res?.muted === 'boolean') setDeviceRingerMuted(res.muted)
    })
    .catch(() => {})
}

if (typeof window !== 'undefined' && Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
  syncAndroidMuteState()
  void NativeAudio.addListener('muteStateChanged', (state) => {
    if (typeof state?.muted === 'boolean') setDeviceRingerMuted(state.muted)
  }).catch(() => {})
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') syncAndroidMuteState()
    })
  }
}

if (typeof window !== 'undefined' && Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'ios') {
  void App.addListener('appStateChange', ({ isActive }) => {
    if (isActive) notifyIOSAudioSessionRefresh()
  }).catch(() => {})
}

export function isDeviceMuted(): boolean {
  return deviceRingerMuted
}

export function subscribeDeviceMute(listener: (muted: boolean) => void): () => void {
  muteListeners.add(listener)
  return () => {
    muteListeners.delete(listener)
  }
}

export function subscribeIOSAudioSessionRefresh(listener: () => void): () => void {
  iosAudioSessionRefreshListeners.add(listener)
  return () => {
    iosAudioSessionRefreshListeners.delete(listener)
  }
}

export function restoreAmbientAudioSession(): void {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'ios') return
  void NativeAudio.setAmbientSession()
    .catch(() => {})
    .finally(() => {
      notifyIOSAudioSessionRefresh()
    })
}

export function activateVoiceAudioSession(): void {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'ios') return
  void NativeAudio.setVoiceSession().catch(() => {})
}

export async function openNativeNotificationSettings(): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false
  try {
    const res = await NativeAudio.openNotificationSettings()
    if (res?.opened) return true
  } catch {
    /* Fallback for 0.28.2(8) OTA shell before native plugin rebuild */
  }
  if (typeof document !== 'undefined') {
    const platform = Capacitor.getPlatform()
    const href = platform === 'ios'
      ? 'app-settings:'
      : 'intent:#Intent;action=android.settings.APP_NOTIFICATION_SETTINGS;S.android.provider.extra.APP_PACKAGE=xyz.amazingzz.easyspeak;end'
    try {
      const anchor = document.createElement('a')
      anchor.href = href
      anchor.target = '_blank'
      anchor.rel = 'noopener'
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      return true
    } catch {
      return false
    }
  }
  return false
}

export async function getIosApnsEnvironment(): Promise<'sandbox' | 'production'> {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'ios') return 'production'
  try {
    const res = await NativeAudio.getApnsEnvironment?.()
    if (res?.environment === 'sandbox' || res?.environment === 'production') {
      return res.environment
    }
  } catch {
    /* Fallback to production for shells before native rebuild */
  }
  return 'production'
}

export function isIOSAudioEnv(): boolean {
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'ios') return true
  if (typeof navigator === 'undefined') return false
  const ua = navigator.userAgent || ''
  if (/iPhone|iPad|iPod/i.test(ua)) return true
  // iPadOS Safari reports MacIntel with touch points
  return navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1
}

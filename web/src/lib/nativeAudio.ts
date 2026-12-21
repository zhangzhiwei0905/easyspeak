import { App } from '@capacitor/app'
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import type { AudioRouteKind } from '../types/api'

interface MuteStateResult {
  muted: boolean
  ringerMode?: number
  outputVolume?: number
  mediaMuted?: boolean
  mediaVolume?: number
  mediaMaxVolume?: number
}

interface MediaVolumeEventResult {
  outputVolume?: number
  mediaMuted?: boolean
}

interface PlaybackSessionResult extends MediaVolumeEventResult {
  configured?: boolean
  route?: AudioRouteKind | string
}

interface RouteStateResult {
  route?: AudioRouteKind | string
  voiceSessionConfigCount?: number
}

interface AudioSessionEventResult {
  reason?: string
  route?: AudioRouteKind | string
  count?: number
}

interface NativeAudioPlugin {
  setAmbientSession(options?: { notifyOthers?: boolean }): Promise<MediaVolumeEventResult | void>
  setPlaybackSession?: () => Promise<PlaybackSessionResult | void>
  setVoiceSession(): Promise<{
    configured?: boolean
    count?: number
    route?: AudioRouteKind | string
    voiceAecSupported?: boolean
  } | void>
  getAudioRoute?: () => Promise<RouteStateResult>
  getMuteState(): Promise<MuteStateResult>
  openNotificationSettings(): Promise<{ opened?: boolean }>
  getApnsEnvironment?: () => Promise<{ environment?: 'sandbox' | 'production' }>
  addListener(
    eventName: 'muteStateChanged',
    listenerFunc: (state: MuteStateResult) => void,
  ): Promise<PluginListenerHandle>
  addListener(
    eventName: 'mediaVolumeChanged',
    listenerFunc: (state: MediaVolumeEventResult) => void,
  ): Promise<PluginListenerHandle>
  addListener(
    eventName: 'audioRouteChanged',
    listenerFunc: (state: RouteStateResult) => void,
  ): Promise<PluginListenerHandle>
  addListener(
    eventName: 'audioSessionEvent',
    listenerFunc: (state: AudioSessionEventResult) => void,
  ): Promise<PluginListenerHandle>
}

const NativeAudio = registerPlugin<NativeAudioPlugin>('NativeAudio')

const VALID_ROUTES = new Set<AudioRouteKind>([
  'speaker',
  'receiver',
  'wired_headset',
  'bluetooth_hfp',
  'bluetooth_a2dp',
  'unknown',
])

function normalizeAudioRoute(value?: string | null): AudioRouteKind {
  return value && VALID_ROUTES.has(value as AudioRouteKind) ? (value as AudioRouteKind) : 'unknown'
}

let deviceRingerMuted = false
let nativeMediaMuted: boolean | null = null
let nativeOutputVolume: number | null = null
let nativePlaybackSessionSupported: boolean | null = null
let pendingAmbientRestore: Promise<void> | null = null
let currentAudioRoute: AudioRouteKind = 'unknown'
let voiceSessionConfigCount = 0
let nativeVoiceAecActive = false
let refreshReasons: string[] = []
const muteListeners = new Set<(muted: boolean) => void>()
const routeListeners = new Set<(route: AudioRouteKind) => void>()
const voiceAecListeners = new Set<(active: boolean) => void>()
const iosAudioSessionRefreshListeners = new Set<(reason?: string) => void>()

function setNativeVoiceAecActive(active: boolean) {
  if (nativeVoiceAecActive === active) return
  nativeVoiceAecActive = active
  voiceAecListeners.forEach((listener) => listener(active))
}

function applyNativeMediaVolume(payload?: MediaVolumeEventResult | null) {
  if (!payload || typeof payload !== 'object') return
  if (typeof payload.outputVolume === 'number' && Number.isFinite(payload.outputVolume)) {
    nativeOutputVolume = payload.outputVolume
  }
  if (typeof payload.mediaMuted === 'boolean') {
    nativeMediaMuted = payload.mediaMuted
  } else if (typeof payload.outputVolume === 'number' && Number.isFinite(payload.outputVolume)) {
    nativeMediaMuted = payload.outputVolume <= 0.001
  }
}

function setDeviceRingerMuted(muted: boolean) {
  if (deviceRingerMuted === muted) return
  deviceRingerMuted = muted
  muteListeners.forEach((listener) => listener(muted))
}

function setAudioRoute(route: AudioRouteKind) {
  if (currentAudioRoute === route) return
  currentAudioRoute = route
  routeListeners.forEach((listener) => listener(route))
}

function recordRefreshReason(reason: string) {
  const cleaned = reason.toLowerCase().replace(/[^a-z0-9_.-]/g, '_').slice(0, 32)
  if (!cleaned || refreshReasons.includes(cleaned)) return
  refreshReasons = [...refreshReasons, cleaned].slice(-16)
}

function notifyIOSAudioSessionRefresh(reason = 'app_resume') {
  iosAudioSessionRefreshListeners.forEach((listener) => {
    try {
      listener(reason)
    } catch {
      /* ignore */
    }
  })
}

function syncAudioRoute() {
  if (!Capacitor.isNativePlatform()) return
  void NativeAudio.getAudioRoute?.()
    .then((res) => {
      if (typeof res?.route === 'string') setAudioRoute(normalizeAudioRoute(res.route))
      if (typeof res?.voiceSessionConfigCount === 'number') {
        voiceSessionConfigCount = Math.max(voiceSessionConfigCount, res.voiceSessionConfigCount)
      }
    })
    .catch(() => {})
}

function syncAndroidMuteState() {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') return
  void NativeAudio.getMuteState()
    .then((res) => {
      if (typeof res?.muted === 'boolean') setDeviceRingerMuted(res.muted)
      applyNativeMediaVolume(res)
    })
    .catch(() => {})
}

function syncIOSMediaVolume() {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'ios') return
  void NativeAudio.getMuteState()
    .then((res) => {
      applyNativeMediaVolume(res)
    })
    .catch(() => {})
}

if (typeof window !== 'undefined' && Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
  syncAndroidMuteState()
  syncAudioRoute()
  void NativeAudio.addListener('muteStateChanged', (state) => {
    if (typeof state?.muted === 'boolean') setDeviceRingerMuted(state.muted)
    applyNativeMediaVolume(state)
  }).catch(() => {})
  void NativeAudio.addListener('audioRouteChanged', (state) => {
    setAudioRoute(normalizeAudioRoute(state?.route))
  }).catch(() => {})
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        syncAndroidMuteState()
        syncAudioRoute()
      }
    })
  }
}

if (typeof window !== 'undefined' && Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'ios') {
  syncAudioRoute()
  syncIOSMediaVolume()
  void NativeAudio.addListener('mediaVolumeChanged', (state) => {
    applyNativeMediaVolume(state)
  }).catch(() => {})
  void NativeAudio.addListener('audioRouteChanged', (state) => {
    setAudioRoute(normalizeAudioRoute(state?.route))
  }).catch(() => {})
  void NativeAudio.addListener('audioSessionEvent', (state) => {
    if (state?.reason) recordRefreshReason(state.reason)
    if (typeof state?.route === 'string') setAudioRoute(normalizeAudioRoute(state.route))
    if (typeof state?.count === 'number') {
      voiceSessionConfigCount = Math.max(voiceSessionConfigCount, state.count)
    }
    if (state?.reason === 'interruption_ended' || state?.reason === 'media_services_reset') {
      notifyIOSAudioSessionRefresh(state.reason)
    }
  }).catch(() => {})
  void App.addListener('appStateChange', ({ isActive }) => {
    if (isActive) {
      syncAudioRoute()
      syncIOSMediaVolume()
      notifyIOSAudioSessionRefresh('app_resume')
    }
  }).catch(() => {})
}

export function isDeviceMuted(): boolean {
  return deviceRingerMuted
}

export function isNativeMediaMuted(): boolean {
  return nativeMediaMuted === true
}

export function hasNativeMediaVolumeSensor(): boolean {
  return nativeMediaMuted !== null
}

export function getNativeAudioRoute(): AudioRouteKind {
  return currentAudioRoute
}

export function isNativeVoiceAecActive(): boolean {
  return nativeVoiceAecActive
}

export function subscribeNativeVoiceAec(listener: (active: boolean) => void): () => void {
  voiceAecListeners.add(listener)
  return () => {
    voiceAecListeners.delete(listener)
  }
}

export function subscribeAudioRoute(listener: (route: AudioRouteKind) => void): () => void {
  routeListeners.add(listener)
  return () => {
    routeListeners.delete(listener)
  }
}

export function getVoiceSessionStats(): { voiceSessionConfigCount: number; refreshReasons: string[] } {
  return {
    voiceSessionConfigCount,
    refreshReasons: [...refreshReasons],
  }
}

export function resetVoiceSessionStats(): void {
  refreshReasons = []
}

export function subscribeDeviceMute(listener: (muted: boolean) => void): () => void {
  muteListeners.add(listener)
  return () => {
    muteListeners.delete(listener)
  }
}

export function subscribeIOSAudioSessionRefresh(listener: (reason?: string) => void): () => void {
  iosAudioSessionRefreshListeners.add(listener)
  return () => {
    iosAudioSessionRefreshListeners.delete(listener)
  }
}

export interface PlaybackAudioSessionState {
  mediaMuted: boolean | null
  outputVolume: number | null
  nativeSupported: boolean
}

export function activatePlaybackAudioSession(): Promise<PlaybackAudioSessionState> {
  if (!Capacitor.isNativePlatform() || nativePlaybackSessionSupported === false) {
    return Promise.resolve({
      mediaMuted: nativeMediaMuted,
      outputVolume: nativeOutputVolume,
      nativeSupported: false,
    })
  }
  const invoke = NativeAudio.setPlaybackSession?.()
  if (!invoke) {
    nativePlaybackSessionSupported = false
    return Promise.resolve({
      mediaMuted: nativeMediaMuted,
      outputVolume: nativeOutputVolume,
      nativeSupported: false,
    })
  }
  const callPromise = invoke
    .then((res) => {
      nativePlaybackSessionSupported = true
      if (res && typeof res === 'object') {
        applyNativeMediaVolume(res)
        if (typeof res.route === 'string') setAudioRoute(normalizeAudioRoute(res.route))
      }
      return {
        mediaMuted: nativeMediaMuted,
        outputVolume: nativeOutputVolume,
        nativeSupported: true,
      }
    })
    .catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err ?? '')
      if (/not implemented|unimplemented/i.test(msg)) {
        nativePlaybackSessionSupported = false
      }
      return {
        mediaMuted: nativeMediaMuted,
        outputVolume: nativeOutputVolume,
        nativeSupported: false,
      }
    })
  return Promise.race([
    callPromise,
    new Promise<PlaybackAudioSessionState>((resolve) => {
      window.setTimeout(() => {
        resolve({
          mediaMuted: nativeMediaMuted,
          outputVolume: nativeOutputVolume,
          nativeSupported: nativePlaybackSessionSupported === true,
        })
      }, 250)
    }),
  ])
}

export function waitForPendingAmbientRestore(): Promise<void> {
  const pending = pendingAmbientRestore
  if (!pending) return Promise.resolve()
  return Promise.race([
    pending,
    new Promise<void>((resolve) => { window.setTimeout(resolve, 150) }),
  ])
}

export function restoreAmbientAudioSession(opts?: { notifyOthers?: boolean }): Promise<void> {
  if (!Capacitor.isNativePlatform()) {
    return Promise.resolve()
  }
  const platform = Capacitor.getPlatform()
  if (platform === 'android') {
    setNativeVoiceAecActive(false)
    return Promise.resolve(NativeAudio.setAmbientSession())
      .then(() => {})
      .catch(() => {})
  }
  if (platform !== 'ios') {
    return Promise.resolve()
  }
  const shouldNotifyRefresh = opts?.notifyOthers !== false
  const call = opts ? NativeAudio.setAmbientSession({ notifyOthers: opts.notifyOthers }) : NativeAudio.setAmbientSession()
  const promise = Promise.resolve(call)
    .then((res) => {
      if (res && typeof res === 'object') applyNativeMediaVolume(res)
    })
    .catch(() => {})
    .finally(() => {
      if (pendingAmbientRestore === promise) pendingAmbientRestore = null
      if (shouldNotifyRefresh) notifyIOSAudioSessionRefresh('restore_ambient')
    })
  pendingAmbientRestore = promise
  return promise
}

export function activateVoiceAudioSession(reason = 'call_start'): void {
  if (!Capacitor.isNativePlatform()) return
  const platform = Capacitor.getPlatform()
  if (platform !== 'ios' && platform !== 'android') return
  recordRefreshReason(reason)
  void NativeAudio.setVoiceSession()
    .then((res) => {
      if (res && typeof res === 'object') {
        if (typeof res.route === 'string') setAudioRoute(normalizeAudioRoute(res.route))
        if (typeof res.count === 'number') {
          voiceSessionConfigCount = Math.max(voiceSessionConfigCount, res.count)
        }
        if (platform === 'android') {
          setNativeVoiceAecActive(res.configured === true)
        }
      } else if (platform === 'android') {
        setNativeVoiceAecActive(false)
      }
    })
    .catch(() => {
      if (platform === 'android') setNativeVoiceAecActive(false)
    })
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

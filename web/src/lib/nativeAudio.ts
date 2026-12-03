import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import { getAudioSettings } from './audioSettings'

interface MuteStateResult {
  muted: boolean
  ringerMode?: number
}

interface NativeAudioPlugin {
  setAmbientSession(): Promise<void>
  getMuteState(): Promise<MuteStateResult>
  addListener(
    eventName: 'muteStateChanged',
    listenerFunc: (state: MuteStateResult) => void,
  ): Promise<PluginListenerHandle>
}

const NativeAudio = registerPlugin<NativeAudioPlugin>('NativeAudio')

let deviceRingerMuted = false
const muteListeners = new Set<(muted: boolean) => void>()

function setDeviceRingerMuted(muted: boolean) {
  if (deviceRingerMuted === muted) return
  deviceRingerMuted = muted
  muteListeners.forEach((listener) => listener(muted))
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

export function isDeviceMuted(): boolean {
  return deviceRingerMuted && getAudioSettings().followSystemMute
}

export function subscribeDeviceMute(listener: (muted: boolean) => void): () => void {
  muteListeners.add(listener)
  return () => {
    muteListeners.delete(listener)
  }
}

export function restoreAmbientAudioSession(): void {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'ios') return
  void NativeAudio.setAmbientSession().catch(() => {})
}

export function isIOSAudioEnv(): boolean {
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'ios') return true
  if (typeof navigator === 'undefined') return false
  const ua = navigator.userAgent || ''
  if (/iPhone|iPad|iPod/i.test(ua)) return true
  // iPadOS Safari reports MacIntel with touch points
  return navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1
}

import { Capacitor } from '@capacitor/core'
import { Preferences } from '@capacitor/preferences'

export interface AudioSettings {
  sfxEnabled: boolean
  sfxVolume: number
  masterVolume: number
  followSystemMute: boolean
}

const STORAGE_KEY = 'easyspeak_audio_settings'
const NATIVE_SHELL = Capacitor.isNativePlatform()

export const DEFAULT_AUDIO_SETTINGS: AudioSettings = {
  sfxEnabled: true,
  sfxVolume: 0.6,
  masterVolume: 0.85,
  followSystemMute: true,
}

function clampUnit(value: unknown, fallback: number): number {
  const num = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(num)) return fallback
  return Math.max(0, Math.min(1, num))
}

function normalizeSettings(raw: Partial<AudioSettings> | null | undefined): AudioSettings {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_AUDIO_SETTINGS }
  return {
    sfxEnabled: typeof raw.sfxEnabled === 'boolean' ? raw.sfxEnabled : DEFAULT_AUDIO_SETTINGS.sfxEnabled,
    sfxVolume: clampUnit(raw.sfxVolume, DEFAULT_AUDIO_SETTINGS.sfxVolume),
    masterVolume: clampUnit(raw.masterVolume, DEFAULT_AUDIO_SETTINGS.masterVolume),
    followSystemMute:
      typeof raw.followSystemMute === 'boolean'
        ? raw.followSystemMute
        : DEFAULT_AUDIO_SETTINGS.followSystemMute,
  }
}

function readFromLocalStorage(): AudioSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return { ...DEFAULT_AUDIO_SETTINGS }
    return normalizeSettings(JSON.parse(raw) as Partial<AudioSettings>)
  } catch {
    return { ...DEFAULT_AUDIO_SETTINGS }
  }
}

let currentSettings: AudioSettings = readFromLocalStorage()
const listeners = new Set<(settings: AudioSettings) => void>()

function emit() {
  listeners.forEach((listener) => listener(currentSettings))
}

function persist(settings: AudioSettings) {
  const serialized = JSON.stringify(settings)
  try {
    localStorage.setItem(STORAGE_KEY, serialized)
  } catch {
    /* ignore storage quota errors */
  }
  if (NATIVE_SHELL) {
    void Preferences.set({ key: STORAGE_KEY, value: serialized }).catch(() => {})
  }
}

if (NATIVE_SHELL) {
  let hasLocal = false
  try {
    hasLocal = localStorage.getItem(STORAGE_KEY) !== null
  } catch {
    hasLocal = false
  }
  if (!hasLocal) {
    void Preferences.get({ key: STORAGE_KEY })
      .then(({ value }) => {
        if (!value) return
        const parsed = normalizeSettings(JSON.parse(value) as Partial<AudioSettings>)
        currentSettings = parsed
        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(parsed))
        } catch {
          /* ignore */
        }
        emit()
      })
      .catch(() => {})
  }
}

export function getAudioSettings(): AudioSettings {
  return currentSettings
}

export function updateAudioSettings(patch: Partial<AudioSettings>): AudioSettings {
  currentSettings = normalizeSettings({ ...currentSettings, ...patch })
  persist(currentSettings)
  emit()
  return currentSettings
}

export function subscribeAudioSettings(listener: (settings: AudioSettings) => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

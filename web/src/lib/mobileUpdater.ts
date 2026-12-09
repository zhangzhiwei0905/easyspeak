/** Self-hosted Capacitor OTA hot-update & native APK/TestFlight upgrade coordinator. */
import { App } from '@capacitor/app'
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import { CapacitorUpdater } from '@capgo/capacitor-updater'
import { API_BASE, setClientVersionMeta, storage } from './api'
import { LATEST_CHANGELOG } from './changelog'
import { toast } from './toast'
import type { AppUpdateCheckResponse } from '../types/api'

interface DownloadProgressEvent {
  percent: number
}

interface NativeUpdaterPlugin {
  downloadAndInstallApk(options: { url: string; sha256?: string }): Promise<{ status: string }>
  addListener(
    eventName: 'downloadProgress',
    listenerFunc: (event: DownloadProgressEvent) => void,
  ): Promise<PluginListenerHandle>
}

const NativeUpdater = registerPlugin<NativeUpdaterPlugin>('NativeUpdater')

const CHECK_THROTTLE_MS = 10 * 60 * 1000
const INITIAL_CHECK_DELAY_MS = 1500

export type MobileUpdateStatus =
  | 'idle'
  | 'checking'
  | 'up_to_date'
  | 'downloading'
  | 'ota_ready'
  | 'native_available'
  | 'installing'
  | 'error'

export interface MobileUpdateState {
  status: MobileUpdateStatus
  platform: 'ios' | 'android' | 'web'
  nativeVersion: string | null
  nativeBuild: number | null
  bundleVersion: string | null
  targetVersion: string | null
  notes: string
  mandatory: boolean
  downloadPercent: number | null
  bundleId: string | null
  nativeUrl: string | null
  nativeSha256: string | null
  dismissed: boolean
  error: string | null
}

let state: MobileUpdateState = {
  status: 'idle',
  platform: 'web',
  nativeVersion: null,
  nativeBuild: null,
  bundleVersion: null,
  targetVersion: null,
  notes: '',
  mandatory: false,
  downloadPercent: null,
  bundleId: null,
  nativeUrl: null,
  nativeSha256: null,
  dismissed: false,
  error: null,
}

let listeners: Array<(next: MobileUpdateState) => void> = []
let initialized = false
let inFlightCheck: Promise<MobileUpdateState> | null = null
let lastCheckAt = 0

function patchState(patch: Partial<MobileUpdateState>) {
  state = { ...state, ...patch }
  listeners.forEach((fn) => fn(state))
}

export function isNativeMobile(): boolean {
  return Capacitor.isNativePlatform()
}

export function getMobileUpdateState(): MobileUpdateState {
  return state
}

export function subscribeMobileUpdate(listener: (next: MobileUpdateState) => void): () => void {
  listeners.push(listener)
  listener(state)
  return () => {
    listeners = listeners.filter((item) => item !== listener)
  }
}

async function readLocalVersions(): Promise<{
  platform: 'ios' | 'android'
  nativeVersion: string
  nativeBuild: number
  bundleVersion: string | null
}> {
  const platform = Capacitor.getPlatform() === 'ios' ? 'ios' : 'android'
  const appInfo = await App.getInfo()
  const nativeVersion = appInfo.version || '0.0.0'
  const parsedBuild = Number.parseInt(appInfo.build || '0', 10)
  const nativeBuild = Number.isFinite(parsedBuild) ? parsedBuild : 0

  let bundleVersion: string | null = null
  try {
    const current = await CapacitorUpdater.current()
    if (current?.bundle?.id && current.bundle.id !== 'builtin' && current.bundle.version) {
      bundleVersion = current.bundle.version
    }
  } catch {
    // Ignore current() failures before plugin warms up
  }
  return { platform, nativeVersion, nativeBuild, bundleVersion }
}

async function pruneOldBundles(keepIds: Set<string>) {
  try {
    const { bundles } = await CapacitorUpdater.list()
    for (const bundle of bundles) {
      if (bundle.id !== 'builtin' && !keepIds.has(bundle.id)) {
        await CapacitorUpdater.delete({ id: bundle.id }).catch(() => {})
      }
    }
  } catch {
    // Best-effort cleanup
  }
}

export function initMobileUpdater(): void {
  if (initialized || !isNativeMobile()) return
  initialized = true

  void CapacitorUpdater.notifyAppReady().catch(() => {})
  void readLocalVersions()
    .then(({ platform, nativeVersion, nativeBuild, bundleVersion }) => {
      const otaVersion = bundleVersion || LATEST_CHANGELOG.version
      setClientVersionMeta({ nativeVersion, nativeBuild, otaVersion })
      patchState({ platform, nativeVersion, nativeBuild, bundleVersion: otaVersion })
    })
    .catch(() => {})

  window.setTimeout(() => {
    void checkForMobileUpdate({ silent: true, throttled: false })
  }, INITIAL_CHECK_DELAY_MS)

  void App.addListener('appStateChange', ({ isActive }) => {
    if (isActive) {
      void checkForMobileUpdate({ silent: true, throttled: true })
    }
  }).catch(() => {})
}

export async function checkForMobileUpdate(
  opts: { silent?: boolean; throttled?: boolean } = {},
): Promise<MobileUpdateState> {
  if (!isNativeMobile()) return state
  if (inFlightCheck) return inFlightCheck
  if (opts.throttled && Date.now() - lastCheckAt < CHECK_THROTTLE_MS) {
    return state
  }

  inFlightCheck = (async () => {
    lastCheckAt = Date.now()
    const silent = opts.silent !== false
    if (!silent) {
      patchState({ status: 'checking', error: null })
    }

    try {
      const { platform, nativeVersion, nativeBuild, bundleVersion } = await readLocalVersions()
      const reportedOta = bundleVersion || LATEST_CHANGELOG.version
      setClientVersionMeta({ nativeVersion, nativeBuild, otaVersion: reportedOta })
      patchState({ platform, nativeVersion, nativeBuild, bundleVersion })

      const params = new URLSearchParams({
        platform,
        native_version: nativeVersion,
        native_build: String(nativeBuild),
      })
      if (bundleVersion) {
        params.set('bundle_version', bundleVersion)
      }

      const headers: Record<string, string> = {
        'X-Client-App-Version': LATEST_CHANGELOG.version,
      }
      const token = storage.getToken()
      if (token) headers.Authorization = `Bearer ${token}`

      const resp = await fetch(`${API_BASE}/app/update-check?${params.toString()}`, {
        cache: 'no-store',
        headers,
      })
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status}`)
      }
      const data = (await resp.json()) as AppUpdateCheckResponse

      if (data.action === 'ota_update' && data.ota) {
        const ota = data.ota
        const { bundles } = await CapacitorUpdater.list().catch(() => ({ bundles: [] }))
        let staged = bundles.find(
          (item) => item.version === ota.version && item.status !== 'error',
        )

        if (!staged) {
          patchState({
            status: 'downloading',
            targetVersion: ota.version,
            notes: ota.notes || '',
            mandatory: ota.mandatory,
            downloadPercent: null,
            error: null,
          })
          staged = await CapacitorUpdater.download({
            url: ota.url,
            version: ota.version,
            checksum: ota.sha256,
          })
        }

        await CapacitorUpdater.next({ id: staged.id })
        const keepIds = new Set<string>([staged.id])
        try {
          const cur = await CapacitorUpdater.current()
          if (cur?.bundle?.id) keepIds.add(cur.bundle.id)
        } catch {
          // ignore
        }
        await pruneOldBundles(keepIds)

        patchState({
          status: 'ota_ready',
          targetVersion: ota.version,
          notes: ota.notes || '',
          mandatory: ota.mandatory,
          bundleId: staged.id,
          nativeUrl: data.native?.url ?? null,
          nativeSha256: data.native?.sha256 ?? null,
          downloadPercent: 100,
          dismissed: false,
          error: null,
        })
        return state
      }

      if (data.action === 'native_update' && data.native) {
        patchState({
          status: 'native_available',
          targetVersion: data.native.latest_version,
          notes: data.native.notes || '',
          mandatory: data.mandatory,
          bundleId: null,
          nativeUrl: data.native.url,
          nativeSha256: data.native.sha256 ?? null,
          downloadPercent: null,
          dismissed: false,
          error: null,
        })
        return state
      }

      patchState({
        status: silent ? 'idle' : 'up_to_date',
        targetVersion: null,
        notes: '',
        mandatory: false,
        bundleId: null,
        nativeUrl: null,
        nativeSha256: null,
        downloadPercent: null,
        error: null,
      })
      return state
    } catch (err) {
      const msg = err instanceof Error ? err.message : '检查更新失败'
      patchState({
        status: silent ? state.status : 'error',
        error: silent ? null : msg,
      })
      return state
    } finally {
      inFlightCheck = null
    }
  })()

  return inFlightCheck
}

export async function applyReadyOtaUpdate(): Promise<void> {
  if (!state.bundleId) return
  try {
    await CapacitorUpdater.set({ id: state.bundleId })
  } catch (err) {
    toast(err instanceof Error ? err.message : '切换新版本失败，请重启应用')
  }
}

export async function startNativeUpdate(): Promise<void> {
  const url = state.nativeUrl
  if (!url) return

  if (state.platform === 'ios') {
    window.open(url, '_blank', 'noopener,noreferrer')
    return
  }

  patchState({ status: 'downloading', downloadPercent: 0, error: null })
  let handle: PluginListenerHandle | null = null
  try {
    handle = await NativeUpdater.addListener('downloadProgress', (event) => {
      patchState({ downloadPercent: event.percent })
    })
    const res = await NativeUpdater.downloadAndInstallApk({
      url,
      ...(state.nativeSha256 ? { sha256: state.nativeSha256 } : {}),
    })
    if (res.status === 'permission_required') {
      patchState({ status: 'native_available', downloadPercent: null })
      toast('请先允许 EasySpeak「安装未知应用」，返回后再点一次即可安装')
      return
    }
    patchState({ status: 'installing', downloadPercent: 100 })
  } catch (err) {
    const msg = err instanceof Error ? err.message : '下载安装包失败，请重试'
    patchState({ status: 'native_available', downloadPercent: null, error: msg })
    toast(msg)
  } finally {
    if (handle) {
      await handle.remove().catch(() => {})
    }
  }
}

export function dismissMobileUpdate(): void {
  if (state.mandatory) return
  patchState({ dismissed: true })
}

export function reopenMobileUpdateModal(): void {
  if (state.status === 'ota_ready' || state.status === 'native_available') {
    patchState({ dismissed: false })
  }
}

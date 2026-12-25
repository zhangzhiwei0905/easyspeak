/** HTTP 层：Bearer 注入、401 静默重登重放、错误消息抽取 */
import { Capacitor } from '@capacitor/core'
import { Preferences } from '@capacitor/preferences'
import { LATEST_CHANGELOG } from './changelog'
import type {
  AccountDeleteRequest,
  AccountDeleteResponse,
  DifficultyTier,
  EmailSendResponse,
  LoginResponse,
  SmsSendResponse,
  UserPreferencesResponse,
} from '../types/api'

/** Web 构建为同源相对路径；Capacitor 构建注入绝对地址（见根 package.json build:mobile） */
export const API_BASE = (import.meta.env ? import.meta.env.VITE_API_BASE : undefined) || '/api/v1'

const BASE = API_BASE

/** 后端返回的 /api/v1/... 相对资源路径 → 可直接加载的 URL（兼容 Web 与 Capacitor 原生壳） */
export function apiAssetUrl(path?: string | null): string | null {
  if (!path) return null
  if (path.startsWith('/api/v1/')) return BASE.replace(/\/$/, '') + path.slice('/api/v1'.length)
  return path
}

export class ApiError extends Error {
  status: number
  /** 原始 detail 载荷。FastAPI HTTPException(detail) 可能是字符串，
   * 也可能是结构化对象（如 402 的 {message, code, balance_seconds}）。 */
  detail?: unknown
  constructor(status: number, message: string, detail?: unknown) {
    super(message)
    this.status = status
    this.detail = detail
  }
}

export class AuthError extends ApiError {
  constructor() {
    super(401, '未登录')
  }
}

const TOKEN_KEY = 'easyspeak_token'
const CODE_KEY = 'easyspeak_access_code'
const PHONE_KEY = 'easyspeak_phone'
const EMAIL_KEY = 'easyspeak_email'

export const storage = {
  getToken: () => localStorage.getItem(TOKEN_KEY),
  setToken: (t: string) => {
    localStorage.setItem(TOKEN_KEY, t)
    mirrorNative(TOKEN_KEY, t)
  },
  clearToken: () => {
    localStorage.removeItem(TOKEN_KEY)
    mirrorNative(TOKEN_KEY, null)
  },
  getAccessCode: () => localStorage.getItem(CODE_KEY),
  setAccessCode: (c: string) => {
    localStorage.setItem(CODE_KEY, c)
    mirrorNative(CODE_KEY, c)
  },
  clearAccessCode: () => {
    localStorage.removeItem(CODE_KEY)
    mirrorNative(CODE_KEY, null)
  },
  getPhone: () => localStorage.getItem(PHONE_KEY),
  setPhone: (p: string) => {
    localStorage.setItem(PHONE_KEY, p)
    mirrorNative(PHONE_KEY, p)
  },
  clearPhone: () => {
    localStorage.removeItem(PHONE_KEY)
    mirrorNative(PHONE_KEY, null)
  },
  getEmail: () => localStorage.getItem(EMAIL_KEY),
  setEmail: (e: string) => {
    localStorage.setItem(EMAIL_KEY, e)
    mirrorNative(EMAIL_KEY, e)
  },
  clearEmail: () => {
    localStorage.removeItem(EMAIL_KEY)
    mirrorNative(EMAIL_KEY, null)
  },
}

/** 原生壳里把凭证镜像到原生存储：iOS 会回收长期未用 WebView 的 localStorage，
 * UserDefaults/SharedPreferences 不会。Web 端为 no-op。 */
const NATIVE_SHELL = Capacitor.isNativePlatform()
const CLIENT_PLATFORM: 'ios' | 'android' | 'web' = NATIVE_SHELL
  ? (Capacitor.getPlatform() === 'ios' ? 'ios' : 'android')
  : 'web'
const CLIENT_VERSION_META_KEY = 'easyspeak_client_version_meta'

interface ClientVersionMeta {
  nativeVersion: string | null
  nativeBuild: number | null
  otaVersion: string | null
}

let cachedVersionMeta: ClientVersionMeta | null = null

function readClientVersionMeta(): ClientVersionMeta {
  if (cachedVersionMeta) return cachedVersionMeta
  const fallback: ClientVersionMeta = { nativeVersion: null, nativeBuild: null, otaVersion: null }
  if (typeof localStorage === 'undefined') return fallback
  try {
    const raw = localStorage.getItem(CLIENT_VERSION_META_KEY)
    if (!raw) return fallback
    const parsed = JSON.parse(raw) as Partial<ClientVersionMeta>
    cachedVersionMeta = {
      nativeVersion: typeof parsed.nativeVersion === 'string' && parsed.nativeVersion.trim()
        ? parsed.nativeVersion.trim()
        : null,
      nativeBuild: typeof parsed.nativeBuild === 'number' && Number.isFinite(parsed.nativeBuild)
        ? parsed.nativeBuild
        : null,
      otaVersion: typeof parsed.otaVersion === 'string' && parsed.otaVersion.trim()
        ? parsed.otaVersion.trim()
        : null,
    }
    return cachedVersionMeta
  } catch {
    return fallback
  }
}

export function setClientVersionMeta(meta: Partial<ClientVersionMeta>): void {
  const prev = readClientVersionMeta()
  const next: ClientVersionMeta = {
    nativeVersion: meta.nativeVersion !== undefined ? meta.nativeVersion : prev.nativeVersion,
    nativeBuild: meta.nativeBuild !== undefined ? meta.nativeBuild : prev.nativeBuild,
    otaVersion: meta.otaVersion !== undefined ? meta.otaVersion : prev.otaVersion,
  }
  cachedVersionMeta = next
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(CLIENT_VERSION_META_KEY, JSON.stringify(next))
  } catch {
    /* ignore storage quota failures */
  }
}

export function getClientContextMeta(): { platform: 'ios' | 'android' | 'web'; clientVersion: string } {
  const verMeta = readClientVersionMeta()
  return {
    platform: CLIENT_PLATFORM,
    clientVersion: verMeta.otaVersion || LATEST_CHANGELOG.version,
  }
}
function mirrorNative(key: string, value: string | null) {
  if (!NATIVE_SHELL) return
  if (value === null) void Preferences.remove({ key })
  else void Preferences.set({ key, value })
}

// Explicit login attempts, successful session replacement and logout invalidate old work.
let authSessionRevision = 0
export const getAuthSessionRevision = () => authSessionRevision
export const advanceAuthSession = () => ++authSessionRevision
let pendingExplicitRevision: number | null = null
export function beginExplicitLogin() {
  pendingExplicitRevision = advanceAuthSession()
  return pendingExplicitRevision
}
export const isExplicitLoginPending = () => pendingExplicitRevision === authSessionRevision

/** 登录回调由 auth.ts 注入，避免循环依赖 */
let silentRelogin: (() => Promise<boolean>) | null = null
export function registerSilentRelogin(fn: () => Promise<boolean>) {
  silentRelogin = fn
}

/** 登录态失效回调（401 且静默重登失败）由 auth.ts 注入，用于立即重开登录门 */
let unauthorizedHandler: (() => void) | null = null
export function registerUnauthorizedHandler(fn: (() => void) | null) {
  unauthorizedHandler = fn
}

async function authorizedRequest<T>(
  path: string,
  init: RequestInit,
  parseResponse: (response: Response) => Promise<T>,
  retry = true,
  credentialExchange = false,
): Promise<T> {
  const revision = getAuthSessionRevision()
  const headers = new Headers(init.headers)
  if (!headers.has('X-Client-Platform')) {
    headers.set('X-Client-Platform', CLIENT_PLATFORM)
  }
  if (!headers.has('X-Client-App-Version')) {
    headers.set('X-Client-App-Version', LATEST_CHANGELOG.version)
  }
  if (NATIVE_SHELL) {
    const verMeta = readClientVersionMeta()
    if (verMeta.nativeVersion && !headers.has('X-Client-Native-Version')) {
      headers.set('X-Client-Native-Version', verMeta.nativeVersion)
    }
    if (verMeta.nativeBuild !== null && !headers.has('X-Client-Native-Build')) {
      headers.set('X-Client-Native-Build', String(verMeta.nativeBuild))
    }
    const effectiveOta = verMeta.otaVersion || LATEST_CHANGELOG.version
    if (effectiveOta && !headers.has('X-Client-Ota-Version')) {
      headers.set('X-Client-Ota-Version', effectiveOta)
    }
  }
  const token = storage.getToken()
  if (token) headers.set('Authorization', `Bearer ${token}`)

  let resp: Response
  try {
    resp = await fetch(BASE + path, {
      ...init,
      headers,
    })
  } catch {
    throw new ApiError(0, '网络连接失败，请检查网络')
  }

  const isCurrent = () => revision === getAuthSessionRevision()
  if (!credentialExchange && !isCurrent()) throw new AuthError()

  if (resp.status === 401 && !credentialExchange) {
    // The retained token belongs to the old session, not the pending replacement.
    if (isExplicitLoginPending()) throw new AuthError()
    // Another request may already have recovered this token. Never recover a retry.
    if (retry) {
      const ok = token !== storage.getToken()
        ? !!storage.getToken()
        : await silentRelogin?.()
      if (!isCurrent()) throw new AuthError()
      if (ok) return authorizedRequest<T>(path, init, parseResponse, false, credentialExchange)
    }
    if (isCurrent() && token === storage.getToken()) {
      advanceAuthSession()
      storage.clearToken()
      unauthorizedHandler?.()
    }
    throw new AuthError()
  }

  if (!resp.ok) throw await parseResponseError(resp)

  const data = await parseResponse(resp)
  if (!credentialExchange && !isCurrent()) throw new AuthError()
  return data
}

async function request<T>(
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  path: string,
  body?: unknown,
  retry = true,
  credentialExchange = false,
): Promise<T> {
  const headers: Record<string, string> = {}
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  return authorizedRequest<T>(
    path,
    {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    },
    (response) => response.json() as Promise<T>,
    retry,
    credentialExchange,
  )
}

async function parseResponseError(resp: Response): Promise<ApiError> {
  let detail = `请求失败（${resp.status}）`
  let detailPayload: unknown
  try {
    const data = await resp.json()
    if (typeof data.detail === 'string') detail = data.detail
    else if (data.detail && typeof data.detail === 'object') {
      detailPayload = data.detail
      const message = (data.detail as { message?: unknown }).message
      if (typeof message === 'string' && message) detail = message
    }
  } catch {
    /* ignore parse error */
  }
  return new ApiError(resp.status, detail, detailPayload)
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body?: unknown) => request<T>('POST', path, body),
  put: <T>(path: string, body?: unknown) => request<T>('PUT', path, body),
  del: <T>(path: string) => request<T>('DELETE', path),
  login: (accessCode: string) =>
    request<LoginResponse>('POST', '/auth/web-login', {
      access_code: accessCode,
    }, false, true),
  sendSmsCode: (phone: string) =>
    request<SmsSendResponse>('POST', '/auth/sms/send', { phone }, false, true),
  smsLogin: (phone: string, code: string) =>
    request<LoginResponse>('POST', '/auth/sms/login', { phone, code }, false, true),
  sendEmailCode: (email: string) =>
    request<EmailSendResponse>('POST', '/auth/email/send', { email }, false, true),
  emailLogin: (email: string, code: string) =>
    request<LoginResponse>('POST', '/auth/email/login', { email, code }, false, true),
  getPreferences: () => request<UserPreferencesResponse>('GET', '/user/preferences'),
  updatePreferences: (
    difficulty_preference: DifficultyTier,
    options?: { learningScenarios?: string[]; surveyVersion?: string },
  ) =>
    request<UserPreferencesResponse>('PUT', '/user/preferences', {
      difficulty_preference,
      ...(options?.learningScenarios !== undefined ? { learning_scenarios: options.learningScenarios } : {}),
      ...(options?.surveyVersion ? { survey_version: options.surveyVersion } : {}),
    }),
  skipOnboarding: () =>
    request<UserPreferencesResponse>('POST', '/user/onboarding/skip', {}),
  deleteAccount: (payload: AccountDeleteRequest) =>
    request<AccountDeleteResponse>('POST', '/user/account/delete', payload, false),
  postForm: <T>(path: string, form: FormData): Promise<T> =>
    authorizedRequest(
      path,
      { method: 'POST', body: form },
      (response) => response.json() as Promise<T>,
    ),
  postAudio: (path: string, body: unknown): Promise<Blob> =>
    authorizedRequest(
      path,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
      (response) => response.blob(),
    ),
}

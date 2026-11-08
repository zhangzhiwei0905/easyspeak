/** HTTP 层：Bearer 注入、401 静默重登重放、错误消息抽取 */
import { Capacitor } from '@capacitor/core'
import { Preferences } from '@capacitor/preferences'
import type { LoginResponse, SmsSendResponse } from '../types/api'

/** Web 构建为同源相对路径；Capacitor 构建注入绝对地址（见根 package.json build:mobile） */
export const API_BASE = import.meta.env.VITE_API_BASE || '/api/v1'

const BASE = API_BASE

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
  getPhone: () => localStorage.getItem(PHONE_KEY),
  setPhone: (p: string) => {
    localStorage.setItem(PHONE_KEY, p)
    mirrorNative(PHONE_KEY, p)
  },
}

/** 原生壳里把凭证镜像到原生存储：iOS 会回收长期未用 WebView 的 localStorage，
 * UserDefaults/SharedPreferences 不会。Web 端为 no-op。 */
const NATIVE_SHELL = Capacitor.isNativePlatform()
function mirrorNative(key: string, value: string | null) {
  if (!NATIVE_SHELL) return
  if (value === null) void Preferences.remove({ key })
  else void Preferences.set({ key, value })
}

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

async function request<T>(
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  path: string,
  body?: unknown,
  retry = true,
): Promise<T> {
  const headers: Record<string, string> = {}
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const token = storage.getToken()
  if (token) headers['Authorization'] = `Bearer ${token}`

  let resp: Response
  try {
    resp = await fetch(BASE + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch {
    throw new ApiError(0, '网络连接失败，请检查网络')
  }

  if (resp.status === 401 && retry && silentRelogin) {
    const ok = await silentRelogin()
    if (ok) return request<T>(method, path, body, false)
    storage.clearToken()
    unauthorizedHandler?.()
    throw new AuthError()
  }

  if (!resp.ok) {
    let detail = `请求失败（${resp.status}）`
    let detailPayload: unknown
    try {
      const data = await resp.json()
      if (typeof data.detail === 'string') detail = data.detail
      else if (data.detail && typeof data.detail === 'object') {
        // dict detail：抽取 message 作为文案，原始对象挂在 ApiError.detail 上
        detailPayload = data.detail
        const message = (data.detail as { message?: unknown }).message
        if (typeof message === 'string' && message) detail = message
      }
    } catch {
      /* ignore parse error */
    }
    throw new ApiError(resp.status, detail, detailPayload)
  }

  return (await resp.json()) as T
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body?: unknown) => request<T>('POST', path, body),
  put: <T>(path: string, body?: unknown) => request<T>('PUT', path, body),
  del: <T>(path: string) => request<T>('DELETE', path),
  login: (accessCode: string) =>
    request<LoginResponse>('POST', '/auth/web-login', {
      access_code: accessCode,
    }),
  sendSmsCode: (phone: string) =>
    request<SmsSendResponse>('POST', '/auth/sms/send', { phone }),
  smsLogin: (phone: string, code: string) =>
    request<LoginResponse>('POST', '/auth/sms/login', { phone, code }),
}

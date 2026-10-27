/** HTTP 层：Bearer 注入、401 静默重登重放、错误消息抽取 */
import type { LoginResponse } from '../types/api'

const BASE = import.meta.env.VITE_API_BASE || '/api/v1'

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export class AuthError extends ApiError {
  constructor() {
    super(401, '未登录')
  }
}

const TOKEN_KEY = 'easyspeak_token'
const CODE_KEY = 'easyspeak_access_code'

export const storage = {
  getToken: () => localStorage.getItem(TOKEN_KEY),
  setToken: (t: string) => localStorage.setItem(TOKEN_KEY, t),
  clearToken: () => localStorage.removeItem(TOKEN_KEY),
  getAccessCode: () => localStorage.getItem(CODE_KEY),
  setAccessCode: (c: string) => localStorage.setItem(CODE_KEY, c),
}

/** 登录回调由 auth.ts 注入，避免循环依赖 */
let silentRelogin: (() => Promise<boolean>) | null = null
export function registerSilentRelogin(fn: () => Promise<boolean>) {
  silentRelogin = fn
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
    throw new AuthError()
  }

  if (!resp.ok) {
    let detail = `请求失败（${resp.status}）`
    try {
      const data = await resp.json()
      if (typeof data.detail === 'string') detail = data.detail
    } catch {
      /* ignore parse error */
    }
    throw new ApiError(resp.status, detail)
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
}

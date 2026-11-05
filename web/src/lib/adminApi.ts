/** Admin API 层：X-API-Key 鉴权（密钥存 localStorage，与用户登录态无关） */

const BASE = import.meta.env.VITE_API_BASE || '/api/v1'
const KEY_STORAGE = 'easyspeak_admin_key'

export const adminStorage = {
  get: () => localStorage.getItem(KEY_STORAGE),
  set: (k: string) => localStorage.setItem(KEY_STORAGE, k),
  clear: () => localStorage.removeItem(KEY_STORAGE),
}

export class AdminKeyError extends Error {
  constructor() {
    super('管理密钥无效或未填写')
  }
}

async function request<T>(
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  path: string,
  body?: unknown,
): Promise<T> {
  const headers: Record<string, string> = { 'X-API-Key': adminStorage.get() ?? '' }
  if (body !== undefined) headers['Content-Type'] = 'application/json'

  let resp: Response
  try {
    resp = await fetch(BASE + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch {
    throw new Error('网络连接失败，请检查网络')
  }

  // 403 = key 错；422 = 没带 key（本地没存）
  if (resp.status === 403 || resp.status === 422) throw new AdminKeyError()

  if (!resp.ok) {
    let detail = `请求失败（${resp.status}）`
    try {
      const data = await resp.json()
      if (typeof data.detail === 'string') detail = data.detail
    } catch {
      /* ignore parse error */
    }
    throw new Error(detail)
  }
  return (await resp.json()) as T
}

export const adminApi = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body?: unknown) => request<T>('POST', path, body),
  put: <T>(path: string, body?: unknown) => request<T>('PUT', path, body),
  del: <T>(path: string) => request<T>('DELETE', path),
}

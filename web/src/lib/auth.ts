/** 访问码认证：登录门 + 静默重登 */
import { api, storage, registerSilentRelogin } from './api'

let gateListeners: Array<(needed: boolean) => void> = []
let gateNeeded = false

function notify(needed: boolean) {
  gateNeeded = needed
  gateListeners.forEach((fn) => fn(needed))
}

export function onGateChange(fn: (needed: boolean) => void) {
  gateListeners.push(fn)
  fn(gateNeeded)
  return () => {
    gateListeners = gateListeners.filter((l) => l !== fn)
  }
}

export function isLoggedIn() {
  const t = storage.getToken()
  return !!t && t.length > 0
}

/** 用已存的访问码静默重登（401 拦截器调用） */
export async function silentRelogin(): Promise<boolean> {
  const code = storage.getAccessCode()
  if (!code) return false
  try {
    const res = await api.login(code)
    storage.setToken(res.token)
    return true
  } catch {
    return false
  }
}

/** 访问码登录（用户输入） */
export async function loginWithCode(code: string) {
  const res = await api.login(code)
  storage.setAccessCode(code)
  storage.setToken(res.token)
  notify(false)
  return res
}

export function logout() {
  storage.clearToken()
  notify(true)
}

/** 启动时检查：有 token 或有存码则尝试恢复会话 */
export async function ensureAuth(): Promise<boolean> {
  if (isLoggedIn()) return true
  const code = storage.getAccessCode()
  if (!code) {
    notify(true)
    return false
  }
  if (await silentRelogin()) return true
  notify(true)
  return false
}

registerSilentRelogin(silentRelogin)

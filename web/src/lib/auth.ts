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

/** 手机验证码登录/注册（用户输入）。手机号留存用于下次预填。
 * closeGate: false 时登录成功后不立即关闭登录门，由调用方展示成功反馈后手动调 closeGate()。 */
export async function loginWithPhone(phone: string, code: string, opts: { closeGate?: boolean } = {}) {
  const res = await api.smsLogin(phone, code)
  storage.setPhone(phone)
  storage.setToken(res.token)
  if (opts.closeGate !== false) notify(false)
  return res
}

/** 手动关闭登录门（配合 loginWithPhone 的延迟关闭） */
export function closeGate() {
  notify(false)
}

/** 发送短信验证码，返回 {ok, registered, dev_code?} */
export async function sendSmsCode(phone: string) {
  return api.sendSmsCode(phone)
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

/** 访问码认证：登录门 + 静默重登 */
import { api, ApiError, storage, registerSilentRelogin, registerUnauthorizedHandler } from './api'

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

/** 启动时检查：有 token 先向服务端校验一次（30 天长效 token 可能已失效，
 * 本地无法判定），失效则清 token 并重开登录门。 */
export async function ensureAuth(): Promise<boolean> {
  if (isLoggedIn()) {
    try {
      await api.get('/auth/me')
      return true
    } catch (e) {
      // 网络失败 / 服务端 5xx / 端点暂缺：离线容忍放行（后续真实请求 401 仍会重开门）。
      // 401 时 request() 内部已尝试静默重登、清 token 并通过 unauthorizedHandler 重开登录门。
      if (!(e instanceof ApiError) || e.status !== 401) return true
      return false
    }
  }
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
// 任意请求 401 且静默重登失败（token 过期/被服务端作废）时，立即重开登录门，
// 防止失效会话继续浏览需要登录的页面。
registerUnauthorizedHandler(() => notify(true))

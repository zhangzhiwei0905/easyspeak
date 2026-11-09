/** 访问码认证：登录门 + 静默重登 */
import { api, ApiError, AuthError, storage, registerSilentRelogin, registerUnauthorizedHandler, getAuthSessionRevision, advanceAuthSession, beginExplicitLogin, isExplicitLoginPending } from './api'

let gateListeners: Array<(needed: boolean, authenticated: boolean) => void> = []
let gateNeeded = true
let authenticatedRevision: number | null = null

function notify(needed: boolean) {
  gateNeeded = needed
  gateListeners.forEach((fn) => fn(needed, authenticatedRevision === getAuthSessionRevision()))
}

export function onGateChange(fn: (needed: boolean, authenticated: boolean) => void) {
  gateListeners.push(fn)
  fn(gateNeeded, authenticatedRevision === getAuthSessionRevision())
  return () => {
    gateListeners = gateListeners.filter((l) => l !== fn)
  }
}

export function isLoggedIn() {
  const t = storage.getToken()
  return !!t && t.length > 0
}

let recovery: { revision: number; token: string | null; promise: Promise<boolean> } | null = null

/** 同一会话/令牌只允许一次并发静默重登；显式登录或退出使旧结果失效。 */
export function silentRelogin(): Promise<boolean> {
  if (isExplicitLoginPending()) return Promise.resolve(false)
  const revision = getAuthSessionRevision()
  const token = storage.getToken()
  if (recovery?.revision === revision && recovery.token === token) return recovery.promise
  const code = storage.getAccessCode()
  if (!code) return Promise.resolve(false)
  const promise = (async () => {
    try {
      const res = await api.login(code)
      if (revision !== getAuthSessionRevision() || token !== storage.getToken()) return false
      storage.setToken(res.token)
      return true
    } catch (e) {
      if (revision !== getAuthSessionRevision() || token !== storage.getToken()) return false
      // Transient failures are not proof that the saved session is invalid.
      if (e instanceof ApiError && (e.status === 0 || e.status >= 500)) throw e
      return false
    }
  })()
  recovery = { revision, token, promise }
  void promise.finally(() => {
    if (recovery?.promise === promise) recovery = null
  }).catch(() => {})
  return promise
}

/** 访问码登录（用户输入） */
export async function loginWithCode(code: string) {
  const revision = beginExplicitLogin()
  notify(gateNeeded)
  try {
    const res = await api.login(code)
    if (revision !== getAuthSessionRevision()) throw new AuthError()
    authenticatedRevision = advanceAuthSession()
    storage.setAccessCode(code)
    storage.setToken(res.token)
    notify(false)
    return res
  } finally {
    if (revision === getAuthSessionRevision()) {
      advanceAuthSession()
      notify(gateNeeded)
    }
  }
}

/** 手机验证码登录/注册；closeGate:false 保留成功动画。 */
export async function loginWithPhone(phone: string, code: string, opts: { closeGate?: boolean } = {}) {
  const revision = beginExplicitLogin()
  notify(gateNeeded)
  try {
    const res = await api.smsLogin(phone, code)
    if (revision !== getAuthSessionRevision()) throw new AuthError()
    authenticatedRevision = advanceAuthSession()
    storage.clearAccessCode()
    storage.setPhone(phone)
    storage.setToken(res.token)
    notify(opts.closeGate === false ? gateNeeded : false)
    return res
  } finally {
    if (revision === getAuthSessionRevision()) {
      advanceAuthSession()
      notify(gateNeeded)
    }
  }
}

/** 延迟关闭回调必须属于仍然有效的已登录会话。 */
export function closeGate(revision = getAuthSessionRevision()) {
  if (revision === getAuthSessionRevision() && isLoggedIn()) notify(false)
}

export async function sendSmsCode(phone: string) {
  return api.sendSmsCode(phone)
}

export function logout() {
  advanceAuthSession()
  storage.clearToken()
  storage.clearAccessCode()
  notify(true)
}

/** 启动时校验；网络/5xx 保留已存会话，只有当前会话能改变登录门。 */
export async function ensureAuth(): Promise<boolean> {
  const revision = getAuthSessionRevision()
  let authenticated = false
  try {
    if (isLoggedIn()) {
      try {
        await api.get('/auth/me')
        authenticated = true
      } catch (e) {
        if (!(e instanceof ApiError) || e.status !== 401) authenticated = true
      }
    } else {
      authenticated = await silentRelogin()
    }
  } catch {
    // Without a token there is no offline session to admit.
    authenticated = isLoggedIn()
  }
  if (revision === getAuthSessionRevision()) {
    if (authenticated) authenticatedRevision = revision
    notify(!authenticated)
  }
  return revision === getAuthSessionRevision() ? authenticated : isLoggedIn()
}

registerSilentRelogin(silentRelogin)
registerUnauthorizedHandler(() => notify(true))

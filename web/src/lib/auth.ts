/** 认证状态管理：手机/邮箱/访问码登录 + 偏好/引导态 + 静默重登 */
import {
  api, ApiError, AuthError, storage, registerSilentRelogin, registerUnauthorizedHandler,
  getAuthSessionRevision, advanceAuthSession, beginExplicitLogin, isExplicitLoginPending,
} from './api'
import type { AuthMeResponse, DifficultyTier } from '../types/api'
import { normalizeDifficultyTier } from './difficulty'

export interface AuthProfile {
  accountType: string | null
  email: string | null
  difficultyPreference: DifficultyTier
  effectiveDifficultyToday: DifficultyTier
  difficultyEffectiveDate: string | null
  cefrLevel: string
  needsOnboarding: boolean
  learningScenarios: string[]
}

const DEFAULT_PROFILE: AuthProfile = {
  accountType: null,
  email: null,
  difficultyPreference: 'intermediate',
  effectiveDifficultyToday: 'intermediate',
  difficultyEffectiveDate: null,
  cefrLevel: 'B1-B2',
  needsOnboarding: false,
  learningScenarios: [],
}

let authProfile: AuthProfile = { ...DEFAULT_PROFILE }
let profileListeners: Array<(profile: AuthProfile) => void> = []

function patchAuthProfile(patch: Partial<AuthProfile>) {
  authProfile = { ...authProfile, ...patch }
  profileListeners.forEach((fn) => fn(authProfile))
}

export function getAuthProfile(): AuthProfile {
  return authProfile
}

export function onAuthProfileChange(fn: (profile: AuthProfile) => void) {
  profileListeners.push(fn)
  fn(authProfile)
  return () => {
    profileListeners = profileListeners.filter((l) => l !== fn)
  }
}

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
    patchAuthProfile({
      accountType: 'web',
      difficultyPreference: normalizeDifficultyTier(res.difficulty_preference),
      needsOnboarding: res.needs_onboarding === true,
    })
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
    storage.clearEmail()
    storage.setPhone(phone)
    storage.setToken(res.token)
    patchAuthProfile({
      accountType: 'sms',
      email: null,
      difficultyPreference: normalizeDifficultyTier(res.difficulty_preference),
      needsOnboarding: res.needs_onboarding === true,
    })
    notify(opts.closeGate === false ? gateNeeded : false)
    return res
  } finally {
    if (revision === getAuthSessionRevision()) {
      advanceAuthSession()
      notify(gateNeeded)
    }
  }
}

/** 邮箱验证码登录/注册；closeGate:false 保留成功动画。 */
export async function loginWithEmail(email: string, code: string, opts: { closeGate?: boolean } = {}) {
  const revision = beginExplicitLogin()
  notify(gateNeeded)
  try {
    const cleanEmail = email.trim().toLowerCase()
    const res = await api.emailLogin(cleanEmail, code)
    if (revision !== getAuthSessionRevision()) throw new AuthError()
    authenticatedRevision = advanceAuthSession()
    storage.clearAccessCode()
    storage.clearPhone()
    storage.setEmail(cleanEmail)
    storage.setToken(res.token)
    patchAuthProfile({
      accountType: 'email',
      email: res.email || cleanEmail,
      difficultyPreference: normalizeDifficultyTier(res.difficulty_preference),
      needsOnboarding: res.needs_onboarding === true,
    })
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

export async function sendEmailCode(email: string) {
  return api.sendEmailCode(email)
}

export async function saveDifficultyPreference(
  tier: DifficultyTier,
  options?: { learningScenarios?: string[]; surveyVersion?: string },
) {
  const res = await api.updatePreferences(tier, options)
  const pref = normalizeDifficultyTier(res.difficulty_preference)
  patchAuthProfile({
    difficultyPreference: pref,
    effectiveDifficultyToday: res.effective_difficulty_today ? normalizeDifficultyTier(res.effective_difficulty_today) : pref,
    difficultyEffectiveDate: res.difficulty_effective_date ?? null,
    cefrLevel: res.cefr_level,
    needsOnboarding: res.needs_onboarding === true,
    learningScenarios: res.learning_scenarios ?? authProfile.learningScenarios,
  })
  return res
}

export async function skipOnboarding() {
  const res = await api.skipOnboarding()
  const pref = normalizeDifficultyTier(res.difficulty_preference)
  patchAuthProfile({
    difficultyPreference: pref,
    effectiveDifficultyToday: res.effective_difficulty_today ? normalizeDifficultyTier(res.effective_difficulty_today) : pref,
    difficultyEffectiveDate: null,
    cefrLevel: res.cefr_level,
    needsOnboarding: false,
  })
  return res
}

export function logout() {
  advanceAuthSession()
  storage.clearToken()
  storage.clearAccessCode()
  storage.clearEmail()
  patchAuthProfile({ ...DEFAULT_PROFILE })
  notify(true)
}

/** 启动时校验；网络/5xx 保留已存会话，只有当前会话能改变登录门。 */
export async function ensureAuth(): Promise<boolean> {
  const revision = getAuthSessionRevision()
  let authenticated = false
  let meData: AuthMeResponse | null = null
  try {
    if (isLoggedIn()) {
      try {
        meData = await api.get<AuthMeResponse>('/auth/me')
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
    if (authenticated) {
      authenticatedRevision = revision
      if (meData) {
        patchAuthProfile({
          accountType: meData.account_type ?? null,
          email: meData.email ?? storage.getEmail(),
          difficultyPreference: normalizeDifficultyTier(meData.difficulty_preference),
          effectiveDifficultyToday: meData.effective_difficulty_today
            ? normalizeDifficultyTier(meData.effective_difficulty_today)
            : normalizeDifficultyTier(meData.difficulty_preference),
          difficultyEffectiveDate: meData.difficulty_effective_date ?? null,
          cefrLevel: meData.cefr_level ?? 'B1-B2',
          // Must be explicitly true so legacy fixtures omitting the field do not trigger onboarding.
          needsOnboarding: meData.needs_onboarding === true,
          learningScenarios: meData.learning_scenarios ?? [],
        })
      }
    }
    notify(!authenticated)
  }
  return revision === getAuthSessionRevision() ? authenticated : isLoggedIn()
}

registerSilentRelogin(silentRelogin)
registerUnauthorizedHandler(() => {
  patchAuthProfile({ ...DEFAULT_PROFILE })
  notify(true)
})

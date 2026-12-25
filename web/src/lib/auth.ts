/** 认证状态管理：手机/邮箱/访问码登录 + 偏好/引导态 + 静默重登 */
import {
  api, ApiError, AuthError, storage, registerSilentRelogin, registerUnauthorizedHandler,
  getAuthSessionRevision, advanceAuthSession, beginExplicitLogin, isExplicitLoginPending,
} from './api'
import type { AccountDeleteRequest, AccountDeleteResponse, AuthMeResponse, DifficultyTier } from '../types/api'
import { activityStorageKey } from './activityStorage'
import { normalizeDifficultyTier } from './difficulty'
import { clearHomeSnapshots } from './homeCache'
import { clearLocalReminderState, unregisterIosPushToken } from './reminders'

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

function tokenSubject(token: string | null): string | null {
  if (!token) return null
  try {
    const encoded = token.split('.')[1]
    if (!encoded) return null
    const sub = JSON.parse(atob(encoded.replace(/-/g, '+').replace(/_/g, '/'))).sub
    return sub ? String(sub) : null
  } catch {
    return null
  }
}

let cachedProfileSubject: string | null = null
let hydratedToken: string | null = null

function readCachedProfile(): AuthProfile | null {
  if (!isLoggedIn()) return null
  try {
    const raw = localStorage.getItem(activityStorageKey('auth-profile'))
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<AuthProfile> | null
    if (!parsed || typeof parsed !== 'object') return null
    const pref = normalizeDifficultyTier(parsed.difficultyPreference)
    return {
      accountType: typeof parsed.accountType === 'string' ? parsed.accountType : null,
      email: typeof parsed.email === 'string' ? parsed.email : null,
      difficultyPreference: pref,
      effectiveDifficultyToday: parsed.effectiveDifficultyToday
        ? normalizeDifficultyTier(parsed.effectiveDifficultyToday)
        : pref,
      difficultyEffectiveDate: typeof parsed.difficultyEffectiveDate === 'string'
        ? parsed.difficultyEffectiveDate
        : null,
      cefrLevel: typeof parsed.cefrLevel === 'string' ? parsed.cefrLevel : 'B1-B2',
      needsOnboarding: false,
      learningScenarios: Array.isArray(parsed.learningScenarios) ? parsed.learningScenarios : [],
    }
  } catch {
    return null
  }
}

function clearCachedAuthState() {
  const hint = cachedProfileSubject ?? tokenSubject(storage.getToken()) ?? undefined
  clearHomeSnapshots(hint)
  try {
    if (hint) {
      localStorage.removeItem(`easyspeak_activity:v2:${encodeURIComponent(hint)}:auth-profile`)
    }
    localStorage.removeItem(activityStorageKey('auth-profile'))
  } catch {
    /* ignore */
  }
  cachedProfileSubject = null
  hydratedToken = null
}

let authProfile: AuthProfile = { ...DEFAULT_PROFILE }
let profileListeners: Array<(profile: AuthProfile) => void> = []

function hydrateProfileIfNeeded() {
  const tok = storage.getToken()
  if (!tok) return
  if (hydratedToken === tok) return
  hydratedToken = tok
  cachedProfileSubject = tokenSubject(tok)
  const cached = readCachedProfile()
  if (cached) {
    authProfile = cached
  }
}

function patchAuthProfile(patch: Partial<AuthProfile>) {
  authProfile = { ...authProfile, ...patch }
  const tok = storage.getToken()
  if (tok) {
    hydratedToken = tok
    cachedProfileSubject = tokenSubject(tok)
    try {
      const { needsOnboarding: _omit, ...cacheable } = authProfile
      void _omit
      localStorage.setItem(activityStorageKey('auth-profile'), JSON.stringify(cacheable))
    } catch {
      /* ignore */
    }
  }
  profileListeners.forEach((fn) => fn(authProfile))
}

export function getAuthProfile(): AuthProfile {
  hydrateProfileIfNeeded()
  return authProfile
}

export function onAuthProfileChange(fn: (profile: AuthProfile) => void) {
  hydrateProfileIfNeeded()
  profileListeners.push(fn)
  fn(authProfile)
  return () => {
    profileListeners = profileListeners.filter((l) => l !== fn)
  }
}

let gateListeners: Array<(needed: boolean, authenticated: boolean) => void> = []
let gateNeeded = true
let gateReason: string | null = null
let authenticatedRevision: number | null = null

export function getGateReason(): string | null {
  return gateReason
}

export function hasOptimisticSession(): boolean {
  return isLoggedIn() && !isExplicitLoginPending()
}

function notify(needed: boolean) {
  gateNeeded = needed
  gateListeners.forEach((fn) => fn(needed, authenticatedRevision === getAuthSessionRevision()))
}

export function onGateChange(
  fn: (needed: boolean, authenticated: boolean) => void,
  options: { emitInitial?: boolean } = {},
) {
  gateListeners.push(fn)
  if (options.emitInitial !== false) {
    fn(gateNeeded, authenticatedRevision === getAuthSessionRevision())
  }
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
    gateReason = null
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
    gateReason = null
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
    gateReason = null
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
  const prevToken = storage.getToken()
  advanceAuthSession()
  clearCachedAuthState()
  gateReason = null
  storage.clearToken()
  storage.clearAccessCode()
  storage.clearEmail()
  patchAuthProfile({ ...DEFAULT_PROFILE })
  void unregisterIosPushToken(prevToken)
  notify(true)
}

export async function deleteAccount(payload: AccountDeleteRequest): Promise<AccountDeleteResponse> {
  const res = await api.deleteAccount(payload)
  advanceAuthSession()
  clearCachedAuthState()
  clearLocalReminderState()
  gateReason = null
  storage.clearToken()
  storage.clearAccessCode()
  storage.clearPhone()
  storage.clearEmail()
  patchAuthProfile({ ...DEFAULT_PROFILE })
  notify(true)
  return res
}

/** 启动时校验；网络/5xx 保留已存会话，只有当前会话能改变登录门。 */
export async function ensureAuth(): Promise<boolean> {
  hydrateProfileIfNeeded()
  const revision = getAuthSessionRevision()
  const hadToken = isLoggedIn()
  let authenticated = false
  let meData: AuthMeResponse | null = null
  try {
    if (hadToken) {
      try {
        meData = await api.get<AuthMeResponse>('/auth/me')
        authenticated = true
      } catch (e) {
        if (!(e instanceof ApiError) || e.status !== 401) authenticated = true
      }
    } else if (storage.getAccessCode()) {
      authenticated = await silentRelogin()
    }
  } catch {
    // Without a token there is no offline session to admit.
    authenticated = isLoggedIn()
  }
  if (revision === getAuthSessionRevision()) {
    if (authenticated) {
      authenticatedRevision = revision
      gateReason = null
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
    } else if (hadToken) {
      clearCachedAuthState()
      storage.clearToken()
      gateReason = '登录状态已过期，请重新验证'
    } else {
      gateReason = null
    }
    notify(!authenticated)
  }
  return revision === getAuthSessionRevision() ? authenticated : isLoggedIn()
}

registerSilentRelogin(silentRelogin)
registerUnauthorizedHandler(() => {
  clearCachedAuthState()
  gateReason = '登录状态已过期，请重新验证'
  patchAuthProfile({ ...DEFAULT_PROFILE })
  notify(true)
})

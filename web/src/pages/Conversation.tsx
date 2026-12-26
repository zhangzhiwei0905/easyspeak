import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, ChevronRight, Clock, History, Languages, Lightbulb, MessageCircle, Mic, MicOff, PhoneOff, RotateCcw, Sparkles } from 'lucide-react'
import { ConversationProvider, useConversation } from '../lib/conversation'
import { useNavigate, useSearchParams } from 'react-router-dom'
import AIStageProgress, { CONVERSATION_CONNECT_STAGES } from '../components/AIStageProgress'
import ConversationHintSheet from '../components/ConversationHintSheet'
import ConversationRecapEntry from '../components/ConversationRecapEntry'
import LiveTranslationText from '../components/LiveTranslationText'
import Navbar from '../components/Navbar'
import ScenarioBriefingCard from '../components/ScenarioBriefingCard'
import ScenarioPhraseBar from '../components/ScenarioPhraseBar'
import { ApiError, API_BASE, api, storage, getAuthSessionRevision } from '../lib/api'
import { isIOSAudioEnv } from '../lib/nativeAudio'
import { acquireIOSCaptureAudioSession } from '../lib/audio'
import { onGateChange } from '../lib/auth'
import { isWrapControlText } from '../lib/conversationAudio'
import {
  ConversationHintController,
  type HintAnchorState,
  type HintRecentMessage,
} from '../lib/conversationHints'
import {
  DEFAULT_CONVERSATION_PREFERENCES,
  getConversationPreferences,
  updateConversationPreferences,
} from '../lib/conversationPreferences'
import { readConversationProviders } from '../lib/conversationProviders'
import { fetchSessionTranslations, type TranslationEntry } from '../lib/conversationTranslations'
import { difficultyMeta } from '../lib/difficulty'
import { syncReminderSchedule } from '../lib/reminders'
import { matchHitPhrases } from '../lib/scenarioMatch'
import {
  LOW_QUOTA_SECONDS, MAX_SESSION_SECONDS, MIN_START_SECONDS,
  formatQuotaClock, resolveSessionLimit,
} from '../lib/quota'
import type {
  ConversationMode,
  ConversationPreferences,
  ConversationProviderChoices,
  ConversationScenarioPreview,
  ConversationScenariosResponse,
  ConversationWrapConnectedResponse,
  ConversationWrapCueResponse,
  CorrectionMode,
  QuotaExhaustedDetail,
  QuotaMe,
  SessionBootstrap,
  SessionControl,
  SessionEndResult,
  SessionTerminationTarget,
} from '../types/api'
import './Conversation.css'

type TranscriptLine = {
  id: string | number
  role: 'user' | 'agent'
  text: string
  final?: boolean
  interrupted?: boolean
}

function sessionError(message: string, context: unknown) {
  const name = context instanceof Error ? context.name : ''
  if (name === 'NotAllowedError' || /permission denied|permission dismissed|notallowederror/i.test(message)) {
    return '麦克风权限未开启，请在系统设置中允许麦克风权限后重试'
  }
  if (name === 'NotFoundError') return '未找到麦克风，请连接麦克风后重试'
  return '实时对话连接失败，请重试'
}

/** 402 + code=quota_exhausted：额度耗尽（detail 为对象，见 lib/api.ts 的 dict detail 兼容） */
function isQuotaExhausted(error: unknown): error is ApiError {
  if (!(error instanceof ApiError) || error.status !== 402) return false
  const detail = error.detail as Partial<QuotaExhaustedDetail> | undefined
  return detail?.code === 'quota_exhausted'
}

/** Bound the status wait; an aborted/late HTTP response never updates page state. */
function readActiveSession(signal: AbortSignal): Promise<SessionControl> {
  return new Promise((resolve, reject) => {
    const abort = () => { cleanup(); reject(new Error('Session status cancelled')) }
    const timer = setTimeout(() => { cleanup(); reject(new Error('Session status timeout')) }, 5000)
    const cleanup = () => { clearTimeout(timer); signal.removeEventListener('abort', abort) }
    if (signal.aborted) { abort(); return }
    signal.addEventListener('abort', abort, { once: true })
    api.get<SessionControl>('/conversation/sessions/active').then(resolve, reject).finally(cleanup)
  })
}

function ConversationSession() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const requestedModeParam = searchParams.get('mode')
  const requestedContentIdRaw = searchParams.get('contentId')
  const requestedContentId = requestedContentIdRaw && /^\d+$/.test(requestedContentIdRaw)
    ? Number(requestedContentIdRaw)
    : null

  const [transcript, setTranscript] = useState<TranscriptLine[]>([])
  const [error, setError] = useState<string | null>(null)
  const [starting, setStarting] = useState(false)
  const [connectStartedAtMs, setConnectStartedAtMs] = useState<number | undefined>(undefined)
  const [connectStage, setConnectStage] = useState<'mic' | 'channel' | 'ready'>('mic')
  const [sessionFullDuplex, setSessionFullDuplex] = useState(false)
  const [startedAt, setStartedAt] = useState<number | null>(null)
  const [ended, setEnded] = useState(false)
  const [showNextSetup, setShowNextSetup] = useState(false)
  const [quota, setQuota] = useState<QuotaMe | null>(null)
  const [quotaFailed, setQuotaFailed] = useState(false)
  const [sessionLimit, setSessionLimit] = useState(MAX_SESSION_SECONDS)
  const [quotaExhausted, setQuotaExhausted] = useState(false)
  const [summary, setSummary] = useState<{ consumed: number; balance: number } | null>(null)
  const [settlementNotice, setSettlementNotice] = useState<string | null>(null)
  const [choices, setChoices] = useState<ConversationProviderChoices | null>(null)
  const [choicesStatus, setChoicesStatus] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [scenariosData, setScenariosData] = useState<ConversationScenariosResponse | null>(null)
  const [manualMode, setManualMode] = useState<ConversationMode | null>(null)
  const [manualScenario, setManualScenario] = useState<ConversationScenarioPreview | null>(null)
  const [activeScenario, setActiveScenario] = useState<ConversationScenarioPreview | null>(null)
  const [preferences, setPreferences] = useState<ConversationPreferences>(DEFAULT_CONVERSATION_PREFERENCES)
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null)
  const [endedSessionId, setEndedSessionId] = useState<string | null>(null)
  const [hintOpen, setHintOpen] = useState(false)
  const [hintState, setHintState] = useState<HintAnchorState | null>(null)
  const [translations, setTranslations] = useState<Record<string, TranslationEntry>>({})
  const translationsRef = useRef<Record<string, TranslationEntry>>({})
  const translationInflightRef = useRef<Set<string>>(new Set())
  const translationEpochRef = useRef(0)
  const translationMountedRef = useRef(true)
  const translationEnabledRef = useRef(false)
  const [liveTranslationCapable, setLiveTranslationCapable] = useState(false)
  const liveTranslationCapableRef = useRef(false)
  const liveEligibleIdsRef = useRef<Set<string>>(new Set())
  const liveFallbackTimersRef = useRef<Map<string, number>>(new Map())
  const hintControllerRef = useRef<ConversationHintController | null>(null)
  const wrapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const sessionLimitRef = useRef(MAX_SESSION_SECONDS)
  const diagnosticsSentRef = useRef<string | null>(null)
  const choicesRequest = useRef(0)
  const startAttempt = useRef(0)
  const mounted = useRef(true)
  const accountRevision = useRef(getAuthSessionRevision())
  const accountToken = useRef(storage.getToken())
  const targetRef = useRef<SessionTerminationTarget | null>(null)
  const [hasTarget, setHasTarget] = useState(false)
  const [discovering, setDiscovering] = useState(true)
  const [discoveryFailed, setDiscoveryFailed] = useState(false)
  const [stopping, setStopping] = useState(false)
  const [controlNotice, setControlNotice] = useState<string | null>(null)
  const discoveryRequest = useRef<AbortController | null>(null)
  const stopEpoch = useRef(0)
  const stopDeadline = useRef<ReturnType<typeof setTimeout> | null>(null)
  const stopRef = useRef<() => void>(() => {})
  const captureReleaseRef = useRef<(() => void) | null>(null)
  const releaseCaptureSession = useCallback(() => {
    const release = captureReleaseRef.current
    captureReleaseRef.current = null
    if (release) release()
  }, [])
  const setTarget = useCallback((target: SessionTerminationTarget | null) => {
    targetRef.current = target
    setHasTarget(target !== null)
  }, [])
  const isAccountCurrent = useCallback(() => mounted.current && accountRevision.current === getAuthSessionRevision(), [])
  const pendingStart = useRef(false)
  const pageRef = useRef<HTMLDivElement | null>(null)
  const setupRef = useRef<HTMLElement | null>(null)
  const transcriptRef = useRef<HTMLElement | null>(null)
  const phaseFocus = useRef<'transcript' | 'setup' | null>(null)
  const transcriptContentRef = useRef<HTMLDivElement | null>(null)
  // App-session settlement handle; the page timer is fallback evidence only.
  const conversationIdRef = useRef<string | null>(null)
  const connectedRef = useRef(false)
  const endStateRef = useRef<'active' | 'requested' | 'settled' | 'abandoned'>('active')
  const settlementEpoch = useRef(0)
  const settlementTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const settlementDeadline = useRef<ReturnType<typeof setTimeout> | null>(null)
  const elapsedRef = useRef(0)

  const cancelSettlement = useCallback(() => {
    settlementEpoch.current++
    if (settlementTimer.current) clearTimeout(settlementTimer.current)
    settlementTimer.current = null
    if (settlementDeadline.current) clearTimeout(settlementDeadline.current)
    settlementDeadline.current = null
  }, [])

  const clearWrapTimer = useCallback(() => {
    if (wrapTimerRef.current) {
      clearTimeout(wrapTimerRef.current)
      wrapTimerRef.current = null
    }
  }, [])

  useEffect(() => {
    const controller = new ConversationHintController((next) => {
      if (mounted.current) setHintState(next)
    })
    hintControllerRef.current = controller
    return () => {
      controller.dispose()
      hintControllerRef.current = null
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    api.get<QuotaMe>('/quota/me')
      .then((data) => {
        if (cancelled) return
        setQuota(data)
        setQuotaFailed(false)
      })
      .catch(() => {
        if (!cancelled) setQuotaFailed(true)
      })
    getConversationPreferences()
      .then((prefs) => {
        if (!cancelled) setPreferences(prefs)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  const discoverActive = useCallback(async () => {
    discoveryRequest.current?.abort()
    const request = new AbortController()
    discoveryRequest.current = request
    const epoch = startAttempt.current
    try {
      const active = await readActiveSession(request.signal)
      if (request.signal.aborted || !isAccountCurrent() || epoch !== startAttempt.current || targetRef.current) return
      setDiscoveryFailed(false)
      if (active.session_id && (active.application_state === 'active' || active.application_state === 'expired')) {
        setTarget({ session_id: active.session_id })
        setControlNotice('账户有尚未结束的对话，请先结束旧对话，再明确开始新对话。')
      }
    } catch {
      if (!request.signal.aborted && isAccountCurrent() && epoch === startAttempt.current) {
        setDiscoveryFailed(true)
        setControlNotice('无法确认账户当前对话状态，请重试检查后再开始。')
      }
    } finally {
      if (!request.signal.aborted && isAccountCurrent() && epoch === startAttempt.current) setDiscovering(false)
    }
  }, [isAccountCurrent, setTarget])
  useEffect(() => {
    // Discovery only updates state after its authenticated network await.
    // oxlint-disable-next-line react/set-state-in-effect
    void discoverActive()
    return () => discoveryRequest.current?.abort()
  }, [discoverActive])

  const loadChoices = useCallback(async () => {
    const request = ++choicesRequest.current
    setChoicesStatus('loading')
    try {
      const [data, scenariosRes] = await Promise.all([
        readConversationProviders(),
        api.get<ConversationScenariosResponse>('/conversation/scenarios').catch(() => null),
      ])
      if (!isAccountCurrent() || request !== choicesRequest.current) return
      setChoices(data)
      if (scenariosRes) setScenariosData(scenariosRes)
      setChoicesStatus('ready')
    } catch {
      if (isAccountCurrent() && request === choicesRequest.current) setChoicesStatus('failed')
    }
  }, [isAccountCurrent])
  useEffect(() => {
    let active = true
    const requests = choicesRequest
    void Promise.resolve().then(() => { if (active) void loadChoices() })
    return () => { active = false; requests.current++ }
  }, [loadChoices])

  /** Stop-request acceptance is not settlement. Retry the idempotent end endpoint
   * for at most ten attempts; every result/timer belongs to this app session. */
  const reportSessionEnd = useCallback((keepalive: boolean) => {
    if (keepalive) cancelSettlement()
    const conversationId = conversationIdRef.current
    if (!conversationId || endStateRef.current === 'settled' || endStateRef.current === 'abandoned') return
    if (!keepalive && endStateRef.current === 'requested') return
    endStateRef.current = keepalive ? 'abandoned' : 'requested'
    connectedRef.current = false
    const payload = { client_duration_seconds: Math.max(0, Math.round(elapsedRef.current)) }
    if (keepalive) {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' }
      const jwt = accountRevision.current === getAuthSessionRevision() ? storage.getToken() : accountToken.current
      if (jwt) headers.Authorization = `Bearer ${jwt}`
      void fetch(`${API_BASE}/conversation/sessions/${conversationId}/end`, {
        method: 'POST', headers, body: JSON.stringify(payload), keepalive: true,
      })
        .catch(() => { /* Reconciliation remains the fallback after leaving. */ })
        .finally(() => { void syncReminderSchedule({ force: true }) })
      return
    }
    setSettlementNotice('正在结算本次对话…')
    const epoch = settlementEpoch.current
    const isCurrent = () => isAccountCurrent() && epoch === settlementEpoch.current && conversationId === conversationIdRef.current
    settlementDeadline.current = setTimeout(() => {
      if (!isCurrent()) return
      cancelSettlement()
      setSettlementNotice('结算暂未完成，请稍后查看额度')
    }, 15000)
    let attempts = 0
    const poll = async () => {
      attempts++
      try {
        const result = await api.post<SessionEndResult>(`/conversation/sessions/${conversationId}/end`, payload)
        if (!isCurrent()) return
        if (result.status === 'settled' || result.status === 'settled_unverified') {
          endStateRef.current = 'settled'
          if (settlementDeadline.current) clearTimeout(settlementDeadline.current)
          settlementDeadline.current = null
          setSettlementNotice(null)
          setSummary({ consumed: result.consumed_seconds, balance: result.balance_seconds })
          setQuota((current) => current ? { ...current, balance_seconds: result.balance_seconds } : current)
          void syncReminderSchedule({ force: true })
          // Refetch authoritative totals rather than adding a deduction twice.
          try {
            const refreshed = await api.get<QuotaMe>('/quota/me')
            if (isCurrent()) { setQuota(refreshed); setQuotaFailed(false) }
          } catch { /* The settled balance above is still usable. */ }
          return
        }
      } catch { /* Transient errors share the same bounded retry budget. */ }
      if (!isCurrent()) return
      if (attempts < 10) {
        settlementTimer.current = setTimeout(() => { settlementTimer.current = null; void poll() }, 1000)
      } else {
        cancelSettlement()
        setSettlementNotice('结算暂未完成，请稍后查看额度')
      }
    }
    void poll()
  }, [cancelSettlement, isAccountCurrent])

  const clearLiveTranslationState = useCallback(() => {
    liveFallbackTimersRef.current.forEach((timerId) => window.clearTimeout(timerId))
    liveFallbackTimersRef.current.clear()
    liveEligibleIdsRef.current.clear()
    liveTranslationCapableRef.current = false
    setLiveTranslationCapable(false)
  }, [])

  const conversation = useConversation({
    onMessage: ({ message, source, event_id, final }) => {
      if (!isAccountCurrent() || !message.trim() || isWrapControlText(message)) return
      const isFinal = final ?? true
      if (source !== 'user' && liveTranslationCapableRef.current && translationEnabledRef.current) {
        liveEligibleIdsRef.current.add(String(event_id))
      }
      setTranscript((current) => {
        const line: TranscriptLine = {
          id: event_id,
          role: source === 'user' ? 'user' : 'agent',
          text: message,
          final: isFinal,
        }
        const existing = current.findIndex((item) => item.id === event_id && item.role === line.role)
        if (existing < 0) return [...current, line]
        const prev = current[existing]
        return current.map((item, index) => (index === existing ? { ...prev, ...line, final: prev.final || isFinal } : item))
      })
    },
    onReadyMeta: ({ liveTranslation }) => {
      if (!isAccountCurrent()) return
      liveTranslationCapableRef.current = liveTranslation
      setLiveTranslationCapable(liveTranslation)
    },
    onTranslation: (event) => {
      if (!isAccountCurrent() || !translationMountedRef.current) return
      const key = event.item_id
      const timerId = liveFallbackTimersRef.current.get(key)
      if (timerId !== undefined) {
        window.clearTimeout(timerId)
        liveFallbackTimersRef.current.delete(key)
      }
      translationInflightRef.current.delete(key)
      setTranslations((current) => {
        const prev = current[key]
        if (event.status === 'streaming' && prev?.status === 'ready') return current
        const nextEntry: TranslationEntry = {
          status: event.status,
          ...(event.text !== undefined
            ? { translation: event.text }
            : prev?.translation
              ? { translation: prev.translation }
              : {}),
          ...(event.error ? { error: event.error } : {}),
        }
        const next: Record<string, TranslationEntry> = { ...current, [key]: nextEntry }
        translationsRef.current = next
        return next
      })
    },
    onInterrupted: () => {
      if (!isAccountCurrent()) return
      setTranscript((current) => {
        const lastAgent = current.map((line) => line.role).lastIndexOf('agent')
        return current.map((line, index) => index === lastAgent ? { ...line, interrupted: true, final: true } : line)
      })
    },
    onTranscriptSnapshot: (lines) => {
      if (!isAccountCurrent()) return
      setTranscript(
        lines
          .filter((line) => line.text.trim() && !isWrapControlText(line.text))
          .map((line) => ({ id: line.id, role: line.role, text: line.text, final: true })),
      )
    },
    onConnect: () => {
      if (!isAccountCurrent() || !targetRef.current) return
      pendingStart.current = false
      connectedRef.current = true
      elapsedRef.current = 0
      setError(null)
      setStarting(false)
      setConnectStartedAtMs(undefined)
      setConnectStage('ready')
      setStartedAt(Date.now())
      const sid = conversationIdRef.current
      if (!sid) return
      clearWrapTimer()
      void api.post<ConversationWrapConnectedResponse>(`/conversation/sessions/${encodeURIComponent(sid)}/connected`)
        .then((res) => {
          if (!isAccountCurrent() || !connectedRef.current || sid !== conversationIdRef.current) return
          if (res.server_managed || sessionLimitRef.current < 120 || res.wrap_after_seconds <= 0) return
          wrapTimerRef.current = window.setTimeout(() => {
            wrapTimerRef.current = null
            if (!isAccountCurrent() || !connectedRef.current || sid !== conversationIdRef.current) return
            void api.post<ConversationWrapCueResponse>(`/conversation/sessions/${encodeURIComponent(sid)}/wrap-cue`)
              .then((cue) => {
                if (!isAccountCurrent() || !connectedRef.current || sid !== conversationIdRef.current) return
                if (cue.source === 'client' && cue.instruction && !cue.already_sent) {
                  void injectWrapCueRef.current(cue.instruction)
                }
              })
              .catch(() => {})
          }, res.wrap_after_seconds * 1000)
        })
        .catch(() => {})
    },
    onDisconnect: (details) => {
      if (!isAccountCurrent()) return
      clearWrapTimer()
      clearLiveTranslationState()
      pendingStart.current = false
      setStarting(false)
      setStartedAt(null)
      setEnded(true)
      setEndedSessionId((cur) => cur ?? conversationIdRef.current)
      setHintOpen(false)
      if (details.reason === 'error') setError('实时对话连接中断，请重试')
      stopRef.current()
    },
    onError: (message, context: unknown) => {
      if (!isAccountCurrent()) return
      clearWrapTimer()
      pendingStart.current = false
      setStarting(false)
      setStartedAt(null)
      setEndedSessionId((cur) => cur ?? conversationIdRef.current)
      setHintOpen(false)
      setError(sessionError(message, context))
      stopRef.current()
    },
  })

  const { endSession, consumeAudioDiagnostics, injectWrapCue } = conversation
  const injectWrapCueRef = useRef(injectWrapCue)
  useEffect(() => {
    injectWrapCueRef.current = injectWrapCue
  }, [injectWrapCue])

  const flushDiagnostics = useCallback((keepalive: boolean) => {
    const sid = conversationIdRef.current
    if (!sid || diagnosticsSentRef.current === sid) return
    const diagnostics = consumeAudioDiagnostics(elapsedRef.current)
    if (!diagnostics) return
    diagnosticsSentRef.current = sid
    if (keepalive) {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' }
      const jwt = accountRevision.current === getAuthSessionRevision() ? storage.getToken() : accountToken.current
      if (jwt) headers.Authorization = `Bearer ${jwt}`
      void fetch(`${API_BASE}/conversation/sessions/${encodeURIComponent(sid)}/audio-diagnostics`, {
        method: 'POST',
        headers,
        body: JSON.stringify(diagnostics),
        keepalive: true,
      }).catch(() => {})
      return
    }
    void api.post(`/conversation/sessions/${encodeURIComponent(sid)}/audio-diagnostics`, diagnostics).catch(() => {})
  }, [consumeAudioDiagnostics])

  const closingLocal = useRef(false)
  const endConversation = useCallback(async () => {
    if (closingLocal.current) return
    const target = targetRef.current
    const epoch = ++stopEpoch.current
    startAttempt.current++
    pendingStart.current = false
    clearWrapTimer()
    setHintOpen(false)
    flushDiagnostics(false)
    closingLocal.current = true
    endSession()
    closingLocal.current = false
    releaseCaptureSession()
    setStarting(false)
    setStartedAt(null)
    setEnded(true)
    setEndedSessionId((cur) => cur ?? conversationIdRef.current)
    if (!target) return
    setStopping(true)
    setControlNotice('本机媒体已停止，正在请求账户结束…')
    if (stopDeadline.current) clearTimeout(stopDeadline.current)
    try {
      const result = await Promise.race([
        api.post<SessionControl>('/conversation/sessions/terminate', target),
        new Promise<never>((_, reject) => {
          stopDeadline.current = setTimeout(() => reject(new Error('Stop acknowledgment timeout')), 5000)
        }),
      ])
      if (!isAccountCurrent() || epoch !== stopEpoch.current) return
      if (result.application_state !== 'revoked' && result.application_state !== 'ended') throw new Error('Stop not acknowledged')
      setTarget(null)
      setDiscoveryFailed(false)
      setDiscovering(false)
      setControlNotice(result.transport_state === 'unconfirmed'
        ? '账户对话已结束，可明确开始新对话；远端连接与结算将在后台确认。'
        : '账户对话已结束，可明确开始新对话；如有英文记录，同步后可在对话复盘查看。')
      reportSessionEnd(false)
    } catch {
      if (isAccountCurrent() && epoch === stopEpoch.current) {
        setControlNotice('本机媒体已停止，但账户结束尚未确认，请重试结束。')
      }
    } finally {
      if (epoch === stopEpoch.current) {
        if (stopDeadline.current) clearTimeout(stopDeadline.current)
        stopDeadline.current = null
        if (isAccountCurrent()) setStopping(false)
      }
    }
  }, [clearWrapTimer, endSession, flushDiagnostics, isAccountCurrent, releaseCaptureSession, reportSessionEnd, setTarget])
  useEffect(() => { stopRef.current = () => { void endConversation() } }, [endConversation])
  const isActive = conversation.status === 'connecting' || conversation.status === 'connected'
  useEffect(() => {
    if (conversation.status === 'error') endSession()
  }, [conversation.status, endSession])
  const selectionLocked = isActive || starting || hasTarget || stopping || discovering || discoveryFailed
  const serviceAvailable = !choices || choices.providers.length > 0
  const canStart = !selectionLocked && choicesStatus === 'ready' && serviceAvailable
  useEffect(() => {
    const sid = conversationIdRef.current
    if (!sid || !isActive) return
    const attempt = startAttempt.current
    const deadline = Date.now() + (sessionLimit + 30) * 1000
    const request = new AbortController()
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const current = () => !cancelled && isAccountCurrent() && attempt === startAttempt.current && sid === conversationIdRef.current
    const check = async () => {
      try {
        const active = await readActiveSession(request.signal)
        if (!current()) return
        if (!active.application_state) throw new Error('Invalid session status')
        if (active.session_id !== sid || active.application_state !== 'active') {
          stopRef.current()
          return
        }
      } catch {
        if (current()) setControlNotice('暂时无法核实账户对话状态；尚未确认远端连接状态。可主动结束并重试。')
      }
      if (current() && Date.now() < deadline) timer = setTimeout(() => { void check() }, 2000)
    }
    timer = setTimeout(() => { void check() }, 2000)
    return () => { cancelled = true; request.abort(); if (timer) clearTimeout(timer) }
  }, [isActive, isAccountCurrent, sessionLimit])
  // 额度不足：402 之后，或 /quota/me 已知余额低于开话门槛
  const insufficient = quotaExhausted
    || (quota !== null && quota.balance_seconds < MIN_START_SECONDS)
  // A stopped local adapter does not mean the account target was released.
  const showCall = starting || isActive || hasTarget || stopping
  const showReview = !showCall && ended && transcript.length > 0 && !showNextSetup
  const showTranscript = showCall || showReview
  const showCallActions = conversation.status === 'connected' && !stopping
  const statusLabel = stopping ? '正在确认结束'
    : showCallActions ? conversation.isMuted ? '已静音' : conversation.isSpeaking ? 'AI 正在说话' : '请说话'
    : starting || isActive ? '正在连接'
    : hasTarget ? ended || error ? '账户结束尚未确认' : '账户有未结束的对话'
    : ended && !showNextSetup ? '本次对话已结束' : ''

  useLayoutEffect(() => {
    const destination = showTranscript ? transcriptRef.current : setupRef.current
    if (phaseFocus.current !== (showTranscript ? 'transcript' : 'setup') || !destination) return
    phaseFocus.current = null
    if (document.activeElement === document.body) destination.focus({ preventScroll: true })
  }, [showTranscript])

  const scrollTranscriptToLatest = useCallback(() => {
    const region = transcriptRef.current
    if (!region) return
    region.scrollTop = region.scrollHeight
    const pageEl = pageRef.current
    if (
      pageEl
      && pageEl.scrollHeight > pageEl.clientHeight + 1
      && !pageEl.querySelector('.conversation-recap-entry.is-ready')
    ) {
      const bottomOverflow = region.getBoundingClientRect().bottom - pageEl.getBoundingClientRect().bottom
      if (bottomOverflow > 0) {
        pageEl.scrollTop += Math.ceil(bottomOverflow)
      }
    }
  }, [])

  useLayoutEffect(() => {
    if (!showTranscript) {
      if (pageRef.current) pageRef.current.scrollTop = 0
      return
    }
    scrollTranscriptToLatest()
  }, [showTranscript, transcript, ended, summary, controlNotice, settlementNotice, error, endedSessionId, scrollTranscriptToLatest])

  useLayoutEffect(() => {
    if (!showTranscript) return
    const region = transcriptRef.current
    const content = transcriptContentRef.current
    if (!region || !content) return
    scrollTranscriptToLatest()
    const observer = new ResizeObserver(scrollTranscriptToLatest)
    observer.observe(region)
    observer.observe(content)
    if (pageRef.current) {
      observer.observe(pageRef.current)
      const recapEl = pageRef.current.querySelector('.conversation-recap-entry')
      if (recapEl) observer.observe(recapEl)
    }
    return () => observer.disconnect()
  }, [showTranscript, endedSessionId, scrollTranscriptToLatest])

  useEffect(() => {
    if (!startedAt || conversation.status !== 'connected') return
    const update = () => {
      const elapsed = Math.floor((Date.now() - startedAt) / 1000)
      elapsedRef.current = elapsed
      if (elapsed >= sessionLimit) {
        stopRef.current()
        setError(sessionLimit >= MAX_SESSION_SECONDS
          ? '本次对话已达到 10 分钟上限'
          : '本次对话已达到额度时长上限')
      }
    }
    update()
    const timer = window.setInterval(update, 1000)
    return () => window.clearInterval(timer)
  }, [conversation.status, endSession, sessionLimit, startedAt])

  useEffect(() => {
    mounted.current = true
    const leave = () => {
      // A token fetch can finish after the SDK provider has already unmounted.
      startAttempt.current++
      pendingStart.current = false
      clearWrapTimer()
      flushDiagnostics(true)
      const epoch = ++stopEpoch.current
      if (stopDeadline.current) clearTimeout(stopDeadline.current)
      stopDeadline.current = null
      const target = targetRef.current
      if (target) {
        const jwt = accountRevision.current === getAuthSessionRevision() ? storage.getToken() : accountToken.current
        void fetch(`${API_BASE}/conversation/sessions/terminate`, {
          method: 'POST', headers: { 'Content-Type': 'application/json', ...(jwt ? { Authorization: `Bearer ${jwt}` } : {}) },
          body: JSON.stringify(target), keepalive: true,
        }).then(async (response) => {
          if (!response.ok) throw new Error('Exit stop not acknowledged')
          const result: SessionControl = await response.json()
          if (!isAccountCurrent() || epoch !== stopEpoch.current) return
          if (result.application_state !== 'revoked' && result.application_state !== 'ended') throw new Error('Exit stop not acknowledged')
          setTarget(null)
          setStopping(false)
          setControlNotice('账户对话已结束；远端连接与结算将在后台确认。')
        }).catch(() => {
          if (isAccountCurrent() && epoch === stopEpoch.current) setControlNotice('本机媒体已停止，但账户结束尚未确认，请重试结束。')
        })
      }
      reportSessionEnd(true)
      endSession()
      releaseCaptureSession()
    }
    const onPageHide = () => {
      leave()
      setStarting(false)
      setStartedAt(null)
      setEnded(true)
    }
    window.addEventListener('pagehide', onPageHide)
    return () => {
      mounted.current = false
      window.removeEventListener('pagehide', onPageHide)
      leave()
    }
  }, [clearWrapTimer, endSession, flushDiagnostics, reportSessionEnd, releaseCaptureSession, isAccountCurrent, setTarget])

  const recentScenarios = useMemo(() => scenariosData?.recent ?? [], [scenariosData])
  const defaultScenario = useMemo(() => {
    if (requestedContentId !== null) {
      const matched = recentScenarios.find((item) => item.content_id === requestedContentId)
      if (matched) return matched
    }
    return scenariosData?.today ?? recentScenarios[0] ?? null
  }, [recentScenarios, requestedContentId, scenariosData])
  const selectedScenario = manualScenario ?? defaultScenario
  const topicSupported = Boolean(scenariosData?.supports_topic_mode)
  const canUseTopic = topicSupported && selectedScenario !== null
  const mode: ConversationMode = canUseTopic
    ? (manualMode ?? (requestedModeParam === 'free' ? 'free' : 'topic'))
    : 'free'
  const topicUnsupportedNotice = requestedModeParam === 'topic' && choicesStatus === 'ready' && scenariosData !== null && !topicSupported
  const learnerLevelMeta = scenariosData
    ? difficultyMeta(scenariosData.learner_difficulty, scenariosData.learner_cefr)
    : null
  const activePhraseTargetCount = Math.min(5, activeScenario?.target_phrases.length ?? 0)
  const activeHitCount = useMemo(() => {
    if (!activeScenario || !activeScenario.target_phrases.length) return 0
    return matchHitPhrases(transcript, activeScenario.target_phrases.slice(0, 5)).size
  }, [activeScenario, transcript])

  const finalizedTranscript = useMemo(
    () => transcript.filter((line) => line.final !== false && !isWrapControlText(line.text) && line.text.trim()),
    [transcript],
  )
  const latestFinalAgent = useMemo(
    () => [...finalizedTranscript].reverse().find((line) => line.role === 'agent') ?? null,
    [finalizedTranscript],
  )
  const recentHintMessages = useMemo<HintRecentMessage[]>(() => {
    if (!latestFinalAgent) return []
    const idx = finalizedTranscript.findIndex(
      (line) => line.id === latestFinalAgent.id && line.role === 'agent',
    )
    const slice = idx >= 0
      ? finalizedTranscript.slice(Math.max(0, idx - 5), idx + 1)
      : finalizedTranscript.slice(-6)
    let total = 0
    const picked: HintRecentMessage[] = []
    for (let i = slice.length - 1; i >= 0; i--) {
      const item = slice[i]
      if (total + item.text.length > 2400 && picked.length > 0) break
      total += item.text.length
      picked.unshift({
        id: String(item.id),
        role: item.role,
        text: item.text,
        final: true,
      })
    }
    return picked
  }, [finalizedTranscript, latestFinalAgent])

  useEffect(() => {
    if (!showCallActions || !activeSessionId || !latestFinalAgent || !recentHintMessages.length) return
    hintControllerRef.current?.schedulePrefetch(
      activeSessionId,
      String(latestFinalAgent.id),
      recentHintMessages,
    )
  }, [showCallActions, activeSessionId, latestFinalAgent, recentHintMessages])

  useEffect(() => {
    translationEnabledRef.current = preferences.translation_enabled
  }, [preferences.translation_enabled])

  useEffect(() => {
    translationMountedRef.current = true
    const inflight = translationInflightRef.current
    const fallbackTimers = liveFallbackTimersRef.current
    return () => {
      translationMountedRef.current = false
      translationEpochRef.current += 1
      inflight.clear()
      fallbackTimers.forEach((timerId) => window.clearTimeout(timerId))
      fallbackTimers.clear()
    }
  }, [])

  useEffect(() => {
    const sid = activeSessionId ?? conversationIdRef.current
    if (!preferences.translation_enabled || !sid) return
    const pending = transcript
      .map((line, idx) => ({ line, idx }))
      .filter(({ line }) =>
        line.role === 'agent'
        && line.final !== false
        && !isWrapControlText(line.text)
        && Boolean(line.text.trim())
        && !translationsRef.current[String(line.id)]
        && !translationInflightRef.current.has(String(line.id)),
      )
    if (!pending.length) return
    const epoch = translationEpochRef.current
    const inflight = translationInflightRef.current

    const immediate = pending.filter(({ line }) => !liveEligibleIdsRef.current.has(String(line.id)))
    const deferred = pending.filter(({ line }) => liveEligibleIdsRef.current.has(String(line.id)))

    if (immediate.length > 0) {
      immediate.forEach(({ line }) => inflight.add(String(line.id)))
      const requestItems = immediate.map(({ line, idx }) => ({
        message_id: String(line.id),
        sequence: idx,
        text: line.text,
      }))
      void fetchSessionTranslations(sid, requestItems).then((results) => {
        if (epoch === translationEpochRef.current) {
          immediate.forEach(({ line }) => inflight.delete(String(line.id)))
        }
        if (epoch !== translationEpochRef.current || !translationMountedRef.current || !isAccountCurrent()) return
        setTranslations((current) => {
          const next = { ...current }
          for (const item of results) {
            next[item.message_id] = {
              status: item.status,
              translation: item.translation,
              ...(item.error ? { error: item.error } : {}),
            }
          }
          translationsRef.current = next
          return next
        })
      })
    }

    for (const { line, idx } of deferred) {
      const key = String(line.id)
      if (liveFallbackTimersRef.current.has(key)) continue
      const timerId = window.setTimeout(() => {
        liveFallbackTimersRef.current.delete(key)
        if (
          epoch !== translationEpochRef.current
          || !translationMountedRef.current
          || !isAccountCurrent()
          || !translationEnabledRef.current
          || translationsRef.current[key]
          || inflight.has(key)
        ) {
          return
        }
        inflight.add(key)
        void fetchSessionTranslations(sid, [{ message_id: key, sequence: idx, text: line.text }]).then((results) => {
          if (epoch === translationEpochRef.current) {
            inflight.delete(key)
          }
          if (epoch !== translationEpochRef.current || !translationMountedRef.current || !isAccountCurrent()) return
          setTranslations((current) => {
            const next = { ...current }
            for (const item of results) {
              if (next[item.message_id]?.status === 'ready') continue
              next[item.message_id] = {
                status: item.status,
                translation: item.translation,
                ...(item.error ? { error: item.error } : {}),
              }
            }
            translationsRef.current = next
            return next
          })
        })
      }, 1800)
      liveFallbackTimersRef.current.set(key, timerId)
    }

    const finalizedStreaming = transcript
      .map((line, idx) => ({ line, idx }))
      .filter(({ line }) =>
        line.role === 'agent'
        && line.final !== false
        && !isWrapControlText(line.text)
        && Boolean(line.text.trim())
        && translationsRef.current[String(line.id)]?.status === 'streaming'
        && !translationInflightRef.current.has(String(line.id)),
      )

    for (const { line, idx } of finalizedStreaming) {
      const key = String(line.id)
      if (liveFallbackTimersRef.current.has(key)) continue
      const timerId = window.setTimeout(() => {
        liveFallbackTimersRef.current.delete(key)
        if (
          epoch !== translationEpochRef.current
          || !translationMountedRef.current
          || !isAccountCurrent()
          || !translationEnabledRef.current
          || translationsRef.current[key]?.status !== 'streaming'
          || inflight.has(key)
        ) {
          return
        }
        inflight.add(key)
        void fetchSessionTranslations(sid, [{ message_id: key, sequence: idx, text: line.text }]).then((results) => {
          if (epoch === translationEpochRef.current) {
            inflight.delete(key)
          }
          if (epoch !== translationEpochRef.current || !translationMountedRef.current || !isAccountCurrent()) return
          setTranslations((current) => {
            const next = { ...current }
            for (const item of results) {
              if (next[item.message_id]?.status === 'ready') continue
              next[item.message_id] = {
                status: item.status,
                translation: item.translation,
                ...(item.error ? { error: item.error } : {}),
              }
            }
            translationsRef.current = next
            return next
          })
        })
      }, 4500)
      liveFallbackTimersRef.current.set(key, timerId)
    }
  }, [preferences.translation_enabled, activeSessionId, transcript, isAccountCurrent])

  const changeCorrectionMode = (nextMode: CorrectionMode) => {
    if (selectionLocked || preferences.correction_mode === nextMode) return
    setPreferences((cur) => ({ ...cur, correction_mode: nextMode }))
    void updateConversationPreferences({ correction_mode: nextMode })
      .then((saved) => { if (isAccountCurrent()) setPreferences(saved) })
      .catch(() => {})
  }

  const toggleTranslation = () => {
    const next = !preferences.translation_enabled
    translationEnabledRef.current = next
    setPreferences((cur) => ({ ...cur, translation_enabled: next }))
    conversation.setTranslationEnabled(next)
    void updateConversationPreferences({ translation_enabled: next })
      .then((saved) => { if (isAccountCurrent()) setPreferences(saved) })
      .catch(() => {})
  }

  const retryLineTranslation = (line: TranscriptLine, sequence: number) => {
    const sid = activeSessionId ?? conversationIdRef.current
    if (!sid) return
    const key = String(line.id)
    if (translationInflightRef.current.has(key)) return
    const epoch = translationEpochRef.current
    const inflight = translationInflightRef.current
    inflight.add(key)
    setTranslations((current) => {
      const next: Record<string, TranslationEntry> = { ...current, [key]: { status: 'loading' } }
      translationsRef.current = next
      return next
    })
    void fetchSessionTranslations(sid, [{ message_id: key, sequence, text: line.text }]).then((results) => {
      if (epoch === translationEpochRef.current) {
        inflight.delete(key)
      }
      if (epoch !== translationEpochRef.current || !translationMountedRef.current || !isAccountCurrent()) return
      setTranslations((current) => {
        const next = { ...current }
        for (const item of results) {
          next[item.message_id] = {
            status: item.status,
            translation: item.translation,
            ...(item.error ? { error: item.error } : {}),
          }
        }
        translationsRef.current = next
        return next
      })
    })
  }

  const openHints = () => {
    const sid = activeSessionId ?? conversationIdRef.current
    const anchorId = latestFinalAgent ? String(latestFinalAgent.id) : '__opening__'
    const state = hintControllerRef.current?.openForAnchor(sid, anchorId, recentHintMessages) ?? null
    setHintState(state)
    setHintOpen(true)
  }

  const cycleHints = () => {
    const sid = activeSessionId ?? conversationIdRef.current
    const anchorId = hintState?.anchorId ?? (latestFinalAgent ? String(latestFinalAgent.id) : '__opening__')
    const state = hintControllerRef.current?.cycleNext(sid, anchorId, recentHintMessages) ?? null
    setHintState(state)
  }

  const closeHints = () => {
    setHintOpen(false)
    hintControllerRef.current?.dismiss()
  }

  const startConversation = async () => {
    if (!canStart || insufficient || targetRef.current || pendingStart.current) return
    captureReleaseRef.current ??= acquireIOSCaptureAudioSession()
    // Pre-create & unlock AudioContext and start mic/worklet in parallel with session bootstrap.
    let prewarmedContext: AudioContext | null = null
    let prewarmedStream: Promise<MediaStream> | null = null
    let prewarmedWorklet: Promise<void> | null = null
    const isRelayProvider = (
      choices?.default_provider === 'gemini'
      || choices?.default_provider === 'gemini_duplex'
      || choices?.default_provider === 'qwen'
    )
    if (isRelayProvider) {
      const Ctor = window.AudioContext || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (Ctor) {
        try {
          prewarmedContext = new Ctor()
          void prewarmedContext.resume?.().catch(() => {})
          if (isIOSAudioEnv()) {
            const buf = prewarmedContext.createBuffer(1, 1, 22050)
            const src = prewarmedContext.createBufferSource()
            src.buffer = buf
            src.connect(prewarmedContext.destination)
            src.start(0)
          }
          if (prewarmedContext.audioWorklet?.addModule) {
            prewarmedWorklet = prewarmedContext.audioWorklet.addModule('/conversation-pcm.js')
            prewarmedWorklet.catch(() => {})
          }
        } catch {
          prewarmedContext = null
          prewarmedWorklet = null
        }
      }
      if (typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getUserMedia === 'function') {
        try {
          prewarmedStream = navigator.mediaDevices.getUserMedia({
            audio: {
              channelCount: 1,
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            },
          })
          prewarmedStream.catch(() => {})
        } catch {
          prewarmedStream = null
        }
      }
    }
    const cleanupPrewarm = () => {
      void prewarmedContext?.close?.().catch(() => {})
      if (prewarmedStream) {
        void prewarmedStream
          .then((stream) => stream.getTracks().forEach((track) => track.stop()))
          .catch(() => {})
      }
      prewarmedContext = null
      prewarmedStream = null
      prewarmedWorklet = null
    }
    phaseFocus.current = 'transcript'
    const attempt = ++startAttempt.current
    const attemptId = crypto.randomUUID()
    stopEpoch.current++
    setTarget({ start_attempt_id: attemptId })
    setControlNotice(null)
    cancelSettlement()
    conversationIdRef.current = null
    diagnosticsSentRef.current = null
    setActiveSessionId(null)
    setEndedSessionId(null)
    setSessionFullDuplex(Boolean(choices?.full_duplex || choices?.default_provider === 'gemini_duplex'))
    setConnectStartedAtMs(Date.now())
    setConnectStage('mic')
    translationEpochRef.current += 1
    translationsRef.current = {}
    setTranslations({})
    translationInflightRef.current.clear()
    clearLiveTranslationState()
    setHintOpen(false)
    setHintState(null)
    hintControllerRef.current?.reset()
    clearWrapTimer()
    endStateRef.current = 'active'
    pendingStart.current = true
    setStarting(true)
    setEnded(false)
    setShowNextSetup(false)
    setError(null)
    setSummary(null)
    setSettlementNotice(null)
    setTranscript([])
    elapsedRef.current = 0
    const nextScenario = mode === 'topic' ? selectedScenario : null
    setActiveScenario(nextScenario)
    try {
      const startBody: Record<string, unknown> = {
        start_attempt_id: attemptId,
        mode,
      }
      if (mode === 'topic' && nextScenario) {
        startBody.content_id = nextScenario.content_id
      }
      const response = await api.post<SessionBootstrap>('/conversation/sessions', startBody)
      if (!isAccountCurrent() || attempt !== startAttempt.current) {
        cleanupPrewarm()
        return
      }
      setTarget({ session_id: response.session_id })
      conversationIdRef.current = response.session_id
      setActiveSessionId(response.session_id)
      setSessionFullDuplex(Boolean(response.session_features?.full_duplex || response.provider === 'gemini_duplex'))
      connectedRef.current = false
      endStateRef.current = 'active'
      if (response.scenario) setActiveScenario(response.scenario)
      else if (response.mode === 'free') setActiveScenario(null)
      if (response.session_features) {
        setPreferences((cur) => ({ ...cur, ...response.session_features }))
      }
      hintControllerRef.current?.configureSession(
        response.session_id,
        response.hint_fallback,
        response.scenario ?? nextScenario,
      )
      const resolvedLimit = resolveSessionLimit(response.session_limit_seconds, response.balance_seconds)
      sessionLimitRef.current = resolvedLimit
      setSessionLimit(resolvedLimit)
      conversation.startSession(response, {
        audioContext: prewarmedContext,
        mediaStream: prewarmedStream,
        workletReady: prewarmedWorklet,
        onConnectStage: setConnectStage,
      })
      prewarmedContext = null
      prewarmedStream = null
      prewarmedWorklet = null
    } catch (caught) {
      cleanupPrewarm()
      releaseCaptureSession()
      if (!isAccountCurrent() || attempt !== startAttempt.current) return
      pendingStart.current = false
      setStarting(false)
      setConnectStartedAtMs(undefined)
      if (isQuotaExhausted(caught)) {
        setTarget(null)
        const detail = caught.detail as QuotaExhaustedDetail
        setQuotaExhausted(true)
        if (typeof detail.balance_seconds === 'number') {
          setQuota((current) => (current ? { ...current, balance_seconds: detail.balance_seconds } : current))
        }
        setError(caught.message)
      } else if (caught instanceof ApiError && caught.status === 409) {
        setTarget(null)
        setDiscovering(true)
        setError(caught.message)
        void discoverActive()
      } else if (caught instanceof ApiError) {
        // These explicit bootstrap rejections did not leave a live admission.
        // Network/5xx uncertainty (notably 500) retains the actionable attempt target.
        if ([403, 422, 429, 502, 503].includes(caught.status)) setTarget(null)
        if (caught.status === 503 && choices) void loadChoices()
        setError(caught.message)
      } else {
        setError('无法开始实时对话，请重试')
      }
    }
  }

  const goRecharge = () => navigate('/recharge')

  // 进度条：余额 / 赠送总额；购买后余额可超过赠送额，按满格显示
  const giftSeconds = quota ? Math.max(1, quota.gift_minutes * 60) : 1
  const quotaPercent = quota
    ? Math.min(100, Math.max(0, Math.round((quota.balance_seconds / giftSeconds) * 100)))
    : 0
  const lowQuota = quota !== null && quota.balance_seconds <= LOW_QUOTA_SECONDS

  return (
    <div ref={pageRef} className={`page page-full conversation-page${showTranscript ? ' conversation-page--transcript' : ''}`}>
      <Navbar
        className="page-heading conversation-heading"
        title="口语对话"
        fallback="/profile"
        right={(
          <button className="icon-button" type="button" aria-label="对话历史" title="对话历史" onClick={() => navigate('/conversation/history')}>
            <History size={19} aria-hidden />
          </button>
        )}
      />

      <span className="sr-only" role="status">{statusLabel}</span>
      {showTranscript ? (
        <section className="conversation-status" aria-label="实时对话">
          <span className={`conversation-status__badge${showCallActions ? ' is-live' : ''}`} aria-hidden>{statusLabel}</span>
          <button
            type="button"
            className={`conversation-translation-toggle${preferences.translation_enabled ? ' is-active' : ''}`}
            aria-pressed={preferences.translation_enabled}
            onClick={toggleTranslation}
          >
            <Languages size={14} aria-hidden />
            AI 译文
          </button>
        </section>
      ) : statusLabel && <p className="conversation-notice" aria-hidden>{statusLabel}</p>}

      {(starting || conversation.status === 'connecting') && showTranscript && (
        <AIStageProgress
          compact
          role="region"
          title="正在接通实时语音"
          estimateText="约 2–3 秒"
          stages={CONVERSATION_CONNECT_STAGES}
          startedAtMs={connectStartedAtMs}
          forcedStageKey={connectStage}
        />
      )}

      {(sessionFullDuplex || choices?.full_duplex || choices?.default_provider === 'gemini_duplex') && (showCall || !ended) && (
        <p className="conversation-duplex-hint" role="status">
          全双工体验模式 · 建议佩戴耳机，随时可直接插话
        </p>
      )}

      {controlNotice && !discovering && <p className="conversation-notice" aria-live="polite">{controlNotice}</p>}
      {!showTranscript && discovering && <p className="conversation-notice" aria-live="polite">正在检查账户对话…</p>}
      {discoveryFailed && (
        <button className="btn btn-outline conversation-action" type="button" disabled={discovering}
          onClick={() => { setDiscovering(true); setControlNotice(null); void discoverActive() }}>重试检查账户对话</button>
      )}
      {(error || (insufficient && !isActive)) && (
        <div className="conversation-error" role="alert">
          <AlertCircle size={17} aria-hidden />
          <span>{error ?? '对话额度不足，使用兑换码兑换后即可继续口语对话'}</span>
          {!isActive && (insufficient ? (
            <button type="button" onClick={goRecharge}>去兑换<ChevronRight size={14} aria-hidden /></button>
          ) : !showTranscript && canStart ? (
            <button type="button" data-voice-capture-start="true" onClick={startConversation}><RotateCcw size={15} aria-hidden />重试</button>
          ) : null)}
        </div>
      )}
      {settlementNotice && !isActive && (
        <p className="conversation-notice" aria-live="polite">{settlementNotice}</p>
      )}
      {summary && !isActive && (
        <p className="conversation-summary" aria-live="polite">
          本次消耗 {formatQuotaClock(summary.consumed)}，剩余额度 {formatQuotaClock(summary.balance)}
          {activeScenario && activePhraseTargetCount > 0 && `，用出 ${activeHitCount}/${activePhraseTargetCount} 个今日表达`}
        </p>
      )}
      {!showCall && ended && !showNextSetup && endedSessionId && (
        <ConversationRecapEntry
          sessionId={endedSessionId}
          variant="post_call"
        />
      )}

      {showTranscript ? (
        <>
          {activeScenario && (
            <ScenarioPhraseBar scenario={activeScenario} transcript={transcript} />
          )}
          <section ref={transcriptRef} className="conversation-transcript" aria-label="对话记录" tabIndex={0}>
            <div ref={transcriptContentRef} className="conversation-transcript__content">
              <h2>对话原文</h2>
              <div className="conversation-transcript__lines" aria-live="polite">
                {transcript.length === 0 ? (
                  <p className="conversation-notice">{starting || isActive ? '对话文字会显示在这里。' : '没有可供复盘的对话原文。'}</p>
                ) : transcript.map((line, index) => {
                  const key = String(line.id)
                  const tr = translations[key]
                  const liveStreamingEligible = liveTranslationCapable && !ended
                  const showLineTr = preferences.translation_enabled && line.role === 'agent' && (
                    line.final !== false || liveStreamingEligible || tr?.status === 'streaming' || tr?.status === 'ready'
                  )
                  return (
                    <div key={`${line.role}-${line.id}`} className={`conversation-line conversation-line--${line.role}`}>
                      <span className="conversation-line__role">{line.role === 'user' ? '你' : 'AI'}</span>
                      <div className="conversation-line__body">
                        <p>{line.text}{line.interrupted && <small>（已打断）</small>}</p>
                        {showLineTr && (
                          <div className="conversation-line__translation">
                            <LiveTranslationText
                              entry={tr}
                              lineFinal={line.final !== false}
                              liveStreamingEligible={liveStreamingEligible}
                              onRetry={() => retryLineTranslation(line, index)}
                            />
                          </div>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          </section>
          <ConversationHintSheet
            open={hintOpen && showCallActions}
            state={hintState}
            onNext={cycleHints}
            onClose={closeHints}
          />
          <div className="conversation-actions">
            {showCallActions && (
              <button
                className={`btn btn-outline conversation-action conversation-action--hint${hintOpen ? ' is-active' : ''}`}
                type="button"
                aria-expanded={hintOpen}
                onClick={() => (hintOpen ? closeHints() : openHints())}
              >
                <Lightbulb size={17} aria-hidden />
                提示
              </button>
            )}
            {showCallActions && (
              <button className="btn btn-outline conversation-action" type="button" onClick={() => conversation.setMuted(!conversation.isMuted)}>
                {conversation.isMuted ? <MicOff size={18} aria-hidden /> : <Mic size={18} aria-hidden />}
                {conversation.isMuted ? '打开麦克风' : '静音'}
              </button>
            )}
            <button
              className={`btn conversation-action ${!showCall ? 'btn-primary' : showCallActions ? 'conversation-action--end' : 'btn-outline'}`}
              type="button" aria-disabled={stopping || undefined}
              onClick={() => {
                if (stopping) return
                phaseFocus.current = 'setup'
                if (showCall) void endConversation()
                else {
                  setEndedSessionId(null)
                  setShowNextSetup(true)
                }
              }}
            >
              {showCall ? <>
                <PhoneOff size={18} aria-hidden />
                {stopping ? '正在确认结束…' : showCallActions ? '结束对话' : starting || isActive ? '取消连接' : '结束账户当前对话'}
              </> : <>设置新对话<ChevronRight size={17} aria-hidden /></>}
            </button>
          </div>
        </>
      ) : (
        <section className="conversation-setup" aria-label="开始前设置" ref={setupRef} tabIndex={-1}>
          {canUseTopic && (
            <div className="conversation-mode-tabs" role="tablist" aria-label="对话模式">
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'topic'}
                className={`conversation-mode-tab${mode === 'topic' ? ' is-active' : ''}`}
                onClick={() => setManualMode('topic')}
              >
                <Sparkles size={15} aria-hidden />
                场景实战
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'free'}
                className={`conversation-mode-tab${mode === 'free' ? ' is-active' : ''}`}
                onClick={() => setManualMode('free')}
              >
                <MessageCircle size={15} aria-hidden />
                自由对话
              </button>
            </div>
          )}

          {topicUnsupportedNotice && (
            <p className="conversation-notice" role="status">
              当前对话服务暂不支持场景实战，已为你准备自由对话模式。
            </p>
          )}

          {mode === 'topic' && selectedScenario ? (
            <ScenarioBriefingCard
              scenario={selectedScenario}
              recentScenarios={recentScenarios}
              onSelectScenario={(item) => setManualScenario(item)}
              disabled={selectionLocked}
            />
          ) : (
            learnerLevelMeta && (
              <section className="conversation-free-card" aria-label="自由对话模式">
                <div className="conversation-free-card__head">
                  <strong>自由对话</strong>
                  <span className={learnerLevelMeta.pillClass}>
                    按{learnerLevelMeta.label} {scenariosData?.learner_cefr} 适配
                  </span>
                </div>
                <p>围绕任意日常话题自由交流，语速和用词自动贴合你当前的学习水平。</p>
              </section>
            )
          )}

          <section className="conversation-correction-card" aria-label="纠错方式">
            <div className="conversation-correction-card__head">
              <strong>纠错方式</strong>
              <div className="conversation-correction-tabs" role="radiogroup" aria-label="纠错方式">
                <button
                  type="button"
                  role="radio"
                  aria-checked={preferences.correction_mode === 'immersive'}
                  disabled={selectionLocked}
                  className={`conversation-correction-tab${preferences.correction_mode === 'immersive' ? ' is-active' : ''}`}
                  onClick={() => changeCorrectionMode('immersive')}
                >
                  沉浸畅聊
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={preferences.correction_mode === 'coach'}
                  disabled={selectionLocked}
                  className={`conversation-correction-tab${preferences.correction_mode === 'coach' ? ' is-active' : ''}`}
                  onClick={() => changeCorrectionMode('coach')}
                >
                  实时教练
                </button>
              </div>
            </div>
            <p className="conversation-correction-card__hint">
              {preferences.correction_mode === 'coach'
                ? '先回应你的意思，再顺带点出 1 个关键表达问题。'
                : '优先顺畅交流，通话中不打断纠错；重要收获留在结束后复盘。'}
            </p>
          </section>

          <section className={`conversation-quota${lowQuota ? ' is-low' : ''}`} aria-labelledby="conversation-quota-label">
            <h2 className="conversation-quota__label" id="conversation-quota-label"><Clock size={16} aria-hidden />剩余对话额度</h2>
            <p className="conversation-quota__value" data-testid="quota-balance">
              {quota ? formatQuotaClock(quota.balance_seconds) : '--:--'}
            </p>
            <div className="conversation-quota__foot">
              <div>
                {quota && <p className="conversation-quota__unit">分钟 : 秒{lowQuota && ' · 余额偏低'}</p>}
                <p className="conversation-quota__sub">
                  {quota
                    ? `内测赠送 ${quota.gift_minutes} 分钟 · 已用 ${formatQuotaClock(quota.consumed_seconds)}`
                    : quotaFailed ? '额度暂不可用，开始对话时会自动校验' : '正在同步额度…'}
                </p>
              </div>
              <button className="conversation-quota__detail" type="button" onClick={goRecharge}>
                额度明细<ChevronRight size={14} aria-hidden />
              </button>
            </div>
            <div
              className="conversation-quota__track"
              role="progressbar"
              aria-label="剩余对话额度进度"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={quotaPercent}
            >
              <div className="conversation-quota__fill" style={{ width: `${quotaPercent}%` }} />
            </div>
          </section>

          {choicesStatus === 'ready' && !serviceAvailable && (
            <div className="conversation-provider-choice">
              <p className="conversation-notice">AI 语音对话服务暂不可用，请稍后再试。</p>
              <button className="btn btn-outline conversation-action" type="button" onClick={() => void loadChoices()}>重新检查服务状态</button>
            </div>
          )}
          {choicesStatus === 'loading' && <p className="conversation-notice" aria-live="polite">正在检查实时对话服务…</p>}
          {choicesStatus === 'failed' && <button className="btn btn-outline conversation-action" type="button" onClick={() => void loadChoices()}>服务状态检查失败，重试</button>}

          <div className="conversation-launch">
            <button className="btn btn-primary conversation-start" type="button" data-voice-capture-start="true" onClick={startConversation} disabled={!canStart || insufficient}>
              <Mic size={20} aria-hidden />{insufficient ? '额度不足' : '开始对话'}
            </button>
            <details className="conversation-note">
              <summary>需授权麦克风 · EasySpeak 不保存录音</summary>
              <p>EasySpeak 会保存可获取的对话原文供复盘，不保存录音；文字可能不完整或不可用。请勿分享敏感信息。</p>
            </details>
          </div>
        </section>
      )}
    </div>
  )
}

export default function Conversation() {
  const [revision, setRevision] = useState(getAuthSessionRevision)
  useEffect(() => onGateChange(() => setRevision(getAuthSessionRevision())), [])
  return (
    <ConversationProvider key={revision}>
      <ConversationSession />
    </ConversationProvider>
  )
}

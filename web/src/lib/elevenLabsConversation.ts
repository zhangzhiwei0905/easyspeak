/** Isolate each SDK instance: a pending permission/connect from A must not lock or revive B. */
import { createContext, createElement, Fragment, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { ConversationProvider as SDKProvider, useConversation as useSDK } from '@elevenlabs/react'
import type { VoiceCallbacks } from './qwenConversation'
import type { AudioDiagnosticsPayload } from '../types/api'
import { acquireIOSCaptureAudioSession } from './audio'
import { ConversationAudioCoordinator, isWrapControlText } from './conversationAudio'
import { exceptionFrames, reportBrowserException } from './userExceptionReporter'

type Callbacks = Pick<VoiceCallbacks, 'onMessage' | 'onConnect' | 'onDisconnect' | 'onError'>
type State = { status: 'disconnected' | 'connecting' | 'connected' | 'error'; isMuted: boolean; isSpeaking: boolean }
type StartOptions = {
  conversationToken: string
  connectionType: 'webrtc'
  overrides?: Record<string, unknown>
}
type Call = { epoch: number; options: StartOptions; callbacks: Callbacks }
type Controls = {
  endSession: () => void
  setMuted: (muted: boolean) => void
  injectWrapCue: (instruction: string) => boolean
  consumeAudioDiagnostics: (durationSeconds: number) => AudioDiagnosticsPayload | null
}
type Bridge = State & {
  startSession: (options: StartOptions, callbacks: Callbacks) => void
  endSession: () => void
  setMuted: (muted: boolean) => void
  injectWrapCue: (instruction: string) => boolean
  consumeAudioDiagnostics: (durationSeconds: number) => AudioDiagnosticsPayload | null
}
const Context = createContext<Bridge | null>(null)
const idle: State = { status: 'disconnected', isMuted: false, isSpeaking: false }

function reportSDKError(stage: string, error?: unknown) {
  reportBrowserException('browser.elevenlabs.sdk_error', {
    stage,
    error_name: error instanceof Error ? error.name : undefined,
    frames: exceptionFrames(error),
  })
}

function SDKCall({ call, isCurrent, update, registerControls }: {
  call: Call; isCurrent: (epoch: number) => boolean; update: (state: State) => void; registerControls: (controls: Controls) => void
}) {
  const active = useRef(false)
  const userMutedRef = useRef(false)
  const appliedMuteRef = useRef(false)
  const coordinatorRef = useRef<ConversationAudioCoordinator | null>(null)
  const savedDiagnosticsRef = useRef<AudioDiagnosticsPayload | null>(null)
  const sdk = useSDK({
    onMessage: (event) => {
      if (!active.current || !isCurrent(call.epoch)) return
      if (typeof event.message === 'string' && isWrapControlText(event.message)) return
      if (typeof event.message === 'string') {
        if (event.source === 'user') coordinatorRef.current?.observeUserText(event.message)
        else coordinatorRef.current?.observeAgentText(event.message)
      }
      call.callbacks.onMessage({ ...event, final: true })
    },
    onConnect: () => { if (active.current && isCurrent(call.epoch)) call.callbacks.onConnect() },
    onDisconnect: (details) => { if (active.current && isCurrent(call.epoch)) call.callbacks.onDisconnect(details) },
    onError: (message, context) => {
      if (!active.current || !isCurrent(call.epoch)) return
      reportSDKError('sdk_callback', context)
      call.callbacks.onError(message, context)
    },
  })
  const sdkRef = useRef(sdk)
  const applyEffectiveMute = useCallback(() => {
    if (!active.current || !isCurrent(call.epoch)) return
    const nextMuted = userMutedRef.current || (coordinatorRef.current?.isEchoGated() ?? false)
    if (nextMuted === appliedMuteRef.current) return
    appliedMuteRef.current = nextMuted
    sdkRef.current.setMuted?.(nextMuted)
  }, [call.epoch, isCurrent])
  useEffect(() => {
    sdkRef.current = sdk
    registerControls({
      endSession: () => sdk.endSession(),
      setMuted: (muted: boolean) => {
        userMutedRef.current = muted
        coordinatorRef.current?.onUserMuteChanged(muted)
        if (isCurrent(call.epoch)) {
          update({ status: sdk.status, isMuted: muted, isSpeaking: sdk.isSpeaking })
        }
        applyEffectiveMute()
      },
      injectWrapCue: (instruction: string) => {
        if (!active.current || !isCurrent(call.epoch) || !instruction.trim()) return false
        const maybeSdk = sdk as unknown as {
          sendContextualUpdate?: (text: string) => void
          sendUserMessage?: (text: string) => void
        }
        let sent = false
        if (typeof maybeSdk.sendContextualUpdate === 'function') {
          maybeSdk.sendContextualUpdate(instruction)
          sent = true
        }
        if (typeof maybeSdk.sendUserMessage === 'function') {
          maybeSdk.sendUserMessage(instruction)
          sent = true
        }
        return sent
      },
      consumeAudioDiagnostics: (durationSeconds: number) => {
        if (coordinatorRef.current) {
          savedDiagnosticsRef.current = coordinatorRef.current.buildDiagnostics(durationSeconds)
        }
        const diag = savedDiagnosticsRef.current
        savedDiagnosticsRef.current = null
        return diag
      },
    })
  }, [sdk, registerControls, applyEffectiveMute, call.epoch, isCurrent, update])
  useEffect(() => {
    active.current = true
    userMutedRef.current = false
    appliedMuteRef.current = false
    savedDiagnosticsRef.current = null
    let disposed = false
    const releaseCapture = acquireIOSCaptureAudioSession()
    coordinatorRef.current = new ConversationAudioCoordinator('elevenlabs', () => applyEffectiveMute())
    // StrictMode effect replay must not start then cancel the same SDK's pending lock.
    queueMicrotask(() => {
      if (disposed || !isCurrent(call.epoch)) return
      const startOptions: StartOptions = call.options.overrides
        ? {
            conversationToken: call.options.conversationToken,
            connectionType: call.options.connectionType,
            overrides: call.options.overrides,
          }
        : {
            conversationToken: call.options.conversationToken,
            connectionType: call.options.connectionType,
          }
      Promise.resolve(sdkRef.current.startSession(startOptions)).catch((error: unknown) => {
        if (!disposed && isCurrent(call.epoch)) {
          reportSDKError('start_rejected', error)
          call.callbacks.onError(error instanceof Error ? error.message : String(error), undefined)
        }
      })
    })
    return () => {
      disposed = true
      active.current = false
      if (coordinatorRef.current) {
        savedDiagnosticsRef.current = coordinatorRef.current.buildDiagnostics(0)
        coordinatorRef.current.dispose()
        coordinatorRef.current = null
      }
      sdkRef.current.endSession()
      releaseCapture()
    }
  }, [call, isCurrent, applyEffectiveMute])
  useEffect(() => {
    coordinatorRef.current?.setAiSpeaking(sdk.isSpeaking)
    applyEffectiveMute()
  }, [sdk.isSpeaking, applyEffectiveMute])
  useEffect(() => {
    if (isCurrent(call.epoch)) update({ status: sdk.status,
      isMuted: userMutedRef.current || sdk.isMuted, isSpeaking: sdk.isSpeaking })
  }, [sdk.status, sdk.isMuted, sdk.isSpeaking, call.epoch, isCurrent, update])
  return null
}

export function ConversationProvider({ children }: { children: ReactNode }) {
  const epoch = useRef(0)
  const controls = useRef<Controls | null>(null)
  const [call, setCall] = useState<Call | null>(null)
  const [state, setState] = useState<State>(idle)
  const startSession = useCallback((options: StartOptions, callbacks: Callbacks) => {
    const next = ++epoch.current
    controls.current = null
    setState({ ...idle, status: 'connecting' })
    setCall({ epoch: next, options, callbacks })
  }, [])
  const endSession = useCallback(() => {
    epoch.current++ // Invalidate callbacks BEFORE touching the old SDK.
    controls.current?.endSession?.()
    controls.current = null
    setCall(null)
    setState(idle)
  }, [])
  const setMuted = useCallback((muted: boolean) => controls.current?.setMuted?.(muted), [])
  const injectWrapCue = useCallback((instruction: string) => controls.current?.injectWrapCue?.(instruction) ?? false, [])
  const consumeAudioDiagnostics = useCallback(
    (durationSeconds: number) => controls.current?.consumeAudioDiagnostics?.(durationSeconds) ?? null,
    [],
  )
  const isCurrent = useCallback((value: number) => value === epoch.current, [])
  const registerControls = useCallback((value: Controls) => { controls.current = value }, [])
  useEffect(() => () => { epoch.current++ }, [])
  // Callbacks are passed to React, not invoked during render.
  // oxlint-disable-next-line react/refs
  return createElement(Context.Provider, { value: { ...state, startSession, endSession, setMuted, injectWrapCue, consumeAudioDiagnostics } },
    createElement(Fragment, null, children, call && createElement(SDKProvider, { key: call.epoch },
      // oxlint-disable-next-line react/refs
      createElement(SDKCall, { call, isCurrent, update: setState, registerControls }))))
}

export function useConversation(callbacks: Callbacks) {
  const bridge = useContext(Context)
  if (!bridge) throw new Error('ConversationProvider is required')
  return { ...bridge, startSession: (options: StartOptions) => bridge.startSession(options, callbacks) }
}

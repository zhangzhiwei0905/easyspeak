/** Isolate each SDK instance: a pending permission/connect from A must not lock or revive B. */
import { createContext, createElement, Fragment, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { ConversationProvider as SDKProvider, useConversation as useSDK } from '@elevenlabs/react'
import type { VoiceCallbacks } from './qwenConversation'
import { acquireIOSCaptureAudioSession } from './audio'
import { exceptionFrames, reportBrowserException } from './userExceptionReporter'

type Callbacks = Pick<VoiceCallbacks, 'onMessage' | 'onConnect' | 'onDisconnect' | 'onError'>
type State = { status: 'disconnected' | 'connecting' | 'connected' | 'error'; isMuted: boolean; isSpeaking: boolean }
type StartOptions = { conversationToken: string; connectionType: 'webrtc' }
type Call = { epoch: number; options: StartOptions; callbacks: Callbacks }
type Controls = { endSession: () => void; setMuted: (muted: boolean) => void }
type Bridge = State & Controls & { startSession: (options: StartOptions, callbacks: Callbacks) => void }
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
  const sdk = useSDK({
    onMessage: (event) => { if (active.current && isCurrent(call.epoch)) call.callbacks.onMessage(event) },
    onConnect: () => { if (active.current && isCurrent(call.epoch)) call.callbacks.onConnect() },
    onDisconnect: (details) => { if (active.current && isCurrent(call.epoch)) call.callbacks.onDisconnect(details) },
    onError: (message, context) => {
      if (!active.current || !isCurrent(call.epoch)) return
      reportSDKError('sdk_callback', context)
      call.callbacks.onError(message, context)
    },
  })
  const sdkRef = useRef(sdk)
  useEffect(() => { sdkRef.current = sdk; registerControls(sdk) }, [sdk, registerControls])
  useEffect(() => {
    active.current = true
    let disposed = false
    const releaseCapture = acquireIOSCaptureAudioSession()
    // StrictMode effect replay must not start then cancel the same SDK's pending lock.
    queueMicrotask(() => {
      if (disposed || !isCurrent(call.epoch)) return
      Promise.resolve(sdkRef.current.startSession(call.options)).catch((error: unknown) => {
        if (!disposed && isCurrent(call.epoch)) {
          reportSDKError('start_rejected', error)
          call.callbacks.onError(error instanceof Error ? error.message : String(error), undefined)
        }
      })
    })
    return () => {
      disposed = true
      active.current = false
      sdkRef.current.endSession()
      releaseCapture()
    }
  }, [call, isCurrent])
  useEffect(() => {
    if (isCurrent(call.epoch)) update({ status: sdk.status,
      isMuted: sdk.isMuted, isSpeaking: sdk.isSpeaking })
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
    controls.current?.endSession()
    controls.current = null
    setCall(null)
    setState(idle)
  }, [])
  const setMuted = useCallback((muted: boolean) => controls.current?.setMuted(muted), [])
  const isCurrent = useCallback((value: number) => value === epoch.current, [])
  const registerControls = useCallback((value: Controls) => { controls.current = value }, [])
  useEffect(() => () => { epoch.current++ }, [])
  // Callbacks are passed to React, not invoked during render.
  // oxlint-disable-next-line react/refs
  return createElement(Context.Provider, { value: { ...state, startSession, endSession, setMuted } },
    createElement(Fragment, null, children, call && createElement(SDKProvider, { key: call.epoch },
      // oxlint-disable-next-line react/refs
      createElement(SDKCall, { call, isCurrent, update: setState, registerControls }))))
}

export function useConversation(callbacks: Callbacks) {
  const bridge = useContext(Context)
  if (!bridge) throw new Error('ConversationProvider is required')
  return { ...bridge, startSession: (options: StartOptions) => bridge.startSession(options, callbacks) }
}

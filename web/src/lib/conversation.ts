import { useCallback, useEffect, useRef, useState } from 'react'
import { useConversation as useElevenLabs } from './elevenLabsConversation'
import { QwenConversation, type RelayStartOptions, type VoiceCallbacks } from './qwenConversation'
import type { FishAudioConversation } from './fishAudioConversation'
import type { AudioDiagnosticsPayload, ConversationProviderId, SessionBootstrap } from '../types/api'

export { ConversationProvider } from './elevenLabsConversation'
export type ConversationCallbacks = Omit<VoiceCallbacks, 'onState'>

/** Stable provider adapter seam. Selection is pinned by bootstrap, never global UI settings. */
export function useConversation(callbacks: ConversationCallbacks) {
  const callbacksRef = useRef(callbacks)
  useEffect(() => { callbacksRef.current = callbacks }, [callbacks])
  const [provider, setProvider] = useState<ConversationProviderId>('elevenlabs')
  const providerRef = useRef(provider)
  const [qwenState, setQwenState] = useState<{
    status: 'disconnected' | 'connecting' | 'connected' | 'error'; isSpeaking: boolean; isMuted: boolean
  }>({ status: 'disconnected', isSpeaking: false, isMuted: false })
  const qwen = useRef<QwenConversation | null>(null)
  const fish = useRef<FishAudioConversation | null>(null)
  const generation = useRef(0)
  const eleven = useElevenLabs({
    onMessage: (event) => callbacksRef.current.onMessage(event),
    onConnect: () => callbacksRef.current.onConnect(),
    onDisconnect: (details) => callbacksRef.current.onDisconnect(details),
    onError: (message, context) => callbacksRef.current.onError(message, context),
  })
  const elevenRef = useRef(eleven)
  useEffect(() => { elevenRef.current = eleven }, [eleven])
  const startSession = useCallback((bootstrap: SessionBootstrap, options?: RelayStartOptions) => {
    const epoch = ++generation.current
    qwen.current?.end()
    fish.current?.end()
    providerRef.current = bootstrap.provider
    setProvider(bootstrap.provider)
    if (bootstrap.provider === 'fish_audio') {
      void options?.audioContext?.close?.().catch(() => {})
      if (options?.mediaStream) {
        void Promise.resolve(options.mediaStream)
          .then((s) => s.getTracks().forEach((t) => t.stop()))
          .catch(() => {})
      }
      setQwenState({ status: 'connecting', isSpeaking: false, isMuted: false })
      void import('./fishAudioConversation').then(({ FishAudioConversation }) => {
        if (epoch !== generation.current) return
        const adapter = new FishAudioConversation(() => ({
          onMessage: (event) => { if (epoch === generation.current) callbacksRef.current.onMessage(event) },
          onConnect: () => { if (epoch === generation.current) callbacksRef.current.onConnect() },
          onDisconnect: (details) => { if (epoch === generation.current) callbacksRef.current.onDisconnect(details) },
          onError: (message, context) => { if (epoch === generation.current) callbacksRef.current.onError(message, context) },
          onInterrupted: () => { if (epoch === generation.current) callbacksRef.current.onInterrupted?.() },
          onTranscriptSnapshot: (lines) => { if (epoch === generation.current) callbacksRef.current.onTranscriptSnapshot?.(lines) },
          onState: (state) => { if (epoch === generation.current) setQwenState((current) => ({ ...current, ...state })) },
        }))
        fish.current = adapter
        void adapter.start(bootstrap)
      }).catch((error: unknown) => {
        if (epoch !== generation.current) return
        setQwenState({ status: 'error', isSpeaking: false, isMuted: false })
        callbacksRef.current.onError('Realtime connection failed', error)
      })
    } else if (bootstrap.provider === 'qwen' || bootstrap.provider === 'gemini' || bootstrap.provider === 'gemini_duplex') {
      qwen.current = new QwenConversation(() => ({
        onMessage: (event) => { if (epoch === generation.current) callbacksRef.current.onMessage(event) },
        onConnect: () => { if (epoch === generation.current) callbacksRef.current.onConnect() },
        onDisconnect: (details) => { if (epoch === generation.current) callbacksRef.current.onDisconnect(details) },
        onError: (message, context) => { if (epoch === generation.current) callbacksRef.current.onError(message, context) },
        onInterrupted: () => { if (epoch === generation.current) callbacksRef.current.onInterrupted?.() },
        onReadyMeta: (meta) => { if (epoch === generation.current) callbacksRef.current.onReadyMeta?.(meta) },
        onTranslation: (event) => { if (epoch === generation.current) callbacksRef.current.onTranslation?.(event) },
        onState: (state) => { if (epoch === generation.current) setQwenState((current) => ({ ...current, ...state })) },
      }))
      setQwenState({ status: 'connecting', isSpeaking: false, isMuted: false })
      qwen.current.setMuted(false)
      void qwen.current.start(bootstrap, options)
    } else {
      void options?.audioContext?.close?.().catch(() => {})
      if (options?.mediaStream) {
        void Promise.resolve(options.mediaStream)
          .then((s) => s.getTracks().forEach((t) => t.stop()))
          .catch(() => {})
      }
      elevenRef.current.startSession(
        bootstrap.connection.overrides
          ? {
              conversationToken: bootstrap.connection.token,
              connectionType: 'webrtc',
              overrides: bootstrap.connection.overrides,
            }
          : { conversationToken: bootstrap.connection.token, connectionType: 'webrtc' },
      )
    }
  }, [setProvider, setQwenState])
  const endSession = useCallback(() => {
    generation.current++
    qwen.current?.end()
    fish.current?.end()
    elevenRef.current.endSession()
    setQwenState({ status: 'disconnected', isSpeaking: false, isMuted: false })
  }, [])
  useEffect(() => () => { generation.current++; qwen.current?.end(); fish.current?.end() }, [])
  const setMuted = useCallback((muted: boolean) => {
    if (providerRef.current === 'fish_audio') {
      fish.current?.setMuted(muted)
      setQwenState((current) => ({ ...current, isMuted: muted }))
    } else if (providerRef.current === 'qwen' || providerRef.current === 'gemini' || providerRef.current === 'gemini_duplex') {
      qwen.current?.setMuted(muted)
      setQwenState((current) => ({ ...current, isMuted: muted }))
    } else elevenRef.current.setMuted?.(muted)
  }, [setQwenState])
  const interrupt = useCallback(async (): Promise<boolean> => {
    if (providerRef.current === 'fish_audio') {
      return (await fish.current?.interrupt()) ?? false
    }
    if (providerRef.current === 'qwen' || providerRef.current === 'gemini' || providerRef.current === 'gemini_duplex') {
      return qwen.current?.interrupt() ?? false
    }
    return false
  }, [])
  const injectWrapCue = useCallback(async (instruction: string): Promise<boolean> => {
    if (providerRef.current === 'fish_audio') {
      return (await fish.current?.injectWrapCue(instruction)) ?? false
    }
    if (providerRef.current === 'elevenlabs') {
      return elevenRef.current.injectWrapCue?.(instruction) ?? false
    }
    return false
  }, [])
  const consumeAudioDiagnostics = useCallback((durationSeconds: number): AudioDiagnosticsPayload | null => {
    if (providerRef.current === 'fish_audio') {
      return fish.current?.consumeAudioDiagnostics(durationSeconds) ?? null
    }
    if (providerRef.current === 'qwen' || providerRef.current === 'gemini' || providerRef.current === 'gemini_duplex') {
      return qwen.current?.consumeAudioDiagnostics(durationSeconds) ?? null
    }
    return elevenRef.current.consumeAudioDiagnostics?.(durationSeconds) ?? null
  }, [])
  const setTranslationEnabled = useCallback((enabled: boolean) => {
    if (providerRef.current === 'qwen' || providerRef.current === 'gemini' || providerRef.current === 'gemini_duplex') {
      qwen.current?.setTranslationEnabled(enabled)
    }
  }, [])
  return {
    status: provider === 'elevenlabs' ? eleven.status : qwenState.status,
    isSpeaking: provider === 'elevenlabs' ? eleven.isSpeaking : qwenState.isSpeaking,
    isMuted: provider === 'elevenlabs' ? eleven.isMuted : qwenState.isMuted,
    supportsInterrupt: provider !== 'elevenlabs',
    startSession, endSession, setMuted, interrupt, injectWrapCue, consumeAudioDiagnostics, setTranslationEnabled,
  }
}

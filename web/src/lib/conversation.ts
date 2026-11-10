import { useCallback, useEffect, useRef, useState } from 'react'
import { useConversation as useElevenLabs } from './elevenLabsConversation'
import { QwenConversation, type VoiceCallbacks } from './qwenConversation'
import type { SessionBootstrap } from '../types/api'

export { ConversationProvider } from './elevenLabsConversation'
export type ConversationCallbacks = Omit<VoiceCallbacks, 'onState'>

/** Stable provider adapter seam. Selection is pinned by bootstrap, never global UI settings. */
export function useConversation(callbacks: ConversationCallbacks) {
  const callbacksRef = useRef(callbacks)
  useEffect(() => { callbacksRef.current = callbacks }, [callbacks])
  const [provider, setProvider] = useState<'elevenlabs' | 'qwen'>('elevenlabs')
  const providerRef = useRef(provider)
  const [qwenState, setQwenState] = useState<{
    status: 'disconnected' | 'connecting' | 'connected' | 'error'; isSpeaking: boolean; isMuted: boolean
  }>({ status: 'disconnected', isSpeaking: false, isMuted: false })
  const qwen = useRef<QwenConversation | null>(null)
  const generation = useRef(0)
  const eleven = useElevenLabs({
    onMessage: (event) => callbacksRef.current.onMessage(event),
    onConnect: () => callbacksRef.current.onConnect(),
    onDisconnect: (details) => callbacksRef.current.onDisconnect(details),
    onError: (message, context) => callbacksRef.current.onError(message, context),
  })
  const elevenRef = useRef(eleven)
  useEffect(() => { elevenRef.current = eleven }, [eleven])
  const startSession = useCallback((bootstrap: SessionBootstrap) => {
    const epoch = ++generation.current
    qwen.current?.end()
    providerRef.current = bootstrap.provider
    setProvider(bootstrap.provider)
    if (bootstrap.provider === 'qwen') {
      qwen.current = new QwenConversation(() => ({
        onMessage: (event) => { if (epoch === generation.current) callbacksRef.current.onMessage(event) },
        onConnect: () => { if (epoch === generation.current) callbacksRef.current.onConnect() },
        onDisconnect: (details) => { if (epoch === generation.current) callbacksRef.current.onDisconnect(details) },
        onError: (message, context) => { if (epoch === generation.current) callbacksRef.current.onError(message, context) },
        onInterrupted: () => { if (epoch === generation.current) callbacksRef.current.onInterrupted?.() },
        onState: (state) => { if (epoch === generation.current) setQwenState((current) => ({ ...current, ...state })) },
      }))
      setQwenState({ status: 'connecting', isSpeaking: false, isMuted: false })
      qwen.current.setMuted(false)
      void qwen.current.start(bootstrap)
    } else {
      elevenRef.current.startSession({ conversationToken: bootstrap.connection.token, connectionType: 'webrtc' })
    }
  }, [setProvider, setQwenState])
  const endSession = useCallback(() => {
    generation.current++
    qwen.current?.end()
    elevenRef.current.endSession()
    setQwenState({ status: 'disconnected', isSpeaking: false, isMuted: false })
  }, [])
  useEffect(() => () => { generation.current++; qwen.current?.end() }, [])
  const setMuted = useCallback((muted: boolean) => {
    if (providerRef.current === 'qwen') {
      qwen.current?.setMuted(muted)
      setQwenState((current) => ({ ...current, isMuted: muted }))
    } else elevenRef.current.setMuted(muted)
  }, [setQwenState])
  return {
    status: provider === 'qwen' ? qwenState.status : eleven.status,
    isSpeaking: provider === 'qwen' ? qwenState.isSpeaking : eleven.isSpeaking,
    isMuted: provider === 'qwen' ? qwenState.isMuted : eleven.isMuted,
    startSession, endSession, setMuted,
  }
}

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
  const eleven = useElevenLabs({
    onMessage: (event) => callbacksRef.current.onMessage(event),
    onConnect: () => callbacksRef.current.onConnect(),
    onDisconnect: (details) => callbacksRef.current.onDisconnect(details),
    onError: (message, context) => callbacksRef.current.onError(message, context),
  })
  const elevenRef = useRef(eleven)
  useEffect(() => { elevenRef.current = eleven }, [eleven])
  const startSession = useCallback((bootstrap: SessionBootstrap) => {
    providerRef.current = bootstrap.provider
    setProvider(bootstrap.provider)
    if (bootstrap.provider === 'qwen') {
      if (!qwen.current) qwen.current = new QwenConversation(() => ({
        ...callbacksRef.current,
        onState: (state) => setQwenState((current) => ({ ...current, ...state })),
      }))
      setQwenState({ status: 'connecting', isSpeaking: false, isMuted: false })
      qwen.current.setMuted(false)
      void qwen.current.start(bootstrap)
    } else {
      elevenRef.current.startSession({ conversationToken: bootstrap.connection.token, connectionType: 'webrtc' })
    }
  }, [setProvider, setQwenState])
  const endSession = useCallback(() => {
    if (providerRef.current === 'qwen') qwen.current?.end()
    else elevenRef.current.endSession()
  }, [])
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

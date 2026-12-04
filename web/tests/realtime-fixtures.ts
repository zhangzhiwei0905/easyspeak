import type { Page } from '@playwright/test'

// Mock only the external SDK. The page, provider adapter and per-call SDK isolation are real Vite modules.
export async function externalSDK(page: Page) {
  await page.route('**/node_modules/.vite/deps/@elevenlabs_react.js*', (route) => route.fulfill({
    contentType: 'application/javascript', body: `
      import React from '/node_modules/.vite/deps/react.js';
      const { createContext, createElement, useContext, useState } = React;
      const Context = createContext(null);
      window.sdkTest = { instances: [], defer: false };
      export function ConversationProvider({ children }) {
        const [state, setState] = useState({ status: 'disconnected', isSpeaking: false, isMuted: false });
        const [instance] = useState(() => {
          const item = { starts: [], ends: 0, callbacks: {}, ended: false, live: false,
            message(text) { item.callbacks.onMessage?.({ message: text, source: 'agent', event_id: text }); },
            disconnect() { item.callbacks.onDisconnect?.({ reason: 'error' }); },
            resolve() { item.live = !item.ended; item.callbacks.onConnect?.(); if (item.live) setState(s => ({ ...s, status: 'connected' })); },
            startSession(options) { if (!item.starts.length) window.sdkTest.instances.push(item); item.ended = false; item.starts.push(options); setState(s => ({ ...s, status: 'connecting' })); if (!window.sdkTest.defer) item.resolve(); },
            endSession() { item.ends++; item.ended = true; item.live = false; setState(s => ({ ...s, status: 'disconnected' })); item.callbacks.onDisconnect?.({ reason: 'user' }); },
            setMuted(isMuted) { setState(s => ({ ...s, isMuted })); }
          };
          return item;
        });
        return createElement(Context.Provider, { value: { state, instance } }, children);
      }
      export function useConversation(callbacks) {
        const { state, instance } = useContext(Context);
        instance.callbacks = callbacks;
        return { ...state, startSession: instance.startSession, endSession: instance.endSession, setMuted: instance.setMuted };
      }
    `,
  }))
}


export async function fakeAudioAndRelay(page: Page) {
  await page.addInitScript(() => {
    const state = { sent: [] as unknown[], sources: [] as { stopped: boolean; disconnected: number }[], buffers: 0, stopped: 0, captureDisconnected: 0,
      trace: [] as { at: number; event: unknown }[], closed: 0, denied: false, deferred: false, resolveMedia: null as null | (() => void), ports: [] as unknown[], socket: null as unknown, context: null as unknown, worklet: null as unknown }
    class AudioContextMock {
      currentTime = 0
      destination = {}
      sampleRate = 48000
      audioWorklet = { addModule: async () => {} }
      constructor() { state.context = this }
      async resume() {}
      async close() { state.closed++ }
      createMediaStreamSource() { return { connect() {}, disconnect() {} } }
      createBuffer(_channels: number, samples: number, rate: number) {
        state.buffers++
        return { duration: samples / rate, getChannelData: () => new Float32Array(samples) }
      }
      createBufferSource() {
        const source = { stopped: false, disconnected: 0, startedAt: -1, buffer: null, onended: null, connect() {},
          disconnect() { source.disconnected++ }, start(at: number) { source.startedAt = at }, stop() { source.stopped = true } }
        state.sources.push(source)
        return source
      }
    }
    class WorkletMock {
      port = { onmessage: null as unknown, postMessage: (data: unknown) => state.ports.push(data) }
      constructor() { state.worklet = this }
      connect() {}
      disconnect() { state.captureDisconnected++ }
    }
    class SocketMock {
      static OPEN = 1
      readyState = 1
      bufferedAmount = 0
      onopen: (() => void) | null = null
      onmessage: ((event: { data: string }) => void) | null = null
      onclose: (() => void) | null = null
      onerror: (() => void) | null = null
      constructor(public url: string) {
        if (String(url).includes('/api/v1/conversation/relay')) state.socket = this
        setTimeout(() => this.onopen?.(), 0)
      }
      send(data: unknown) {
        if (!String(this.url).includes('/api/v1/conversation/relay')) return
        state.sent.push(data)
        if (typeof data === 'string') {
          const event = JSON.parse(data)
          if (event.type !== 'authenticate') state.trace.push({ at: performance.now(), event })
        }
      }
      close() { this.readyState = 3 }
      event(event: unknown) { this.onmessage?.({ data: JSON.stringify(event) }) }
    }
    Object.assign(window, { audioTest: state, AudioContext: AudioContextMock, AudioWorkletNode: WorkletMock, WebSocket: SocketMock })
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      configurable: true,
      writable: true,
      value: async () => {
      if (state.denied) throw new DOMException('Permission denied', 'NotAllowedError')
      if (state.deferred) await new Promise<void>((resolve) => { state.resolveMedia = resolve })
      return { getTracks: () => [{ stop: () => state.stopped++ }] }
    } })
  })
}

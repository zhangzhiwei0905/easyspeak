import { api } from './api'
import type {
  ConversationHintItem,
  ConversationHintsResponse,
  ConversationScenarioPreview,
} from '../types/api'

export interface HintRecentMessage {
  id: string
  role: 'user' | 'agent'
  text: string
  final: true
}

export interface HintAnchorState {
  anchorId: string
  items: ConversationHintItem[]
  index: number
  source: 'model' | 'fallback'
  loading: boolean
}

export const UNIVERSAL_FALLBACK_HINTS: ConversationHintItem[] = [
  {
    main: 'Could you say that a little more simply for me?',
    zh: '能帮我换一种更简单的方式再说一遍吗？',
    chunks: ['say that', 'more simply'],
    starter: 'Could you say that...',
  },
  {
    main: "I'm still thinking—could I give a short answer first?",
    zh: '我再想一下，我可以先简单回答一句吗？',
    chunks: ['still thinking', 'a short answer'],
    starter: "I'm still thinking...",
  },
]

export function buildScenarioFallbackHints(
  scenario?: ConversationScenarioPreview | null,
): ConversationHintItem[] {
  const phrase = scenario?.target_phrases?.[0]
  if (phrase?.phrase) {
    return [
      {
        main: `I'd like to try using "${phrase.phrase}" here.`,
        zh: `可以试着用上“${phrase.phrase}”（${phrase.meaning}）`,
        chunks: [phrase.phrase, 'in this situation'],
        starter: "I'd like to try...",
      },
      UNIVERSAL_FALLBACK_HINTS[0],
    ]
  }
  return UNIVERSAL_FALLBACK_HINTS
}

const MAX_CACHE_ANCHORS = 6
const PREFETCH_DEBOUNCE_MS = 200

interface CachedEntry {
  items: ConversationHintItem[]
  source: 'model' | 'fallback'
  index: number
}

export class ConversationHintController {
  private cache = new Map<string, CachedEntry>()
  private inflight = new Map<string, AbortController>()
  private debounceTimer: ReturnType<typeof setTimeout> | null = null
  private activeAnchorId: string | null = null
  private sessionId: string | null = null
  private fallbackHints: ConversationHintItem[] = UNIVERSAL_FALLBACK_HINTS
  private onUpdate?: (state: HintAnchorState) => void
  private disposed = false

  constructor(onUpdate?: (state: HintAnchorState) => void) {
    this.onUpdate = onUpdate
  }

  configureSession(
    sessionId: string | null,
    bootstrapHints?: ConversationHintItem[] | null,
    scenario?: ConversationScenarioPreview | null,
  ): void {
    if (this.sessionId !== sessionId) {
      this.reset()
      this.sessionId = sessionId
    }
    this.fallbackHints = bootstrapHints?.length
      ? bootstrapHints
      : buildScenarioFallbackHints(scenario)
  }

  private putCache(anchorId: string, entry: CachedEntry): void {
    if (this.cache.has(anchorId)) {
      this.cache.delete(anchorId)
    }
    this.cache.set(anchorId, entry)
    while (this.cache.size > MAX_CACHE_ANCHORS) {
      const oldestKey = this.cache.keys().next().value
      if (oldestKey === undefined) break
      this.cache.delete(oldestKey)
    }
  }

  private emitIfActive(anchorId: string, loading: boolean): HintAnchorState {
    const entry = this.cache.get(anchorId) ?? {
      items: this.fallbackHints,
      source: 'fallback' as const,
      index: 0,
    }
    const safeIndex = entry.items.length ? entry.index % entry.items.length : 0
    const state: HintAnchorState = {
      anchorId,
      items: entry.items,
      index: safeIndex,
      source: entry.source,
      loading,
    }
    if (this.activeAnchorId === anchorId) {
      this.onUpdate?.(state)
    }
    return state
  }

  private async fetchHints(
    sessionId: string,
    anchorId: string,
    recentMessages: HintRecentMessage[],
    excludeMain: string[],
    want: 1 | 2,
    append = false,
  ): Promise<void> {
    if (this.disposed || this.sessionId !== sessionId) return
    const requestKey = `${anchorId}:${append ? 'next' : 'init'}`
    if (this.inflight.has(requestKey)) return
    const controller = new AbortController()
    this.inflight.set(requestKey, controller)
    if (this.activeAnchorId === anchorId) {
      this.emitIfActive(anchorId, true)
    }
    try {
      const res = await api.post<ConversationHintsResponse>(
        `/conversation/sessions/${encodeURIComponent(sessionId)}/hints`,
        {
          anchor_message_id: anchorId,
          recent_messages: recentMessages.slice(-6),
          exclude_main: excludeMain.slice(0, 2),
          want,
        },
      )
      if (this.disposed || controller.signal.aborted || this.sessionId !== sessionId) return
      const incoming = Array.isArray(res.hints) && res.hints.length ? res.hints : this.fallbackHints
      const existing = this.cache.get(anchorId)
      if (append && existing) {
        const merged = [...existing.items]
        for (const item of incoming) {
          if (!merged.some((m) => m.main.toLowerCase() === item.main.toLowerCase())) {
            merged.push(item)
          }
        }
        const nextIndex = merged.length > existing.items.length
          ? existing.items.length
          : (existing.index + 1) % merged.length
        this.putCache(anchorId, {
          items: merged,
          source: res.source === 'model' ? 'model' : existing.source,
          index: nextIndex,
        })
      } else {
        this.putCache(anchorId, {
          items: incoming,
          source: res.source === 'model' ? 'model' : 'fallback',
          index: 0,
        })
      }
      this.emitIfActive(anchorId, false)
    } catch {
      if (!this.disposed && !controller.signal.aborted && this.sessionId === sessionId) {
        if (!this.cache.has(anchorId)) {
          this.putCache(anchorId, {
            items: this.fallbackHints,
            source: 'fallback',
            index: 0,
          })
        }
        this.emitIfActive(anchorId, false)
      }
    } finally {
      this.inflight.delete(requestKey)
    }
  }

  schedulePrefetch(
    sessionId: string,
    anchorId: string,
    recentMessages: HintRecentMessage[],
  ): void {
    if (this.disposed || this.sessionId !== sessionId || !recentMessages.length) return
    const existing = this.cache.get(anchorId)
    if (existing?.source === 'model') return
    if (this.debounceTimer) clearTimeout(this.debounceTimer)
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null
      void this.fetchHints(sessionId, anchorId, recentMessages, [], 2, false)
    }, PREFETCH_DEBOUNCE_MS)
  }

  openForAnchor(
    sessionId: string | null,
    anchorId: string,
    recentMessages: HintRecentMessage[],
  ): HintAnchorState {
    this.activeAnchorId = anchorId
    if (!this.cache.has(anchorId)) {
      this.putCache(anchorId, {
        items: this.fallbackHints,
        source: 'fallback',
        index: 0,
      })
    }
    const existing = this.cache.get(anchorId)!
    const needsUpgrade = Boolean(sessionId && recentMessages.length && existing.source !== 'model')
    if (needsUpgrade && sessionId) {
      if (this.debounceTimer) {
        clearTimeout(this.debounceTimer)
        this.debounceTimer = null
      }
      void this.fetchHints(sessionId, anchorId, recentMessages, [], 2, false)
    }
    return this.emitIfActive(anchorId, needsUpgrade)
  }

  cycleNext(
    sessionId: string | null,
    anchorId: string,
    recentMessages: HintRecentMessage[],
  ): HintAnchorState {
    this.activeAnchorId = anchorId
    const entry = this.cache.get(anchorId) ?? {
      items: this.fallbackHints,
      source: 'fallback' as const,
      index: 0,
    }
    const atEnd = entry.index >= entry.items.length - 1
    if (!atEnd || !sessionId || !recentMessages.length) {
      const nextIndex = entry.items.length ? (entry.index + 1) % entry.items.length : 0
      this.putCache(anchorId, { ...entry, index: nextIndex })
      return this.emitIfActive(anchorId, false)
    }
    const excludeMain = entry.items.map((item) => item.main).slice(-2)
    void this.fetchHints(sessionId, anchorId, recentMessages, excludeMain, 1, true)
    return this.emitIfActive(anchorId, true)
  }

  dismiss(): void {
    this.activeAnchorId = null
  }

  reset(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer)
      this.debounceTimer = null
    }
    for (const controller of this.inflight.values()) {
      controller.abort()
    }
    this.inflight.clear()
    this.cache.clear()
    this.activeAnchorId = null
  }

  dispose(): void {
    this.disposed = true
    this.reset()
  }
}

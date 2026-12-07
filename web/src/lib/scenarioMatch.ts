import type { ConversationPhraseTarget } from '../types/api'

const PUNCTUATION_RE = /[^a-z0-9\s']/g
const SPACE_RE = /\s+/g

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(PUNCTUATION_RE, ' ')
    .replace(SPACE_RE, ' ')
    .trim()
}

function tokenMatches(spoken: string, target: string): boolean {
  if (spoken === target) return true
  if (target.length >= 4 && spoken.startsWith(target) && spoken.length <= target.length + 3) return true
  if (target.length >= 4 && target.endsWith('e') && spoken.startsWith(target.slice(0, -1)) && spoken.length <= target.length + 3) {
    return true
  }
  return false
}

const STOP_WORDS = new Set(['a', 'an', 'the', 'to', 'of', 'in', 'on', 'for', 'with', 'it', 'is', 'are', 'you', 'i'])

/** Match spoken user transcript turns against today's target phrases. */
export function matchHitPhrases(
  transcript: Array<{ role: string; text: string }>,
  phrases: ConversationPhraseTarget[],
): Set<string> {
  const hits = new Set<string>()
  if (!phrases.length || !transcript.length) return hits

  const userTurns = transcript
    .filter((line) => line.role === 'user' && line.text.trim())
    .map((line) => normalizeText(line.text))
    .filter(Boolean)

  if (!userTurns.length) return hits
  const combined = userTurns.join(' | ')
  const spokenTokenLists = userTurns.map((turn) => turn.split(' ').filter(Boolean))

  for (const item of phrases) {
    const rawPhrase = item.phrase.trim()
    const normalized = normalizeText(rawPhrase)
    if (!normalized) continue

    if (combined.includes(normalized)) {
      hits.add(rawPhrase)
      continue
    }

    const targetTokens = normalized.split(' ').filter(Boolean)
    const contentTokens = targetTokens.filter((token) => !STOP_WORDS.has(token))
    const required = contentTokens.length >= 2 ? contentTokens : targetTokens
    if (required.length === 0) continue

    const matchedInAnyTurn = spokenTokenLists.some((tokens) => {
      if (tokens.length === 0) return false
      let hitsInTurn = 0
      for (const req of required) {
        if (tokens.some((tok) => tokenMatches(tok, req))) {
          hitsInTurn += 1
        }
      }
      return hitsInTurn === required.length
    })
    if (matchedInAnyTurn) {
      hits.add(rawPhrase)
    }
  }

  return hits
}

export const MAX_LOOKUP_WORDS = 6
export const MAX_LOOKUP_LENGTH = 64

const TOKEN_SCAN_RE = /[A-Za-z][A-Za-z'’-]*/g
const SINGLE_TOKEN_RE = /^[A-Za-z][A-Za-z'’-]{0,31}$/
const LOOKUP_QUERY_RE = /^[a-z][a-z'-]*(?: [a-z][a-z'-]*){0,5}$/
const OUTER_PUNCT_RE = /^[^A-Za-z]+|[^A-Za-z]+$/g

export interface LookupToken {
  text: string
  normalized: string
  start: number
  end: number
  index: number
}

export interface LookupRange {
  sourceText: string
  tokens: LookupToken[]
  startIndex: number
  endIndex: number
}

export function normalizeLookupQuery(raw: string): string | null {
  const cleaned = raw
    .trim()
    .replace(OUTER_PUNCT_RE, '')
    .replace(/\s+/g, ' ')
    .replace(/’/g, "'")
    .toLowerCase()
  if (!cleaned || cleaned.length > MAX_LOOKUP_LENGTH) return null
  if (!LOOKUP_QUERY_RE.test(cleaned)) return null
  return cleaned
}

export function tokenizeLookupText(text: string): LookupToken[] {
  const tokens: LookupToken[] = []
  TOKEN_SCAN_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = TOKEN_SCAN_RE.exec(text)) !== null) {
    const raw = match[0]
    if (!SINGLE_TOKEN_RE.test(raw)) continue
    tokens.push({
      text: raw,
      normalized: raw.toLowerCase().replace(/’/g, "'"),
      start: match.index,
      end: match.index + raw.length,
      index: tokens.length,
    })
  }
  return tokens
}

export function lookupQueryFromRange(range: LookupRange): string {
  return range.tokens
    .slice(range.startIndex, range.endIndex + 1)
    .map((tok) => tok.normalized)
    .join(' ')
}

export function isFinePointer(): boolean {
  return (
    typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(pointer: fine)').matches
  )
}

export function isCoarsePointer(): boolean {
  return (
    typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(pointer: coarse)').matches
  )
}

export function buildTokenRange(
  sourceText: string,
  tokens: LookupToken[],
  anchorIndex: number,
  targetIndex: number,
): LookupRange | null {
  if (anchorIndex < 0 || anchorIndex >= tokens.length) return null
  const clampedTarget = Math.max(0, Math.min(tokens.length - 1, targetIndex))
  let startIndex = Math.min(anchorIndex, clampedTarget)
  let endIndex = Math.max(anchorIndex, clampedTarget)

  if (endIndex - startIndex + 1 > MAX_LOOKUP_WORDS) {
    if (clampedTarget >= anchorIndex) {
      endIndex = startIndex + MAX_LOOKUP_WORDS - 1
    } else {
      startIndex = endIndex - MAX_LOOKUP_WORDS + 1
    }
  }

  const singleFallback: LookupRange = {
    sourceText,
    tokens,
    startIndex: anchorIndex,
    endIndex: anchorIndex,
  }

  for (let i = startIndex; i < endIndex; i++) {
    if (!isContiguousWhitespace(sourceText, tokens[i], tokens[i + 1])) {
      return singleFallback
    }
  }

  const candidate: LookupRange = { sourceText, tokens, startIndex, endIndex }
  const query = lookupQueryFromRange(candidate)
  if (query.length > MAX_LOOKUP_LENGTH || !LOOKUP_QUERY_RE.test(query)) {
    return singleFallback
  }
  return candidate
}

function isContiguousWhitespace(sourceText: string, left: LookupToken, right: LookupToken): boolean {
  if (right.start <= left.end) return false
  return /^\s+$/.test(sourceText.slice(left.end, right.start))
}

export function canExpandRangeLeft(range: LookupRange): LookupToken | null {
  if (range.startIndex <= 0) return null
  if (range.endIndex - range.startIndex + 2 > MAX_LOOKUP_WORDS) return null
  const left = range.tokens[range.startIndex - 1]
  const currentFirst = range.tokens[range.startIndex]
  if (!left || !currentFirst) return null
  if (!isContiguousWhitespace(range.sourceText, left, currentFirst)) return null
  const expanded = lookupQueryFromRange({ ...range, startIndex: range.startIndex - 1 })
  if (expanded.length > MAX_LOOKUP_LENGTH || !LOOKUP_QUERY_RE.test(expanded)) return null
  return left
}

export function canExpandRangeRight(range: LookupRange): LookupToken | null {
  if (range.endIndex >= range.tokens.length - 1) return null
  if (range.endIndex - range.startIndex + 2 > MAX_LOOKUP_WORDS) return null
  const currentLast = range.tokens[range.endIndex]
  const right = range.tokens[range.endIndex + 1]
  if (!currentLast || !right) return null
  if (!isContiguousWhitespace(range.sourceText, currentLast, right)) return null
  const expanded = lookupQueryFromRange({ ...range, endIndex: range.endIndex + 1 })
  if (expanded.length > MAX_LOOKUP_LENGTH || !LOOKUP_QUERY_RE.test(expanded)) return null
  return right
}

export function resolveSelectionRange(
  container: HTMLElement,
  sourceText: string,
  selection: Selection | null,
): { range: LookupRange; rect: DOMRect } | null {
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null
  const domRange = selection.getRangeAt(0)
  if (!container.contains(domRange.startContainer) || !container.contains(domRange.endContainer)) {
    return null
  }
  const rect = domRange.getBoundingClientRect()
  if (rect.width === 0 && rect.height === 0) return null

  const startPrefix = document.createRange()
  startPrefix.setStart(container, 0)
  startPrefix.setEnd(domRange.startContainer, domRange.startOffset)
  const selStart = startPrefix.toString().length

  const endPrefix = document.createRange()
  endPrefix.setStart(container, 0)
  endPrefix.setEnd(domRange.endContainer, domRange.endOffset)
  const selEnd = endPrefix.toString().length
  if (selEnd <= selStart) return null

  const tokens = tokenizeLookupText(sourceText)
  const overlapping = tokens.filter((tok) => tok.end > selStart && tok.start < selEnd)
  if (overlapping.length === 0) return null

  const startIndex = overlapping[0].index
  const endIndex = overlapping[overlapping.length - 1].index
  if (endIndex - startIndex + 1 > MAX_LOOKUP_WORDS) return null

  for (let i = startIndex; i < endIndex; i++) {
    if (!isContiguousWhitespace(sourceText, tokens[i], tokens[i + 1])) return null
  }

  const range: LookupRange = { sourceText, tokens, startIndex, endIndex }
  const query = lookupQueryFromRange(range)
  if (query.length > MAX_LOOKUP_LENGTH || !LOOKUP_QUERY_RE.test(query)) return null
  return { range, rect }
}

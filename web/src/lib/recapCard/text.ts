export interface WrappedLines {
  lines: string[]
  truncated: boolean
}

function isCjkOrSymbol(ch: string): boolean {
  const code = ch.codePointAt(0) ?? 0
  return (
    (code >= 0x4e00 && code <= 0x9fff)
    || (code >= 0x3000 && code <= 0x303f)
    || (code >= 0xff00 && code <= 0xffef)
  )
}

function tokenizeMixed(text: string): string[] {
  const normalized = text.replace(/\s+/g, ' ').trim()
  if (!normalized) return []
  const tokens: string[] = []
  let asciiBuf = ''
  for (const ch of normalized) {
    if (ch === ' ') {
      if (asciiBuf) {
        tokens.push(asciiBuf)
        asciiBuf = ''
      }
      if (tokens.length && !tokens[tokens.length - 1].endsWith(' ')) {
        tokens[tokens.length - 1] += ' '
      }
    } else if (isCjkOrSymbol(ch)) {
      if (asciiBuf) {
        tokens.push(asciiBuf)
        asciiBuf = ''
      }
      tokens.push(ch)
    } else {
      asciiBuf += ch
    }
  }
  if (asciiBuf) tokens.push(asciiBuf)
  return tokens
}

export function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): WrappedLines {
  const tokens = tokenizeMixed(text)
  if (!tokens.length || maxLines <= 0) return { lines: [], truncated: false }

  const lines: string[] = []
  let current = ''
  let truncated = false

  const pushCurrent = () => {
    const trimmed = current.trimEnd()
    if (trimmed) lines.push(trimmed)
    current = ''
  }

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]
    const candidate = current + token
    if (ctx.measureText(candidate.trimEnd()).width <= maxWidth) {
      current = candidate
      continue
    }

    if (current.trimEnd()) {
      if (lines.length + 1 >= maxLines) {
        truncated = true
        break
      }
      pushCurrent()
      current = token.trimStart()
      if (ctx.measureText(current.trimEnd()).width <= maxWidth) {
        continue
      }
    }

    // Break an over-wide single token cleanly by grapheme.
    let piece = ''
    for (const ch of token.trim()) {
      if (ctx.measureText(piece + ch).width <= maxWidth) {
        piece += ch
      } else {
        if (lines.length + 1 >= maxLines) {
          truncated = true
          current = piece
          break
        }
        lines.push(piece)
        piece = ch
      }
    }
    if (truncated) break
    current = piece + (token.endsWith(' ') ? ' ' : '')
  }

  if (current.trimEnd() && lines.length < maxLines) {
    lines.push(current.trimEnd())
  } else if (current.trimEnd() && lines.length >= maxLines) {
    truncated = true
  }

  if (truncated && lines.length) {
    let last = lines[lines.length - 1]
    while (last.length > 1 && ctx.measureText(`${last}…`).width > maxWidth) {
      last = last.slice(0, -1).trimEnd()
    }
    lines[lines.length - 1] = `${last}…`
  }

  return { lines, truncated }
}

export interface HighlightRange {
  start: number
  end: number
}

export function findHighlightRanges(line: string, highlights: string[]): HighlightRange[] {
  if (!line || !highlights.length) return []
  const lower = line.toLowerCase()
  const ranges: HighlightRange[] = []
  for (const phrase of highlights) {
    const clean = phrase.trim()
    if (clean.length < 2) continue
    const idx = lower.indexOf(clean.toLowerCase())
    if (idx >= 0) {
      ranges.push({ start: idx, end: idx + clean.length })
    }
  }
  ranges.sort((a, b) => a.start - b.start)
  return ranges
}

const SEMVER_RE = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?/

/** Compare two semantic versions (`-1` if left < right, `0` if equal, `1` if left > right). */
export function compareSemver(left: string, right: string): number {
  const parse = (raw: string) => {
    const match = SEMVER_RE.exec((raw || '').trim())
    if (!match) return [0, 0, 0]
    return [Number(match[1] || 0), Number(match[2] || 0), Number(match[3] || 0)]
  }
  const a = parse(left)
  const b = parse(right)
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1
  }
  return 0
}

/** Parse admin-authored multiline OTA notes into clean bullet lines. */
export function parseReleaseNoteLines(notes: string): string[] {
  return notes
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/^[-•*·]\s+/, '').trim())
    .filter(Boolean)
}

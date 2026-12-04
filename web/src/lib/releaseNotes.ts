/** Parse admin-authored multiline OTA notes into clean bullet lines. */
export function parseReleaseNoteLines(notes: string): string[] {
  return notes
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/^[-•*·]\s+/, '').trim())
    .filter(Boolean)
}

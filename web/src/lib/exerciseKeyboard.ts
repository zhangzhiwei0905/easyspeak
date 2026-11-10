/** Keep page shortcuts out of IME, editable controls, dialogs and native button activation. */
export function ignoreExerciseKey(event: KeyboardEvent): boolean {
  if (event.isComposing || event.keyCode === 229 || event.repeat) {
    if (event.key === 'Enter') event.preventDefault()
    return true
  }
  if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return true
  const target = event.target instanceof HTMLElement ? event.target : null
  if (target?.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return true
  if (document.querySelector('[role="dialog"], dialog[open]')) return true
  // A focused button owns Enter (not the page's primary action).
  return event.key === 'Enter' && !!target?.closest('button, a[href], [role="button"]')
}

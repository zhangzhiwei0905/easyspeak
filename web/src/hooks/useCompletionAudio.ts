import { useCallback, useEffect, useMemo, useRef } from 'react'
import { playSfx } from '../lib/audio'

/** A saved session owns one completion; stale saves and unmounts cannot start it. */
export function useCompletionAudio(key: string) {
  const scope = useMemo(() => ({ key }), [key])
  const owner = useRef<{ scope: typeof scope; controller: AbortController; done?: Promise<void> } | null>(null)

  useEffect(() => {
    const current = { scope, controller: new AbortController() }
    owner.current = current
    return () => { current.controller.abort() }
  }, [scope])

  return useCallback(async () => {
    const current = owner.current
    if (!current || current.scope !== scope || current.controller.signal.aborted) return false
    current.done ??= playSfx('completion', current.controller.signal)
    await current.done
    return !current.controller.signal.aborted
  }, [scope])
}

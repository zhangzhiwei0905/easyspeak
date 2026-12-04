/** 服务端数据获取 hook：loading / revalidating / error / refresh，支持本地初始快照 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError, AuthError } from '../lib/api'

export interface UseApiState<T> {
  data: T | null
  loading: boolean
  revalidating: boolean
  error: string | null
  refresh: () => void
}

export interface UseApiOptions<T> {
  initialData?: T | null
}

export function useApi<T>(
  fetcher: () => Promise<T>,
  deps: unknown[] = [],
  options?: UseApiOptions<T>,
): UseApiState<T> {
  const initialSeed = options?.initialData ?? null
  const [data, setData] = useState<T | null>(() => initialSeed)
  const [loading, setLoading] = useState<boolean>(() => initialSeed === null)
  const [revalidating, setRevalidating] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const fetcherRef = useRef(fetcher)
  fetcherRef.current = fetcher
  const initialSeedRef = useRef(initialSeed)
  initialSeedRef.current = initialSeed
  const dataRef = useRef<T | null>(initialSeed)
  const prevDepsRef = useRef<unknown[]>(deps)
  const [tick, setTick] = useState(0)

  const refresh = useCallback(() => setTick((t) => t + 1), [])

  useEffect(() => {
    let cancelled = false
    const depsChanged =
      prevDepsRef.current.length !== deps.length
      || deps.some((val, idx) => !Object.is(val, prevDepsRef.current[idx]))

    if (depsChanged) {
      prevDepsRef.current = deps
      const nextSeed = initialSeedRef.current ?? null
      dataRef.current = nextSeed
      setData(nextSeed)
      setLoading(nextSeed === null)
    } else {
      setLoading(dataRef.current === null)
    }

    setRevalidating(true)
    setError(null)
    fetcherRef
      .current()
      .then((d) => {
        if (!cancelled) {
          dataRef.current = d
          setData(d)
          setLoading(false)
          setRevalidating(false)
        }
      })
      .catch((e: unknown) => {
        if (cancelled) return
        setLoading(false)
        setRevalidating(false)
        if (e instanceof AuthError) {
          setError('__AUTH__')
        } else if (e instanceof ApiError) {
          setError(e.message)
        } else {
          setError('加载失败，请重试')
        }
      })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick])

  return { data, loading, revalidating, error, refresh }
}

/** Admin 数据获取 hook：与 useApi 同构，错误里透出管理密钥问题 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { AdminKeyError } from '../lib/adminApi'

export interface UseAdminApiState<T> {
  data: T | null
  loading: boolean
  error: string | null
  refresh: () => void
}

export function useAdminApi<T>(fetcher: () => Promise<T>, deps: unknown[] = []): UseAdminApiState<T> {
  const [data, setData] = useState<T | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const fetcherRef = useRef(fetcher)
  fetcherRef.current = fetcher
  const [tick, setTick] = useState(0)

  const refresh = useCallback(() => setTick((t) => t + 1), [])

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    fetcherRef
      .current()
      .then((d) => {
        if (!cancelled) {
          setData(d)
          setLoading(false)
        }
      })
      .catch((e: unknown) => {
        if (cancelled) return
        setLoading(false)
        setError(e instanceof AdminKeyError ? '管理密钥无效，请退出管理后重新输入' : e instanceof Error ? e.message : '加载失败')
      })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick])

  return { data, loading, error, refresh }
}

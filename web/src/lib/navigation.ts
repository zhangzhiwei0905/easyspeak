import { useEffect } from 'react'
import {
  useLocation,
  useNavigationType,
  type Location,
  type NavigateFunction,
  type NavigationType,
} from 'react-router-dom'

export interface RouteEntry {
  idx: number
  key: string
  pathname: string
  search: string
}

const TAB_ROOT_PATHS = new Set([
  '/',
  '/library',
  '/practice/review',
  '/practice/quiz',
  '/practice/speaking',
  '/vocab',
  '/profile',
])

let trail: RouteEntry[] = []

function currentHistoryIdx(): number | undefined {
  const state = window.history.state as { idx?: unknown } | null
  return typeof state?.idx === 'number' ? state.idx : undefined
}

export function isTabRootPath(pathname: string): boolean {
  return TAB_ROOT_PATHS.has(pathname)
}

export function recordNavigation(location: Location, navType: NavigationType): void {
  const idx = currentHistoryIdx()
  if (idx === undefined) return
  const entry: RouteEntry = {
    idx,
    key: location.key,
    pathname: location.pathname,
    search: location.search,
  }
  if (navType === 'PUSH') {
    trail = trail.filter((item) => item.idx < idx)
    trail.push(entry)
    return
  }
  const existing = trail.findIndex((item) => item.idx === idx)
  if (existing >= 0) {
    trail[existing] = entry
    if (navType === 'REPLACE') {
      trail = trail.slice(0, existing + 1)
    }
  } else {
    trail = trail.filter((item) => item.idx < idx)
    trail.push(entry)
  }
}

export function useNavigationHistoryTracker(): void {
  const location = useLocation()
  const navType = useNavigationType()
  useEffect(() => {
    recordNavigation(location, navType)
  }, [location, navType])
}

export function getPreviousRouteEntry(location: Location): RouteEntry | undefined {
  const idx = currentHistoryIdx()
  if (idx === undefined || idx <= 0) return undefined
  for (let i = trail.length - 1; i >= 0; i--) {
    const item = trail[i]
    if (item.idx < idx) {
      if (item.key === location.key && item.idx === idx) continue
      return item
    }
  }
  return undefined
}

export function hasAppHistory(location: Location): boolean {
  const idx = currentHistoryIdx()
  if (idx !== undefined) return idx > 0
  return location.key !== 'default'
}

export function shouldAvoidPopTarget(current: Pick<Location, 'pathname' | 'search'>, prev: RouteEntry): boolean {
  if (!current.pathname.startsWith('/admin') && prev.pathname.startsWith('/admin')) return true
  if (prev.pathname === current.pathname && prev.search === current.search) return true
  if (!current.pathname.startsWith('/learn/') && prev.pathname.startsWith('/learn/')) return true
  if (!current.pathname.startsWith('/quiz-play') && prev.pathname === '/quiz-play') return true
  const isCampDay = /^\/camp\/[^/]+\/day\//.test(current.pathname)
  const prevIsCampDay = /^\/camp\/[^/]+\/day\//.test(prev.pathname)
  if (!isCampDay && prevIsCampDay) return true
  return false
}

export function safeBack(
  navigate: NavigateFunction,
  location: Location,
  fallback = '/',
) {
  const prev = getPreviousRouteEntry(location)
  if (hasAppHistory(location) && !(prev && shouldAvoidPopTarget(location, prev))) {
    navigate(-1)
  } else {
    navigate(fallback, { replace: true })
  }
}

export function backTo(
  navigate: NavigateFunction,
  location: Location,
  target: string,
) {
  const [targetPath, targetSearch = ''] = target.split('?')
  const normalizedSearch = targetSearch ? `?${targetSearch}` : ''
  const prev = getPreviousRouteEntry(location)
  if (
    hasAppHistory(location)
    && prev
    && prev.pathname === targetPath
    && (!normalizedSearch || prev.search === normalizedSearch)
    && !shouldAvoidPopTarget(location, prev)
  ) {
    navigate(-1)
  } else {
    navigate(target, { replace: true })
  }
}

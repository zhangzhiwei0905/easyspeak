import type { Location, NavigateFunction } from 'react-router-dom'

export function hasAppHistory(location: Location): boolean {
  return location.key !== 'default'
}

export function safeBack(
  navigate: NavigateFunction,
  location: Location,
  fallback = '/',
) {
  if (hasAppHistory(location)) {
    navigate(-1)
  } else {
    navigate(fallback, { replace: true })
  }
}

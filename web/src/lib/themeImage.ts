import { API_BASE } from './api'
import fallbacks from './themeFallbacks.json'

export function legacyThemeImage(theme: string, category = '') {
  return /咖啡|coffee|餐|food|drink/i.test(theme) || category === 'food'
    ? '/images/scene-cafe.jpg'
    : '/images/scene-city.jpg'
}

export function themeImage(theme: string, category = '', imageUrl?: string | null) {
  if (imageUrl?.startsWith('/api/v1/')) return API_BASE.replace(/\/$/, '') + imageUrl.slice('/api/v1'.length)
  return (fallbacks as Record<string, string>)[category] || legacyThemeImage(theme, category)
}

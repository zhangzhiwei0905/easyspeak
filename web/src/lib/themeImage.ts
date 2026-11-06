import { API_BASE } from './api'
import fallbacks from './themeFallbacks.json'

export function legacyThemeImage(theme: string, category = '') {
  return /咖啡|coffee|餐|food|drink/i.test(theme) || category === 'food'
    ? '/images/scene-cafe.jpg'
    : '/images/scene-city.jpg'
}

/** 大类默认封面（后端生成并存 OSS/本地；未生成时端点 404，ThemeCover 会继续回退） */
export function categoryImage(category: string) {
  return `${API_BASE.replace(/\/$/, '')}/daily/category-image/${encodeURIComponent(category)}`
}

export function themeImage(theme: string, category = '', imageUrl?: string | null) {
  if (imageUrl?.startsWith('/api/v1/')) return API_BASE.replace(/\/$/, '') + imageUrl.slice('/api/v1'.length)
  const local = (fallbacks as Record<string, string>)[category]
  if (local) return local
  if (category) return categoryImage(category)
  return legacyThemeImage(theme, category)
}

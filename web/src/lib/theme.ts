/** 外观主题：默认浅色 / 深色 / 跟随系统。
 *
 * 偏好存 localStorage('easyspeak_theme')；index.html 里有同款内联脚本在首帧前
 * 落 data-theme，避免深色用户刷新时白闪。这里负责应用与系统变化监听。
 */
export type ThemePreference = 'system' | 'light' | 'dark'
export type ResolvedTheme = 'light' | 'dark'

const THEME_KEY = 'easyspeak_theme'
const DARK_MEDIA = '(prefers-color-scheme: dark)'
const THEME_COLORS: Record<ResolvedTheme, string> = { light: '#fffdf5', dark: '#121318' }

export function getThemePreference(): ThemePreference {
  const stored = localStorage.getItem(THEME_KEY)
  return stored === 'light' || stored === 'dark' || stored === 'system' ? stored : 'light'
}

export function resolvedTheme(preference: ThemePreference = getThemePreference()): ResolvedTheme {
  if (preference !== 'system') return preference
  return window.matchMedia(DARK_MEDIA).matches ? 'dark' : 'light'
}

function apply(theme: ResolvedTheme) {
  document.documentElement.dataset.theme = theme
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
  if (meta) meta.content = THEME_COLORS[theme]
}

export function setThemePreference(preference: ThemePreference) {
  localStorage.setItem(THEME_KEY, preference)
  apply(resolvedTheme(preference))
}

/** main.tsx 启动时调用；返回清理函数 */
export function initTheme(): () => void {
  apply(resolvedTheme())
  const media = window.matchMedia(DARK_MEDIA)
  const onChange = () => {
    if (getThemePreference() === 'system') apply(resolvedTheme())
  }
  media.addEventListener('change', onChange)
  return () => media.removeEventListener('change', onChange)
}

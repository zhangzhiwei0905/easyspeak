import { useState } from 'react'
import { legacyThemeImage, themeImage } from '../lib/themeImage'

export default function ThemeCover({
  theme, category, imageUrl, alt = '', className, loading,
}: {
  theme: string
  category: string
  imageUrl?: string | null
  alt?: string
  className?: string
  loading?: 'lazy' | 'eager'
}) {
  const sources = [...new Set([
    themeImage(theme, category, imageUrl),
    themeImage(theme, category),
    legacyThemeImage(theme, category),
  ])]
  const identity = sources.join('|')
  const [failed, setFailed] = useState<{ identity: string; count: number } | null>(null)
  const index = failed?.identity === identity ? Math.min(failed.count, sources.length - 1) : 0
  return (
    <img
      className={className}
      src={sources[index]}
      alt={alt}
      loading={loading}
      onError={() => {
        if (index < sources.length - 1) setFailed({ identity, count: index + 1 })
      }}
    />
  )
}

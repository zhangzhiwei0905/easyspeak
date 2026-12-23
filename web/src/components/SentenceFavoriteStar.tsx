import { Star } from 'lucide-react'
import { useSentenceFavorite } from '../hooks/useFavorite'

/** 完整例句与常用表述的收藏星标（使用独立类名，避免与词卡 .fav-star 选择器冲突） */
export default function SentenceFavoriteStar({
  text,
  translation,
  note,
  sourceType = 'manual',
  sourceLabel,
  size = 14,
  className,
}: {
  text: string
  translation?: string | null
  note?: string | null
  sourceType?: string
  sourceLabel?: string | null
  size?: number
  className?: string
}) {
  const cleaned = text.trim()
  const { favorited, toggle } = useSentenceFavorite({
    text: cleaned,
    translation,
    note,
    sourceType,
    sourceLabel,
  })
  if (!cleaned) return null
  return (
    <button
      type="button"
      className={`sentence-fav-btn${favorited ? ' is-active' : ''}${className ? ` ${className}` : ''}`}
      aria-label={favorited ? '取消收藏这句表述' : '收藏这句表述'}
      title={favorited ? '取消收藏' : '收藏到收藏夹'}
      aria-pressed={favorited}
      onClick={(e) => {
        e.stopPropagation()
        toggle()
      }}
    >
      <Star size={size} strokeWidth={1.9} fill={favorited ? 'currentColor' : 'none'} aria-hidden />
    </button>
  )
}

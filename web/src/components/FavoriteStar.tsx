import { Star } from 'lucide-react'
import { useFavorite } from '../hooks/useFavorite'
import type { FavType } from '../lib/favorites'

/** 收藏星标：点击切换收藏，需阻止卡片自身的展开点击 */
export default function FavoriteStar({
  itemType,
  itemId,
  word,
  size = 15,
}: {
  itemType: FavType
  itemId: number
  word?: string
  size?: number
}) {
  const { favorited, toggle } = useFavorite(itemType, itemId, word)
  return (
    <button
      className={`fav-star${favorited ? ' is-active' : ''}`}
      aria-label={favorited ? '取消收藏' : '加入生词本'}
      title={favorited ? '取消收藏' : '加入生词本'}
      aria-pressed={favorited}
      onClick={(e) => {
        e.stopPropagation()
        toggle()
      }}
    >
      <Star size={size} strokeWidth={1.9} fill={favorited ? 'currentColor' : 'none'} />
    </button>
  )
}

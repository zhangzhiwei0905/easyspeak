/** 查词生词的星标（按单词文本收藏，区别于内容库词条的 id 星标） */
import { Star } from 'lucide-react'
import { useDictFavorite } from '../hooks/useFavorite'

export default function DictFavoriteStar({ word, size = 14 }: { word: string; size?: number }) {
  const { favorited, toggle } = useDictFavorite(word)
  return (
    <button
      className={`fav-star${favorited ? ' is-active' : ''}`}
      aria-label={favorited ? `取消收藏 ${word}` : `收藏 ${word}`}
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

/** 单个条目的收藏状态 hook，订阅全局 favorites store */
import { useEffect, useReducer } from 'react'
import { toast } from '../lib/toast'
import {
  ensureFavoritesLoaded,
  isFavorited,
  subscribeFavorites,
  toggleFavorite,
  type FavType,
} from '../lib/favorites'

export function useFavorite(type: FavType, id: number) {
  const [, force] = useReducer((x: number) => x + 1, 0)

  useEffect(() => {
    void ensureFavoritesLoaded()
    return subscribeFavorites(force)
  }, [force])

  const toggle = () => {
    toggleFavorite(type, id).catch(() => {
      toast('收藏操作失败，请重试')
    })
  }

  return { favorited: isFavorited(type, id), toggle }
}

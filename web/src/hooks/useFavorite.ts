/** 单个条目的收藏状态 hook，订阅全局 favorites store */
import { useEffect, useReducer } from 'react'
import { toast } from '../lib/toast'
import {
  ensureFavoritesLoaded,
  isDictFavorited,
  isFavorited,
  subscribeFavorites,
  toggleDictFavorite,
  toggleFavorite,
  type FavType,
} from '../lib/favorites'

export function useFavorite(type: FavType, id: number, word?: string) {
  const [, force] = useReducer((x: number) => x + 1, 0)

  useEffect(() => {
    void ensureFavoritesLoaded()
    return subscribeFavorites(force)
  }, [force])

  const toggle = () => {
    toggleFavorite(type, id, word).catch(() => {
      toast('收藏操作失败，请重试')
    })
  }

  return { favorited: isFavorited(type, id, word), toggle }
}

/** 双击查词生词的收藏状态（按单词文本，与内容词 id 体系无关） */
export function useDictFavorite(word: string) {
  const [, force] = useReducer((x: number) => x + 1, 0)

  useEffect(() => {
    void ensureFavoritesLoaded()
    return subscribeFavorites(force)
  }, [force])

  const toggle = () => {
    toggleDictFavorite(word).catch(() => {
      toast('收藏操作失败，请重试')
    })
  }

  return { favorited: isDictFavorited(word), toggle }
}

/** 单个条目的收藏状态 hook，订阅全局 favorites store */
import { useEffect, useReducer } from 'react'
import { toast } from '../lib/toast'
import {
  ensureFavoritesLoaded,
  isDictFavorited,
  isFavorited,
  isSentenceFavorited,
  subscribeFavorites,
  toggleDictFavorite,
  toggleFavorite,
  toggleSentenceFavorite,
  type FavType,
  type SentenceFavoriteInput,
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

/** 完整例句 / 常用表述的收藏状态（按规范化文本去重） */
export function useSentenceFavorite(input: SentenceFavoriteInput) {
  const [, force] = useReducer((x: number) => x + 1, 0)

  useEffect(() => {
    void ensureFavoritesLoaded()
    return subscribeFavorites(force)
  }, [force])

  const toggle = () => {
    toggleSentenceFavorite(input).catch(() => {
      toast('收藏操作失败，请重试')
    })
  }

  return { favorited: isSentenceFavorited(input.text), toggle }
}

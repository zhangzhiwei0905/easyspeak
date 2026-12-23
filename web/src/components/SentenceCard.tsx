import { useState } from 'react'
import { Check, Copy, Turtle } from 'lucide-react'
import type { SentenceFavoriteOut } from '../types/api'
import { formatDateTime } from '../lib/format'
import { toast } from '../lib/toast'
import DoubleClickLookupText from './DoubleClickLookupText'
import SentenceFavoriteStar from './SentenceFavoriteStar'
import SpeakButton from './SpeakButton'

export function sentenceSourceGroup(sourceType?: string | null): string {
  const s = (sourceType || '').toLowerCase()
  if (s === 'learn_example') return '学习例句'
  if (s.startsWith('speaking')) return '口语翻译'
  if (s.startsWith('camp')) return '打卡营'
  if (s.startsWith('conversation')) return 'AI 对话'
  if (s === 'review' || s === 'quiz') return '测验复习'
  return '其他'
}

/** 收藏夹「常用表述」详情卡：支持双击查词、常速/慢速跟读、复制与取消收藏 */
export default function SentenceCard({ item }: { item: SentenceFavoriteOut }) {
  const [copied, setCopied] = useState(false)
  const badge = item.source_label || sentenceSourceGroup(item.source_type)

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(item.text)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1600)
    } catch {
      toast('复制失败，请手动选中复制')
    }
  }

  return (
    <article className="vocabulary-card sentence-card">
      <div className="sentence-card__head">
        <span className="src-badge src-badge--show">{badge}</span>
        <div className="sentence-card__actions">
          <SentenceFavoriteStar
            text={item.text}
            translation={item.translation}
            note={item.note}
            sourceType={item.source_type}
            sourceLabel={item.source_label}
            size={15}
          />
          <SpeakButton
            text={item.text}
            source="fish"
            tier="dynamic"
            size={14}
            ariaLabel="播放这句表述"
            title="正常语速"
          />
          <SpeakButton
            text={item.text}
            source="fish"
            tier="dynamic"
            size={14}
            playbackRate={0.72}
            idleIcon={<Turtle size={14} aria-hidden />}
            ariaLabel="慢速播放这句表述"
            title="慢速跟读"
          />
          <button
            type="button"
            className="sentence-card__copy-btn"
            aria-label={copied ? '已复制' : '复制英文表述'}
            title={copied ? '已复制' : '复制英文表述'}
            onClick={() => void handleCopy()}
          >
            {copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
          </button>
        </div>
      </div>

      <div className="sentence-card__en serif" lang="en">
        <DoubleClickLookupText text={item.text} />
      </div>

      {item.translation && (
        <section className="sentence-card__block">
          <span className="vocab-detail__label">释义 / 原意</span>
          <p className="sentence-card__translation">{item.translation}</p>
        </section>
      )}

      {item.note && (
        <section className="sentence-card__block">
          <span className="vocab-detail__label">来源说明 / 笔记</span>
          <p className="sentence-card__note">{item.note}</p>
        </section>
      )}

      {item.created_at && (
        <div className="sentence-card__meta">收藏于 {formatDateTime(item.created_at)}</div>
      )}
    </article>
  )
}

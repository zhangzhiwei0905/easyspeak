import type { ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'

/** One reading order and disclosure behavior for phrases and words. */
export default function VocabularyCard({
  kind,
  title,
  actions,
  meaning,
  metadata,
  usage,
  examples,
  source,
  expanded = false,
  onToggle,
  toggleLabel,
}: {
  kind: 'phrase' | 'word'
  title: ReactNode
  actions?: ReactNode
  meaning?: ReactNode
  metadata?: ReactNode
  usage?: ReactNode
  examples?: ReactNode
  source?: ReactNode
  expanded?: boolean
  onToggle?: () => void
  toggleLabel?: string
}) {
  return (
    <article className={`vocabulary-card ${kind === 'phrase' ? 'phrase-card' : 'word-row'}${expanded ? ' is-expanded' : ''}`}>
      <div className={`vocabulary-card__head ${kind === 'phrase' ? 'phrase-card__top' : 'word-row__main'}`}>
        <div className="vocabulary-card__identity">
          {title}
          {metadata && <div className="vocabulary-card__metadata">{metadata}</div>}
        </div>
        <div className="vocabulary-card__actions">{actions}</div>
      </div>
      {meaning && <div className={`vocabulary-card__meaning ${kind === 'phrase' ? 'phrase-card__zh' : 'word-row__zh'}`}>{meaning}</div>}
      {usage && <section className="vocabulary-card__usage vocab-detail__copy">
        <span className="vocab-detail__label">{kind === 'phrase' ? '讲解' : '用法'}</span>
        <div className="vocabulary-card__usage-text">{usage}</div>
      </section>}
      {examples && <section className="vocabulary-card__examples">
        <div className="vocabulary-card__example-heading">
          <span className="vocab-detail__label">例句</span>
          <button className="vocabulary-card__toggle text-action" type="button"
            aria-label={toggleLabel} aria-expanded={expanded} onClick={onToggle}>
            {expanded ? '收起' : '展开'}
            <ChevronDown size={16} style={{ transform: expanded ? 'rotate(180deg)' : undefined }} />
          </button>
        </div>
        {expanded && <div className="vocabulary-card__example-list">{examples}</div>}
      </section>}
      {source && <div className="vocabulary-card__source">{source}</div>}
    </article>
  )
}

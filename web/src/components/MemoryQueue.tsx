import { useState } from 'react'
import { api } from '../lib/api'
import { quizTypeMeta } from '../lib/format'
import { useApi } from '../hooks/useApi'
import type { MemoryCounts, MemoryItem, MemoryQueueResponse } from '../types/api'
import { ErrorState, LoadingDots } from './States'
import './MemoryQueue.css'

export type MemoryQueueFilter = 'due' | 'overdue' | 'pending_error' | 'legacy_pending' | 'correction_today' | 'consolidating' | 'mastered' | 'all'
const FILTERS: { key: MemoryQueueFilter; label: string; count: keyof MemoryCounts }[] = [
  { key: 'due', label: '到期检验', count: 'due' },
  { key: 'pending_error', label: '待巩固错项', count: 'pending_error' },
  { key: 'legacy_pending', label: '旧记录待验证', count: 'legacy_pending' },
  { key: 'correction_today', label: '今日可纠错', count: 'correction_today' },
  { key: 'consolidating', label: '巩固中', count: 'consolidating' },
  { key: 'mastered', label: '已掌握', count: 'mastered' },
  { key: 'all', label: '全部记忆', count: 'total' },
]

export function MemoryBadges({ item }: { item: MemoryItem }) {
  return <span className="memory-badges">
    <span className="tag">{item.phase === 'mastered' ? '已掌握' : '巩固中'} · 第 {item.step} 阶</span>
    {item.due && <span className="tag">{item.overdue ? '已逾期 · 待检验' : '到期 · 待检验'}</span>}
    {item.pending_error && <span className="tag">待巩固错项</span>}
    {item.legacy_pending && <span className="tag">旧记录待验证</span>}
    {item.correction_today && <span className="tag">今日可纠错</span>}
  </span>
}

export default function MemoryQueue({ counts, busy, onStart }: {
  counts: MemoryCounts; busy: boolean; onStart: (filter: MemoryQueueFilter, keys?: string[]) => void
}) {
  const [filter, setFilter] = useState<MemoryQueueFilter>('due')
  const [offset, setOffset] = useState(0)
  const [selected, setSelected] = useState<string[]>([])
  const queue = useApi<MemoryQueueResponse>(() => api.get(`/review/queue?queue_filter=${filter}&offset=${offset}&limit=50`), [filter, offset])
  const data = queue.data
  const currentCounts = !queue.loading && !queue.error && data ? data.counts : counts
  return <section className="memory-queue" aria-label="记忆计划">
    <h2>记忆计划</h2>
    <p className="muted">状态与任务分别记录：到期不会自动失去掌握。今日已检验 {currentCounts.checked_today} 项，其中通过 {currentCounts.passed_today} 项。</p>
    <p className="hint">首次学习、提前练习和同日纠错不算到期检验。失败后明天再检验，今天仍可选择纠错。</p>
    <div className="memory-filters" aria-label="记忆筛选">
      {FILTERS.map(({ key, label, count }) => <button key={key} className={`btn ${filter === key ? 'btn-primary' : 'btn-outline'}`}
        aria-pressed={filter === key} onClick={() => { setFilter(key); setOffset(0); setSelected([]) }}>
        {label} {currentCounts[count]}
      </button>)}
    </div>
    {queue.loading ? <LoadingDots /> : queue.error ? <ErrorState message={queue.error === '__AUTH__' ? '请重新登录' : queue.error} onRetry={queue.refresh} />
      : data?.policy_mode === 'disabled' ? <p role="status">记忆计划已暂停，请刷新页面以查看当前复习方式。</p>
      : data && <>
        {data.policy_mode === 'frozen' && <p role="status">记忆计划维护中，当前仅可查看，暂不接受新练习。</p>}
        <div className="memory-queue__actions">
          <span className="muted">共 {data.total} 项{data.total > 50 ? ' · 每轮最多 50 项' : ''}</span>
          <button className="btn btn-primary" disabled={busy || !data.total || data.policy_mode !== 'active'}
            onClick={() => onStart(filter, selected.length ? selected : undefined)}>
            {selected.length ? `练习所选 ${selected.length} 项` : filter === 'due' ? '检验当前队列' : '练习当前筛选'}
          </button>
        </div>
        {!data.total ? <p role="status" className="muted">此筛选暂无内容</p> : <ul className="memory-queue__list">
          {data.items.map((item) => {
            const key = `${item.item_type}:${item.item_id}`
            return <li key={key}>
              <label className="memory-queue__item">
                <input type="checkbox" checked={selected.includes(key)} aria-label={`选择${item.item_type === 'word' ? '单词' : '短语'} ${item.text}`}
                  onChange={(e) => setSelected((old) => e.target.checked ? [...old, key] : old.filter((k) => k !== key))} />
                <span className="memory-queue__copy"><strong>{item.text}</strong><span>{item.meaning}</span>
                  <MemoryBadges item={item} />
                  <span className="hint">{item.item_type === 'word' ? '单词' : '短语'} · 下次检验 {item.due_on} · {item.interval_days} 天间隔</span>
                  {!!item.quiz_type_history?.length && <span className="hint">历史题型 {item.quiz_type_history.map((type) => quizTypeMeta(type).label).join('、')}</span>}
                </span>
              </label>
            </li>
          })}
        </ul>}
        {data.total > 50 && <div className="memory-queue__actions" aria-label="记忆队列分页">
          <button className="btn btn-outline" disabled={!offset} onClick={() => { setOffset(offset - 50); setSelected([]) }}>上一页</button>
          <span>{Math.floor(offset / 50) + 1} / {Math.ceil(data.total / 50)}</span>
          <button className="btn btn-outline" disabled={offset + 50 >= data.total} onClick={() => { setOffset(offset + 50); setSelected([]) }}>下一页</button>
        </div>}
      </>}
  </section>
}

import { RotateCcw, Sprout } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

export function LoadingDots() {
  return (
    <div className="skeleton" role="status" aria-label="加载中">
      <span className="sr-only">加载中</span>
      <i className="skeleton__title" />
      <i className="skeleton__block" />
      <i />
      <i />
    </div>
  )
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="empty-state" role="alert">
      <span className="empty-state__mark">
        <RotateCcw size={20} />
      </span>
      <div className="empty-state__title">加载失败</div>
      <div className="hint">{message}</div>
      {onRetry && (
        <button className="btn btn-primary btn-sm" style={{ marginTop: 12 }} onClick={onRetry}>
          <RotateCcw size={14} /> 重新加载
        </button>
      )}
    </div>
  )
}

export function EmptyState({
  title,
  desc,
  action,
  icon: Icon = Sprout,
}: {
  title: string
  desc?: string
  action?: React.ReactNode
  icon?: LucideIcon
}) {
  return (
    <div className="empty-state">
      <span className="empty-state__mark">
        <Icon size={20} />
      </span>
      <div className="empty-state__title">{title}</div>
      {desc && <div className="hint">{desc}</div>}
      {action}
    </div>
  )
}

import { ChevronLeft, ChevronRight } from 'lucide-react'

export default function AdminPager({
  page,
  pages,
  total,
  unit = '项',
  onPage,
  label,
}: {
  page: number
  pages: number
  total: number
  unit?: string
  onPage: (page: number) => void
  label: string
}) {
  return (
    <nav className="admin-pagination" aria-label={label}>
      <span className="hint">共 {total} {unit}</span>
      <div>
        <button
          className="icon-button"
          aria-label={`${label}上一页`}
          title="上一页"
          disabled={page <= 1}
          onClick={() => onPage(page - 1)}
        >
          <ChevronLeft size={18} />
        </button>
        <span className="mono">{page} / {pages}</span>
        <button
          className="icon-button"
          aria-label={`${label}下一页`}
          title="下一页"
          disabled={page >= pages}
          onClick={() => onPage(page + 1)}
        >
          <ChevronRight size={18} />
        </button>
      </div>
    </nav>
  )
}

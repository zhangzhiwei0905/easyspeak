import { useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { api } from '../lib/api'
import type { CalendarEntry } from '../types/api'
import { todayStr } from '../lib/format'

const WEEK = ['日', '一', '二', '三', '四', '五', '六']

/** 首页日期选择日历（底部弹层），数据来自 /daily/calendar */
export default function CalendarSheet({
  initialDate,
  onSelect,
  onClose,
}: {
  initialDate: string
  onSelect: (date: string) => void
  onClose: () => void
}) {
  const [ym, setYm] = useState(() => {
    const [y, m] = initialDate.split('-').map(Number)
    return { y, m }
  })
  const [entries, setEntries] = useState<CalendarEntry[] | null>(null)
  const [loadErr, setLoadErr] = useState(false)

  useEffect(() => {
    let cancelled = false
    api
      .get<CalendarEntry[]>(`/daily/calendar?year=${ym.y}&month=${ym.m}`)
      .then((d) => !cancelled && setEntries(d))
      .catch(() => !cancelled && setLoadErr(true))
    return () => {
      cancelled = true
    }
  }, [ym])

  const shiftMonth = (delta: number) => {
    let { y, m } = ym
    m += delta
    if (m > 12) {
      m = 1
      y++
    }
    if (m < 1) {
      m = 12
      y--
    }
    setYm({ y, m })
    setEntries(null)
    setLoadErr(false)
  }
  const firstDay = new Date(ym.y, ym.m - 1, 1).getDay()
  const daysInMonth = new Date(ym.y, ym.m, 0).getDate()
  const today = todayStr()

  const cells: (null | { day: number; date: string; entry?: CalendarEntry })[] = [
    ...Array.from({ length: firstDay }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) => {
      const day = i + 1
      const date = `${ym.y}-${String(ym.m).padStart(2, '0')}-${String(day).padStart(2, '0')}`
      return { day, date, entry: entries?.find((e) => e.date === date) }
    }),
  ]

  return (
    <div className="sheet-mask" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <div className="cal__head">
          <span className="cal__title">
            {ym.y}年{ym.m}月
          </span>
          <span className="cal__navs">
            <button aria-label="上个月" onClick={() => shiftMonth(-1)}>
              <ChevronLeft size={18} />
            </button>
            <button aria-label="下个月" onClick={() => shiftMonth(1)}>
              <ChevronRight size={18} />
            </button>
          </span>
        </div>
        <div className="cal__week">
          {WEEK.map((w) => (
            <span key={w}>{w}</span>
          ))}
        </div>
        <div className="cal__grid">
          {cells.map((c, i) =>
            c === null ? (
              <span key={`e${i}`} className="cal__day is-off" />
            ) : (
              <button
                key={c.date}
                className={`cal__day${c.date === today ? ' is-today' : ''}${
                  c.date === initialDate ? ' is-selected' : ''
                }${c.entry && !c.entry.has_content ? ' is-empty' : ''}`}
                disabled={!c.entry?.has_content}
                onClick={() => c.entry?.has_content && onSelect(c.date)}
              >
                {c.day}
                {c.entry?.theme_zh ? (
                  <span className="cal__theme">{c.entry.theme_zh}</span>
                ) : null}
              </button>
            ),
          )}
        </div>
        {loadErr && <div className="hint" style={{ textAlign: 'center', marginTop: 10 }}>日历加载失败</div>}
      </div>
    </div>
  )
}

import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Printer, Volume2 } from 'lucide-react'
import Navbar from '../components/Navbar'
import { ErrorState, LoadingDots } from '../components/States'
import CampUnavailable from '../components/camp/CampUnavailable'
import { ApiError } from '../lib/api'
import { campApi, getApiErrorCode, getApiErrorMessage, speakCampText, trackCamp } from '../lib/camp'
import { backTo, getPreviousRouteEntry } from '../lib/navigation'
import type { CampPhrasebookResponse } from '../types/api'

export default function CampPhrasebook() {
  const navigate = useNavigate()
  const location = useLocation()
  const [data, setData] = useState<CampPhrasebookResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [notFound, setNotFound] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [allergyNote, setAllergyNote] = useState('peanuts / nuts')

  const load = () => {
    setLoading(true)
    setError(null)
    setNotFound(false)
    campApi
      .getPhrasebook()
      .then((res) => {
        setData(res)
        trackCamp('camp_phrasebook_viewed')
      })
      .catch((caught: unknown) => {
        if (caught instanceof ApiError && caught.status === 404) {
          if (getApiErrorCode(caught) === 'not_enrolled') {
            navigate('/camp/travel', { replace: true })
            return
          }
          setNotFound(true)
        } else {
          setError(getApiErrorMessage(caught, '加载随身句卡失败'))
        }
      })
      .finally(() => setLoading(false))
  }

  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const goBack = () => {
    const prev = getPreviousRouteEntry(location)
    backTo(
      navigate,
      location,
      prev?.pathname === '/' || prev?.pathname === '/practice/camp' ? prev.pathname : '/camp/travel/home',
    )
  }

  if (notFound) return <CampUnavailable title="旅行随身句卡" />
  if (loading) return <div className="camp-page"><Navbar title="旅行随身句卡" onBack={goBack} /><LoadingDots /></div>
  if (error || !data) return <div className="camp-page"><Navbar title="旅行随身句卡" onBack={goBack} /><ErrorState message={error || '加载失败'} onRetry={load} /></div>

  return (
    <div className="camp-page">
      <div className="camp-no-print">
        <Navbar title="旅行随身句卡" onBack={goBack} />
      </div>

      <div className="row camp-no-print" style={{ justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
        <div>
          <div style={{ fontWeight: 800, fontSize: 18 }}>🛫 {data.destination_zh}随身句卡</div>
          <div className="hint" style={{ fontSize: 12 }}>48 条核心表达 + 6 救命句 + 红色紧急卡</div>
        </div>
        <button
          type="button"
          className="camp-btn camp-btn--primary"
          onClick={() => window.print()}
        >
          <Printer size={15} /> 打印 / 存 PDF
        </button>
      </div>

      <section className="camp-card" style={{ background: 'var(--tint-error)' }}>
        <div className="camp-eyebrow" style={{ color: 'var(--color-error)' }}>EMERGENCY CARD · 红色紧急卡</div>
        <div style={{ fontWeight: 800, fontSize: 16, margin: '4px 0 8px' }}>遇急直接指给工作人员看</div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {data.emergency.map((item) => (
            <div key={item.id} className="row" style={{ gap: 8, alignItems: 'center' }}>
              <button
                type="button"
                className="speak-btn camp-no-print"
                aria-label={`播放 ${item.en}`}
                onClick={() => speakCampText(item.en)}
              >
                <Volume2 size={14} />
              </button>
              <div style={{ flex: 1 }}>
                <div style={{ fontWeight: 800, fontSize: 15 }}>
                  {item.id === 'em4' ? `I'm allergic to ${allergyNote || '___'}.` : item.en}
                </div>
                <div className="hint" style={{ fontSize: 12 }}>{item.zh}</div>
              </div>
            </div>
          ))}
        </div>
        <label className="camp-no-print" style={{ display: 'block', marginTop: 10, fontSize: 12 }}>
          我的过敏原（自动填入上方句子）：
          <input
            type="text"
            value={allergyNote}
            onChange={(e) => setAllergyNote(e.target.value)}
            style={{
              width: '100%',
              marginTop: 4,
              padding: '6px 10px',
              borderRadius: 6,
              border: '1px solid var(--color-border-strong)',
              background: 'var(--color-surface)',
            }}
          />
        </label>
      </section>

      <section className="camp-card--flat">
        <h2 style={{ fontSize: 15, fontWeight: 800, margin: '0 0 8px' }}>🛟 6 句救命句</h2>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {data.lifesavers.map((ls) => (
            <div key={ls.id} className="row" style={{ gap: 8, alignItems: 'center' }}>
              <button
                type="button"
                className="speak-btn camp-no-print"
                aria-label={`播放 ${ls.en}`}
                onClick={() => speakCampText(ls.en)}
              >
                <Volume2 size={14} />
              </button>
              <div>
                <div style={{ fontWeight: 700, fontSize: 14 }}>{ls.en}</div>
                <div className="hint" style={{ fontSize: 12 }}>{ls.zh}</div>
              </div>
            </div>
          ))}
        </div>
      </section>

      {data.days.map((day) => (
        <section key={day.day} className="camp-card--flat">
          <h2 style={{ fontSize: 15, fontWeight: 800, margin: '0 0 8px' }}>
            {day.icon} Day {day.day} · {day.title}
          </h2>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {day.expressions.map((expr) => (
              <div key={expr.id} className="row" style={{ gap: 8, alignItems: 'flex-start', paddingBottom: 6, borderBottom: '1px solid var(--color-border)' }}>
                <button
                  type="button"
                  className="speak-btn camp-no-print"
                  aria-label={`播放 ${expr.en}`}
                  onClick={() => speakCampText(expr.en)}
                >
                  <Volume2 size={14} />
                </button>
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 700, fontSize: 14 }}>{expr.en}</div>
                  <div className="hint" style={{ fontSize: 12 }}>{expr.zh}</div>
                </div>
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}

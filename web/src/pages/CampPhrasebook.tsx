import { useEffect, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { Printer } from 'lucide-react'
import Navbar from '../components/Navbar'
import SentenceFavoriteStar from '../components/SentenceFavoriteStar'
import SpeakButton from '../components/SpeakButton'
import { ErrorState, LoadingDots } from '../components/States'
import CampUnavailable from '../components/camp/CampUnavailable'
import { ApiError } from '../lib/api'
import { campApi, getApiErrorCode, getApiErrorMessage, trackCamp } from '../lib/camp'
import { backTo, getPreviousRouteEntry } from '../lib/navigation'
import type { CampPhrasebookResponse } from '../types/api'

export default function CampPhrasebook() {
  const { slug = 'travel' } = useParams()
  const navigate = useNavigate()
  const location = useLocation()
  const [data, setData] = useState<CampPhrasebookResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [notFound, setNotFound] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [customNote, setCustomNote] = useState('peanuts / nuts')

  const load = () => {
    setLoading(true)
    setError(null)
    setNotFound(false)
    campApi
      .getPhrasebook(slug)
      .then((res) => {
        setData(res)
        if (res.camp?.emergency_note_default) {
          setCustomNote(res.camp.emergency_note_default)
        }
        trackCamp('camp_phrasebook_viewed', { camp: slug })
      })
      .catch((caught: unknown) => {
        if (caught instanceof ApiError && caught.status === 404) {
          if (getApiErrorCode(caught) === 'not_enrolled') {
            navigate(`/camp/${slug}`, { replace: true })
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
  }, [slug])

  const goBack = () => {
    const prev = getPreviousRouteEntry(location)
    const fallback = data?.enrollment_status === 'finished' ? '/practice/camp' : `/camp/${slug}/home`
    backTo(
      navigate,
      location,
      prev?.pathname === '/' || prev?.pathname === '/practice/camp' || prev?.pathname === `/camp/${slug}/report`
        ? prev.pathname
        : fallback,
    )
  }

  if (notFound) return <CampUnavailable title="随身句卡" />
  if (loading) return <div className="camp-page"><Navbar title="随身句卡" onBack={goBack} /><LoadingDots /></div>
  if (error || !data) return <div className="camp-page"><Navbar title="随身句卡" onBack={goBack} /><ErrorState message={error || '加载失败'} onRetry={load} /></div>

  const camp = data.camp
  const bookTitle = camp?.phrasebook_title_zh || '随身句卡'

  return (
    <div className="camp-page">
      <div className="camp-no-print">
        <Navbar title={bookTitle} onBack={goBack} />
      </div>

      <div className="row camp-no-print" style={{ justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
        <div>
          <div style={{ fontWeight: 800, fontSize: 18 }}>
            {camp?.icon || '🛫'} {data.destination_zh} · {bookTitle}
          </div>
          <div className="hint" style={{ fontSize: 12 }}>48 条核心表达 + 6 救命句 + 应急沟通卡</div>
        </div>
        <button
          type="button"
          className="camp-btn camp-btn--primary"
          onClick={() => window.print()}
        >
          <Printer size={15} /> 打印 / 存 PDF
        </button>
      </div>

      {camp?.disclaimer_zh && (
        <div className="camp-disclaimer-box" role="note">
          {camp.disclaimer_zh}
        </div>
      )}

      <section className="camp-card" style={{ background: 'var(--tint-error)' }}>
        <div className="camp-eyebrow" style={{ color: 'var(--color-error)' }}>
          {camp?.emergency_eyebrow || 'EMERGENCY CARD · 红色紧急卡'}
        </div>
        <div style={{ fontWeight: 800, fontSize: 16, margin: '4px 0 8px' }}>
          {camp?.emergency_title_zh || '遇急直接指给工作人员看'}
        </div>
        {camp?.emergency_sub_zh && (
          <div className="hint" style={{ fontSize: 12, marginBottom: 8 }}>{camp.emergency_sub_zh}</div>
        )}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {data.emergency.map((item) => {
            const usesNote = Boolean(item.use_note || item.id === 'em4')
            const resolvedEn = usesNote && item.en.includes('___')
              ? item.en.replace('___', customNote || '___')
              : item.en
            return (
              <div key={item.id} className="row" style={{ gap: 10, alignItems: 'center' }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 800, fontSize: 15 }}>
                    {resolvedEn}
                  </div>
                  <div className="hint" style={{ fontSize: 12 }}>{item.zh}</div>
                </div>
                <div className="row camp-no-print" style={{ gap: 10, flex: 'none' }}>
                  <SentenceFavoriteStar
                    text={resolvedEn}
                    translation={item.zh}
                    sourceType="camp_phrasebook"
                    sourceLabel="打卡营 · 随身句卡"
                    size={13}
                  />
                  <SpeakButton
                    text={resolvedEn}
                    size={14}
                    ariaLabel={`播放 ${resolvedEn}`}
                  />
                </div>
              </div>
            )
          })}
        </div>
        <label className="camp-no-print" style={{ display: 'block', marginTop: 10, fontSize: 12 }}>
          {camp?.emergency_note_label_zh || '我的应急备注（自动填入上方句子）：'}
          <input
            type="text"
            value={customNote}
            onChange={(e) => setCustomNote(e.target.value)}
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
        {camp?.emergency_privacy_tip_zh && (
          <div className="hint camp-no-print" style={{ fontSize: 11, marginTop: 6 }}>
            {camp.emergency_privacy_tip_zh}
          </div>
        )}
      </section>

      <section className="camp-card--flat">
        <h2 style={{ fontSize: 15, fontWeight: 800, margin: '0 0 8px' }}>🛟 6 句救命句</h2>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {data.lifesavers.map((ls) => (
            <div key={ls.id} className="row" style={{ gap: 10, alignItems: 'center' }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 700, fontSize: 14 }}>{ls.en}</div>
                <div className="hint" style={{ fontSize: 12 }}>{ls.zh}</div>
              </div>
              <div className="row camp-no-print" style={{ gap: 10, flex: 'none' }}>
                <SentenceFavoriteStar
                  text={ls.en}
                  translation={ls.zh}
                  sourceType="camp_phrasebook"
                  sourceLabel="打卡营 · 随身句卡"
                  size={13}
                />
                <SpeakButton
                  text={ls.en}
                  size={14}
                  ariaLabel={`播放 ${ls.en}`}
                />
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
              <div key={expr.id} className="row" style={{ gap: 10, alignItems: 'flex-start', paddingBottom: 6, borderBottom: '1px solid var(--color-border)' }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 700, fontSize: 14 }}>{expr.en}</div>
                  <div className="hint" style={{ fontSize: 12 }}>{expr.zh}</div>
                </div>
                <div className="row camp-no-print" style={{ gap: 10, flex: 'none' }}>
                  <SentenceFavoriteStar
                    text={expr.en}
                    translation={expr.zh}
                    sourceType="camp_phrasebook"
                    sourceLabel="打卡营 · 随身句卡"
                    size={13}
                  />
                  <SpeakButton
                    text={expr.en}
                    size={14}
                    ariaLabel={`播放 ${expr.en}`}
                  />
                </div>
              </div>
            ))}
          </div>
        </section>
      ))}

      {data.enrollment_status === 'finished' && (
        <div className="camp-no-print">
          <button
            type="button"
            className="camp-btn camp-btn--primary camp-btn--block"
            onClick={() => navigate(`/camp/${slug}/report`)}
          >
            查看结营成绩单
          </button>
        </div>
      )}
    </div>
  )
}

import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { ArrowRight, BookMarked, Medal, Sparkles } from 'lucide-react'
import Navbar from '../components/Navbar'
import { ErrorState, LoadingDots } from '../components/States'
import CampUnavailable from '../components/camp/CampUnavailable'
import { ApiError } from '../lib/api'
import { campApi, getApiErrorMessage, invalidateCampMe } from '../lib/camp'
import { backTo, getPreviousRouteEntry } from '../lib/navigation'
import { toast } from '../lib/toast'
import type { CampHomeResponse } from '../types/api'

const DEST_ZH: Record<string, string> = {
  London: '伦敦',
  Tokyo: '东京',
  Paris: '巴黎',
  'New York': '纽约',
  Sydney: '悉尼',
  undecided: '还没确定',
}

export default function CampHome() {
  const navigate = useNavigate()
  const location = useLocation()
  const [data, setData] = useState<CampHomeResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [notFound, setNotFound] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [makingUp, setMakingUp] = useState(false)

  const load = () => {
    setLoading(true)
    setError(null)
    setNotFound(false)
    campApi
      .getHome()
      .then((res) => {
        if (res.enrollment.status === 'onboarding') {
          navigate('/camp/travel/start', { replace: true })
          return
        }
        setData(res)
      })
      .catch((caught: unknown) => {
        if (caught instanceof ApiError && caught.status === 404) {
          const code = typeof caught.detail === 'object' && caught.detail ? (caught.detail as { code?: string }).code : null
          if (code === 'not_enrolled') {
            navigate('/camp/travel', { replace: true })
            return
          }
          setNotFound(true)
        } else {
          setError(getApiErrorMessage(caught, '加载营地失败'))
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
    backTo(navigate, location, prev?.pathname === '/practice/camp' ? '/practice/camp' : '/')
  }

  if (notFound) return <CampUnavailable title="出国旅行 7 天打卡营" />
  if (loading) return <div className="camp-page"><Navbar title="出国旅行 7 天打卡营" onBack={goBack} /><LoadingDots /></div>
  if (error || !data) return <div className="camp-page"><Navbar title="出国旅行 7 天打卡营" onBack={goBack} /><ErrorState message={error || '加载失败'} onRetry={load} /></div>

  const { enrollment, days, days_left, makeup_available } = data
  const cityLabel = enrollment.destination ? (DEST_ZH[enrollment.destination] || enrollment.destination) : '伦敦'

  const handleMakeup = async () => {
    if (makingUp) return
    setMakingUp(true)
    try {
      await campApi.applyMakeup()
      invalidateCampMe()
      toast('已使用补卡，营期延长 3 天！')
      load()
    } catch (caught) {
      toast(getApiErrorMessage(caught, '补卡失败'))
    } finally {
      setMakingUp(false)
    }
  }

  return (
    <div className="camp-page">
      <Navbar title="出国旅行 7 天打卡营" onBack={goBack} />

      <section className="camp-card camp-card--dark">
        <div className="row" style={{ justifyContent: 'space-between', fontSize: 12, opacity: 0.85 }}>
          <span>🛫 目的地：{cityLabel} · {enrollment.level === 'advanced' ? '进阶版' : '基础版'}</span>
          <span>
            {enrollment.status === 'finished'
              ? '已结营'
              : enrollment.status === 'expired'
                ? '已过期'
                : days_left !== null
                  ? `营期剩余 ${days_left} 天`
                  : ''}
          </span>
        </div>

        <div className="row" style={{ alignItems: 'flex-end', gap: 6, marginTop: 10 }}>
          <strong style={{ fontSize: 36, lineHeight: 1 }}>{enrollment.completed_days}</strong>
          <span style={{ fontSize: 14, opacity: 0.85, marginBottom: 4 }}>/ 7 课已完成</span>
          <div style={{ marginLeft: 'auto', textAlign: 'right', fontSize: 12 }}>
            <div>🎟️ 补卡 {enrollment.makeup_used ? '×0（已用）' : '×1'}</div>
            <div style={{ opacity: 0.75 }}>10 天内完成即可结营</div>
          </div>
        </div>

        <div className="camp-entry__segs" style={{ marginTop: 12 }}>
          {days.filter((d) => d.day >= 1).map((d) => (
            <div
              key={d.day}
              className="camp-seg"
              style={{
                background: d.state === 'done'
                  ? 'var(--color-mint)'
                  : d.state === 'today'
                    ? 'var(--color-amber)'
                    : d.state === 'available'
                      ? 'var(--color-pink)'
                      : 'rgba(255,255,255,0.2)',
              }}
            />
          ))}
        </div>

        {makeup_available && (
          <button
            type="button"
            className="camp-btn camp-btn--primary camp-btn--block"
            style={{ marginTop: 12 }}
            disabled={makingUp}
            onClick={() => void handleMakeup()}
          >
            <Sparkles size={15} />
            {makingUp ? '处理中…' : '使用补卡（延长 3 天营期）'}
          </button>
        )}
      </section>

      <section>
        <h2 style={{ fontSize: 16, fontWeight: 800, margin: '4px 0 10px' }}>旅程路线</h2>
        <div className="camp-route">
          {days.map((d) => {
            const badgeText =
              d.state === 'done'
                ? `✓ 已打卡${d.score !== null ? ` · ${d.score}分` : ''}`
                : d.state === 'today'
                  ? '今天'
                  : d.state === 'available'
                    ? '可补学'
                    : '未解锁'
            return (
              <div key={d.day} className="camp-route__item">
                <div className={`camp-route__dot is-${d.state}`}>{d.day}</div>
                <button
                  type="button"
                  className={`${d.state === 'today' ? 'camp-card' : 'camp-card--flat'} camp-route__btn${d.state === 'locked' ? ' is-locked' : ''}`}
                  onClick={() => {
                    if (d.day === 0) {
                      navigate('/camp/travel/start')
                      return
                    }
                    if (d.state === 'locked') {
                      toast('按天解锁 · 届时自动开放')
                      return
                    }
                    navigate(`/camp/travel/day/${d.day}`)
                  }}
                >
                  <span style={{ fontSize: 22 }} aria-hidden>{d.icon}</span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 800, fontSize: 14 }}>{d.title}</div>
                    <div className="hint" style={{ fontSize: 12 }}>{d.subtitle}</div>
                  </div>
                  <span className={`camp-route__badge is-${d.state}`}>{badgeText}</span>
                </button>
              </div>
            )
          })}
        </div>
      </section>

      <div className="camp-card--flat" style={{ fontSize: 12 }}>
        <strong>打卡判定：</strong>每日 6 步全部完成 + AI 角色扮演任务清单全部达成，只看卡片不算打卡。
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
        <button
          type="button"
          className="camp-btn camp-btn--ghost"
          onClick={() => navigate('/camp/travel/phrasebook')}
        >
          <BookMarked size={15} /> 随身句卡
        </button>
        <button
          type="button"
          className="camp-btn camp-btn--ghost"
          onClick={() => navigate('/camp/travel/report')}
        >
          <Medal size={15} /> 成绩单 <ArrowRight size={14} />
        </button>
      </div>
    </div>
  )
}

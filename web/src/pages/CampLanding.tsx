import { useEffect, useState } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowRight, Ticket, X } from 'lucide-react'
import Navbar from '../components/Navbar'
import { ErrorState, LoadingDots } from '../components/States'
import CampUnavailable from '../components/camp/CampUnavailable'
import {
  campApi,
  getApiErrorMessage,
  invalidateCampMe,
  trackCamp,
} from '../lib/camp'
import { backTo } from '../lib/navigation'
import { ApiError } from '../lib/api'
import { toast } from '../lib/toast'
import type { CampLandingResponse } from '../types/api'

export default function CampLanding() {
  const navigate = useNavigate()
  const location = useLocation()
  const [searchParams] = useSearchParams()
  const source = searchParams.get('source') || 'direct'
  const [data, setData] = useState<CampLandingResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [notFound, setNotFound] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [enrolling, setEnrolling] = useState(false)
  const [redeemOpen, setRedeemOpen] = useState(false)
  const [code, setCode] = useState('')
  const [redeemError, setRedeemError] = useState<string | null>(null)

  const load = () => {
    setLoading(true)
    setError(null)
    setNotFound(false)
    campApi
      .getLanding()
      .then((res) => {
        if (res.enrollment) {
          navigate(res.enrollment.status === 'onboarding' ? '/camp/travel/start' : '/camp/travel/home', { replace: true })
          return
        }
        setData(res)
        trackCamp('camp_landing_viewed', { source })
      })
      .catch((caught: unknown) => {
        if (caught instanceof ApiError && caught.status === 404) setNotFound(true)
        else setError(getApiErrorMessage(caught, '加载失败，请重试'))
      })
      .finally(() => setLoading(false))
  }

  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const goBack = () => backTo(navigate, location, source === 'practice' ? '/practice/camp' : '/')

  if (notFound) return <CampUnavailable title="出国旅行 7 天打卡营" />
  if (loading) return <div className="camp-page"><Navbar title="出国旅行 7 天打卡营" onBack={goBack} /><LoadingDots /></div>
  if (error || !data) return <div className="camp-page"><Navbar title="出国旅行 7 天打卡营" onBack={goBack} /><ErrorState message={error || '加载失败'} onRetry={load} /></div>

  const handleFreeEnroll = async () => {
    if (enrolling) return
    setEnrolling(true)
    trackCamp('camp_enroll_clicked', { channel: 'free', source })
    try {
      const res = await campApi.enroll('free')
      invalidateCampMe()
      toast('报名成功！开始 5 分钟开营吧')
      navigate(res.enrollment.status === 'onboarding' ? '/camp/travel/start' : '/camp/travel/home', { replace: true })
    } catch (caught) {
      toast(getApiErrorMessage(caught, '报名失败，请重试'))
    } finally {
      setEnrolling(false)
    }
  }

  const handleRedeemEnroll = async () => {
    const trimmed = code.trim().toUpperCase()
    if (!trimmed || enrolling) return
    setEnrolling(true)
    setRedeemError(null)
    trackCamp('camp_redeem_submitted', { channel: 'redeem', source })
    try {
      const res = await campApi.enroll('redeem', trimmed)
      invalidateCampMe()
      setRedeemOpen(false)
      toast('兑换成功！欢迎加入打卡营')
      navigate(res.enrollment.status === 'onboarding' ? '/camp/travel/start' : '/camp/travel/home', { replace: true })
    } catch (caught) {
      setRedeemError(getApiErrorMessage(caught, '兑换码无效或已被使用'))
    } finally {
      setEnrolling(false)
    }
  }

  const priceYuan = (data.price_cents / 100).toFixed(data.price_cents % 100 === 0 ? 0 : 1)
  const origYuan = (data.original_price_cents / 100).toFixed(data.original_price_cents % 100 === 0 ? 0 : 1)

  return (
    <div className="camp-page">
      <Navbar title={data.title} onBack={goBack} />

      <section className="camp-card camp-card--hero">
        <div className="camp-eyebrow">7 DAYS · 15 MIN / DAY</div>
        <h1 style={{ fontSize: 22, fontWeight: 800, lineHeight: 1.35, margin: '6px 0 8px' }}>
          {data.subtitle}
        </h1>
        <p className="hint" style={{ fontSize: 13, margin: 0 }}>
          结营测评：在没见过的新情境里把事办成，才算通关。
        </p>
        <div className="camp-stat-grid">
          <div className="camp-stat-box"><strong>48</strong><span>核心表达</span></div>
          <div className="camp-stat-box"><strong>7</strong><span>AI 角色扮演</span></div>
          <div className="camp-stat-box"><strong>1</strong><span>随身句卡+证书</span></div>
        </div>
      </section>

      <section>
        <h2 style={{ fontSize: 16, fontWeight: 800, margin: '4px 0 8px' }}>7 天旅程课纲</h2>
        <div className="camp-syllabus-list">
          {data.syllabus.map((item) => (
            <div key={item.day} className="camp-syllabus-row">
              <span style={{ fontSize: 20 }} aria-hidden>{item.icon}</span>
              <span style={{ fontSize: 12, fontWeight: 800, width: 42 }}>Day{item.day}</span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 14, fontWeight: 700 }}>{item.title}</div>
                <div className="hint" style={{ fontSize: 11 }}>{item.subtitle}</div>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section>
        <h2 style={{ fontSize: 16, fontWeight: 800, margin: '4px 0 8px' }}>每天 15 分钟，固定 6 步</h2>
        <div className="camp-steps-grid">
          {data.steps_overview.map((step) => (
            <div key={step.key} className="camp-card--flat" style={{ textAlign: 'center', padding: 10 }}>
              <div style={{ fontWeight: 700, fontSize: 13 }}>{step.title}</div>
              <div className="hint" style={{ fontSize: 11, marginTop: 2 }}>{step.minutes} 分钟</div>
            </div>
          ))}
        </div>
      </section>

      <section>
        <h2 style={{ fontSize: 16, fontWeight: 800, margin: '4px 0 8px' }}>适合谁 / 不适合谁</h2>
        <div className="camp-card--flat" style={{ fontSize: 13, display: 'flex', flexDirection: 'column', gap: 6 }}>
          {data.fit_zh.map((line, i) => <div key={i}>✅ {line}</div>)}
          {data.not_fit_zh.map((line, i) => <div key={i} className="hint">✖ {line}</div>)}
        </div>
      </section>

      <section>
        <h2 style={{ fontSize: 16, fontWeight: 800, margin: '4px 0 8px' }}>营期规则</h2>
        <div className="camp-card--flat" style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 6 }}>
          {data.rules_zh.map((line, i) => <div key={i}>• {line}</div>)}
        </div>
      </section>

      <div className="camp-sticky-foot">
        <div className="camp-sticky-foot__inner">
          <div>
            <div className="camp-entry__price" style={{ lineHeight: 1 }}>¥{priceYuan}</div>
            <div className="camp-entry__strike" style={{ fontSize: 11 }}>原价 ¥{origYuan}</div>
          </div>
          <button
            type="button"
            className="camp-btn camp-btn--ghost"
            onClick={() => {
              setRedeemError(null)
              setRedeemOpen(true)
            }}
          >
            <Ticket size={15} /> 兑换码
          </button>
          <button
            type="button"
            className="camp-btn camp-btn--primary"
            style={{ flex: 1 }}
            disabled={enrolling}
            onClick={() => void handleFreeEnroll()}
          >
            {enrolling ? '领取中…' : '免费领取'} <ArrowRight size={15} />
          </button>
        </div>
      </div>

      {redeemOpen && (
        <div className="camp-modal-mask" onClick={() => setRedeemOpen(false)}>
          <div className="camp-modal-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <strong style={{ fontSize: 16 }}>使用训练营兑换码</strong>
              <button type="button" aria-label="关闭" onClick={() => setRedeemOpen(false)}>
                <X size={18} />
              </button>
            </div>
            <input
              type="text"
              value={code}
              placeholder="输入兑换码，如 CAMP-XXXXXXXXXX"
              aria-label="训练营兑换码"
              autoComplete="off"
              spellCheck={false}
              style={{
                width: '100%',
                padding: '10px 12px',
                borderRadius: 8,
                border: '1.5px solid var(--color-border-strong)',
                background: 'var(--color-bg)',
              }}
              onChange={(e) => {
                setCode(e.target.value)
                setRedeemError(null)
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleRedeemEnroll()
              }}
            />
            {redeemError && (
              <p style={{ color: 'var(--color-error)', fontSize: 12, marginTop: 6 }} role="alert">
                {redeemError}
              </p>
            )}
            <button
              type="button"
              className="camp-btn camp-btn--primary camp-btn--block"
              style={{ marginTop: 12 }}
              disabled={!code.trim() || enrolling}
              onClick={() => void handleRedeemEnroll()}
            >
              {enrolling ? '兑换中…' : '兑换并加入'}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

import { useEffect, useState } from 'react'
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { ArrowRight, Clock, Ticket, X } from 'lucide-react'
import Navbar from '../components/Navbar'
import { ErrorState, LoadingDots } from '../components/States'
import CampUnavailable from '../components/camp/CampUnavailable'
import {
  campApi,
  formatCampScheduleTime,
  getApiErrorMessage,
  getCampFreeWindowState,
  invalidateCampMe,
  isCampFreeEnrollAvailable,
  trackCamp,
} from '../lib/camp'
import { backTo } from '../lib/navigation'
import { ApiError } from '../lib/api'
import { toast } from '../lib/toast'
import type { CampLandingResponse } from '../types/api'

export default function CampLanding() {
  const { slug = 'travel' } = useParams()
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
      .getLanding(slug)
      .then((res) => {
        if (res.enrollment) {
          const target = res.enrollment.status === 'onboarding'
            ? `/camp/${slug}/start`
            : res.enrollment.status === 'finished'
              ? `/camp/${slug}/report`
              : `/camp/${slug}/home`
          navigate(target, { replace: true })
          return
        }
        setData(res)
        trackCamp('camp_landing_viewed', { camp: slug, source })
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
  }, [slug])

  const goBack = () => backTo(navigate, location, source === 'practice' ? '/practice/camp' : '/')

  if (notFound) {
    return (
      <div className="camp-shell camp-shell--padded">
        <div className="camp-scroll" data-scroll-root="true">
          <CampUnavailable title="7 天口语打卡营" />
        </div>
      </div>
    )
  }
  if (loading) {
    return (
      <div className="camp-shell camp-shell--padded">
        <div className="camp-scroll" data-scroll-root="true">
          <div className="camp-page camp-page--in-shell">
            <Navbar title="7 天口语打卡营" onBack={goBack} />
            <LoadingDots />
          </div>
        </div>
      </div>
    )
  }
  if (error || !data) {
    return (
      <div className="camp-shell camp-shell--padded">
        <div className="camp-scroll" data-scroll-root="true">
          <div className="camp-page camp-page--in-shell">
            <Navbar title="7 天口语打卡营" onBack={goBack} />
            <ErrorState message={error || '加载失败'} onRetry={load} />
          </div>
        </div>
      </div>
    )
  }

  const handleFreeEnroll = async () => {
    if (enrolling || data.preview_only) return
    setEnrolling(true)
    trackCamp('camp_enroll_clicked', { camp: slug, channel: 'free', source })
    try {
      const res = await campApi.enroll('free', undefined, slug)
      invalidateCampMe()
      toast('报名成功！开始 5 分钟开营吧')
      navigate(res.enrollment.status === 'onboarding' ? `/camp/${slug}/start` : `/camp/${slug}/home`, { replace: true })
    } catch (caught) {
      toast(getApiErrorMessage(caught, '报名失败，请重试'))
    } finally {
      setEnrolling(false)
    }
  }

  const handleRedeemEnroll = async () => {
    const trimmed = code.trim().toUpperCase()
    if (!trimmed || enrolling || data.preview_only) return
    setEnrolling(true)
    setRedeemError(null)
    trackCamp('camp_redeem_submitted', { camp: slug, channel: 'redeem', source })
    try {
      const res = await campApi.enroll('redeem', trimmed, slug)
      invalidateCampMe()
      setRedeemOpen(false)
      toast('兑换成功！欢迎加入打卡营')
      navigate(res.enrollment.status === 'onboarding' ? `/camp/${slug}/start` : `/camp/${slug}/home`, { replace: true })
    } catch (caught) {
      setRedeemError(getApiErrorMessage(caught, '兑换码无效或已被使用'))
    } finally {
      setEnrolling(false)
    }
  }

  const windowState = getCampFreeWindowState(data)
  const freeOpen = isCampFreeEnrollAvailable(data)
  const startText = formatCampScheduleTime(data.free_open_start_at)
  const endText = formatCampScheduleTime(data.free_open_end_at)
  const isPreview = Boolean(data.preview_only || data.can_enroll === false)
  const isRedeemOnly = !isPreview && !freeOpen

  return (
    <div className="camp-shell">
      <div className="camp-scroll" data-scroll-root="true">
        <div className="camp-page camp-page--in-shell">
          <Navbar title={data.title} onBack={goBack} />

      <section className="camp-card camp-card--hero">
        <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 4 }}>
          <span className="camp-ep-badge">第 {data.episode ?? 1} 期</span>
          {data.level_tag && <span className="camp-soon-pill">{data.level_tag}</span>}
          {isPreview && (
            <span className="camp-soon-pill" style={{ background: 'var(--tint-warning)' }}>
              <Clock size={11} style={{ marginRight: 3 }} /> {windowState === 'scheduled' ? '即将开放' : '敬请期待'}
            </span>
          )}
        </div>
        <h1 style={{ fontSize: 22, fontWeight: 800, lineHeight: 1.35, margin: '6px 0 8px' }}>
          {data.icon ? `${data.icon} ` : ''}{data.subtitle}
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

      {data.disclaimer_zh && (
        <div className="camp-disclaimer-box" role="note">
          {data.disclaimer_zh}
        </div>
      )}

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

      {data.next_camp && (
        <section>
          <div className="camp-card--flat row" style={{ justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
            <div>
              <div className="camp-eyebrow">下一期衔接主题</div>
              <div style={{ fontWeight: 700, fontSize: 14, marginTop: 2 }}>
                {data.next_camp.icon} 第 {data.next_camp.episode} 期 · {data.next_camp.title}
              </div>
            </div>
            <button
              type="button"
              className="camp-btn camp-btn--ghost"
              onClick={() => navigate(`/camp/${data.next_camp!.slug}?source=${source}`)}
            >
              预览 <ArrowRight size={14} />
            </button>
          </div>
        </section>
      )}
        </div>
      </div>

      <div className="camp-sticky-foot">
        <div className="camp-sticky-foot__inner">
          {isPreview ? (
            <>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 800, fontSize: 14 }}>
                  {windowState === 'scheduled' && startText
                    ? `将于 ${startText} 开放参与`
                    : '待定时开放参与'}
                </div>
                <div className="hint" style={{ fontSize: 11 }}>当前可完整浏览 7 天课表，开放后限时免费参与</div>
              </div>
              <button
                type="button"
                className="camp-btn camp-btn--ghost"
                onClick={() => navigate('/practice/camp')}
              >
                敬请期待 · 返回列表
              </button>
            </>
          ) : isRedeemOnly ? (
            <>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 800, fontSize: 14 }}>
                  {windowState === 'ended' ? '限时免费已结束' : '凭兑换码参与'}
                </div>
                <div className="hint" style={{ fontSize: 11 }}>输入训练营兑换码即可加入 7 天打卡</div>
              </div>
              <button
                type="button"
                className="camp-btn camp-btn--primary"
                onClick={() => {
                  setRedeemError(null)
                  setRedeemOpen(true)
                }}
              >
                <Ticket size={15} /> 使用兑换码加入 <ArrowRight size={15} />
              </button>
            </>
          ) : (
            <>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 800, fontSize: 14 }}>
                  {windowState === 'open' ? '限时免费开放' : '免费开放参与'}
                </div>
                <div className="hint" style={{ fontSize: 11 }}>
                  {windowState === 'open' && endText
                    ? `截止 ${endText} · 过期后凭兑换码参与`
                    : '当前开放直接免费参与'}
                </div>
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
                disabled={enrolling}
                onClick={() => void handleFreeEnroll()}
              >
                {enrolling ? '加入中…' : '立即免费参与'} <ArrowRight size={15} />
              </button>
            </>
          )}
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

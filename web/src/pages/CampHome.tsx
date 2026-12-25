import { useEffect, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { ArrowRight, BookMarked, Medal, Pencil, Sparkles, X } from 'lucide-react'
import Navbar from '../components/Navbar'
import { ErrorState, LoadingDots } from '../components/States'
import CampUnavailable from '../components/camp/CampUnavailable'
import { ApiError } from '../lib/api'
import { campApi, getApiErrorMessage, invalidateCampMe, prepareCampAudio } from '../lib/camp'
import { backTo, getPreviousRouteEntry } from '../lib/navigation'
import { toast } from '../lib/toast'
import type { CampHomeResponse } from '../types/api'

export default function CampHome() {
  const { slug = 'travel' } = useParams()
  const navigate = useNavigate()
  const location = useLocation()
  const [data, setData] = useState<CampHomeResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [notFound, setNotFound] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [makingUp, setMakingUp] = useState(false)
  const [goalModalOpen, setGoalModalOpen] = useState(false)
  const [editDest, setEditDest] = useState('')
  const [editWindow, setEditWindow] = useState('')
  const [savingGoal, setSavingGoal] = useState(false)

  const load = () => {
    setLoading(true)
    setError(null)
    setNotFound(false)
    campApi
      .getHome(slug)
      .then((res) => {
        if (res.enrollment.status === 'onboarding') {
          navigate(`/camp/${slug}/start`, { replace: true })
          return
        }
        setData(res)
      })
      .catch((caught: unknown) => {
        if (caught instanceof ApiError && caught.status === 404) {
          const code = typeof caught.detail === 'object' && caught.detail ? (caught.detail as { code?: string }).code : null
          if (code === 'not_enrolled') {
            navigate(`/camp/${slug}`, { replace: true })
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
  }, [slug])

  const goBack = () => {
    const prev = getPreviousRouteEntry(location)
    const fallback = data?.enrollment.status === 'finished' ? '/practice/camp' : '/'
    backTo(navigate, location, prev?.pathname === '/practice/camp' ? '/practice/camp' : fallback)
  }

  if (notFound) return <CampUnavailable title="7 天口语打卡营" />
  if (loading) return <div className="camp-page"><Navbar title="7 天口语打卡营" onBack={goBack} /><LoadingDots /></div>
  if (error || !data) return <div className="camp-page"><Navbar title="7 天口语打卡营" onBack={goBack} /><ErrorState message={error || '加载失败'} onRetry={load} /></div>

  const { enrollment, days, days_left, makeup_available, destinations, depart_windows, camp } = data
  const campTitle = camp?.title || '7 天口语打卡营'
  const contextLabel = camp?.context_label_zh || '目的地'
  const destLabel = destinations.find((d) => d.key === enrollment.destination)?.label_zh
    || enrollment.destination
    || destinations[0]?.label_zh
    || '默认'
  const windowLabel = depart_windows.find((w) => w.key === enrollment.depart_window)?.label_zh || ''

  const openGoalEditor = () => {
    setEditDest(enrollment.destination || destinations[0]?.key || '')
    setEditWindow(enrollment.depart_window || depart_windows[0]?.key || '')
    setGoalModalOpen(true)
  }

  const handleSaveGoal = async () => {
    if (savingGoal || !editDest || !editWindow) return
    setSavingGoal(true)
    try {
      await campApi.saveOnboarding({ destination: editDest, depart_window: editWindow }, slug)
      invalidateCampMe()
      setGoalModalOpen(false)
      toast('已更新目标设置')
      load()
    } catch (caught) {
      toast(getApiErrorMessage(caught, '更新目标失败'))
    } finally {
      setSavingGoal(false)
    }
  }

  const handleMakeup = async () => {
    if (makingUp) return
    setMakingUp(true)
    try {
      await campApi.applyMakeup(slug)
      invalidateCampMe()
      toast('已使用补卡，营期延长 3 天！')
      load()
    } catch (caught) {
      toast(getApiErrorMessage(caught, '补卡失败'))
    } finally {
      setMakingUp(false)
    }
  }

  if (enrollment.status === 'finished') {
    const finishedDate = enrollment.finished_at?.slice(0, 10)
    const levelLabel = enrollment.final?.level === 'excellent'
      ? '优秀通关'
      : enrollment.final?.level === 'pass'
        ? '顺利通关'
        : null
    return (
      <div className="camp-page">
        <Navbar title={campTitle} onBack={goBack} />

        <section className="camp-card camp-card--dark">
          <div className="row" style={{ justifyContent: 'space-between', fontSize: 12, opacity: 0.85 }}>
            <span>{camp?.icon || '🛫'} {contextLabel}：{destLabel}</span>
            <span>已结营</span>
          </div>

          <div className="row" style={{ alignItems: 'flex-end', gap: 6, marginTop: 10 }}>
            <strong style={{ fontSize: 36, lineHeight: 1 }}>7</strong>
            <span style={{ fontSize: 14, opacity: 0.85, marginBottom: 4 }}>/ 7 课已完成</span>
            <div style={{ marginLeft: 'auto', textAlign: 'right', fontSize: 12 }}>
              {enrollment.final?.total != null && (
                <div>结营得分 {enrollment.final.total} 分{levelLabel ? ` · ${levelLabel}` : ''}</div>
              )}
              {finishedDate && <div style={{ opacity: 0.75 }}>{finishedDate} 结营</div>}
            </div>
          </div>

          <div className="camp-entry__segs" style={{ marginTop: 12 }}>
            {days.filter((d) => d.day >= 1).map((d) => (
              <div
                key={d.day}
                className="camp-seg"
                style={{ background: 'var(--color-mint)' }}
              />
            ))}
          </div>

          <div style={{ fontSize: 12, opacity: 0.85, marginTop: 10 }}>
            本训练营已结营，无法重新学习，可随时查看成绩单与随身句卡。
          </div>
        </section>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <button
            type="button"
            className="camp-btn camp-btn--primary"
            onClick={() => navigate(`/camp/${slug}/report`)}
          >
            <Medal size={15} /> 查看成绩单
          </button>
          <button
            type="button"
            className="camp-btn camp-btn--ghost"
            onClick={() => navigate(`/camp/${slug}/phrasebook`)}
          >
            <BookMarked size={15} /> 随身句卡
          </button>
        </div>

        <section aria-label="结营学习记录">
          <h2 style={{ fontSize: 16, fontWeight: 800, margin: '4px 0 10px' }}>结营记录</h2>
          <div className="camp-route">
            {days.filter((d) => d.day >= 1).map((d) => (
              <div key={d.day} className="camp-route__item">
                <div className="camp-route__dot is-done">{d.day}</div>
                <div className="camp-card--flat camp-route__btn" style={{ cursor: 'default' }}>
                  <span style={{ fontSize: 22 }} aria-hidden>{d.icon}</span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 800, fontSize: 14 }}>{d.title}</div>
                    <div className="hint" style={{ fontSize: 12 }}>{d.subtitle}</div>
                  </div>
                  <span className="camp-route__badge is-done">
                    ✓ 已完成{d.score !== null ? ` · ${d.score}分` : ''}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
    )
  }

  return (
    <div className="camp-page">
      <Navbar title={campTitle} onBack={goBack} />

      <section className="camp-card camp-card--dark">
        <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', gap: 8, fontSize: 12, opacity: 0.9 }}>
          <span style={{ minWidth: 0 }}>{camp?.icon || '🛫'} {contextLabel}：{destLabel}{windowLabel ? ` · ${windowLabel}` : ''}</span>
          <div className="row" style={{ gap: 8, alignItems: 'center', flex: 'none' }}>
            {enrollment.status === 'active' && (
              <button
                type="button"
                className="camp-goal-edit-btn"
                aria-label="修改训练营目标"
                onClick={openGoalEditor}
              >
                <Pencil size={12} aria-hidden /> 修改
              </button>
            )}
            <span>
              {enrollment.status === 'expired'
                ? '已过期'
                : days_left !== null
                  ? `营期剩余 ${days_left} 天`
                  : ''}
            </span>
          </div>
        </div>

        <div className="row" style={{ alignItems: 'flex-end', gap: 6, marginTop: 10 }}>
          <strong style={{ fontSize: 36, lineHeight: 1 }}>{enrollment.completed_days}</strong>
          <span style={{ fontSize: 14, opacity: 0.85, marginBottom: 4 }}>/ 7 课已完成</span>
          <div style={{ marginLeft: 'auto', textAlign: 'right', fontSize: 12 }}>
            <div>🎟️ 补卡 {enrollment.makeup_used ? '×0（已用）' : '×1'}</div>
            <div style={{ opacity: 0.75 }}>7 天内完成即可结营</div>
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
                      prepareCampAudio()
                      navigate(`/camp/${slug}/start`)
                      return
                    }
                    if (d.state === 'locked') {
                      toast('按天解锁 · 届时自动开放')
                      return
                    }
                    prepareCampAudio()
                    navigate(`/camp/${slug}/day/${d.day}`)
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

      {camp?.disclaimer_zh && (
        <div className="camp-disclaimer-box" role="note">
          {camp.disclaimer_zh}
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
        <button
          type="button"
          className="camp-btn camp-btn--ghost"
          onClick={() => navigate(`/camp/${slug}/phrasebook`)}
        >
          <BookMarked size={15} /> 随身句卡
        </button>
        <button
          type="button"
          className="camp-btn camp-btn--ghost"
          onClick={() => navigate(`/camp/${slug}/report`)}
        >
          <Medal size={15} /> 成绩单 <ArrowRight size={14} />
        </button>
      </div>

      {goalModalOpen && (
        <div className="camp-modal-mask" onClick={() => setGoalModalOpen(false)}>
          <div
            className="camp-modal-sheet"
            role="dialog"
            aria-modal="true"
            aria-label="修改训练营目标"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
              <strong style={{ fontSize: 16 }}>修改训练营目标</strong>
              <button type="button" aria-label="关闭" onClick={() => setGoalModalOpen(false)}>
                <X size={18} />
              </button>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div>
                <div style={{ fontWeight: 700, fontSize: 14 }}>{camp?.context_question_zh || '你要去哪里？'}</div>
                {camp?.context_hint_zh && (
                  <p className="hint" style={{ margin: '4px 0 0', fontSize: 12 }}>{camp.context_hint_zh}</p>
                )}
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
                  {destinations.map((d) => (
                    <button
                      key={d.key}
                      type="button"
                      className={`camp-chip${editDest === d.key ? ' is-active' : ''}`}
                      onClick={() => setEditDest(d.key)}
                    >
                      {d.label_zh}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 8 }}>{camp?.window_question_zh || '计划什么时候出发？'}</div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {depart_windows.map((w) => (
                    <button
                      key={w.key}
                      type="button"
                      className={`camp-chip${editWindow === w.key ? ' is-active' : ''}`}
                      onClick={() => setEditWindow(w.key)}
                    >
                      {w.label_zh}
                    </button>
                  ))}
                </div>
              </div>

              <div className="hint" style={{ fontSize: 12 }}>
                修改后，后续课程例句、角色扮演与随身句卡会自动切换为新选择。
              </div>

              <button
                type="button"
                className="camp-btn camp-btn--primary camp-btn--block"
                disabled={savingGoal || !editDest || !editWindow}
                onClick={() => void handleSaveGoal()}
              >
                {savingGoal ? '保存中…' : '保存修改'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

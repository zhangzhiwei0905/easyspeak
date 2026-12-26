import { useNavigate } from 'react-router-dom'
import { ArrowRight, BookMarked, ChevronRight, Clock, Lock, Medal } from 'lucide-react'
import PracticeTabs from '../components/PracticeTabs'
import PageHeader from '../components/PageHeader'
import { LoadingDots } from '../components/States'
import {
  formatCampFreeRemaining,
  formatCampScheduleTime,
  getCampFreeWindowState,
  isCampFreeEnrollAvailable,
  useCampMe,
} from '../lib/camp'
import type { CampUserBrief } from '../types/api'

function CampAccessBadge({ camp }: { camp: CampUserBrief }) {
  const windowState = getCampFreeWindowState(camp)
  const freeOpen = isCampFreeEnrollAvailable(camp)
  if (camp.preview_only) {
    const startText = windowState === 'scheduled' ? formatCampScheduleTime(camp.free_open_start_at) : null
    if (startText) {
      return (
        <div style={{ textAlign: 'right', flexShrink: 0 }}>
          <div className="camp-soon-pill">即将开放</div>
          <div className="hint" style={{ fontSize: 11, marginTop: 2 }}>{startText} 开放</div>
        </div>
      )
    }
    return (
      <div style={{ textAlign: 'right', flexShrink: 0 }}>
        <div className="camp-soon-pill">敬请期待</div>
        <div className="hint" style={{ fontSize: 11, marginTop: 2 }}>定时开放后限时免费</div>
      </div>
    )
  }
  if (freeOpen) {
    const remaining = formatCampFreeRemaining(camp.free_open_end_at)
    return (
      <div style={{ textAlign: 'right', flexShrink: 0 }}>
        <div className="camp-entry__tag">{windowState === 'open' ? '限时免费' : '免费参与'}</div>
        <div className="hint" style={{ fontSize: 11, marginTop: 3 }}>{remaining || '可直接参与'}</div>
      </div>
    )
  }
  return (
    <div style={{ textAlign: 'right', flexShrink: 0 }}>
      <div className="camp-soon-pill">兑换码参与</div>
      <div className="hint" style={{ fontSize: 11, marginTop: 2 }}>
        {windowState === 'ended' ? '限时免费已结束' : '凭码加入'}
      </div>
    </div>
  )
}

export default function CampList() {
  const navigate = useNavigate()
  const { me, loading } = useCampMe()
  const camps = me.visible ? me.camps : []
  const enrolledCamps = camps.filter((c) => Boolean(c.enrollment))
  const openCamps = camps.filter(
    (c) => !c.preview_only && c.can_enroll !== false && c.enrollment?.status !== 'finished',
  )
  const comingSoonCamps = camps.filter((c) => Boolean(c.preview_only) || c.can_enroll === false)

  if (!loading && !me.visible) {
    return (
      <div className="page">
        <PageHeader title="练习" subtitle="把今天学到的，变成自己的。" />
        <PracticeTabs />
        <div className="camp-card--flat" style={{ textAlign: 'center', padding: 28 }}>
          <Lock size={24} style={{ marginBottom: 8, opacity: 0.6 }} />
          <div style={{ fontWeight: 700 }}>训练营暂未对你开放</div>
          <div className="hint" style={{ fontSize: 13, marginTop: 4 }}>如果你有训练营兑换码，可前往「兑换」输入解锁。</div>
        </div>
      </div>
    )
  }

  return (
    <div className="page">
      <PageHeader title="练习" subtitle="把今天学到的，变成自己的。" />
      <PracticeTabs />

      {loading ? (
        <LoadingDots />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <section aria-label="我的训练营">
            <div className="camp-eyebrow" style={{ marginBottom: 8 }}>我的训练营</div>
            {enrolledCamps.length > 0 ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {enrolledCamps.map((c) => {
                  const enrollment = c.enrollment!
                  if (enrollment.status === 'finished') {
                    const finishedDate = enrollment.finished_at?.slice(0, 10)
                    const levelLabel = enrollment.final?.level === 'excellent'
                      ? '优秀通关'
                      : enrollment.final?.level === 'pass'
                        ? '顺利通关'
                        : null
                    return (
                      <div
                        key={c.slug}
                        className="camp-card camp-finished-card"
                        aria-label={`${c.title}结营记录`}
                      >
                        <div className="row" style={{ gap: 12, alignItems: 'flex-start' }}>
                          <span style={{ fontSize: 30, lineHeight: 1.1 }} aria-hidden>{c.icon || '✈️'}</span>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div className="row" style={{ gap: 6, alignItems: 'center', flexWrap: 'wrap', marginBottom: 4 }}>
                              <span className="camp-ep-badge">第 {c.episode ?? 1} 期</span>
                              {c.level_tag && <span className="camp-soon-pill">{c.level_tag}</span>}
                              <span className="camp-status-pill is-finished">已结营</span>
                              {levelLabel && <span className="camp-soon-pill">{levelLabel}</span>}
                            </div>
                            <div style={{ fontWeight: 800, fontSize: 16 }}>{c.title}</div>
                            <div className="hint" style={{ fontSize: 12, marginTop: 2 }}>
                              {[
                                finishedDate ? `${finishedDate} 结营` : null,
                                '已完成 7/7 课',
                                enrollment.final?.total != null ? `结营得分 ${enrollment.final.total} 分` : null,
                              ].filter(Boolean).join(' · ')}
                            </div>
                            <div className="hint" style={{ fontSize: 12, marginTop: 2 }}>
                              结营后不可重新学习，可随时查看成绩单与随身句卡
                            </div>
                          </div>
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginTop: 12 }}>
                          <button
                            type="button"
                            className="camp-btn camp-btn--primary"
                            onClick={() => navigate(`/camp/${c.slug}/report`)}
                          >
                            <Medal size={15} /> 查看成绩单
                          </button>
                          <button
                            type="button"
                            className="camp-btn camp-btn--ghost"
                            onClick={() => navigate(`/camp/${c.slug}/phrasebook`)}
                          >
                            <BookMarked size={15} /> 随身句卡
                          </button>
                        </div>
                      </div>
                    )
                  }
                  return (
                    <button
                      key={c.slug}
                      type="button"
                      className="camp-card"
                      style={{ width: '100%', textAlign: 'left', display: 'flex', alignItems: 'center', gap: 12 }}
                      onClick={() =>
                        navigate(
                          enrollment.status === 'onboarding'
                            ? `/camp/${c.slug}/start`
                            : `/camp/${c.slug}/home`,
                        )
                      }
                    >
                      <span style={{ fontSize: 30 }} aria-hidden>{c.icon || '✈️'}</span>
                      <div style={{ flex: 1 }}>
                        <div className="row" style={{ gap: 6, alignItems: 'center', marginBottom: 2 }}>
                          <span className="camp-ep-badge">第 {c.episode ?? 1} 期</span>
                          {c.level_tag && <span className="camp-soon-pill">{c.level_tag}</span>}
                        </div>
                        <div style={{ fontWeight: 800, fontSize: 16 }}>{c.title}</div>
                        <div className="hint" style={{ fontSize: 12 }}>
                          {enrollment.status === 'onboarding'
                            ? '待完成 Day0 开营测评'
                            : `进行中 · 已完成 ${enrollment.completed_days}/7 天 · Day ${enrollment.current_day}`}
                        </div>
                      </div>
                      <ChevronRight size={18} />
                    </button>
                  )
                })}
              </div>
            ) : (
              <div className="camp-card--flat" style={{ textAlign: 'center', color: 'var(--color-text-hint)', fontSize: 13 }}>
                还没有参加训练营
              </div>
            )}
          </section>

          <section aria-label="可报名训练营">
            <div className="camp-eyebrow" style={{ marginBottom: 8 }}>正在开放</div>
            {openCamps.length > 0 ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {openCamps.map((c) => {
                  const enr = c.enrollment
                  return (
                    <div key={c.slug} className="camp-card">
                      <div className="row" style={{ gap: 12, alignItems: 'center' }}>
                        <span style={{ fontSize: 30 }} aria-hidden>{c.icon || '🌍'}</span>
                        <div style={{ flex: 1 }}>
                          <div className="row" style={{ gap: 6, alignItems: 'center', marginBottom: 3 }}>
                            <span className="camp-ep-badge">第 {c.episode ?? 1} 期</span>
                            {c.level_tag && <span className="camp-soon-pill">{c.level_tag}</span>}
                          </div>
                          <div style={{ fontWeight: 800, fontSize: 16 }}>{c.title}</div>
                          <div className="hint" style={{ fontSize: 12 }}>{c.subtitle}</div>
                        </div>
                        <CampAccessBadge camp={c} />
                      </div>
                      <div style={{ marginTop: 12 }}>
                        <button
                          type="button"
                          className="camp-btn camp-btn--primary camp-btn--block"
                          onClick={() =>
                            navigate(
                              enr
                                ? enr.status === 'onboarding'
                                  ? `/camp/${c.slug}/start`
                                  : `/camp/${c.slug}/home`
                                : `/camp/${c.slug}?source=practice`,
                            )
                          }
                        >
                          {enr
                            ? '进入营地'
                            : isCampFreeEnrollAvailable(c)
                              ? '查看详情并免费参与'
                              : '查看详情 · 兑换码参与'}
                          {' '}
                          <ArrowRight size={15} />
                        </button>
                      </div>
                    </div>
                  )
                })}
              </div>
            ) : (
              <div className="camp-card--flat" style={{ textAlign: 'center', color: 'var(--color-text-hint)', fontSize: 13 }}>
                暂无更多正在开放的新训练营
              </div>
            )}
          </section>

          {comingSoonCamps.length > 0 && (
            <section aria-label="敬请期待训练营">
              <div className="camp-section-title">
                <div className="camp-eyebrow">敬请期待 · 后续主题预告</div>
                <span className="hint" style={{ fontSize: 11 }}>共 {comingSoonCamps.length} 期 · 定时开放后可限时免费参与</span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {comingSoonCamps.map((c) => (
                  <div key={c.slug} className="camp-soon-card">
                    <div className="row" style={{ gap: 12, alignItems: 'flex-start' }}>
                      <span style={{ fontSize: 28, lineHeight: 1.1 }} aria-hidden>{c.icon || '✨'}</span>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div className="row" style={{ gap: 6, alignItems: 'center', flexWrap: 'wrap', marginBottom: 4 }}>
                          <span className="camp-ep-badge">第 {c.episode ?? 2} 期</span>
                          {c.level_tag && <span className="camp-soon-pill">{c.level_tag}</span>}
                          <span className="camp-soon-pill">
                            <Clock size={11} style={{ marginRight: 3 }} /> 敬请期待
                          </span>
                        </div>
                        <div style={{ fontWeight: 800, fontSize: 16 }}>{c.title}</div>
                        <div className="hint" style={{ fontSize: 12, marginTop: 2 }}>{c.subtitle}</div>
                      </div>
                      <CampAccessBadge camp={c} />
                    </div>

                    {c.highlights_zh && c.highlights_zh.length > 0 && (
                      <div className="camp-highlights" aria-label="课程主题预览">
                        {c.highlights_zh.map((h) => (
                          <span key={h} className="camp-highlight-pill">{h}</span>
                        ))}
                      </div>
                    )}

                    <div style={{ marginTop: 12 }}>
                      <button
                        type="button"
                        className="camp-btn camp-btn--ghost camp-btn--block"
                        onClick={() => navigate(`/camp/${c.slug}?source=practice`)}
                      >
                        查看 7 天课表 <ArrowRight size={15} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  )
}

import { useNavigate } from 'react-router-dom'
import { ArrowRight, ChevronRight, Lock } from 'lucide-react'
import PracticeTabs from '../components/PracticeTabs'
import PageHeader from '../components/PageHeader'
import { LoadingDots } from '../components/States'
import { useCampMe } from '../lib/camp'

export default function CampList() {
  const navigate = useNavigate()
  const { me, loading } = useCampMe()
  const camp = me.visible ? me.camps[0] : undefined
  const enrollment = camp?.enrollment ?? null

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
        <>
          <section aria-label="我的训练营">
            <div className="camp-eyebrow" style={{ marginBottom: 8 }}>我的训练营</div>
            {enrollment ? (
              <button
                type="button"
                className="camp-card"
                style={{ width: '100%', textAlign: 'left', display: 'flex', alignItems: 'center', gap: 12 }}
                onClick={() =>
                  navigate(
                    enrollment.status === 'onboarding'
                      ? '/camp/travel/start'
                      : enrollment.status === 'finished'
                        ? '/camp/travel/report'
                        : '/camp/travel/home',
                  )
                }
              >
                <span style={{ fontSize: 30 }} aria-hidden>✈️</span>
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 800, fontSize: 16 }}>{camp?.title}</div>
                  <div className="hint" style={{ fontSize: 12 }}>
                    {enrollment.status === 'onboarding'
                      ? '待完成 Day0 开营测评'
                      : enrollment.status === 'finished'
                        ? '已结营 · 查看成绩单与随身句卡'
                        : `进行中 · 已完成 ${enrollment.completed_days}/7 天 · Day ${enrollment.current_day}`}
                  </div>
                </div>
                <ChevronRight size={18} />
              </button>
            ) : (
              <div className="camp-card--flat" style={{ textAlign: 'center', color: 'var(--color-text-hint)', fontSize: 13 }}>
                还没有参加训练营
              </div>
            )}
          </section>

          <section aria-label="可报名训练营" style={{ marginTop: 10 }}>
            <div className="camp-eyebrow" style={{ marginBottom: 8 }}>可报名</div>
            {camp && (
              <div className="camp-card">
                <div className="row" style={{ gap: 12, alignItems: 'center' }}>
                  <span style={{ fontSize: 30 }} aria-hidden>🌍</span>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontWeight: 800, fontSize: 16 }}>{camp.title}</div>
                    <div className="hint" style={{ fontSize: 12 }}>7 场景 · 48 条核心表达 · AI 角色扮演</div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div style={{ fontWeight: 800, fontSize: 18, color: 'var(--color-primary)' }}>¥0</div>
                    <div className="hint" style={{ fontSize: 11, textDecoration: 'line-through' }}>¥9.9</div>
                  </div>
                </div>
                <div style={{ marginTop: 12 }}>
                  <button
                    type="button"
                    className="camp-btn camp-btn--primary camp-btn--block"
                    onClick={() => navigate(enrollment ? '/camp/travel/home' : '/camp/travel?source=practice')}
                  >
                    {enrollment ? '进入营地' : '查看详情并免费领取'} <ArrowRight size={15} />
                  </button>
                </div>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  )
}

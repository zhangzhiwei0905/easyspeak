import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRight, X } from 'lucide-react'
import {
  dismissCampAd,
  formatCampFreeRemaining,
  formatCampScheduleTime,
  getCampFreeWindowState,
  isCampAdDismissed,
  isCampFreeEnrollAvailable,
  pickPrimaryCamp,
  trackCamp,
  trackCampAdViewedOnce,
  useCampMe,
} from '../lib/camp'
import { todayStr } from '../lib/format'

const DEST_ZH: Record<string, string> = {
  London: '伦敦',
  Tokyo: '东京',
  Paris: '巴黎',
  'New York': '纽约',
  Sydney: '悉尼',
  Toronto: '多伦多',
  Singapore: '新加坡',
  Seattle: '西雅图',
  'San Francisco': '旧金山',
  tech: '互联网科技',
  finance: '金融风控',
  marketing: '市场运营',
  operations: '供应链运营',
  engineering: '研发架构',
  us_clinic: '北美诊所/医院',
  uk_nhs: '英国 NHS',
  canada_clinic: '加拿大诊所',
  au_clinic: '澳洲诊所',
  sg_clinic: '新加坡诊所',
  US: '美国',
  UK: '英国',
  Canada: '加拿大',
  Australia: '澳洲',
  export_mfg: '外贸制造业',
  saas: 'B2B 科技软件',
  consumer: '消费品/零售',
  supply: '供应链/物流',
  general: '跨文化沟通',
  social_mix: '多国混合社交',
  undecided: '还没确定',
}

export default function CampEntryCard() {
  const navigate = useNavigate()
  const { me } = useCampMe()
  const dateKey = todayStr()
  const [dismissed, setDismissed] = useState(() => isCampAdDismissed(dateKey))

  const camps = me.visible ? me.camps : []
  const camp = pickPrimaryCamp(camps)
  const enrollment = camp?.enrollment ?? null

  useEffect(() => {
    if (me.visible && camp && !enrollment && !dismissed) {
      trackCampAdViewedOnce(dateKey, camp.slug)
    }
  }, [me.visible, camp, enrollment, dismissed, dateKey])

  if (!me.visible || !camp) return null
  if (enrollment?.status === 'finished') return null

  const slug = camp.slug || 'travel'
  const icon = camp.icon || '✈️'
  const eyebrow = camp.eyebrow_en || 'TRAVEL CAMP'

  if (!enrollment) {
    if (dismissed) return null
    const freeOpen = isCampFreeEnrollAvailable(camp)
    const windowState = getCampFreeWindowState(camp)
    const remaining = formatCampFreeRemaining(camp.free_open_end_at)
    const deadlineText = windowState === 'open' ? formatCampScheduleTime(camp.free_open_end_at) : null
    return (
      <section className="camp-card camp-entry camp-entry--ad" aria-label={camp.title}>
        <button
          type="button"
          className="camp-entry__close"
          aria-label="今日不再显示"
          onClick={() => {
            dismissCampAd(dateKey)
            setDismissed(true)
            trackCamp('camp_ad_dismissed', { camp: slug, source: 'home' })
          }}
        >
          <X size={14} />
        </button>
        <div className="camp-entry__plane" aria-hidden>{icon}</div>
        <div className="camp-entry__body">
          <div className="camp-eyebrow">置顶活动 · 第 {camp.episode ?? 1} 期 · 7 天打卡营</div>
          <h2 className="camp-entry__title">{camp.title}</h2>
          <p className="camp-entry__sub">{camp.subtitle}</p>
        </div>
        <div className="camp-entry__price-row">
          <button
            type="button"
            className="camp-btn camp-btn--primary"
            onClick={() => {
              trackCamp('camp_ad_clicked', { camp: slug, source: 'home' })
              navigate(`/camp/${slug}?source=home`)
            }}
          >
            {freeOpen ? '免费参与' : '兑换码参与'} <ArrowRight size={15} />
          </button>
          {windowState === 'open' ? (
            <span className="camp-entry__tag">限时免费{remaining ? ` · ${remaining}` : ''}</span>
          ) : freeOpen ? (
            <span className="camp-entry__tag">免费开放参与</span>
          ) : windowState === 'ended' ? (
            <span className="camp-soon-pill">限时免费已结束 · 凭兑换码参与</span>
          ) : (
            <span className="camp-soon-pill">凭兑换码参与</span>
          )}
          {deadlineText && (
            <span className="hint" style={{ fontSize: 12 }}>截止 {deadlineText}</span>
          )}
        </div>
      </section>
    )
  }

  if (enrollment.status === 'onboarding') {
    return (
      <section className="camp-card camp-card--hero camp-entry" aria-label={camp.title}>
        <div className="camp-entry__body">
          <div className="camp-eyebrow">{eyebrow} · DAY 0</div>
          <h2 className="camp-entry__title">已完成报名，准备开营吧</h2>
          <p className="camp-entry__sub">5 分钟选定场景方向、做基线测评并学 6 句救命句</p>
        </div>
        <div className="camp-entry__price-row">
          <button
            type="button"
            className="camp-btn camp-btn--primary"
            onClick={() => navigate(`/camp/${slug}/start`)}
          >
            完成开营 <ArrowRight size={15} />
          </button>
          <button
            type="button"
            className="camp-btn camp-btn--ghost"
            onClick={() => navigate(`/camp/${slug}/home`)}
          >
            查看路线
          </button>
        </div>
      </section>
    )
  }

  const totalSegs = enrollment.current_day === 7 ? 3 : 6
  const doneCount = enrollment.today_steps_done.length
  const cityLabel = enrollment.destination ? (DEST_ZH[enrollment.destination] || enrollment.destination) : camp.short_title || camp.title
  const isExpired = enrollment.status === 'expired'

  return (
    <section className="camp-card camp-card--hero camp-entry" aria-label={`${camp.title}任务`}>
      <div className="camp-entry__body">
        <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
          <span className="camp-eyebrow">{eyebrow} · DAY {enrollment.current_day}/7</span>
          <span style={{ fontSize: 12, fontWeight: 700 }}>
            {icon} {cityLabel}{enrollment.days_left !== null ? ` · 剩 ${enrollment.days_left} 天` : ''}
          </span>
        </div>
        <h2 className="camp-entry__title">
          {isExpired
            ? '营期已结束，可使用补卡继续完成'
            : enrollment.today_done
              ? `Day ${enrollment.current_day} 今日已打卡`
              : `Day ${enrollment.current_day} 今日任务待完成`}
        </h2>
        <p className="camp-entry__sub">{camp.title} · 已完成 {enrollment.completed_days}/7 天</p>
        <div className="camp-entry__segs" aria-hidden>
          {Array.from({ length: totalSegs }, (_, idx) => (
            <div className="camp-seg" key={idx}>
              <i style={{ width: enrollment.today_done || idx < doneCount ? '100%' : '0%' }} />
            </div>
          ))}
        </div>
      </div>
      <div className="camp-entry__price-row">
        <button
          type="button"
          className="camp-btn camp-btn--primary"
          onClick={() =>
            navigate(
              enrollment.today_done || isExpired
                ? `/camp/${slug}/home`
                : `/camp/${slug}/day/${enrollment.current_day}`,
            )
          }
        >
          {isExpired ? '使用补卡' : enrollment.today_done ? '查看营地' : '开始今日任务'}
          <ArrowRight size={15} />
        </button>
        {!isExpired && (
          <button
            type="button"
            className="camp-btn camp-btn--ghost"
            onClick={() => navigate(`/camp/${slug}/home`)}
          >
            营地路线
          </button>
        )}
      </div>
    </section>
  )
}

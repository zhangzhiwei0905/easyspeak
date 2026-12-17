import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRight, X } from 'lucide-react'
import {
  dismissCampAd,
  isCampAdDismissed,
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
  undecided: '还没确定',
}

export default function CampEntryCard() {
  const navigate = useNavigate()
  const { me } = useCampMe()
  const dateKey = todayStr()
  const [dismissed, setDismissed] = useState(() => isCampAdDismissed(dateKey))

  const camp = me.visible ? me.camps[0] : undefined
  const enrollment = camp?.enrollment ?? null

  useEffect(() => {
    if (me.visible && camp && !enrollment && !dismissed) {
      trackCampAdViewedOnce(dateKey)
    }
  }, [me.visible, camp, enrollment, dismissed, dateKey])

  if (!me.visible || !camp) return null

  if (!enrollment) {
    if (dismissed) return null
    return (
      <section className="camp-card camp-entry camp-entry--ad" aria-label="7 天旅行训练营推荐">
        <button
          type="button"
          className="camp-entry__close"
          aria-label="今日不再显示"
          onClick={() => {
            dismissCampAd(dateKey)
            setDismissed(true)
            trackCamp('camp_ad_dismissed', { source: 'home' })
          }}
        >
          <X size={14} />
        </button>
        <div className="camp-entry__plane" aria-hidden>✈️</div>
        <div className="camp-eyebrow">NEW · 7 天打卡营</div>
        <h2 className="camp-entry__title">出国旅行英语 · 7 天搞定 7 个关键场景</h2>
        <p className="camp-entry__sub">每天 15 分钟 · 槽位替换 · AI 角色扮演 · 随身句卡</p>
        <div className="camp-entry__price-row">
          <button
            type="button"
            className="camp-btn camp-btn--primary"
            onClick={() => {
              trackCamp('camp_ad_clicked', { source: 'home' })
              navigate('/camp/travel?source=home')
            }}
          >
            免费领取 <ArrowRight size={15} />
          </button>
          <span className="camp-entry__price">¥0</span>
          <span className="camp-entry__strike">原价 ¥9.9</span>
          <span className="camp-entry__tag">内测折扣</span>
        </div>
      </section>
    )
  }

  if (enrollment.status === 'onboarding') {
    return (
      <section className="camp-card camp-card--hero camp-entry" aria-label="出国旅行 7 天打卡营">
        <div className="camp-eyebrow">TRAVEL CAMP · DAY 0</div>
        <h2 className="camp-entry__title">已完成报名，准备开营吧</h2>
        <p className="camp-entry__sub">5 分钟选定目的地、做基线测评并学 6 句救命句</p>
        <div className="camp-entry__price-row">
          <button
            type="button"
            className="camp-btn camp-btn--primary"
            onClick={() => navigate('/camp/travel/start')}
          >
            完成开营 <ArrowRight size={15} />
          </button>
          <button
            type="button"
            className="camp-btn camp-btn--ghost"
            onClick={() => navigate('/camp/travel/home')}
          >
            查看路线
          </button>
        </div>
      </section>
    )
  }

  if (enrollment.status === 'finished') {
    const ready = enrollment.final?.scenes_ready ?? 7
    const levelText = enrollment.final?.level === 'excellent'
      ? '优秀通关'
      : enrollment.final?.level === 'pass'
        ? '已通关'
        : '可免费重测'
    return (
      <section className="camp-card camp-entry" aria-label="出国旅行 7 天打卡营已结营">
        <div className="camp-eyebrow">TRAVEL CAMP · 已结营（{levelText}）</div>
        <h2 className="camp-entry__title">独立搞定场景 {ready}/7 · 随身句卡已解锁</h2>
        <p className="camp-entry__sub">
          目的地：{enrollment.destination ? (DEST_ZH[enrollment.destination] || enrollment.destination) : '伦敦'}
        </p>
        <div className="camp-entry__price-row">
          <button
            type="button"
            className="camp-btn camp-btn--primary"
            onClick={() => navigate('/camp/travel/report')}
          >
            查看成绩单 <ArrowRight size={15} />
          </button>
          <button
            type="button"
            className="camp-btn camp-btn--ghost"
            onClick={() => navigate('/camp/travel/phrasebook')}
          >
            随身句卡
          </button>
        </div>
      </section>
    )
  }

  const totalSegs = enrollment.current_day === 7 ? 3 : 6
  const doneCount = enrollment.today_steps_done.length
  const cityLabel = enrollment.destination ? (DEST_ZH[enrollment.destination] || enrollment.destination) : '伦敦'
  const isExpired = enrollment.status === 'expired'

  return (
    <section className="camp-card camp-card--hero camp-entry" aria-label="出国旅行 7 天打卡营任务">
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
        <span className="camp-eyebrow">TRAVEL CAMP · DAY {enrollment.current_day}/7</span>
        <span style={{ fontSize: 12, fontWeight: 700 }}>
          🛫 {cityLabel}{enrollment.days_left !== null ? ` · 剩 ${enrollment.days_left} 天` : ''}
        </span>
      </div>
      <h2 className="camp-entry__title">
        {isExpired
          ? '营期已结束，可使用补卡继续完成'
          : enrollment.today_done
            ? `Day ${enrollment.current_day} 今日已打卡`
            : `Day ${enrollment.current_day} 今日任务待完成`}
      </h2>
      <p className="camp-entry__sub">已完成 {enrollment.completed_days}/7 天 · 约 15 分钟</p>
      <div className="camp-entry__segs" aria-hidden>
        {Array.from({ length: totalSegs }, (_, idx) => (
          <div className="camp-seg" key={idx}>
            <i style={{ width: enrollment.today_done || idx < doneCount ? '100%' : '0%' }} />
          </div>
        ))}
      </div>
      <div className="camp-entry__price-row">
        <button
          type="button"
          className="camp-btn camp-btn--primary"
          onClick={() =>
            navigate(
              enrollment.today_done || isExpired
                ? '/camp/travel/home'
                : `/camp/travel/day/${enrollment.current_day}`,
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
            onClick={() => navigate('/camp/travel/home')}
          >
            营地路线
          </button>
        )}
      </div>
    </section>
  )
}

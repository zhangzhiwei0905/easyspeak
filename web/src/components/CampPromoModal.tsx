import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useLocation, useNavigate } from 'react-router-dom'
import { ArrowRight, Check, Sparkles, X } from 'lucide-react'
import {
  dismissCampPromo,
  formatCampFreeRemaining,
  formatCampScheduleTime,
  getCampFreeWindowState,
  isCampPromoDismissed,
  pickPromoCamp,
  trackCamp,
  trackCampPromoViewedOnce,
  useCampMe,
} from '../lib/camp'
import { todayStr } from '../lib/format'
import {
  getMobileUpdateState,
  isNativeMobile,
  subscribeMobileUpdate,
  type MobileUpdateState,
} from '../lib/mobileUpdater'
import {
  isNotificationGuideOpen,
  subscribeNotificationGuide,
} from '../lib/reminders'

const ENTRY_PATHS = new Set([
  '/',
  '/library',
  '/practice/review',
  '/practice/quiz',
  '/practice/speaking',
  '/vocab',
  '/profile',
])

const DEFAULT_HIGHLIGHTS = [
  '每天 15 分钟 · 听/说/AI 角色扮演 6 步闭环',
  '真实高频突发场景 · 解锁专属随身句卡',
  '7 天完赛即可获得结营测评报告',
]

function isMobileUpdateBlocking(update: MobileUpdateState | null): boolean {
  if (!isNativeMobile() || !update || update.dismissed || !update.targetVersion) {
    return false
  }
  return (
    update.status === 'ota_ready'
    || update.status === 'native_available'
    || update.status === 'downloading'
    || update.status === 'installing'
  )
}

export default function CampPromoModal({ ready }: { ready: boolean }) {
  const location = useLocation()
  const navigate = useNavigate()
  const { me } = useCampMe()
  const titleId = useId()
  const dialogRef = useRef<HTMLDivElement>(null)
  const [, forceUpdate] = useState(0)
  const [notifOpen, setNotifOpen] = useState(() => isNotificationGuideOpen())
  const [mobileUpdate, setMobileUpdate] = useState<MobileUpdateState | null>(() => getMobileUpdateState())

  useEffect(() => subscribeNotificationGuide(() => {
    setNotifOpen(isNotificationGuideOpen())
  }), [])

  useEffect(() => subscribeMobileUpdate((next) => {
    setMobileUpdate(next)
  }), [])

  const dateKey = todayStr()
  const target = me.visible ? pickPromoCamp(me.camps) : null
  const slug = target?.camp.slug ?? 'travel'
  const variant = target?.variant ?? 'invite'

  const canShow =
    ready
    && ENTRY_PATHS.has(location.pathname)
    && !notifOpen
    && !isMobileUpdateBlocking(mobileUpdate)
    && Boolean(target)
    && !isCampPromoDismissed(dateKey, slug, variant)

  const handleDismiss = useCallback(() => {
    if (!target) return
    dismissCampPromo(dateKey, target.camp.slug, target.variant)
    forceUpdate((n) => n + 1)
    trackCamp('camp_ad_dismissed', {
      camp: target.camp.slug,
      source: 'popup',
      variant: target.variant,
    })
  }, [dateKey, target])

  const handleAccept = useCallback(() => {
    if (!target) return
    const targetSlug = target.camp.slug
    const targetVariant = target.variant
    dismissCampPromo(dateKey, targetSlug, targetVariant)
    forceUpdate((n) => n + 1)
    trackCamp('camp_ad_clicked', {
      camp: targetSlug,
      source: 'popup',
      variant: targetVariant,
    })
    navigate(targetVariant === 'invite' ? `/camp/${targetSlug}?source=popup` : `/camp/${targetSlug}/start`)
  }, [dateKey, navigate, target])

  useEffect(() => {
    if (!canShow || !target) return
    trackCampPromoViewedOnce(dateKey, target.camp.slug, target.variant)
  }, [canShow, dateKey, target])

  useEffect(() => {
    if (!canShow) return
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    dialogRef.current?.querySelector<HTMLButtonElement>('.camp-promo-modal__cta, button')?.focus()
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') handleDismiss()
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      if (previous?.isConnected) previous.focus({ preventScroll: true })
    }
  }, [canShow, handleDismiss])

  if (!canShow || !target) return null

  const { camp } = target
  const isInvite = variant === 'invite'
  const icon = camp.icon || '✈️'
  const windowState = getCampFreeWindowState(camp)
  const remaining = formatCampFreeRemaining(camp.free_open_end_at)
  const deadlineText = windowState === 'open' ? formatCampScheduleTime(camp.free_open_end_at) : null
  const highlights = camp.highlights_zh?.length ? camp.highlights_zh.slice(0, 3) : DEFAULT_HIGHLIGHTS

  return createPortal(
    <div className="sheet-mask camp-promo-mask" onClick={handleDismiss}>
      <div
        ref={dialogRef}
        className="camp-promo-modal anim-in"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(ev) => ev.stopPropagation()}
      >
        <div className="camp-promo-modal__hero">
          <div className="camp-promo-modal__head">
            <span className="camp-promo-modal__badge">
              <Sparkles size={13} aria-hidden />
              {isInvite
                ? `限时活动 · 第 ${camp.episode ?? 1} 期 · 7 天打卡营`
                : `已报名 · 第 ${camp.episode ?? 1} 期 · 待开营`}
            </span>
            <button
              type="button"
              className="icon-button camp-promo-modal__close"
              aria-label="关闭活动弹窗"
              onClick={handleDismiss}
            >
              <X size={18} />
            </button>
          </div>

          <div className="camp-promo-modal__hero-main">
            <span className="camp-promo-modal__icon" aria-hidden>{icon}</span>
            <div>
              <h2 id={titleId} className="camp-promo-modal__title">
                {isInvite ? camp.title : '还差一步，开启你的 7 天打卡营'}
              </h2>
              <p className="camp-promo-modal__sub">
                {isInvite
                  ? camp.subtitle
                  : `${camp.title} · 花 3 分钟选定场景目标并完成开营，立即解锁 Day 1`}
              </p>
            </div>
          </div>
        </div>

        <ul className="camp-promo-modal__highlights">
          {highlights.map((item) => (
            <li key={item}>
              <span className="camp-promo-modal__check" aria-hidden><Check size={13} /></span>
              <span>{item}</span>
            </li>
          ))}
        </ul>

        {isInvite && (
          <div className="camp-promo-modal__price-bar">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              <strong style={{ fontSize: 14 }}>
                {windowState === 'open' ? '限时免费开放' : '免费开放参与'}
              </strong>
              {deadlineText && (
                <span className="hint" style={{ fontSize: 12 }}>截止 {deadlineText}</span>
              )}
            </div>
            <span className="camp-entry__tag">
              {remaining || (windowState === 'open' ? '限时免费' : '直接参与')}
            </span>
          </div>
        )}

        <div className="camp-promo-modal__actions">
          <button
            type="button"
            className="camp-btn camp-btn--primary camp-btn--block camp-promo-modal__cta"
            onClick={handleAccept}
          >
            {isInvite ? '立即免费参与' : '立即完成开营'}
            <ArrowRight size={16} aria-hidden />
          </button>
          <button
            type="button"
            className="camp-btn camp-btn--ghost camp-btn--block"
            onClick={handleDismiss}
          >
            稍后再看
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}

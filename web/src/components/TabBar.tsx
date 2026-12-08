import { useState, type MouseEvent } from 'react'
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom'
import { BookOpen, Download, Home, Library, NotebookTabs, User } from 'lucide-react'
import { useFeedbackUnread } from '../lib/feedbackNotifications'
import { isWebAppDownloadVisible } from '../lib/appDownload'
import { getPreviousRouteEntry, hasAppHistory } from '../lib/navigation'
import AppDownloadModal from './AppDownloadModal'

const TABS = [
  { to: '/', label: '今日', desktop: '今日学习', icon: Home },
  { to: '/library', label: '内容库', desktop: '内容库', icon: Library },
  { to: '/practice/review', label: '练习', desktop: '练习中心', icon: BookOpen },
  { to: '/vocab', label: '生词本', desktop: '生词本', icon: NotebookTabs },
  { to: '/profile', label: '我的', desktop: '我的', icon: User },
]

export default function TabBar() {
  const location = useLocation()
  const { pathname } = location
  const navigate = useNavigate()
  const { summary } = useFeedbackUnread()
  const unreadCount = summary?.unread_count ?? 0
  const [downloadOpen, setDownloadOpen] = useState(false)
  const showDownload = isWebAppDownloadVisible()

  const handleTabClick = (event: MouseEvent<HTMLAnchorElement>, target: string) => {
    if (
      event.defaultPrevented
      || event.button !== 0
      || event.metaKey
      || event.altKey
      || event.ctrlKey
      || event.shiftKey
    ) {
      return
    }
    const prev = getPreviousRouteEntry(location)
    if (hasAppHistory(location) && prev && prev.pathname === target && !prev.search && pathname !== target) {
      event.preventDefault()
      navigate(-1)
    }
  }

  return (
    <nav className="tabbar" aria-label="主导航">
      <Link className="tabbar__brand" to="/" replace onClick={(e) => handleTabClick(e, '/')} aria-label="EasySpeak 今日学习">
        <img className="tabbar__logo" src="/icons/app-20261106-192.png" width="32" height="32" alt="" />
        <span className="tabbar__brand-name">EasySpeak</span>
      </Link>
      <div className="tabbar__links">
      {TABS.map(({ to, label, desktop, icon: Icon }) => {
        const showBadge = to === '/profile' && unreadCount > 0
        return (
          <NavLink
            key={to}
            to={to}
            replace
            title={desktop}
            end={to === '/'}
            onClick={(e) => handleTabClick(e, to)}
            className={({ isActive }) => `tabbar__item${isActive || (label === '练习' && pathname.startsWith('/practice')) ? ' is-active' : ''}`}
          >
            {({ isActive }) => (
              <>
                <span className="tabbar__icon-wrap">
                  <Icon size={22} strokeWidth={isActive ? 2.2 : 1.8} />
                  {showBadge && (
                    <span
                      className="tabbar__unread-dot"
                      aria-label={`${unreadCount} 条未读反馈回复`}
                    >
                      {unreadCount > 99 ? '99+' : unreadCount}
                    </span>
                  )}
                </span>
                <span className="tabbar__label tabbar__label--mobile">{label}</span>
                <span className="tabbar__label tabbar__label--desktop">{desktop}</span>
              </>
            )}
          </NavLink>
        )
      })}
      </div>
      {showDownload && (
        <button
          type="button"
          className="tabbar__download"
          onClick={() => setDownloadOpen(true)}
        >
          <Download size={16} aria-hidden />
          <span>下载 App</span>
        </button>
      )}
      <div className="tabbar__foot">A little, every day.</div>
      {downloadOpen && <AppDownloadModal onClose={() => setDownloadOpen(false)} />}
    </nav>
  )
}

import { Link, NavLink, useLocation } from 'react-router-dom'
import { BookOpen, Home, Library, NotebookTabs, User } from 'lucide-react'
import { useFeedbackUnread } from '../lib/feedbackNotifications'

const TABS = [
  { to: '/', label: '今日', desktop: '今日学习', icon: Home },
  { to: '/library', label: '内容库', desktop: '内容库', icon: Library },
  { to: '/practice/review', label: '练习', desktop: '练习中心', icon: BookOpen },
  { to: '/vocab', label: '生词本', desktop: '生词本', icon: NotebookTabs },
  { to: '/profile', label: '我的', desktop: '我的', icon: User },
]

export default function TabBar() {
  const { pathname } = useLocation()
  const { summary } = useFeedbackUnread()
  const unreadCount = summary?.unread_count ?? 0

  return (
    <nav className="tabbar" aria-label="主导航">
      <Link className="tabbar__brand" to="/" replace aria-label="EasySpeak 今日学习">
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
      <div className="tabbar__foot">A little, every day.</div>
    </nav>
  )
}

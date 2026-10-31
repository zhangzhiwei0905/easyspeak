import { NavLink, useLocation } from 'react-router-dom'
import { BookOpen, Home, Library, NotebookTabs, User } from 'lucide-react'

const TABS = [
  { to: '/', label: '今日', desktop: '今日学习', icon: Home },
  { to: '/library', label: '内容库', desktop: '内容库', icon: Library },
  { to: '/practice/review', label: '练习', desktop: '练习中心', icon: BookOpen },
  { to: '/vocab', label: '生词本', desktop: '生词本', icon: NotebookTabs },
  { to: '/profile', label: '我的', desktop: '我的进度', icon: User },
]

export default function TabBar() {
  const { pathname } = useLocation()
  return (
    <nav className="tabbar" aria-label="主导航">
      <div className="tabbar__brand">
        <span className="tabbar__logo">E</span>
        <span className="tabbar__brand-name">EasySpeak</span>
      </div>
      <div className="tabbar__links">
      {TABS.map(({ to, label, desktop, icon: Icon }) => (
        <NavLink
          key={to}
          to={to}
          title={desktop}
          end={to === '/'}
          className={({ isActive }) => `tabbar__item${isActive || (label === '练习' && pathname.startsWith('/practice')) ? ' is-active' : ''}`}
        >
          {({ isActive }) => (
            <>
              <Icon size={22} strokeWidth={isActive ? 2.2 : 1.8} />
              <span className="tabbar__label tabbar__label--mobile">{label}</span>
              <span className="tabbar__label tabbar__label--desktop">{desktop}</span>
            </>
          )}
        </NavLink>
      ))}
      </div>
      <div className="tabbar__foot">A little, every day.</div>
    </nav>
  )
}

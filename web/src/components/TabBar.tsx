import { NavLink } from 'react-router-dom'
import { Home, Library, Repeat, Zap, User } from 'lucide-react'

const TABS = [
  { to: '/', label: '首页', icon: Home },
  { to: '/library', label: '内容库', icon: Library },
  { to: '/review', label: '复习', icon: Repeat },
  { to: '/quiz', label: '测验', icon: Zap },
  { to: '/profile', label: '我的', icon: User },
]

export default function TabBar() {
  return (
    <nav className="tabbar">
      {TABS.map(({ to, label, icon: Icon }) => (
        <NavLink
          key={to}
          to={to}
          end={to === '/'}
          className={({ isActive }) => `tabbar__item${isActive ? ' is-active' : ''}`}
        >
          {({ isActive }) => (
            <>
              <Icon size={22} strokeWidth={isActive ? 2.2 : 1.8} />
              {label}
            </>
          )}
        </NavLink>
      ))}
    </nav>
  )
}

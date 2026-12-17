import { NavLink } from 'react-router-dom'
import { BookOpenCheck, MessageSquareText, Tent, Zap } from 'lucide-react'
import { useCampMe } from '../lib/camp'

export default function PracticeTabs() {
  const { me } = useCampMe()
  return (
    <nav className="practice-tabs" aria-label="练习类型">
      <NavLink to="/practice/review" replace className={({ isActive }) => isActive ? 'is-active' : ''}>
        <BookOpenCheck size={16} />
        <span>间隔复习</span>
      </NavLink>
      <NavLink to="/practice/quiz" replace className={({ isActive }) => isActive ? 'is-active' : ''}>
        <Zap size={16} />
        <span>测验练习</span>
      </NavLink>
      {__SPEAKING_ENABLED__ && (
        <NavLink to="/practice/speaking" replace className={({ isActive }) => isActive ? 'is-active' : ''}>
          <MessageSquareText size={16} />
          <span>口语翻译</span>
        </NavLink>
      )}
      {me.visible && (
        <NavLink to="/practice/camp" replace className={({ isActive }) => isActive ? 'is-active' : ''}>
          <Tent size={16} />
          <span>训练营</span>
        </NavLink>
      )}
    </nav>
  )
}

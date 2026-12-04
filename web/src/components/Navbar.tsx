import { useLocation, useNavigate } from 'react-router-dom'
import { ChevronLeft } from 'lucide-react'
import type { ReactNode } from 'react'
import { safeBack } from '../lib/navigation'

export default function Navbar({
  title,
  subtitle,
  right,
  onBack,
  fallback = '/',
  backLabel = '返回',
  className,
}: {
  title: string
  subtitle?: string
  right?: ReactNode
  onBack?: () => void
  fallback?: string
  backLabel?: string
  className?: string
}) {
  const navigate = useNavigate()
  const location = useLocation()
  return (
    <header className={`navbar${className ? ` ${className}` : ''}`}>
      <button
        type="button"
        className="navbar__back"
        aria-label={backLabel}
        title={backLabel}
        onClick={() => (onBack ? onBack() : safeBack(navigate, location, fallback))}
      >
        <ChevronLeft size={19} aria-hidden />
      </button>
      <div className="navbar__heading">
        <h1 className="navbar__title">{title}</h1>
        {subtitle && <p className="navbar__subtitle">{subtitle}</p>}
      </div>
      <div className="navbar__slot">{right}</div>
    </header>
  )
}

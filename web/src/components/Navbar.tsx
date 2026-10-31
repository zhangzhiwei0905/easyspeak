import { useLocation, useNavigate } from 'react-router-dom'
import { ChevronLeft } from 'lucide-react'
import type { ReactNode } from 'react'

export default function Navbar({
  title,
  right,
  onBack,
}: {
  title: string
  right?: ReactNode
  onBack?: () => void
}) {
  const navigate = useNavigate()
  const location = useLocation()
  return (
    <div className="navbar">
      <button
        className="navbar__back"
        aria-label="返回"
        title="返回"
        onClick={() => (onBack ? onBack() : location.key === 'default' ? navigate('/') : navigate(-1))}
      >
        <ChevronLeft size={19} />
      </button>
      <div className="navbar__title">{title}</div>
      <div className="navbar__slot">{right}</div>
    </div>
  )
}

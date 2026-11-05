import { useLocation, useNavigate } from 'react-router-dom'
import { ChevronLeft } from 'lucide-react'
import type { ReactNode } from 'react'

export default function Navbar({
  title,
  right,
  onBack,
  fixedBack = false,
}: {
  title: string
  right?: ReactNode
  onBack?: () => void
  /** 返回按钮固定在视口左上角（学习页等沉浸流：内容列居中时按钮仍在熟悉的角落） */
  fixedBack?: boolean
}) {
  const navigate = useNavigate()
  const location = useLocation()
  return (
    <div className="navbar">
      {/* fixed 时按钮脱离文档流，占位元素保住第一列网格，标题仍居中 */}
      {fixedBack && <span className="navbar__back-slot" aria-hidden="true" />}
      <button
        className={`navbar__back${fixedBack ? ' navbar__back--fixed' : ''}`}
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

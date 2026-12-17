import { useLocation, useNavigate } from 'react-router-dom'
import Navbar from '../Navbar'
import { backTo } from '../../lib/navigation'

export default function CampUnavailable({ title = '训练营', message = '内容暂不可用' }: { title?: string; message?: string }) {
  const navigate = useNavigate()
  const location = useLocation()
  const goHome = () => backTo(navigate, location, '/')
  return (
    <div className="camp-page">
      <Navbar title={title} onBack={goHome} />
      <div className="camp-card" style={{ textAlign: 'center', padding: 28, marginTop: 24 }}>
        <div style={{ fontSize: 32, marginBottom: 8 }} aria-hidden>⛺</div>
        <h2 style={{ margin: '0 0 6px', fontSize: 18 }}>{message}</h2>
        <p className="hint" style={{ fontSize: 13, margin: '0 0 18px' }}>
          当前功能仅面向受邀用户或有效营期学员开放。
        </p>
        <button type="button" className="camp-btn camp-btn--primary" onClick={goHome}>
          返回首页
        </button>
      </div>
    </div>
  )
}

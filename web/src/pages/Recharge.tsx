import { useCallback, useEffect, useState } from 'react'
import { ArrowLeft, Ticket, Zap } from 'lucide-react'
import { useLocation, useNavigate } from 'react-router-dom'
import { safeBack } from '../lib/navigation'
import { ApiError, api } from '../lib/api'
import { toast } from '../lib/toast'
import { formatQuotaClock, formatSignedClock, minutesText, quotaKindLabel } from '../lib/quota'
import { formatDateTime } from '../lib/format'
import type { QuotaMe, QuotaRedeemResult } from '../types/api'
import PageHeader from '../components/PageHeader'
import './Recharge.css'

/** 第一期静态套餐展示：不做在线支付，购买走客服 → 兑换码 */
const PACKAGES = [
  { name: '体验包', minutes: 30, price: '¥18', desc: '约 3~5 次对话 · ¥0.60/分钟', hot: false },
  { name: '标准包', minutes: 100, price: '¥55', desc: '约 10~16 次对话 · ¥0.55/分钟', hot: true },
  { name: '畅学包', minutes: 300, price: '¥148', desc: '约 30~50 次对话 · ¥0.49/分钟', hot: false },
]

export default function Recharge() {
  const navigate = useNavigate()
  const location = useLocation()
  const [quota, setQuota] = useState<QuotaMe | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [code, setCode] = useState('')
  const [redeeming, setRedeeming] = useState(false)
  const [redeemError, setRedeemError] = useState<string | null>(null)

  const load = useCallback(() => {
    api.get<QuotaMe>('/quota/me')
      .then((data) => {
        setQuota(data)
        setLoadError(null)
      })
      .catch((caught: unknown) => {
        setLoadError(caught instanceof ApiError ? caught.message : '加载失败，请重试')
      })
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const redeem = async () => {
    const trimmed = code.trim().toUpperCase()
    if (!trimmed || redeeming) return
    setRedeeming(true)
    setRedeemError(null)
    try {
      const result = await api.post<QuotaRedeemResult>('/quota/redeem', { code: trimmed })
      toast(`兑换成功，已到账 ${minutesText(result.added_seconds)} 分钟`)
      setCode('')
      load()
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 429) {
        setRedeemError('操作过于频繁，请稍后再试')
      } else if (caught instanceof ApiError) {
        setRedeemError(caught.message)
      } else {
        setRedeemError('兑换失败，请重试')
      }
    } finally {
      setRedeeming(false)
    }
  }

  const transactions = quota?.transactions ?? []

  return (
    <div className="page recharge-page">
      <PageHeader
        title="充值对话额度"
        action={
          <button className="icon-button" type="button" aria-label="返回" title="返回" onClick={() => safeBack(navigate, location, '/conversation')}>
            <ArrowLeft size={19} aria-hidden />
          </button>
        }
      />

      <div className="recharge-balance">
        <span className="recharge-balance__label"><Zap size={15} aria-hidden />当前剩余额度</span>
        <strong className="recharge-balance__value" data-testid="recharge-balance">
          {quota ? formatQuotaClock(quota.balance_seconds) : '--:--'}
        </strong>
      </div>
      {loadError && (
        <div className="recharge-load-error" role="alert">
          <span>{loadError}</span>
          <button type="button" onClick={load}>重新加载</button>
        </div>
      )}

      <section className="recharge-section" aria-label="额度套餐">
        <div className="recharge-section__label">购买套餐</div>
        <div className="recharge-packages">
          {PACKAGES.map((pkg) => (
            <div className={`recharge-package${pkg.hot ? ' is-hot' : ''}`} key={pkg.name}>
              <span className="recharge-package__info">
                <span className="recharge-package__name">
                  {pkg.name} · {pkg.minutes} 分钟
                  {pkg.hot && <span className="recharge-package__hot">最超值</span>}
                </span>
                <span className="recharge-package__desc">{pkg.desc}</span>
              </span>
              <span className="recharge-package__side">
                <span className="recharge-package__price">{pkg.price}</span>
                <span className="recharge-package__buy">联系客服购买</span>
              </span>
            </div>
          ))}
        </div>
        <p className="recharge-packages__note">
          第一期暂不支持在线支付：联系客服购买后会收到兑换码，在下方输入即可到账。
        </p>
      </section>

      <section className="recharge-section" aria-label="兑换码充值">
        <div className="recharge-divider">或使用兑换码</div>
        <div className="recharge-redeem__row">
          <input
            className="recharge-code-input"
            type="text"
            value={code}
            placeholder="输入兑换码，如 ES-XXXXXXXXXX"
            aria-label="兑换码"
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => { setCode(e.target.value); setRedeemError(null) }}
            onKeyDown={(e) => { if (e.key === 'Enter') void redeem() }}
          />
          <button className="btn btn-primary" type="button" disabled={!code.trim() || redeeming} onClick={() => void redeem()}>
            <Ticket size={16} aria-hidden />{redeeming ? '兑换中…' : '兑换'}
          </button>
        </div>
        {redeemError && <p className="recharge-redeem__error" role="alert">{redeemError}</p>}
      </section>

      <section className="recharge-section" aria-label="最近流水">
        <div className="recharge-section__label">最近流水</div>
        {transactions.length === 0 ? (
          <p className="recharge-txns__empty">{loadError ? '流水暂不可用' : '暂无额度流水'}</p>
        ) : (
          <ul className="recharge-txns">
            {transactions.map((txn) => (
              <li className="recharge-txn" key={txn.id}>
                <span className="recharge-txn__main">
                  <span className="recharge-txn__kind">{quotaKindLabel(txn.kind)}</span>
                  <span className="recharge-txn__time">{formatDateTime(txn.created_at).slice(0, 16)}</span>
                </span>
                <span className={`recharge-txn__amount${txn.amount_seconds < 0 ? ' is-negative' : ''}`}>
                  {formatSignedClock(txn.amount_seconds)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <p className="recharge-fine-print">额度按实际通话分钟扣减，通话挂断即停止计费。</p>
    </div>
  )
}

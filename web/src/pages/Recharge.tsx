import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Ticket, Zap } from 'lucide-react'
import { ApiError, api } from '../lib/api'
import { invalidateCampMe } from '../lib/camp'
import { toast } from '../lib/toast'
import { formatQuotaClock, formatSignedClock, minutesText, quotaKindLabel } from '../lib/quota'
import { formatDateTime } from '../lib/format'
import type { QuotaMe, QuotaRedeemResult } from '../types/api'
import Navbar from '../components/Navbar'
import './Recharge.css'

export default function Recharge() {
  const navigate = useNavigate()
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
      if (result.camp_slug) {
        toast('已解锁 7 天打卡训练营')
        invalidateCampMe()
        setCode('')
        navigate(`/camp/${result.camp_slug}`)
        return
      }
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
      <Navbar title="兑换对话额度" fallback="/conversation" />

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

      <section className="recharge-section" aria-label="兑换码兑换">
        <div className="recharge-section__label">使用兑换码</div>
        <div className="recharge-redeem__row">
          <input
            className="recharge-code-input"
            type="text"
            value={code}
            placeholder="输入兑换码，如 ES-XXXXXXXXXX 或 CAMP-XXXXXXXXXX"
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
        <p className="recharge-redeem__hint">
          支持 AI 对话额度兑换码（ES- 开头）与训练营兑换码（CAMP- 开头），输入后立即生效。
        </p>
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

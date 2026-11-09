import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { closeGate, loginWithPhone, onGateChange, sendSmsCode } from '../lib/auth'
import { getAuthSessionRevision, storage } from '../lib/api'

const PHONE_RE = /^1[3-9]\d{9}$/

export default function AccessGate() {
  const [phone, setPhone] = useState(() => storage.getPhone() || '')
  const [smsCode, setSmsCode] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [hint, setHint] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [sending, setSending] = useState(false)
  const [countdown, setCountdown] = useState(0)
  const [success, setSuccess] = useState(false)
  const successTimer = useRef(0)
  const successRevision = useRef<number | null>(null)

  useEffect(() => {
    if (countdown <= 0) return
    const timer = window.setTimeout(() => setCountdown((s) => s - 1), 1000)
    return () => window.clearTimeout(timer)
  }, [countdown])

  const sendSms = async () => {
    if (!PHONE_RE.test(phone) || sending || countdown > 0) return
    setSending(true)
    setErr(null)
    setHint(null)
    try {
      const res = await sendSmsCode(phone)
      setCountdown(60)
      if (res.dev_code) setHint(`开发模式验证码：${res.dev_code}（生产环境不会显示）`)
      else setHint(res.registered ? '验证码已发送，请查收短信' : '验证码已发送，验证后自动注册')
    } catch (ex) {
      setErr(ex instanceof Error && ex.message ? ex.message : '发送失败，请重试')
    } finally {
      setSending(false)
    }
  }

  useEffect(() => {
    const unsubscribe = onGateChange(() => {
      if (successRevision.current !== null && successRevision.current !== getAuthSessionRevision()) {
        window.clearTimeout(successTimer.current)
        successRevision.current = null
        setSuccess(false)
      }
    })
    return () => {
      unsubscribe()
      window.clearTimeout(successTimer.current)
    }
  }, [])

  const submitPhone = async (e: FormEvent) => {
    e.preventDefault()
    if (!PHONE_RE.test(phone) || !smsCode.trim() || busy) return
    setBusy(true)
    setErr(null)
    try {
      await loginWithPhone(phone, smsCode.trim(), { closeGate: false })
      // 展示登录成功动画后再进入应用
      setSuccess(true)
      const revision = getAuthSessionRevision()
      successRevision.current = revision
      successTimer.current = window.setTimeout(() => closeGate(revision), 1000)
    } catch (ex) {
      setErr(ex instanceof Error && ex.message ? ex.message : '登录失败，请重试')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="gate">
      <img className="gate__logo gate__logo--art" src="/icons/app-20261106-192.png" width="72" height="72" alt="" />
      <div className="gate__title">EasySpeak</div>
      <div className="gate__desc">手机验证码登录，开始今天的口语练习</div>

      {success ? (
        <div className="gate-success pop-in" role="status">
          <svg className="gate-success__icon" viewBox="0 0 52 52" width="64" height="64" aria-hidden="true">
            <circle className="gate-success__circle" cx="26" cy="26" r="23" />
            <path className="gate-success__check" d="M15 27.5 L23 35 L38 18.5" />
          </svg>
          <div className="gate-success__title">登录成功</div>
          <div className="gate-success__desc">正在进入 EasySpeak…</div>
        </div>
      ) : (
      <form className="gate__form" onSubmit={submitPhone}>
        <input
          className="gate__input"
          type="tel"
          inputMode="numeric"
          maxLength={11}
          autoComplete="tel"
          placeholder="手机号"
          aria-label="手机号"
          value={phone}
          onChange={(e) => setPhone(e.target.value.replace(/\D/g, ''))}
          autoFocus
        />
        <div className="gate__row">
          <input
            className="gate__input"
            type="text"
            inputMode="numeric"
            maxLength={6}
            autoComplete="one-time-code"
            placeholder="短信验证码"
            aria-label="短信验证码"
            value={smsCode}
            onChange={(e) => setSmsCode(e.target.value.replace(/\D/g, ''))}
          />
          <button
            className="gate__code-btn"
            type="button"
            disabled={!PHONE_RE.test(phone) || sending || countdown > 0}
            onClick={sendSms}
          >
            {sending ? '发送中…' : countdown > 0 ? `${countdown}s` : '获取验证码'}
          </button>
        </div>
        {hint && <div className="gate__hint" role="status">{hint}</div>}
        {err && <div className="gate__err" role="alert">{err}</div>}
        <button
          className="btn btn-primary btn-block btn-lg"
          type="submit"
          disabled={!PHONE_RE.test(phone) || !smsCode.trim() || busy}
        >
          {busy ? '登录中…' : '登录 / 注册'}
        </button>
      </form>
      )}
    </div>
  )
}

import { useEffect, useRef, useState } from 'react'
import type { ClipboardEvent, FormEvent, KeyboardEvent } from 'react'
import { Download } from 'lucide-react'
import { closeGate, loginWithEmail, loginWithPhone, onGateChange, sendEmailCode, sendSmsCode } from '../lib/auth'
import { getAuthSessionRevision, storage } from '../lib/api'
import { isWebAppDownloadVisible } from '../lib/appDownload'
import AppDownloadModal from './AppDownloadModal'

const PHONE_RE = /^1[3-9]\d{9}$/
const EMAIL_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/
const OTP_LENGTH = 6
const EMPTY_DIGITS: string[] = Array.from({ length: OTP_LENGTH }, () => '')

type AuthMode = 'phone' | 'email'

function normalizeChinaPhone(raw: string): string {
  let digits = raw.replace(/\D/g, '')
  if (digits.startsWith('00861') && digits.length >= 15) {
    digits = digits.slice(4)
  } else if (digits.startsWith('861') && digits.length >= 13) {
    digits = digits.slice(2)
  }
  return digits.slice(0, 11)
}

function formatPhoneDisplay(phone: string): string {
  if (phone.length !== 11) return phone
  return `${phone.slice(0, 3)} ${phone.slice(3, 7)} ${phone.slice(7)}`
}

export default function AccessGate({ notice = null }: { notice?: string | null } = {}) {
  const [mode, setMode] = useState<AuthMode>('phone')
  const [step, setStep] = useState<'input' | 'verify'>('input')
  const [phone, setPhone] = useState(() => normalizeChinaPhone(storage.getPhone() || ''))
  const [email, setEmail] = useState(() => (storage.getEmail() || '').trim().toLowerCase())
  const [sentTarget, setSentTarget] = useState('')
  const [sentMode, setSentMode] = useState<AuthMode>('phone')
  const [digits, setDigits] = useState<string[]>(() => [...EMPTY_DIGITS])
  const [err, setErr] = useState<string | null>(null)
  const [hint, setHint] = useState<string | null>(null)
  const [dismissedNotice, setDismissedNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [sending, setSending] = useState(false)
  const [countdown, setCountdown] = useState(0)
  const [success, setSuccess] = useState(false)
  const [downloadOpen, setDownloadOpen] = useState(false)
  const showDownload = isWebAppDownloadVisible()
  const activeNotice = notice && notice !== dismissedNotice ? notice : null

  const successTimer = useRef(0)
  const successRevision = useRef<number | null>(null)
  const submittingRef = useRef(false)
  const phoneInputRef = useRef<HTMLInputElement | null>(null)
  const emailInputRef = useRef<HTMLInputElement | null>(null)
  const otpRefs = useRef<Array<HTMLInputElement | null>>([])

  const otpCode = digits.join('')
  const phoneValid = PHONE_RE.test(phone)
  const cleanEmail = email.trim().toLowerCase()
  const emailValid = EMAIL_RE.test(cleanEmail)
  const inputValid = mode === 'phone' ? phoneValid : emailValid

  useEffect(() => {
    if (countdown <= 0) return
    const timer = window.setTimeout(() => setCountdown((s) => s - 1), 1000)
    return () => window.clearTimeout(timer)
  }, [countdown])

  useEffect(() => {
    const unsubscribe = onGateChange(() => {
      if (successRevision.current !== null && successRevision.current !== getAuthSessionRevision()) {
        window.clearTimeout(successTimer.current)
        successRevision.current = null
        setSuccess(false)
        setStep('input')
        setDigits([...EMPTY_DIGITS])
        setErr(null)
      }
    })
    return () => {
      unsubscribe()
      window.clearTimeout(successTimer.current)
    }
  }, [])

  useEffect(() => {
    if (success) return
    if (step === 'verify') {
      const targetIdx = Math.max(0, digits.findIndex((d) => !d))
      otpRefs.current[targetIdx]?.focus()
    } else if (mode === 'phone') {
      phoneInputRef.current?.focus()
    } else {
      emailInputRef.current?.focus()
    }
    // Only shift focus when transitioning between steps or auth modes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, mode, success])

  const requestCode = async () => {
    if (!inputValid || sending) return
    setSending(true)
    setErr(null)
    setHint(null)
    try {
      if (mode === 'phone') {
        const res = await sendSmsCode(phone)
        setSentTarget(phone)
        setSentMode('phone')
        setCountdown(60)
        setDigits([...EMPTY_DIGITS])
        if (res.dev_code) setHint(`开发模式验证码：${res.dev_code}（生产环境不会显示）`)
        else setHint(res.registered ? '验证码已发送，请查收短信' : '验证码已发送，验证后自动注册')
      } else {
        const res = await sendEmailCode(cleanEmail)
        setSentTarget(cleanEmail)
        setSentMode('email')
        setCountdown(60)
        setDigits([...EMPTY_DIGITS])
        if (res.dev_code) setHint(`开发模式验证码：${res.dev_code}（生产环境不会显示）`)
        else setHint(res.registered ? '验证码已发送，请查收邮件（如未收到请留意垃圾箱）' : '验证码已发送，验证后自动注册')
      }
      setStep('verify')
    } catch (ex) {
      setErr(ex instanceof Error && ex.message ? ex.message : '发送失败，请重试')
    } finally {
      setSending(false)
    }
  }

  const handleAccountSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (!inputValid || sending) return
    const currentTarget = mode === 'phone' ? phone : cleanEmail
    // 若同一账号仍在倒计时内，直接返回验证码页继续输入，避免重复触发限流
    if (currentTarget === sentTarget && mode === sentMode && countdown > 0) {
      setErr(null)
      setStep('verify')
      return
    }
    await requestCode()
  }

  const handleResend = async () => {
    if (!inputValid || sending || countdown > 0) return
    await requestCode()
  }

  const handleBackToInput = () => {
    if (busy) return
    setErr(null)
    setStep('input')
  }

  const verifyCode = async (code: string) => {
    const clean = code.replace(/\D/g, '')
    if (!inputValid || clean.length !== OTP_LENGTH || submittingRef.current) return
    submittingRef.current = true
    setBusy(true)
    setErr(null)
    try {
      if (mode === 'phone') {
        await loginWithPhone(phone, clean, { closeGate: false })
      } else {
        await loginWithEmail(cleanEmail, clean, { closeGate: false })
      }
      // 展示登录成功动画后再进入应用
      setSuccess(true)
      const revision = getAuthSessionRevision()
      successRevision.current = revision
      successTimer.current = window.setTimeout(() => closeGate(revision), 1000)
    } catch (ex) {
      setErr(ex instanceof Error && ex.message ? ex.message : '登录失败，请重试')
    } finally {
      submittingRef.current = false
      setBusy(false)
    }
  }

  const handleVerifySubmit = async (e: FormEvent) => {
    e.preventDefault()
    await verifyCode(otpCode)
  }

  const applyDigits = (startIdx: number, raw: string) => {
    const clean = raw.replace(/\D/g, '')
    setErr(null)
    if (!clean) {
      setDigits((prev) => {
        const next = [...prev]
        next[startIdx] = ''
        return next
      })
      return
    }

    const next = [...digits]
    let focusIdx = startIdx

    if (clean.length >= OTP_LENGTH) {
      for (let i = 0; i < OTP_LENGTH; i++) next[i] = clean[i]
      focusIdx = OTP_LENGTH - 1
    } else {
      let cursor = startIdx
      for (const ch of clean) {
        if (cursor >= OTP_LENGTH) break
        next[cursor] = ch
        cursor += 1
      }
      focusIdx = Math.min(cursor, OTP_LENGTH - 1)
    }

    setDigits(next)
    otpRefs.current[focusIdx]?.focus()

    const joined = next.join('')
    if (joined.length === OTP_LENGTH) {
      void verifyCode(joined)
    }
  }

  const handleOtpKeyDown = (idx: number, e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace') {
      e.preventDefault()
      setErr(null)
      if (digits[idx]) {
        const next = [...digits]
        next[idx] = ''
        setDigits(next)
      } else if (idx > 0) {
        const next = [...digits]
        next[idx - 1] = ''
        setDigits(next)
        otpRefs.current[idx - 1]?.focus()
      }
      return
    }
    if (e.key === 'ArrowLeft' && idx > 0) {
      e.preventDefault()
      otpRefs.current[idx - 1]?.focus()
      return
    }
    if (e.key === 'ArrowRight' && idx < OTP_LENGTH - 1) {
      e.preventDefault()
      otpRefs.current[idx + 1]?.focus()
    }
  }

  const handleOtpPaste = (idx: number, e: ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault()
    const pasted = e.clipboardData.getData('text')
    if (pasted) applyDigits(idx, pasted)
  }

  if (success) {
    return (
      <div className="gate">
        <img className="gate__logo gate__logo--art" src="/icons/app-20261106-192.png" width="72" height="72" alt="" />
        <div className="gate__title">EasySpeak</div>
        <div className="gate-success pop-in" role="status">
          <svg className="gate-success__icon" viewBox="0 0 52 52" width="64" height="64" aria-hidden="true">
            <circle className="gate-success__circle" cx="26" cy="26" r="23" />
            <path className="gate-success__check" d="M15 27.5 L23 35 L38 18.5" />
          </svg>
          <div className="gate-success__title">登录成功</div>
          <div className="gate-success__desc">正在进入 EasySpeak…</div>
        </div>
      </div>
    )
  }

  if (step === 'verify') {
    const isPhone = mode === 'phone'
    return (
      <div className="gate gate--verify anim-in">
        <div className="gate-verify">
          <div className="gate-verify__top">
            <button
              className="gate-back"
              type="button"
              onClick={handleBackToInput}
              disabled={busy}
              aria-label={isPhone ? '返回修改手机号' : '返回修改邮箱'}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M15 18l-6-6 6-6" />
              </svg>
              <span>返回</span>
            </button>
          </div>

          <div className="gate-verify__head">
            <h1 className="gate__title gate-verify__title">输入验证码</h1>
            <p className="gate__desc gate-verify__desc">
              已发送 6 位验证码至
              <span className="gate-verify__phone">
                {isPhone ? `+86 ${formatPhoneDisplay(phone)}` : cleanEmail}
              </span>
            </p>
          </div>

          <form className="gate__form gate-verify__form" onSubmit={handleVerifySubmit}>
            <div className="gate-otp" role="group" aria-label={isPhone ? '短信验证码' : '邮箱验证码'}>
              {digits.map((digit, idx) => (
                <input
                  key={idx}
                  ref={(el) => { otpRefs.current[idx] = el }}
                  className={`gate-otp__cell${digit ? ' is-filled' : ''}${err ? ' is-error' : ''}`}
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  autoComplete={idx === 0 ? 'one-time-code' : 'off'}
                  maxLength={OTP_LENGTH}
                  aria-label={`第 ${idx + 1} 位验证码`}
                  value={digit}
                  disabled={busy}
                  onFocus={(e) => e.currentTarget.select()}
                  onChange={(e) => applyDigits(idx, e.target.value)}
                  onKeyDown={(e) => handleOtpKeyDown(idx, e)}
                  onPaste={(e) => handleOtpPaste(idx, e)}
                />
              ))}
            </div>

            {hint && <div className="gate__hint" role="status">{hint}</div>}
            {err && <div className="gate__err" role="alert">{err}</div>}

            <button
              className="btn btn-primary btn-block btn-lg"
              type="submit"
              disabled={otpCode.length !== OTP_LENGTH || busy}
            >
              {busy ? '登录中…' : '登录 / 注册'}
            </button>

            <div className="gate-verify__actions">
              <button
                className="gate-verify__resend"
                type="button"
                disabled={sending || countdown > 0 || busy}
                onClick={handleResend}
              >
                {sending ? '发送中…' : countdown > 0 ? `重新发送 (${countdown}s)` : '重新发送验证码'}
              </button>
              <button
                className="gate-verify__edit"
                type="button"
                disabled={busy}
                onClick={handleBackToInput}
              >
                {isPhone ? '修改手机号' : '修改邮箱'}
              </button>
            </div>
          </form>
        </div>
      </div>
    )
  }

  return (
    <div className="gate">
      <img className="gate__logo gate__logo--art" src="/icons/app-20261106-192.png" width="72" height="72" alt="" />
      <div className="gate__title">EasySpeak</div>
      <div className="gate__desc">
        {mode === 'phone' ? '手机验证码登录，开始今天的口语练习' : '邮箱验证码登录 / 注册，全球通用'}
      </div>
      {activeNotice && <div className="gate__notice" role="status">{activeNotice}</div>}

      <div className="gate-mode" role="tablist" aria-label="登录方式">
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'phone'}
          className={`gate-mode__btn${mode === 'phone' ? ' is-active' : ''}`}
          onClick={() => { setErr(null); setHint(null); setMode('phone') }}
        >
          手机号
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'email'}
          className={`gate-mode__btn${mode === 'email' ? ' is-active' : ''}`}
          onClick={() => { setErr(null); setHint(null); setMode('email') }}
        >
          邮箱
        </button>
      </div>

      <form className="gate__form" onSubmit={handleAccountSubmit}>
        {mode === 'phone' ? (
          <>
            <div className="gate-phone">
              <span
                className="gate-phone__code"
                title="目前仅支持中国大陆手机号 (+86)"
              >
                +86
              </span>
              <input
                ref={phoneInputRef}
                className="gate__input gate-phone__input"
                type="tel"
                inputMode="numeric"
                autoComplete="tel-national"
                placeholder="请输入手机号"
                aria-label="手机号"
                value={phone}
                onChange={(e) => {
                  setErr(null)
                  setDismissedNotice(notice)
                  setPhone(normalizeChinaPhone(e.target.value))
                }}
                autoFocus
              />
            </div>
            <div className="gate-phone__note">目前仅支持中国大陆 (+86) 手机号，非大陆用户请切换邮箱登录</div>
          </>
        ) : (
          <>
            <input
              ref={emailInputRef}
              className="gate__input gate-email__input"
              type="email"
              inputMode="email"
              autoComplete="email"
              placeholder="请输入邮箱地址，如 name@example.com"
              aria-label="邮箱"
              value={email}
              onChange={(e) => {
                setErr(null)
                setDismissedNotice(notice)
                setEmail(e.target.value)
              }}
              autoFocus
            />
            <div className="gate-phone__note">未注册邮箱验证通过后将自动建号</div>
          </>
        )}
        {err && <div className="gate__err" role="alert">{err}</div>}
        <button
          className="btn btn-primary btn-block btn-lg"
          type="submit"
          disabled={!inputValid || sending}
        >
          {sending ? '发送中…' : '获取验证码'}
        </button>
      </form>
      {showDownload && (
        <button
          type="button"
          className="gate__download-btn"
          onClick={() => setDownloadOpen(true)}
        >
          <Download size={14} aria-hidden />
          下载移动端 App（Android / iOS）
        </button>
      )}
      {downloadOpen && <AppDownloadModal onClose={() => setDownloadOpen(false)} />}
    </div>
  )
}

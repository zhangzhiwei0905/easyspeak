import { useState } from 'react'
import type { FormEvent } from 'react'
import { loginWithCode } from '../lib/auth'

export default function AccessGate() {
  const [code, setCode] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!code.trim() || busy) return
    setBusy(true)
    setErr(null)
    try {
      await loginWithCode(code.trim())
    } catch (ex) {
      setErr(ex instanceof Error && ex.message ? ex.message : '登录失败，请重试')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="gate">
      <div className="gate__logo">E</div>
      <div className="gate__title">EasySpeak</div>
      <div className="gate__desc">输入访问码，开始今天的口语练习</div>
      <form className="gate__form" onSubmit={submit}>
        <input
          className="gate__input"
          type="password"
          inputMode="text"
          autoComplete="current-password"
          placeholder="访问码"
          aria-label="访问码"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          autoFocus
        />
        {err && <div className="gate__err" role="alert">{err}</div>}
        <button className="btn btn-primary btn-block btn-lg" type="submit" disabled={!code.trim() || busy}>
          {busy ? '登录中…' : '进入'}
        </button>
      </form>
    </div>
  )
}

import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Volume2, X } from 'lucide-react'

interface ButtonProps {
  children: ReactNode
  onClick?: () => void
  disabled?: boolean
  label?: string
}

export function IconButton({ label, children, onClick, disabled }: ButtonProps) {
  return <button className="playful-icon-button" type="button" aria-label={label} title={label}
    onClick={onClick} disabled={disabled}>{children}</button>
}

export function PrimaryButton({ children, onClick, disabled }: ButtonProps) {
  return <button className="playful-button playful-button--primary" type="button"
    onClick={onClick} disabled={disabled}>{children}</button>
}

export function SecondaryButton({ children, onClick, label }: ButtonProps) {
  return <button className="playful-button playful-button--secondary" type="button"
    onClick={onClick} aria-label={label} title={label}>{children}</button>
}

export function SpeakButton({ text, rate = 1 }: { text: string; rate?: number }) {
  const [error, setError] = useState('')
  useEffect(() => () => {
    if ('speechSynthesis' in window) window.speechSynthesis.cancel()
  }, [])
  return <span className="playful-speak">
    <IconButton label="播放发音" onClick={() => {
      if (!('speechSynthesis' in window)) {
        setError('当前浏览器不支持发音')
        return
      }
      setError('')
      window.speechSynthesis.cancel()
      const utterance = new SpeechSynthesisUtterance(text)
      utterance.lang = 'en-US'
      utterance.rate = rate
      utterance.onerror = (event) => {
        if (event.error !== 'canceled' && event.error !== 'interrupted') setError('发音不可用，请检查系统语音')
      }
      window.speechSynthesis.speak(utterance)
    }}><Volume2 size={19} aria-hidden /></IconButton>
    {error && <small role="status">{error}</small>}
  </span>
}

export function PreviewDialog({ title, children, onClose }: {
  title: string; children: ReactNode; onClose: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = ref.current
    const previous = document.activeElement
    element?.showModal()
    return () => {
      element?.close()
      if (previous instanceof HTMLElement) previous.focus()
    }
  }, [])
  return <dialog className="playful-dialog" ref={ref} aria-labelledby="playful-dialog-title"
    onCancel={onClose} onClose={(event) => { if (!event.currentTarget.open) onClose() }}
    onClick={(event) => { if (event.target === event.currentTarget) onClose() }}>
    <header><h2 id="playful-dialog-title">{title}</h2>
      <IconButton label="关闭" onClick={onClose}><X size={19} aria-hidden /></IconButton></header>
    <div>{children}</div>
  </dialog>
}

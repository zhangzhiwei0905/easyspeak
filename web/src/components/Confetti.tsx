import { useEffect, useRef } from 'react'

const COLORS = ['#24664f', '#4c8a72', '#a37220', '#d9b25f', '#8fd0b5', '#c8d2cc']

/** 结算页彩带：挂载时向容器追加一次性迸散的纸片；reduced-motion 下保持空 */
export default function Confetti({ count = 30 }: { count?: number }) {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const box = ref.current
    if (!box || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const nodes: HTMLElement[] = []
    const fragment = document.createDocumentFragment()
    for (let i = 0; i < count; i++) {
      const piece = document.createElement('i')
      const drift = Math.random() * 2 - 1
      const size = 5 + Math.random() * 5
      piece.style.left = `${50 + drift * 46}%`
      piece.style.width = `${size.toFixed(1)}px`
      piece.style.height = `${(size * 1.6).toFixed(1)}px`
      piece.style.background = COLORS[Math.floor(Math.random() * COLORS.length)]
      piece.style.setProperty('--dx', `${(drift * 130).toFixed(0)}px`)
      piece.style.setProperty('--rr', `${(Math.random() * 720 - 360).toFixed(0)}deg`)
      piece.style.animationDelay = `${(Math.random() * 0.15).toFixed(2)}s`
      piece.style.animationDuration = `${(0.9 + Math.random() * 0.9).toFixed(2)}s`
      fragment.appendChild(piece)
      nodes.push(piece)
    }
    box.appendChild(fragment)
    const remove = () => nodes.forEach((n) => n.remove())
    const t = window.setTimeout(remove, 2600)
    return () => {
      window.clearTimeout(t)
      remove()
    }
  }, [count])

  return <div className="confetti" ref={ref} aria-hidden="true" />
}

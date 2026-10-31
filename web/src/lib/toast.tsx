import { createRoot, type Root } from 'react-dom/client'

let root: Root | null = null
let hideTimer: number | null = null

export function toast(message: string, duration = 2500) {
  if (!root) {
    const container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  }
  root.render(<div className="toast" role="status">{message}</div>)
  if (hideTimer) window.clearTimeout(hideTimer)
  hideTimer = window.setTimeout(() => root?.render(null), duration)
}

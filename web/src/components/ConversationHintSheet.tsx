import { RefreshCw, Sparkles, X } from 'lucide-react'
import type { HintAnchorState } from '../lib/conversationHints'
import './ConversationHintSheet.css'

interface Props {
  open: boolean
  state: HintAnchorState | null
  onNext: () => void
  onClose: () => void
}

export default function ConversationHintSheet({ open, state, onNext, onClose }: Props) {
  if (!open || !state || !state.items.length) return null
  const current = state.items[state.index] ?? state.items[0]

  return (
    <section
      className="conversation-hint-sheet"
      role="dialog"
      aria-label="表达提示"
      aria-modal="false"
    >
      <div className="conversation-hint-sheet__head">
        <div className="conversation-hint-sheet__title">
          <Sparkles size={15} aria-hidden />
          <span>可以这样接</span>
          <span className="conversation-hint-sheet__badge">
            {state.source === 'model' ? '贴合本轮对话' : '即时参考'}
          </span>
        </div>
        <button
          type="button"
          className="conversation-hint-sheet__close"
          aria-label="关闭表达提示"
          onClick={onClose}
        >
          <X size={16} aria-hidden />
        </button>
      </div>

      <p className="conversation-hint-sheet__main">{current.main}</p>
      <p className="conversation-hint-sheet__zh">{current.zh}</p>

      {current.chunks.length > 0 && (
        <div className="conversation-hint-sheet__chunks" aria-label="可用搭配">
          {current.chunks.map((chunk) => (
            <span key={chunk} className="conversation-hint-sheet__chunk">
              {chunk}
            </span>
          ))}
        </div>
      )}

      <div className="conversation-hint-sheet__foot">
        <span className="conversation-hint-sheet__starter">
          开口试说：<strong>{current.starter}</strong>
        </span>
        <button
          type="button"
          className="conversation-hint-sheet__next"
          disabled={state.loading}
          onClick={onNext}
        >
          <RefreshCw size={14} className={state.loading ? 'is-spinning' : undefined} aria-hidden />
          {state.loading ? '生成中…' : '换一个'}
        </button>
      </div>
    </section>
  )
}

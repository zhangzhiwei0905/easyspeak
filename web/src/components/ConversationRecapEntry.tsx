import { useEffect, useRef, useState } from 'react'
import { Award, ChevronDown, ChevronUp, RefreshCw } from 'lucide-react'
import AIStageProgress, { CONVERSATION_RECAP_STAGES } from './AIStageProgress'
import RecapCardDialog from './RecapCardDialog'
import SentenceFavoriteStar from './SentenceFavoriteStar'
import SpeakButton from './SpeakButton'
import {
  RECAP_POLL_DELAYS_MS,
  getSessionRecap,
  retrySessionRecap,
} from '../lib/conversationRecap'
import {
  formatRecapDuration,
  formatRecapTheme,
  resolveRecapHeadline,
  resolveRecapUpgrades,
  resolveRecapVocab,
  variantBadgeLabel,
} from '../lib/recapCard/model'
import type { ConversationRecapResponse } from '../types/api'
import './ConversationRecapEntry.css'

interface Props {
  sessionId: string | null
  variant: 'post_call' | 'history'
  autoOpenOnReady?: boolean
}

export default function ConversationRecapEntry({
  sessionId,
  variant,
  autoOpenOnReady = false,
}: Props) {
  const [state, setState] = useState<{
    sessionId: string | null
    data: ConversationRecapResponse | null
    pollExhausted: boolean
    requestFailed: boolean
  }>({
    sessionId: null,
    data: null,
    pollExhausted: false,
    requestFailed: false,
  })
  const [reloadTick, setReloadTick] = useState(0)
  const [pendingStartedAtMs, setPendingStartedAtMs] = useState(() => Date.now())
  const [retrying, setRetrying] = useState(false)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [expandedSessionId, setExpandedSessionId] = useState<string | null>(null)
  const autoOpenedSessionRef = useRef<string | null>(null)

  useEffect(() => {
    if (!sessionId) return
    let cancelled = false
    let timer: number | undefined
    let step = 0

    const poll = () => {
      void getSessionRecap(sessionId)
        .then((res) => {
          if (cancelled) return
          if (res.status === 'pending') {
            const hasMore = step < RECAP_POLL_DELAYS_MS.length
            setState({
              sessionId,
              data: res,
              pollExhausted: !hasMore,
              requestFailed: false,
            })
            if (hasMore) {
              const delay = RECAP_POLL_DELAYS_MS[step++]
              timer = window.setTimeout(poll, delay)
            }
            return
          }
          setState({
            sessionId,
            data: res,
            pollExhausted: false,
            requestFailed: false,
          })
          if (
            res.status === 'ready'
            && res.payload
            && autoOpenOnReady
            && autoOpenedSessionRef.current !== sessionId
          ) {
            autoOpenedSessionRef.current = sessionId
            setDialogOpen(true)
          }
        })
        .catch(() => {
          if (cancelled) return
          setState({
            sessionId,
            data: null,
            pollExhausted: true,
            requestFailed: true,
          })
        })
    }

    poll()
    return () => {
      cancelled = true
      if (timer !== undefined) window.clearTimeout(timer)
    }
  }, [sessionId, autoOpenOnReady, reloadTick])

  if (!sessionId) return null

  const current = state.sessionId === sessionId ? state : null
  const status = current?.data?.status ?? 'pending'
  const payload = current?.data?.payload ?? null
  const retryable = current?.data?.retryable ?? false

  const handleRetry = () => {
    if (retrying) return
    setRetrying(true)
    setPendingStartedAtMs(Date.now())
    void retrySessionRecap(sessionId)
      .then((res) => {
        setState({
          sessionId,
          data: res,
          pollExhausted: false,
          requestFailed: false,
        })
        setReloadTick((v) => v + 1)
      })
      .catch(() => {
        setState((prev) => ({
          sessionId,
          data: prev.sessionId === sessionId ? prev.data : null,
          pollExhausted: true,
          requestFailed: true,
        }))
      })
      .finally(() => setRetrying(false))
  }

  const ready = status === 'ready' && payload !== null
  const headline = ready ? resolveRecapHeadline(payload) : null
  const upgrades = ready ? resolveRecapUpgrades(payload) : []
  const vocab = ready ? resolveRecapVocab(payload) : []
  const starters = ready && Array.isArray(payload.starters) ? payload.starters : []
  const showAllUpgrades = variant === 'history' || expandedSessionId === sessionId
  const visibleUpgrades = showAllUpgrades ? upgrades : upgrades.slice(0, 3)
  const turnCount = Number(payload?.evidence?.user_turn_count || 0)
  const summaryText = ready ? (payload.summary_zh || payload.note || '') : ''
  const nextTryPair = ready ? (payload.next_try || headline) : null

  return (
    <>
      <section
        className={`conversation-recap-entry conversation-recap-entry--${variant}${ready ? ' is-ready' : ''}`}
        aria-label="今日开口复盘卡"
      >
        {ready && payload ? (
          <div className="conversation-recap-plan-a">
            <div className="conversation-recap-plan-a__head">
              <div className="conversation-recap-plan-a__title-group">
                <h3>本场对话深度复盘</h3>
                <p className="conversation-recap-plan-a__meta">
                  <span>{formatRecapTheme(payload)}</span>
                  <span>·</span>
                  <span>{formatRecapDuration(payload.duration_seconds)}</span>
                  {turnCount > 0 && (
                    <>
                      <span>·</span>
                      <span>开口 {turnCount} 轮</span>
                    </>
                  )}
                </p>
              </div>
              <span className="conversation-recap-plan-a__badge">
                {variantBadgeLabel(payload.variant)}
              </span>
            </div>

            {summaryText && (
              <div className="conversation-recap-plan-a__summary">
                <span className="conversation-recap-plan-a__label">话题脉络总结</span>
                <p>{summaryText}</p>
              </div>
            )}

            {upgrades.length > 0 ? (
              <div className="conversation-recap-plan-a__section">
                <div className="conversation-recap-plan-a__section-head">
                  <strong>你的原话 → 地道升级</strong>
                  <span>{upgrades.length} 组 · 真实原话对照</span>
                </div>
                <div className="conversation-recap-plan-a__upgrades">
                  {visibleUpgrades.map((item, idx) => (
                    <div key={`${item.you_said}-${idx}`} className="conversation-recap-upgrade-card">
                      <div className="conversation-recap-upgrade-card__top">
                        <span className="conversation-recap-upgrade-card__num">#{idx + 1}</span>
                        <div className="conversation-recap-upgrade-card__actions">
                          <SentenceFavoriteStar
                            text={item.better}
                            note={`原话：${item.you_said}${item.note ? ` · ${item.note}` : ''}`}
                            sourceType="conversation_recap"
                            sourceLabel="对话复盘 · 地道升级"
                            size={13}
                          />
                          <SpeakButton text={item.better} source="fish" tier="dynamic" size={14} />
                        </div>
                      </div>
                      <p className="conversation-recap-upgrade-card__orig">{item.you_said}</p>
                      <p className="conversation-recap-upgrade-card__better">{item.better}</p>
                      {item.note && (
                        <p className="conversation-recap-upgrade-card__note">{item.note}</p>
                      )}
                    </div>
                  ))}
                </div>
                {variant === 'post_call' && upgrades.length > 3 && (
                  <button
                    type="button"
                    className="btn btn-outline conversation-recap-plan-a__more"
                    onClick={() => setExpandedSessionId(showAllUpgrades ? null : sessionId)}
                  >
                    {showAllUpgrades ? (
                      <>
                        <ChevronUp size={15} aria-hidden />
                        收起其余 {upgrades.length - 3} 组升级
                      </>
                    ) : (
                      <>
                        <ChevronDown size={15} aria-hidden />
                        展开全部 {upgrades.length} 组升级
                      </>
                    )}
                  </button>
                )}
              </div>
            ) : starters.length > 0 ? (
              <div className="conversation-recap-plan-a__section">
                <div className="conversation-recap-plan-a__section-head">
                  <strong>本场开口热身顺口句</strong>
                  <span>{starters.length} 句</span>
                </div>
                <div className="conversation-recap-plan-a__upgrades">
                  {starters.map((st, idx) => (
                    <div key={`${st.en}-${idx}`} className="conversation-recap-upgrade-card">
                      <div className="conversation-recap-upgrade-card__top">
                        <span className="conversation-recap-upgrade-card__num">0{idx + 1}</span>
                        <div className="conversation-recap-upgrade-card__actions">
                          <SentenceFavoriteStar
                            text={st.en}
                            translation={st.zh}
                            sourceType="conversation_recap"
                            sourceLabel="对话复盘 · 开口顺口句"
                            size={13}
                          />
                          <SpeakButton text={st.en} source="fish" tier="dynamic" size={14} />
                        </div>
                      </div>
                      <p className="conversation-recap-upgrade-card__better">{st.en}</p>
                      {st.zh && <p className="conversation-recap-upgrade-card__note">{st.zh}</p>}
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            {vocab.length > 0 && (
              <div className="conversation-recap-plan-a__section">
                <div className="conversation-recap-plan-a__section-head">
                  <strong>本场实用词汇 / 追问词</strong>
                  <span>{vocab.length} 项</span>
                </div>
                <div className="conversation-recap-vocab-grid">
                  {vocab.map((item, idx) => (
                    <div key={`${item.term}-${idx}`} className="conversation-recap-vocab-chip">
                      <div className="conversation-recap-vocab-chip__head">
                        <span className="conversation-recap-vocab-chip__term">{item.term}</span>
                        <SpeakButton text={item.term} tier="dynamic" size={13} />
                      </div>
                      {item.zh && <p className="conversation-recap-vocab-chip__zh">{item.zh}</p>}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {nextTryPair && (
              <div className="conversation-recap-next-card">
                <div className="conversation-recap-upgrade-card__top">
                  <span className="conversation-recap-plan-a__label is-accent">下次进阶复述</span>
                  <div className="conversation-recap-upgrade-card__actions">
                    <SentenceFavoriteStar
                      text={nextTryPair.en}
                      translation={nextTryPair.zh}
                      sourceType="conversation_recap"
                      sourceLabel="对话复盘 · 进阶复述"
                      size={13}
                    />
                    <SpeakButton text={nextTryPair.en} source="fish" tier="dynamic" size={14} />
                  </div>
                </div>
                <p className="conversation-recap-upgrade-card__better">{nextTryPair.en}</p>
                {nextTryPair.zh && (
                  <p className="conversation-recap-upgrade-card__note">{nextTryPair.zh}</p>
                )}
              </div>
            )}

            <div className="conversation-recap-poster-bar">
              <div className="conversation-recap-poster-bar__copy">
                <strong>
                  <Award size={15} aria-hidden />
                  已从本场提炼精华分享海报卡（1080×1350）
                </strong>
                <p>精选本场亮点生成品牌海报，支持保存相册或分享</p>
              </div>
              <button
                type="button"
                className="btn btn-primary conversation-recap-entry__cta"
                onClick={() => setDialogOpen(true)}
              >
                查看今日复盘卡
              </button>
            </div>
          </div>
        ) : status === 'failed' ? (
          <div className="conversation-recap-entry__row">
            <div className="conversation-recap-entry__copy">
              <strong>复盘整理未完成</strong>
              <p>稍后可在对话历史中再次尝试生成。</p>
            </div>
            {retryable && (
              <button
                type="button"
                className="btn btn-outline conversation-recap-entry__btn"
                disabled={retrying}
                onClick={handleRetry}
              >
                <RefreshCw size={14} aria-hidden />
                {retrying ? '重试中…' : '重试生成'}
              </button>
            )}
          </div>
        ) : status === 'insufficient' ? (
          <p className="conversation-recap-entry__hint">
            本次对话暂无足够开口内容，未生成复盘卡片。
          </p>
        ) : current?.requestFailed ? (
          <div className="conversation-recap-entry__row">
            <p className="conversation-recap-entry__hint">复盘状态同步失败，请稍后重试</p>
            <button
              type="button"
              className="btn btn-outline conversation-recap-entry__btn"
              onClick={() => setReloadTick((v) => v + 1)}
            >
              <RefreshCw size={14} aria-hidden />
              刷新
            </button>
          </div>
        ) : current?.pollExhausted ? (
          <div className="conversation-recap-entry__row">
            <div className="conversation-recap-entry__copy">
              <strong>复盘仍在后台整理中</strong>
              <p>可先离开页面，稍后在对话历史查看。</p>
            </div>
            <button
              type="button"
              className="btn btn-outline conversation-recap-entry__btn"
              onClick={() => setReloadTick((v) => v + 1)}
            >
              <RefreshCw size={14} aria-hidden />
              刷新
            </button>
          </div>
        ) : (
          <div aria-live="polite">
            <AIStageProgress
              compact
              role="region"
              title="AI 正在整理本场深度复盘"
              estimateText="约 8–18 秒"
              stages={CONVERSATION_RECAP_STAGES}
              startedAtMs={pendingStartedAtMs}
              footerNote="可先浏览下方对话原文，完成后会自动展开。"
            />
          </div>
        )}
      </section>

      <RecapCardDialog
        open={dialogOpen && Boolean(payload)}
        payload={payload}
        onClose={() => setDialogOpen(false)}
      />
    </>
  )
}

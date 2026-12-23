import { useEffect, useState } from 'react'
import { Check, Loader2 } from 'lucide-react'

export interface AIStage {
  key: string
  label: string
  detail: string
  atSec: number
}

export const SPEAKING_ATTEMPT_STAGES: AIStage[] = [
  { key: 'prepare', label: '整理录音', detail: '正在压缩并封装你的语音片段…', atSec: 0 },
  { key: 'stt', label: '语音转文字', detail: '正在识别你刚才说出的英文…', atSec: 0.4 },
  { key: 'evaluate', label: '五维语义打分', detail: '正在评估语义准确、语法与自然度…', atSec: 2.2 },
  { key: 'rewrite', label: '生成地道改写', detail: '正在整理修正表达与关键问题讲解…', atSec: 4.6 },
]

export const SPEAKING_TEXT_ATTEMPT_STAGES: AIStage[] = [
  { key: 'submit', label: '提交英文', detail: '正在发送你输入的英文表达…', atSec: 0 },
  { key: 'evaluate', label: '五维语义打分', detail: '正在评估语义准确、语法与自然度…', atSec: 0.6 },
  { key: 'rewrite', label: '生成地道改写', detail: '正在整理修正表达与关键问题讲解…', atSec: 2.8 },
]

export const SPEAKING_SUMMARY_STAGES: AIStage[] = [
  { key: 'collect', label: '汇总 10 句记录', detail: '正在整理本轮全部得分与转写文本…', atSec: 0 },
  { key: 'diagnose', label: '提炼高频弱项', detail: '正在分析语法搭配与表达薄弱点…', atSec: 2.0 },
  { key: 'summary', label: '生成总评与建议', detail: '正在撰写整轮复盘与重练建议…', atSec: 4.6 },
]

export const CONVERSATION_RECAP_STAGES: AIStage[] = [
  { key: 'review', label: '回顾对话原文', detail: '正在整理本场完整对话记录…', atSec: 0 },
  { key: 'upgrade', label: '提炼亮点与升级句', detail: '正在筛选可升级的原句与高频搭配…', atSec: 2.4 },
  { key: 'card', label: '组装复盘卡片', detail: '正在生成双层复盘总结与跟读卡…', atSec: 5.5 },
]

export const CONVERSATION_CONNECT_STAGES: AIStage[] = [
  { key: 'mic', label: '申请麦克风并建单', detail: '正在并行初始化麦克风与会话令牌…', atSec: 0 },
  { key: 'channel', label: '连接语音通道', detail: '正在建立低延迟实时语音连接…', atSec: 1.0 },
  { key: 'ready', label: '等待 AI 就绪', detail: '马上开始第一句打招呼…', atSec: 2.0 },
]

function computeProgressPct(
  elapsedSecFloat: number,
  isForcedStart: boolean,
  activeIdx: number,
  total: number,
): number {
  if (isForcedStart) return 14
  const stageBase = total > 0 ? Math.min(84, ((activeIdx + 0.5) / total) * 80) : 20
  const asymptotic = 92 * (1 - Math.exp(-elapsedSecFloat / 4.2))
  return Math.max(14, Math.min(92, Math.round(Math.max(stageBase, asymptotic))))
}

export default function AIStageProgress({
  title,
  estimateText,
  stages,
  startedAtMs,
  forcedStageKey = null,
  compact = false,
  role = 'status',
  footerNote,
  slowHintText = 'AI 正在仔细生成点评，网络较忙时可能需要十几秒，请稍候…',
}: {
  title: string
  estimateText: string
  stages: AIStage[]
  startedAtMs?: number
  forcedStageKey?: string | null
  compact?: boolean
  role?: 'status' | 'region'
  footerNote?: string
  slowHintText?: string
}) {
  const [mountTime] = useState(() => Date.now())
  const originMs = startedAtMs ?? mountTime
  const [nowMs, setNowMs] = useState(() => Date.now())

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 250)
    return () => window.clearInterval(timer)
  }, [originMs])

  const elapsedMs = Math.max(0, nowMs - originMs)
  const elapsedSecFloat = elapsedMs / 1000
  const elapsedSec = Math.floor(elapsedSecFloat)

  let activeIdx = 0
  let isForcedStart = false
  if (forcedStageKey) {
    const forcedIdx = stages.findIndex((s) => s.key === forcedStageKey)
    activeIdx = forcedIdx >= 0 ? forcedIdx : 0
    isForcedStart = forcedIdx === 0
  } else {
    for (let i = 0; i < stages.length; i += 1) {
      const stage = stages[i]
      if (stage.key === 'prepare' && stages.length > 1) {
        if (elapsedSecFloat < stage.atSec) break
        activeIdx = Math.min(i + 1, stages.length - 1)
        continue
      }
      if (elapsedSecFloat >= stage.atSec) activeIdx = i
    }
  }

  const activeStage = stages[activeIdx] ?? stages[0]
  const pct = computeProgressPct(elapsedSecFloat, isForcedStart, activeIdx, stages.length)
  const detailText = elapsedSec >= 12 && !forcedStageKey
    ? slowHintText
    : (activeStage?.detail || 'AI 正在处理中…')

  return (
    <div
      className={`camp-ai-progress${compact ? ' camp-ai-progress--compact' : ''}`}
      role={role}
      aria-label={role === 'region' ? title : undefined}
      aria-live="polite"
    >
      <div className="camp-ai-progress__head">
        <div className="camp-ai-progress__title-row">
          <Loader2 size={compact ? 14 : 16} className="speak-btn__spin" aria-hidden />
          <span className="camp-ai-progress__title">{title}</span>
        </div>
        <div className="camp-ai-progress__meta">
          <span className="camp-ai-progress__est">{estimateText}</span>
          <span className="camp-ai-progress__time">已用 {elapsedSec}s</span>
        </div>
      </div>

      {stages.length > 0 && (
        <div className="camp-ai-progress__steps" aria-label="当前分析环节">
          {stages.map((stage, idx) => {
            const done = idx < activeIdx
            const active = idx === activeIdx
            return (
              <span
                key={stage.key}
                className={`camp-ai-progress__step${done ? ' is-done' : ''}${active ? ' is-active' : ''}`}
              >
                <span className="camp-ai-progress__step-num" aria-hidden>
                  {done ? <Check size={10} strokeWidth={3} /> : idx + 1}
                </span>
                <span>{stage.label}</span>
              </span>
            )
          })}
        </div>
      )}

      <div
        className="camp-ai-progress__track"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        aria-label={title}
      >
        <div className="camp-ai-progress__fill" style={{ width: `${pct}%` }} />
      </div>

      <div className="camp-ai-progress__detail">{detailText}</div>
      {footerNote && <div className="camp-ai-progress__note">{footerNote}</div>}
    </div>
  )
}

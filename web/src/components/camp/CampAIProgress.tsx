import { useEffect, useState } from 'react'
import { Check, Loader2 } from 'lucide-react'

export interface CampAIStage {
  key: string
  label: string
  detail: string
  atSec: number
}

export const CAMP_SPEAK_VOICE_STAGES: CampAIStage[] = [
  { key: 'prepare', label: '整理录音', detail: '正在压缩并封装你的语音片段…', atSec: 0 },
  { key: 'stt', label: '语音转文字', detail: '正在识别你刚才说出的英文…', atSec: 0.2 },
  { key: 'evaluate', label: 'AI 语义评分', detail: '正在结合情境评估准确性与自然度…', atSec: 2.2 },
  { key: 'feedback', label: '生成示范', detail: '正在整理修正建议与地道表达…', atSec: 4.8 },
]

export const CAMP_SPEAK_TEXT_STAGES: CampAIStage[] = [
  { key: 'submit', label: '提交文本', detail: '正在发送你的英文表达…', atSec: 0 },
  { key: 'evaluate', label: 'AI 语义评分', detail: '正在结合情境评估准确性与自然度…', atSec: 0.6 },
  { key: 'feedback', label: '生成示范', detail: '正在整理修正建议与地道表达…', atSec: 2.8 },
]

export const CAMP_ROLEPLAY_TURN_VOICE_STAGES: CampAIStage[] = [
  { key: 'prepare', label: '整理录音', detail: '正在封装你的语音消息…', atSec: 0 },
  { key: 'stt', label: '语音转文字', detail: '正在识别你的英文回复…', atSec: 0.2 },
  { key: 'think', label: '思考回复', detail: '对方正在理解并核对任务进度…', atSec: 2.0 },
  { key: 'reply', label: '组织回复', detail: '正在生成自然对话回复…', atSec: 4.2 },
]

export const CAMP_ROLEPLAY_TURN_TEXT_STAGES: CampAIStage[] = [
  { key: 'understand', label: '理解内容', detail: '对方正在阅读你的回复…', atSec: 0 },
  { key: 'tasks', label: '核对任务', detail: '正在检查任务完成情况…', atSec: 1.0 },
  { key: 'reply', label: '组织回复', detail: '正在生成自然对话回复…', atSec: 2.6 },
]

export const CAMP_ROLEPLAY_FINISH_STAGES: CampAIStage[] = [
  { key: 'review', label: '回顾对话', detail: '正在整理本场全部对话轮次…', atSec: 0 },
  { key: 'score', label: '综合评分', detail: '正在评估任务完成度与应对表现…', atSec: 1.6 },
  { key: 'tips', label: '提炼纠错', detail: '正在生成可跟读的表达优化建议…', atSec: 4.0 },
]

export const CAMP_ROLEPLAY_FINAL_FINISH_STAGES: CampAIStage[] = [
  { key: 'review', label: '回顾全程', detail: '正在汇总 6 站串联模拟记录…', atSec: 0 },
  { key: 'dims', label: '四维评分', detail: '正在评估任务、可懂度、回应与流利度…', atSec: 2.0 },
  { key: 'summary', label: '生成复盘', detail: '正在整理结营点评与改进建议…', atSec: 5.0 },
]

export const CAMP_CHECKIN_VOICE_STAGES: CampAIStage[] = [
  { key: 'prepare', label: '整理录音', detail: '正在封装你的打卡语音…', atSec: 0 },
  { key: 'stt', label: '语音转文字', detail: '正在将你的英语语音转成文字…', atSec: 0.2 },
  { key: 'evaluate', label: '语义与语法评估', detail: '正在结合今日目标逐项评估…', atSec: 2.4 },
  { key: 'model', label: '生成地道示范', detail: '正在为你撰写修正版与示范表述…', atSec: 5.2 },
]

export const CAMP_CHECKIN_TEXT_STAGES: CampAIStage[] = [
  { key: 'submit', label: '提交打卡', detail: '正在发送你的打卡内容…', atSec: 0 },
  { key: 'evaluate', label: '语义与语法评估', detail: '正在结合今日目标逐项评估…', atSec: 0.7 },
  { key: 'model', label: '生成地道示范', detail: '正在为你撰写修正版与示范表述…', atSec: 3.0 },
]

function computeProgressPct(elapsedSecFloat: number, isForcedPrepare: boolean, activeIdx: number, total: number): number {
  if (isForcedPrepare) return 12
  const stageBase = total > 0 ? Math.min(82, ((activeIdx + 0.5) / total) * 80) : 20
  const asymptotic = 92 * (1 - Math.exp(-elapsedSecFloat / 4.2))
  return Math.max(14, Math.min(92, Math.round(Math.max(stageBase, asymptotic))))
}

export default function CampAIProgress({
  title,
  estimateText,
  stages,
  startedAtMs,
  forcedStageKey = null,
  compact = false,
}: {
  title: string
  estimateText: string
  stages: CampAIStage[]
  startedAtMs?: number
  forcedStageKey?: string | null
  compact?: boolean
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
  if (forcedStageKey) {
    const forcedIdx = stages.findIndex((s) => s.key === forcedStageKey)
    activeIdx = forcedIdx >= 0 ? forcedIdx : 0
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
  const pct = computeProgressPct(elapsedSecFloat, Boolean(forcedStageKey), activeIdx, stages.length)
  const detailText = elapsedSec >= 12
    ? 'AI 正在仔细生成点评，网络较忙时可能需要十几秒，请稍候…'
    : (activeStage?.detail || 'AI 正在处理中…')

  return (
    <div
      className={`camp-ai-progress${compact ? ' camp-ai-progress--compact' : ''}`}
      role="status"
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
    </div>
  )
}

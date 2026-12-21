import AIStageProgress, { type AIStage } from '../AIStageProgress'

export type CampAIStage = AIStage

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

export default function CampAIProgress(props: {
  title: string
  estimateText: string
  stages: CampAIStage[]
  startedAtMs?: number
  forcedStageKey?: string | null
  compact?: boolean
}) {
  return <AIStageProgress {...props} />
}

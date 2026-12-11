import { adminApi } from './adminApi'
import type { GenJob } from '../types/admin'

export interface ProgressStep {
  key: string
  label: string
}

export const CONTENT_GEN_STEPS: ProgressStep[] = [
  { key: 'preparing', label: '准备上下文' },
  { key: 'thinking', label: '深度思考' },
  { key: 'streaming', label: '流式生成' },
  { key: 'saving', label: '校验入库' },
]

export const IMAGE_GEN_STEPS: ProgressStep[] = [
  { key: 'preparing', label: '准备提示词' },
  { key: 'generating', label: '绘制封面' },
  { key: 'saving', label: '保存封面' },
]

export const DISTRACTOR_STEPS: ProgressStep[] = [
  { key: 'preparing', label: '扫描题目' },
  { key: 'generating', label: '生成干扰项' },
  { key: 'saving', label: '完成入库' },
]

export function currentTimestampMs(): number {
  return Date.now()
}

export function computeElapsedSeconds(
  startedAt?: string | null,
  fallbackStartMs?: number,
  nowMs?: number,
): number {
  const referenceNow = nowMs ?? Date.now()
  if (startedAt) {
    const parsed = Date.parse(startedAt)
    if (Number.isFinite(parsed)) {
      return Math.max(0, Math.round((referenceNow - parsed) / 1000))
    }
  }
  if (fallbackStartMs && Number.isFinite(fallbackStartMs)) {
    return Math.max(0, Math.round((referenceNow - fallbackStartMs) / 1000))
  }
  return 0
}

export function normalizeProgressStepKey(stage?: string): string {
  if (!stage) return ''
  if (stage === 'repairing') return 'thinking'
  if (stage === 'validating') return 'saving'
  return stage
}

export interface PollGenJobOptions {
  intervalMs?: number
  signal?: AbortSignal
  maxConsecutiveErrors?: number
  onUpdate?: (job: GenJob) => void
}

export async function pollGenJob(
  jobId: string,
  options: PollGenJobOptions = {},
): Promise<GenJob> {
  const {
    intervalMs = 850,
    signal,
    maxConsecutiveErrors = 8,
    onUpdate,
  } = options
  let consecutiveErrors = 0
  let lastError: unknown = null

  while (!signal?.aborted) {
    try {
      const job = await adminApi.get<GenJob>(`/admin/generate/job/${jobId}`)
      consecutiveErrors = 0
      onUpdate?.(job)
      if (job.status === 'done' || job.status === 'failed') {
        return job
      }
    } catch (error) {
      consecutiveErrors += 1
      lastError = error
      if (consecutiveErrors >= maxConsecutiveErrors) {
        throw lastError instanceof Error ? lastError : new Error('轮询生成任务状态失败')
      }
    }
    await new Promise<void>((resolve) => {
      if (signal?.aborted) {
        resolve()
        return
      }
      const timer = window.setTimeout(() => {
        signal?.removeEventListener('abort', onAbort)
        resolve()
      }, intervalMs)
      const onAbort = () => {
        window.clearTimeout(timer)
        resolve()
      }
      signal?.addEventListener('abort', onAbort, { once: true })
    })
  }

  throw new DOMException('Aborted', 'AbortError')
}

export interface AccountDeletionReasonOption {
  key: string
  label: string
}

export const ACCOUNT_DELETION_COMMENT_MAX = 500

export const ACCOUNT_DELETION_REASONS: AccountDeletionReasonOption[] = [
  { key: 'not_enough_time', label: '没时间坚持学习' },
  { key: 'difficulty_mismatch', label: '内容难度不太合适' },
  { key: 'ai_voice_experience', label: 'AI 对话/口语体验不佳' },
  { key: 'quota_or_cost', label: 'AI 对话时长或额度不够用' },
  { key: 'found_alternative', label: '换用其他学习工具了' },
  { key: 'bugs_or_stability', label: '遇到卡顿或功能异常' },
  { key: 'privacy_or_multi_account', label: '隐私考虑/切换其他账号' },
  { key: 'other', label: '其他原因' },
]

const REASON_LABEL_MAP = new Map<string, string>(
  ACCOUNT_DELETION_REASONS.map((item) => [item.key, item.label]),
)

export function deletionReasonLabel(key: string): string {
  return REASON_LABEL_MAP.get(key) ?? key
}

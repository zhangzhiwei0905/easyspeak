import type { PublicationState } from '../types/admin'

export const PUBLICATION_LABELS: Record<PublicationState, string> = {
  pending: '未审批',
  approved: '已审批未发布',
  published: '已发布',
  rejected: '已驳回',
  hidden: '已隐藏',
}

import type { PublicationState } from '../types/admin'

export const PUBLICATION_LABELS: Record<PublicationState, string> = {
  pending: '待评审',
  approved: '已评审未发布',
  published: '已发布',
  rejected: '已驳回',
  hidden: '已隐藏',
}

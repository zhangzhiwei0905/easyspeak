import { difficultyMeta } from '../../lib/difficulty'
import { platformLabel } from './userFormatters'

export type AdminUserColumnId =
  | 'user'
  | 'streak_checkin'
  | 'study_progress'
  | 'ai_quota_voice'
  | 'platform_version'
  | 'last_active'
  | 'created_at'
  | 'difficulty'
  | 'survey_scenarios'
  | 'register_platform'
  | 'study_platforms'
  | 'client_version_detail'
  | 'balance_only'
  | 'conversation_detail'
  | 'reminder_status'
  | 'mastery_review'
  | 'actions'

export type AdminUsersSortKey =
  | 'created_at'
  | 'last_active'
  | 'active_streak_days'
  | 'learned_items'
  | 'balance_seconds'
  | 'conversation_seconds'
  | 'avg_mastery'
  | 'difficulty'

export interface AdminUserColumnDef {
  id: AdminUserColumnId
  label: string
  group: string
  sortable: boolean
  sortKey?: AdminUsersSortKey
  pinned?: 'left' | 'right'
  defaultVisible: boolean
}

export const COLUMN_DEFS: AdminUserColumnDef[] = [
  { id: 'user', label: '用户', group: '基础身份', sortable: false, pinned: 'left', defaultVisible: true },
  { id: 'streak_checkin', label: '连续与打卡', group: '学习留存', sortable: true, sortKey: 'active_streak_days', defaultVisible: true },
  { id: 'study_progress', label: '学习进度', group: '学习留存', sortable: true, sortKey: 'learned_items', defaultVisible: true },
  { id: 'ai_quota_voice', label: 'AI 额度与对话', group: 'AI 语音', sortable: true, sortKey: 'balance_seconds', defaultVisible: true },
  { id: 'platform_version', label: '端与版本', group: '端与版本', sortable: false, defaultVisible: true },
  { id: 'last_active', label: '最近活跃', group: '活跃时间', sortable: true, sortKey: 'last_active', defaultVisible: true },
  { id: 'created_at', label: '注册时间', group: '活跃时间', sortable: true, sortKey: 'created_at', defaultVisible: true },

  { id: 'difficulty', label: '难度档位', group: '问卷画像', sortable: true, sortKey: 'difficulty', defaultVisible: false },
  { id: 'survey_scenarios', label: '问卷与场景', group: '问卷画像', sortable: false, defaultVisible: false },
  { id: 'register_platform', label: '注册端', group: '端与版本', sortable: false, defaultVisible: false },
  { id: 'study_platforms', label: '学习使用端', group: '端与版本', sortable: false, defaultVisible: false },
  { id: 'client_version_detail', label: '底座与 OTA 详情', group: '端与版本', sortable: false, defaultVisible: false },
  { id: 'balance_only', label: 'AI 语音余额', group: 'AI 语音', sortable: true, sortKey: 'balance_seconds', defaultVisible: false },
  { id: 'conversation_detail', label: 'AI 对话统计', group: 'AI 语音', sortable: true, sortKey: 'conversation_seconds', defaultVisible: false },
  { id: 'reminder_status', label: '通知偏好', group: '通知触达', sortable: false, defaultVisible: false },
  { id: 'mastery_review', label: '记忆与复习', group: '学习留存', sortable: true, sortKey: 'avg_mastery', defaultVisible: false },
  { id: 'actions', label: '操作', group: '操作列', sortable: false, pinned: 'right', defaultVisible: true },
]

export const DEFAULT_MIDDLE_ORDER: AdminUserColumnId[] = COLUMN_DEFS
  .filter((c) => !c.pinned)
  .map((c) => c.id)

export const DEFAULT_VISIBLE_MIDDLE: AdminUserColumnId[] = COLUMN_DEFS
  .filter((c) => !c.pinned && c.defaultVisible)
  .map((c) => c.id)

export interface ColumnPresetDef {
  id: string
  label: string
  columns: AdminUserColumnId[]
}

export const COLUMN_PRESETS: ColumnPresetDef[] = [
  {
    id: 'default',
    label: '精简运营（默认）',
    columns: ['streak_checkin', 'study_progress', 'ai_quota_voice', 'platform_version', 'last_active', 'created_at'],
  },
  {
    id: 'retention',
    label: '学习留存',
    columns: ['streak_checkin', 'study_progress', 'mastery_review', 'difficulty', 'survey_scenarios', 'last_active'],
  },
  {
    id: 'version',
    label: '端与版本排查',
    columns: ['register_platform', 'study_platforms', 'client_version_detail', 'last_active', 'created_at'],
  },
  {
    id: 'voice',
    label: 'AI 语音额度',
    columns: ['ai_quota_voice', 'balance_only', 'conversation_detail', 'streak_checkin', 'last_active'],
  },
  {
    id: 'notify',
    label: '通知触达',
    columns: ['reminder_status', 'streak_checkin', 'last_active', 'platform_version', 'created_at'],
  },
]

const STORAGE_COLS_KEY = 'easyspeak_admin_users_cols_v1'

export interface StoredColumnPrefs {
  order: AdminUserColumnId[]
  visible: AdminUserColumnId[]
  preset: string
}

export function loadColumnPrefs(): StoredColumnPrefs {
  try {
    const raw = localStorage.getItem(STORAGE_COLS_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StoredColumnPrefs>
      if (Array.isArray(parsed.order) && Array.isArray(parsed.visible)) {
        const validSet = new Set<AdminUserColumnId>(DEFAULT_MIDDLE_ORDER)
        const order = parsed.order.filter((id): id is AdminUserColumnId => validSet.has(id))
        for (const id of DEFAULT_MIDDLE_ORDER) {
          if (!order.includes(id)) order.push(id)
        }
        const visible = parsed.visible.filter((id): id is AdminUserColumnId => validSet.has(id))
        if (visible.length > 0) {
          return {
            order,
            visible,
            preset: typeof parsed.preset === 'string' ? parsed.preset : 'custom',
          }
        }
      }
    }
  } catch {
    /* ignore storage read errors */
  }
  return {
    order: [...DEFAULT_MIDDLE_ORDER],
    visible: [...DEFAULT_VISIBLE_MIDDLE],
    preset: 'default',
  }
}

export function saveColumnPrefs(prefs: StoredColumnPrefs): void {
  try {
    localStorage.setItem(STORAGE_COLS_KEY, JSON.stringify(prefs))
  } catch {
    /* ignore storage write errors */
  }
}

export interface AdminUsersFilters {
  q: string
  onlyNew: boolean
  activity: 'all' | 'registered_today' | 'checked_in_today' | 'active_today' | 'active_7d' | 'dormant'
  streak: 'all' | '0' | '1' | '2_6' | '2_plus' | '7_plus'
  platform: 'all' | 'ios' | 'android' | 'web' | 'unknown'
  difficulty: 'all' | 'beginner' | 'intermediate' | 'advanced' | 'unset'
  version: 'all' | 'latest' | 'outdated_native' | 'outdated_ota' | 'pending_report'
  hasConversation: 'all' | 'yes' | 'no'
  quotaBucket: 'all' | 'uninitialized' | 'zero' | 'low' | 'mid' | 'high'
  reminder: 'all' | 'on' | 'off' | 'denied'
  survey: 'all' | 'completed' | 'skipped' | 'pending'
}

export const DEFAULT_USER_FILTERS: AdminUsersFilters = {
  q: '',
  onlyNew: false,
  activity: 'all',
  streak: 'all',
  platform: 'all',
  difficulty: 'all',
  version: 'all',
  hasConversation: 'all',
  quotaBucket: 'all',
  reminder: 'all',
  survey: 'all',
}

export interface AdminUsersSort {
  key: AdminUsersSortKey | null
  dir: 'asc' | 'desc' | null
}

export function hasActiveUserFilters(filters: AdminUsersFilters): boolean {
  return Boolean(
    filters.q.trim()
    || filters.onlyNew
    || filters.activity !== 'all'
    || filters.streak !== 'all'
    || filters.platform !== 'all'
    || filters.difficulty !== 'all'
    || filters.version !== 'all'
    || filters.hasConversation !== 'all'
    || filters.quotaBucket !== 'all'
    || filters.reminder !== 'all'
    || filters.survey !== 'all',
  )
}

export function buildUsersQueryString(
  filters: AdminUsersFilters,
  sort: AdminUsersSort,
  page: number,
  pageSize: number,
): string {
  const params = new URLSearchParams()
  params.set('page', String(page))
  params.set('page_size', String(pageSize))
  params.set('include_summary', 'false')

  const q = filters.q.trim()
  if (q) params.set('q', q)
  if (filters.onlyNew) params.set('only_new', 'true')
  if (filters.activity !== 'all') params.set('activity', filters.activity)
  if (filters.streak !== 'all') params.set('streak', filters.streak)
  if (filters.platform !== 'all') params.set('platform', filters.platform)
  if (filters.difficulty !== 'all') params.set('difficulty', filters.difficulty)
  if (filters.version !== 'all') params.set('version', filters.version)
  if (filters.hasConversation !== 'all') params.set('has_conversation', filters.hasConversation)
  if (filters.quotaBucket !== 'all') params.set('quota_bucket', filters.quotaBucket)
  if (filters.reminder !== 'all') params.set('reminder', filters.reminder)
  if (filters.survey !== 'all') params.set('survey', filters.survey)
  if (sort.key && sort.dir) {
    params.set('sort_by', sort.key)
    params.set('sort_dir', sort.dir)
  }

  return params.toString()
}

export interface ActiveFilterChip {
  key: keyof AdminUsersFilters
  label: string
  value: string
}

export function describeActiveFilters(filters: AdminUsersFilters): ActiveFilterChip[] {
  const tags: ActiveFilterChip[] = []
  if (filters.q.trim()) tags.push({ key: 'q', label: '搜索', value: filters.q.trim() })
  if (filters.onlyNew) tags.push({ key: 'onlyNew', label: '注册', value: '仅新注册未读' })

  const activityLabels: Record<string, string> = {
    registered_today: '今日注册',
    checked_in_today: '今日已打卡',
    active_today: '今日活跃',
    active_7d: '近 7 日活跃',
    dormant: '沉睡 (>7日)',
  }
  if (filters.activity !== 'all') {
    tags.push({ key: 'activity', label: '活跃', value: activityLabels[filters.activity] ?? filters.activity })
  }

  const streakLabels: Record<string, string> = {
    '0': '0 天',
    '1': '1 天',
    '2_6': '2-6 天',
    '2_plus': '>= 2 天',
    '7_plus': '>= 7 天',
  }
  if (filters.streak !== 'all') {
    tags.push({ key: 'streak', label: '连续', value: streakLabels[filters.streak] ?? filters.streak })
  }

  if (filters.platform !== 'all') {
    tags.push({
      key: 'platform',
      label: '端来源',
      value: filters.platform === 'unknown' ? '历史未知' : platformLabel(filters.platform),
    })
  }

  if (filters.difficulty !== 'all') {
    tags.push({
      key: 'difficulty',
      label: '难度',
      value: filters.difficulty === 'unset' ? '未设置' : difficultyMeta(filters.difficulty).badgeText,
    })
  }

  const versionLabels: Record<string, string> = {
    latest: '已是最新',
    outdated_native: '底座待更新',
    outdated_ota: 'OTA 待更新',
    pending_report: '待上报',
  }
  if (filters.version !== 'all') {
    tags.push({ key: 'version', label: '版本', value: versionLabels[filters.version] ?? filters.version })
  }

  if (filters.hasConversation !== 'all') {
    tags.push({
      key: 'hasConversation',
      label: 'AI 对话',
      value: filters.hasConversation === 'yes' ? '已使用' : '未使用',
    })
  }

  const quotaLabels: Record<string, string> = {
    uninitialized: '未激活赠送',
    zero: '余额耗尽 (0分)',
    low: '低余额 (<5分)',
    mid: '常规 (5-30分)',
    high: '充裕 (>=30分)',
  }
  if (filters.quotaBucket !== 'all') {
    tags.push({ key: 'quotaBucket', label: 'AI 额度', value: quotaLabels[filters.quotaBucket] ?? filters.quotaBucket })
  }

  const reminderLabels: Record<string, string> = {
    on: '已开启',
    off: '已关闭',
    denied: '系统权限未开',
  }
  if (filters.reminder !== 'all') {
    tags.push({ key: 'reminder', label: '通知', value: reminderLabels[filters.reminder] ?? filters.reminder })
  }

  const surveyLabels: Record<string, string> = {
    completed: '已完成',
    skipped: '已跳过',
    pending: '待填写',
  }
  if (filters.survey !== 'all') {
    tags.push({ key: 'survey', label: '问卷', value: surveyLabels[filters.survey] ?? filters.survey })
  }

  return tags
}

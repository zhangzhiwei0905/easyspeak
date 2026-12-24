import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Columns3,
  Eye,
  GripVertical,
  Loader2,
  RotateCcw,
  Search,
  Sliders,
  Trash2,
  X,
} from 'lucide-react'
import { ErrorState } from '../States'
import { adminApi } from '../../lib/adminApi'
import { useAdminApi } from '../../hooks/useAdminApi'
import { difficultyMeta, scenarioLabel } from '../../lib/difficulty'
import { durationText } from '../../lib/format'
import { toast as showToast } from '../../lib/toast'
import type { AdminUser, AdminUserListResponse } from '../../types/admin'
import {
  buildUsersQueryString,
  COLUMN_DEFS,
  COLUMN_PRESETS,
  DEFAULT_MIDDLE_ORDER,
  DEFAULT_VISIBLE_MIDDLE,
  describeActiveFilters,
  hasActiveUserFilters,
  loadColumnPrefs,
  saveColumnPrefs,
  type AdminUserColumnDef,
  type AdminUserColumnId,
  type AdminUsersFilters,
  type AdminUsersSort,
  type AdminUsersSortKey,
} from './userColumns'
import {
  accountTypeLabel,
  emptyNotifReason,
  fmtDateTime,
  formatNativeVersionText,
  nativeVersionTargetTitle,
  notificationKindLabel,
  otaVersionTargetTitle,
  platformLabel,
  platformTone,
  userIdentity,
} from './userFormatters'

function buildPageNumbers(current: number, totalPages: number): Array<number | '...'> {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, idx) => idx + 1)
  }
  const pages: Array<number | '...'> = [1]
  if (current > 3) pages.push('...')
  for (let p = Math.max(2, current - 1); p <= Math.min(totalPages - 1, current + 1); p += 1) {
    pages.push(p)
  }
  if (current < totalPages - 2) pages.push('...')
  pages.push(totalPages)
  return pages
}

export default function AdminUsersTableTab({
  filters,
  sort,
  page,
  pageSize,
  latestAppVersion,
  refreshTick,
  onFiltersChange,
  onResetFilters,
  onSortChange,
  onPageChange,
  onPageSizeChange,
  onOpenDetail,
  onRequestAdjustQuota,
  onRequestDelete,
  onItemsLoaded,
}: {
  filters: AdminUsersFilters
  sort: AdminUsersSort
  page: number
  pageSize: number
  latestAppVersion?: string | null
  refreshTick: number
  onFiltersChange: (patch: Partial<AdminUsersFilters>) => void
  onResetFilters: () => void
  onSortChange: (key: AdminUsersSortKey) => void
  onPageChange: (nextPage: number) => void
  onPageSizeChange: (nextSize: number) => void
  onOpenDetail: (user: AdminUser) => void
  onRequestAdjustQuota: (user: AdminUser) => void
  onRequestDelete: (user: AdminUser) => void
  onItemsLoaded?: (items: AdminUser[]) => void
}) {
  const [debouncedQuery, setDebouncedQuery] = useState(filters.q)
  const [colPrefs, setColPrefs] = useState(() => loadColumnPrefs())
  const [openPopover, setOpenPopover] = useState<'more-filters' | 'col-customizer' | null>(null)
  const [dragColId, setDragColId] = useState<AdminUserColumnId | null>(null)
  const [dragOverColId, setDragOverColId] = useState<AdminUserColumnId | null>(null)

  const toolbarRef = useRef<HTMLDivElement>(null)
  const onItemsLoadedRef = useRef(onItemsLoaded)
  useEffect(() => {
    onItemsLoadedRef.current = onItemsLoaded
  }, [onItemsLoaded])

  useEffect(() => {
    const delay = filters.q.trim() ? 220 : 0
    const timer = window.setTimeout(() => {
      setDebouncedQuery(filters.q)
    }, delay)
    return () => window.clearTimeout(timer)
  }, [filters.q])

  const effectiveFilters = useMemo(
    () => ({ ...filters, q: debouncedQuery }),
    [filters, debouncedQuery],
  )

  const queryString = useMemo(
    () => buildUsersQueryString(effectiveFilters, sort, page, pageSize),
    [effectiveFilters, sort, page, pageSize],
  )

  const { data, loading, error, refresh } = useAdminApi<AdminUserListResponse>(
    () => adminApi.get<AdminUserListResponse>(`/admin/users?${queryString}`),
    [queryString, refreshTick],
  )

  useEffect(() => {
    if (data?.items) {
      onItemsLoadedRef.current?.(data.items)
    }
  }, [data])

  useEffect(() => {
    const onDocClick = (event: MouseEvent) => {
      if (toolbarRef.current && !toolbarRef.current.contains(event.target as Node)) {
        setOpenPopover(null)
      }
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpenPopover(null)
    }
    document.addEventListener('click', onDocClick)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('click', onDocClick)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [])

  const updateColPrefs = (next: { order: AdminUserColumnId[]; visible: AdminUserColumnId[]; preset: string }) => {
    setColPrefs(next)
    saveColumnPrefs(next)
  }

  const colMap = useMemo(() => {
    const map = new Map<AdminUserColumnId, AdminUserColumnDef>()
    for (const col of COLUMN_DEFS) map.set(col.id, col)
    return map
  }, [])

  const activeColumns = useMemo(() => {
    const visibleSet = new Set(colPrefs.visible)
    const middle = colPrefs.order
      .filter((id) => visibleSet.has(id))
      .map((id) => colMap.get(id))
      .filter((c): c is AdminUserColumnDef => Boolean(c))
    const left = colMap.get('user')
    const right = colMap.get('actions')
    return [
      ...(left ? [left] : []),
      ...middle,
      ...(right ? [right] : []),
    ]
  }, [colMap, colPrefs])

  const moreFilterCount = [
    filters.hasConversation !== 'all',
    filters.quotaBucket !== 'all',
    filters.streak !== 'all',
    filters.reminder !== 'all',
    filters.survey !== 'all',
    filters.onlyNew,
  ].filter(Boolean).length

  const activeTags = describeActiveFilters(filters)
  const hasFilters = hasActiveUserFilters(filters)

  const items = data?.items ?? []
  const totalUsers = data?.total ?? 0
  const filteredTotal = data?.filtered_total ?? items.length
  const totalPages = Math.max(1, data?.pages ?? Math.ceil(filteredTotal / pageSize))
  const startIdx = filteredTotal > 0 ? (page - 1) * pageSize + 1 : 0
  const endIdx = Math.min(page * pageSize, filteredTotal)

  const renderCell = (colId: AdminUserColumnId, u: AdminUser) => {
    const identity = userIdentity(u)
    const diffMeta = difficultyMeta(u.difficulty_preference)
    const studyList = u.study_platforms && u.study_platforms.length > 0
      ? u.study_platforms
      : (u.last_study_platform ? [u.last_study_platform] : [])
    const convSecs = u.conversation_seconds ?? 0
    const convCnt = u.conversation_sessions ?? 0
    const cv = u.client_version
    const nativeLabel = formatNativeVersionText(cv)
    const otaVer = cv?.ota_version
    const webVer = cv?.web_version
    const targetWeb = latestAppVersion || cv?.target_ota_version
    const isLatestWeb = webVer && targetWeb ? webVer === targetWeb : null

    switch (colId) {
      case 'user':
        return (
          <>
            <div className="au-cell-main">
              <span className="admin-users__identity">{identity}</span>
              {u.is_new && <span className="admin-pill is-published">新注册</span>}
            </div>
            <div className="au-cell-sub">
              {accountTypeLabel(u.account_type)}
              {(u.phone || u.email) ? ` · ${u.openid}` : ''}
              {u.nickname ? ` · ${u.nickname}` : ''}
            </div>
          </>
        )

      case 'streak_checkin':
        return (
          <>
            <div className="au-cell-main">
              <strong>连续 {u.active_streak_days ?? u.study_streak} 天</strong>
              {u.checked_in_today && <span className="admin-pill is-published">今日已打卡</span>}
            </div>
            <div className="au-cell-sub">
              累计 {u.total_study_days} 天{(u.checkin_days ?? 0) > 0 ? ` · 打卡 ${u.checkin_days} 天` : ''}
            </div>
          </>
        )

      case 'study_progress':
        return (
          <>
            <div className="au-cell-main num">已学 {u.learned_items} 项 · {u.learn_sessions} 课</div>
            <div className="au-cell-sub">测验 {u.quiz_answers} · 成就 {u.achievements}</div>
          </>
        )

      case 'ai_quota_voice':
        return (
          <div title={u.quota_initialized === false ? '未激活新手 15 分钟懒赠送' : undefined}>
            <div className="au-cell-main mono">
              {u.quota_initialized === false ? '未激活赠送' : durationText(u.balance_seconds)}
            </div>
            <div className="au-cell-sub">
              已用 {durationText(convSecs)}{convCnt > 0 ? ` · ${convCnt} 次` : ''}
            </div>
          </div>
        )

      case 'platform_version': {
        let verPill = <span className="admin-version-pill is-unknown">待上报</span>
        if (cv?.native_latest === false) {
          verPill = <span className="admin-version-pill is-outdated">底座待更新</span>
        } else if (cv?.ota_latest === false) {
          verPill = <span className="admin-version-pill is-outdated">OTA 待更新</span>
        } else if (otaVer) {
          verPill = (
            <span className={`admin-version-pill ${cv?.ota_latest ? 'is-latest' : 'is-unknown'}`}>
              OTA v{otaVer}
            </span>
          )
        } else if (webVer) {
          verPill = (
            <span className={`admin-version-pill ${isLatestWeb === true ? 'is-latest' : isLatestWeb === false ? 'is-outdated' : 'is-unknown'}`}>
              Web v{webVer}
            </span>
          )
        }

        return (
          <>
            <div className="au-cell-main">
              <span className={`admin-platform-pill is-${platformTone(u.register_platform)}`}>
                {platformLabel(u.register_platform)}
              </span>
              {verPill}
            </div>
            <div className="au-cell-sub">
              {nativeLabel
                ? `底座 ${nativeLabel}`
                : studyList.length > 0
                  ? `学习端：${studyList.map(platformLabel).join('、')}`
                  : '暂无端版本记录'}
            </div>
          </>
        )
      }

      case 'last_active':
        return (
          <>
            <div className="au-cell-main mono">{u.last_active_date ?? u.last_study_date ?? '-'}</div>
            <div className="au-cell-sub">{fmtDateTime(u.last_active_at ?? u.last_learn_at)}</div>
          </>
        )

      case 'created_at':
        return (
          <>
            <div className="au-cell-main mono">{fmtDateTime(u.created_at)}</div>
            <div className="au-cell-sub">{u.registered_today ? '今日注册' : '历史注册'}</div>
          </>
        )

      case 'difficulty':
        return (
          <div className="au-cell-main">
            <span className={`admin-difficulty-pill is-${diffMeta.tier}`}>{diffMeta.badgeText}</span>
          </div>
        )

      case 'survey_scenarios':
        return (
          <>
            <div className="au-cell-main">
              {u.survey_completed ? '已完成问卷' : u.survey_skipped ? '已跳过问卷' : '待填写问卷'}
            </div>
            <div className="au-cell-sub">
              {u.learning_scenarios && u.learning_scenarios.length > 0
                ? u.learning_scenarios.slice(0, 2).map(scenarioLabel).join('、')
                : '未选场景'}
            </div>
          </>
        )

      case 'register_platform':
        return (
          <span className={`admin-platform-pill is-${platformTone(u.register_platform)}`}>
            {platformLabel(u.register_platform)}
          </span>
        )

      case 'study_platforms':
        return studyList.length > 0 ? (
          <div className="au-cell-main">
            {studyList.map((p) => (
              <span key={p} className={`admin-platform-pill is-${platformTone(p)}`}>
                {platformLabel(p)}
              </span>
            ))}
          </div>
        ) : (
          <span className="au-cell-sub">暂无记录</span>
        )

      case 'client_version_detail':
        if (!nativeLabel && !otaVer && !webVer) {
          return <span className="admin-version-pill is-unknown">待上报</span>
        }
        return (
          <>
            <div className="au-cell-main" title={nativeVersionTargetTitle(cv)}>
              {nativeLabel ? (
                <>
                  <span className="mono">底座 {nativeLabel}</span>
                  {cv?.native_latest === true && <span className="admin-version-pill is-latest">最新</span>}
                  {cv?.native_latest === false && <span className="admin-version-pill is-outdated">待更新</span>}
                </>
              ) : webVer ? (
                <>
                  <span className="mono">网页 v{webVer}</span>
                  {isLatestWeb === true && <span className="admin-version-pill is-latest">最新</span>}
                  {isLatestWeb === false && <span className="admin-version-pill is-outdated">旧版</span>}
                </>
              ) : (
                <span className="au-cell-sub">无底座记录</span>
              )}
            </div>
            {otaVer && (
              <div className="au-cell-sub" title={otaVersionTargetTitle(cv)}>
                <span className="mono">OTA v{otaVer}</span>{' '}
                {cv?.ota_latest === true && <span className="admin-version-pill is-latest">最新</span>}
                {cv?.ota_latest === false && <span className="admin-version-pill is-outdated">待更新</span>}
              </div>
            )}
          </>
        )

      case 'balance_only':
        return (
          <div className="au-cell-main mono">
            {u.quota_initialized === false ? '未激活赠送' : durationText(u.balance_seconds)}
          </div>
        )

      case 'conversation_detail':
        return (
          <>
            <div className="au-cell-main mono">{durationText(convSecs)}</div>
            <div className="au-cell-sub">{convCnt} 次会话</div>
          </>
        )

      case 'reminder_status':
        if (!u.reminder_settings?.reminder_enabled) {
          return <span className="admin-notif-status is-off">已关闭通知</span>
        }
        return (
          <>
            <div className="au-cell-main">
              <span className="admin-notif-status is-on">已开启</span>
              {u.reminder_settings.permission_state === 'denied' && (
                <span className="admin-notif-chip is-warn">系统权限未开</span>
              )}
            </div>
            <div className="au-cell-sub">
              {(u.recent_notifications ?? []).length > 0
                ? `最近推送 ${u.recent_notifications?.length} 条 · ${notificationKindLabel(u.recent_notifications![0].kind)}`
                : emptyNotifReason(u.reminder_settings.permission_state)}
            </div>
          </>
        )

      case 'mastery_review':
        return (
          <>
            <div className="au-cell-main num">平均掌握 {u.avg_mastery ?? '-'}</div>
            <div className="au-cell-sub">复习 {u.review_count} 次 · 成就 {u.achievements}</div>
          </>
        )

      case 'actions':
        return (
          <div className="au-row-actions">
            <button
              type="button"
              className="text-action"
              aria-label={`调整用户 ${identity} 额度`}
              onClick={(e) => { e.stopPropagation(); onRequestAdjustQuota(u) }}
            >
              <Sliders size={14} />调额
            </button>
            <button
              type="button"
              className="text-action"
              aria-label={`查看用户 ${identity} 详情`}
              onClick={(e) => { e.stopPropagation(); onOpenDetail(u) }}
            >
              <Eye size={14} />详情
            </button>
            <button
              type="button"
              className="text-action admin-users__delete"
              aria-label={`删除用户 ${identity}`}
              onClick={(e) => { e.stopPropagation(); onRequestDelete(u) }}
            >
              <Trash2 size={14} />删除
            </button>
          </div>
        )
    }
  }

  return (
    <div className="au-table-panel">
      <div className="au-table-toolbar" ref={toolbarRef}>
        <div className="au-table-toolbar__left">
          <div className="admin-library__search au-search-box">
            <Search size={15} aria-hidden />
            <input
              aria-label="搜索用户"
              placeholder="搜索手机号、邮箱、账号、昵称或版本号"
              value={filters.q}
              maxLength={80}
              onChange={(e) => onFiltersChange({ q: e.target.value })}
            />
            {filters.q && (
              <button
                type="button"
                className="icon-button"
                aria-label="清空用户搜索"
                onClick={() => onFiltersChange({ q: '' })}
              >
                <X size={14} />
              </button>
            )}
          </div>

          <select
            className={`au-select${filters.activity !== 'all' ? ' is-filtered' : ''}`}
            aria-label="按活跃状态筛选"
            value={filters.activity}
            onChange={(e) => onFiltersChange({ activity: e.target.value as AdminUsersFilters['activity'] })}
          >
            <option value="all">活跃状态：全部</option>
            <option value="registered_today">今日注册</option>
            <option value="checked_in_today">今日已打卡</option>
            <option value="active_today">今日活跃</option>
            <option value="active_7d">近 7 日活跃</option>
            <option value="dormant">沉睡 (&gt;7日)</option>
          </select>

          <select
            className={`au-select${filters.platform !== 'all' ? ' is-filtered' : ''}`}
            aria-label="按端来源筛选"
            value={filters.platform}
            onChange={(e) => onFiltersChange({ platform: e.target.value as AdminUsersFilters['platform'] })}
          >
            <option value="all">端来源：全部</option>
            <option value="ios">iOS</option>
            <option value="android">Android</option>
            <option value="web">Web</option>
            <option value="unknown">历史未知</option>
          </select>

          <select
            className={`au-select${filters.difficulty !== 'all' ? ' is-filtered' : ''}`}
            aria-label="按难度档位筛选"
            value={filters.difficulty}
            onChange={(e) => onFiltersChange({ difficulty: e.target.value as AdminUsersFilters['difficulty'] })}
          >
            <option value="all">难度：全部</option>
            <option value="beginner">初级 A1–A2</option>
            <option value="intermediate">中级 B1–B2</option>
            <option value="advanced">高级 C1–C2</option>
            <option value="unset">未设置</option>
          </select>

          <select
            className={`au-select${filters.version !== 'all' ? ' is-filtered' : ''}`}
            aria-label="按版本状态筛选"
            value={filters.version}
            onChange={(e) => onFiltersChange({ version: e.target.value as AdminUsersFilters['version'] })}
          >
            <option value="all">版本：全部</option>
            <option value="latest">已是最新</option>
            <option value="outdated_ota">OTA 待更新</option>
            <option value="outdated_native">底座待更新</option>
            <option value="pending_report">待上报</option>
          </select>

          <div className="au-popover-anchor">
            <button
              type="button"
              className={`au-trigger-btn${moreFilterCount > 0 || openPopover === 'more-filters' ? ' is-active' : ''}`}
              aria-expanded={openPopover === 'more-filters'}
              onClick={() => setOpenPopover((prev) => (prev === 'more-filters' ? null : 'more-filters'))}
            >
              <Sliders size={14} aria-hidden />
              <span>更多筛选</span>
              {moreFilterCount > 0 && <span className="au-trigger-count">{moreFilterCount}</span>}
            </button>

            {openPopover === 'more-filters' && (
              <div className="au-popover au-popover--left" role="dialog" aria-label="高级组合筛选">
                <div className="au-popover__head">
                  <strong>高级组合筛选</strong>
                  <button type="button" className="icon-button" aria-label="关闭更多筛选" onClick={() => setOpenPopover(null)}>
                    <X size={14} />
                  </button>
                </div>

                <label className="au-popover__field">
                  <span>AI 语音对话</span>
                  <select
                    className="au-select"
                    value={filters.hasConversation}
                    onChange={(e) => onFiltersChange({ hasConversation: e.target.value as AdminUsersFilters['hasConversation'] })}
                  >
                    <option value="all">全部</option>
                    <option value="yes">已使用 AI 对话</option>
                    <option value="no">未使用 AI 对话</option>
                  </select>
                </label>

                <label className="au-popover__field">
                  <span>AI 额度档位</span>
                  <select
                    className="au-select"
                    value={filters.quotaBucket}
                    onChange={(e) => onFiltersChange({ quotaBucket: e.target.value as AdminUsersFilters['quotaBucket'] })}
                  >
                    <option value="all">全部</option>
                    <option value="uninitialized">未激活新手赠送</option>
                    <option value="zero">余额耗尽 (0 分钟)</option>
                    <option value="low">低余额 (&lt; 5 分钟)</option>
                    <option value="mid">常规 (5-30 分钟)</option>
                    <option value="high">充裕 (&gt;= 30 分钟)</option>
                  </select>
                </label>

                <label className="au-popover__field">
                  <span>连续学习天数</span>
                  <select
                    className="au-select"
                    value={filters.streak}
                    onChange={(e) => onFiltersChange({ streak: e.target.value as AdminUsersFilters['streak'] })}
                  >
                    <option value="all">全部</option>
                    <option value="2_plus">连续 &gt;= 2 天</option>
                    <option value="7_plus">连续 &gt;= 7 天</option>
                    <option value="2_6">连续 2-6 天</option>
                    <option value="1">连续 1 天</option>
                    <option value="0">0 天</option>
                  </select>
                </label>

                <label className="au-popover__field">
                  <span>学习通知状态</span>
                  <select
                    className="au-select"
                    value={filters.reminder}
                    onChange={(e) => onFiltersChange({ reminder: e.target.value as AdminUsersFilters['reminder'] })}
                  >
                    <option value="all">全部</option>
                    <option value="on">已开启通知</option>
                    <option value="off">已关闭通知</option>
                    <option value="denied">系统权限未开</option>
                  </select>
                </label>

                <label className="au-popover__field">
                  <span>开屏问卷状态</span>
                  <select
                    className="au-select"
                    value={filters.survey}
                    onChange={(e) => onFiltersChange({ survey: e.target.value as AdminUsersFilters['survey'] })}
                  >
                    <option value="all">全部</option>
                    <option value="completed">已完成问卷</option>
                    <option value="skipped">已跳过问卷</option>
                    <option value="pending">待填写问卷</option>
                  </select>
                </label>

                <label className="au-popover__check">
                  <input
                    type="checkbox"
                    checked={filters.onlyNew}
                    onChange={(e) => onFiltersChange({ onlyNew: e.target.checked })}
                  />
                  <span>只看新注册未读用户</span>
                </label>
              </div>
            )}
          </div>
        </div>

        <div className="au-popover-anchor">
          <button
            type="button"
            className={`au-trigger-btn${openPopover === 'col-customizer' ? ' is-active' : ''}`}
            aria-expanded={openPopover === 'col-customizer'}
            onClick={() => setOpenPopover((prev) => (prev === 'col-customizer' ? null : 'col-customizer'))}
          >
            <Columns3 size={14} aria-hidden />
            <span>自定义列 ({colPrefs.visible.length + 1}/{COLUMN_DEFS.length - 1})</span>
          </button>

          {openPopover === 'col-customizer' && (
            <div className="au-popover au-popover--cols" role="dialog" aria-label="自定义展示列">
              <div className="au-popover__head">
                <strong>自定义展示列（支持拖拽调序）</strong>
                <button
                  type="button"
                  className="text-action"
                  onClick={() => {
                    updateColPrefs({
                      order: [...DEFAULT_MIDDLE_ORDER],
                      visible: [...DEFAULT_VISIBLE_MIDDLE],
                      preset: 'default',
                    })
                    showToast('已恢复默认列配置')
                  }}
                >
                  <RotateCcw size={13} />恢复默认
                </button>
              </div>

              <div>
                <div className="au-card__sub" style={{ marginBottom: 6 }}>快捷视图预设</div>
                <div className="au-preset-chips">
                  {COLUMN_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      className={`au-preset-chip${colPrefs.preset === preset.id ? ' is-active' : ''}`}
                      onClick={() => {
                        const rest = DEFAULT_MIDDLE_ORDER.filter((id) => !preset.columns.includes(id))
                        updateColPrefs({
                          order: [...preset.columns, ...rest],
                          visible: [...preset.columns],
                          preset: preset.id,
                        })
                      }}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="au-col-list">
                <div className="au-col-item is-pinned">
                  <label className="au-col-item__check">
                    <input type="checkbox" checked disabled />
                    <span>用户</span>
                  </label>
                  <span className="au-col-item__group">固定左列</span>
                </div>

                {colPrefs.order.map((id, idx) => {
                  const col = colMap.get(id)
                  if (!col) return null
                  const checked = colPrefs.visible.includes(id)
                  return (
                    <div
                      key={id}
                      className={`au-col-item${dragColId === id ? ' is-dragging' : ''}${dragOverColId === id ? ' is-drag-over' : ''}`}
                      draggable
                      onDragStart={() => setDragColId(id)}
                      onDragEnd={() => { setDragColId(null); setDragOverColId(null) }}
                      onDragOver={(e) => {
                        e.preventDefault()
                        if (dragColId && dragColId !== id) setDragOverColId(id)
                      }}
                      onDragLeave={() => setDragOverColId(null)}
                      onDrop={(e) => {
                        e.preventDefault()
                        setDragOverColId(null)
                        if (!dragColId || dragColId === id) return
                        const nextOrder = colPrefs.order.filter((x) => x !== dragColId)
                        const targetIdx = nextOrder.indexOf(id)
                        if (targetIdx === -1) return
                        nextOrder.splice(targetIdx, 0, dragColId)
                        updateColPrefs({ ...colPrefs, order: nextOrder, preset: 'custom' })
                        setDragColId(null)
                      }}
                    >
                      <span className="au-col-drag" aria-hidden><GripVertical size={14} /></span>
                      <label className="au-col-item__check">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            if (e.target.checked) {
                              updateColPrefs({
                                ...colPrefs,
                                visible: [...colPrefs.visible, id],
                                preset: 'custom',
                              })
                            } else {
                              if (colPrefs.visible.length <= 1) {
                                showToast('除用户列外，至少保留 1 个数据列')
                                return
                              }
                              updateColPrefs({
                                ...colPrefs,
                                visible: colPrefs.visible.filter((x) => x !== id),
                                preset: 'custom',
                              })
                            }
                          }}
                        />
                        <span>{col.label}</span>
                        <span className="au-col-item__group">{col.group}</span>
                      </label>
                      <div className="au-col-moves">
                        <button
                          type="button"
                          className="au-col-move-btn"
                          disabled={idx === 0}
                          aria-label={`上移 ${col.label}`}
                          onClick={() => {
                            const nextOrder = [...colPrefs.order]
                            ;[nextOrder[idx - 1], nextOrder[idx]] = [nextOrder[idx], nextOrder[idx - 1]]
                            updateColPrefs({ ...colPrefs, order: nextOrder, preset: 'custom' })
                          }}
                        >
                          <ChevronUp size={12} />
                        </button>
                        <button
                          type="button"
                          className="au-col-move-btn"
                          disabled={idx === colPrefs.order.length - 1}
                          aria-label={`下移 ${col.label}`}
                          onClick={() => {
                            const nextOrder = [...colPrefs.order]
                            ;[nextOrder[idx + 1], nextOrder[idx]] = [nextOrder[idx], nextOrder[idx + 1]]
                            updateColPrefs({ ...colPrefs, order: nextOrder, preset: 'custom' })
                          }}
                        >
                          <ChevronDown size={12} />
                        </button>
                      </div>
                    </div>
                  )
                })}

                <div className="au-col-item is-pinned">
                  <label className="au-col-item__check">
                    <input type="checkbox" checked disabled />
                    <span>操作</span>
                  </label>
                  <span className="au-col-item__group">固定右列</span>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {activeTags.length > 0 && (
        <div className="au-active-filters">
          <div className="au-filter-chips">
            {activeTags.map((tag) => (
              <span key={tag.key} className="au-filter-chip">
                <span>{tag.label}：</span>
                <strong>{tag.value}</strong>
                <button
                  type="button"
                  aria-label={`移除 ${tag.label} 筛选`}
                  onClick={() => {
                    if (tag.key === 'q') onFiltersChange({ q: '' })
                    else if (tag.key === 'onlyNew') onFiltersChange({ onlyNew: false })
                    else onFiltersChange({ [tag.key]: 'all' } as Partial<AdminUsersFilters>)
                  }}
                >
                  <X size={12} />
                </button>
              </span>
            ))}
            <button type="button" className="text-action" onClick={onResetFilters}>
              <RotateCcw size={13} />清空全部筛选
            </button>
          </div>
          <span className="au-pagination-info num">匹配 {filteredTotal} / {totalUsers} 位</span>
        </div>
      )}

      {error ? (
        <div style={{ padding: 20 }}>
          <ErrorState message={error} onRetry={refresh} />
        </div>
      ) : loading && !data ? (
        <div className="admin-list-loading"><Loader2 size={17} className="spin" aria-hidden />正在加载用户列表…</div>
      ) : items.length === 0 ? (
        <div className="admin-empty" style={{ padding: '40px 20px' }}>
          <p style={{ margin: '0 0 10px' }}>{hasFilters ? '没有匹配的用户' : '还没有注册用户'}</p>
          {hasFilters && (
            <button type="button" className="btn btn-outline btn-sm" onClick={onResetFilters}>
              清空全部筛选
            </button>
          )}
        </div>
      ) : (
        <div className="au-table-scroll">
          <table className="admin-users__table au-table" aria-label="用户明细列表">
            <thead>
              <tr>
                {activeColumns.map((col) => {
                  const stickyClass = col.pinned === 'left'
                    ? 'is-sticky-left'
                    : col.pinned === 'right'
                      ? 'is-sticky-right'
                      : undefined
                  if (!col.sortable || !col.sortKey) {
                    return <th key={col.id} className={stickyClass}>{col.label}</th>
                  }
                  const isSorted = sort.key === col.sortKey && sort.dir !== null
                  const SortIcon = isSorted ? (sort.dir === 'asc' ? ArrowUp : ArrowDown) : ArrowUpDown
                  return (
                    <th key={col.id} className={stickyClass}>
                      <button
                        type="button"
                        className={`au-sort-btn${isSorted ? ' is-sorted' : ''}`}
                        onClick={() => onSortChange(col.sortKey!)}
                      >
                        <span>{col.label}</span>
                        <SortIcon size={13} aria-hidden />
                      </button>
                    </th>
                  )
                })}
              </tr>
            </thead>
            <tbody>
              {items.map((u) => (
                <tr
                  key={u.user_id}
                  className={u.is_new ? 'is-new-user' : undefined}
                  title={u.nickname || undefined}
                  onClick={() => onOpenDetail(u)}
                >
                  {activeColumns.map((col) => {
                    const stickyClass = col.pinned === 'left'
                      ? 'is-sticky-left'
                      : col.pinned === 'right'
                        ? 'is-sticky-right'
                        : undefined
                    return (
                      <td key={col.id} className={stickyClass}>
                        {renderCell(col.id, u)}
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="au-table-footer">
        <span className="au-pagination-info num">
          {filteredTotal > 0 ? `第 ${startIdx}-${endIdx} 条，共 ${filteredTotal} 位用户` : '共 0 条记录'}
        </span>
        <div className="au-pagination-controls">
          <select
            className="au-page-size"
            aria-label="每页显示条数"
            value={pageSize}
            onChange={(e) => onPageSizeChange(Number(e.target.value))}
          >
            <option value={20}>20 条/页</option>
            <option value={50}>50 条/页</option>
            <option value={100}>100 条/页</option>
          </select>
          <div className="au-page-btns">
            <button
              type="button"
              className="au-page-btn"
              disabled={page <= 1}
              aria-label="上一页"
              onClick={() => onPageChange(page - 1)}
            >
              <ChevronLeft size={14} />
            </button>
            {buildPageNumbers(page, totalPages).map((p, idx) => (
              p === '...'
                ? <span key={`dots-${idx}`} className="au-pagination-info" style={{ padding: '0 4px' }}>…</span>
                : (
                  <button
                    key={p}
                    type="button"
                    className={`au-page-btn${p === page ? ' is-active' : ''}`}
                    onClick={() => onPageChange(p)}
                  >
                    {p}
                  </button>
                )
            ))}
            <button
              type="button"
              className="au-page-btn"
              disabled={page >= totalPages}
              aria-label="下一页"
              onClick={() => onPageChange(page + 1)}
            >
              <ChevronRight size={14} />
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

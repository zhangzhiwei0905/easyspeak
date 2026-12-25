import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ArrowRight,
  BarChart3,
  CalendarCheck2,
  Filter,
  Flame,
  RefreshCw,
  Table2,
  Tent,
  TrendingUp,
  UserPlus,
  UserX,
} from 'lucide-react'
import { LoadingDots, ErrorState } from '../States'
import { Confirm } from '../Toast'
import AdminCampPanel from '../AdminCampPanel'
import { adminApi } from '../../lib/adminApi'
import { useAdminApi } from '../../hooks/useAdminApi'
import { durationText } from '../../lib/format'
import { toast as showToast } from '../../lib/toast'
import type { AdminUser, AdminUsersAnalyticsResponse } from '../../types/admin'
import AdminAccountDeletionsTab from './AdminAccountDeletionsTab'
import AdminLearningFunnelTab from './AdminLearningFunnelTab'
import AdminUserDrawer from './AdminUserDrawer'
import AdminUserQuotaDialog from './AdminUserQuotaDialog'
import AdminUsersAnalyticsTab from './AdminUsersAnalyticsTab'
import AdminUsersTableTab from './AdminUsersTableTab'
import {
  DEFAULT_USER_FILTERS,
  type AdminUsersFilters,
  type AdminUsersSort,
  type AdminUsersSortKey,
} from './userColumns'
import { pct, shortMonthDay, userIdentity } from './userFormatters'

type WorkspaceTab = 'analytics' | 'funnel' | 'users' | 'camp' | 'deletions'

export default function AdminUsersWorkspace({ onUsersSeen }: { onUsersSeen?: () => void }) {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('analytics')
  const [deletionInitialReason, setDeletionInitialReason] = useState<string>('all')
  const [deletionFilterKey, setDeletionFilterKey] = useState(0)
  const [analyticsDays, setAnalyticsDays] = useState<7 | 14 | 30>(14)
  const [filters, setFilters] = useState<AdminUsersFilters>(DEFAULT_USER_FILTERS)
  const [sort, setSort] = useState<AdminUsersSort>({ key: null, dir: null })
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)
  const [listRefreshTick, setListRefreshTick] = useState(0)

  const [currentItems, setCurrentItems] = useState<AdminUser[]>([])
  const [inspectingUser, setInspectingUser] = useState<AdminUser | null>(null)
  const [adjustingQuota, setAdjustingQuota] = useState<AdminUser | null>(null)
  const [pendingDelete, setPendingDelete] = useState<AdminUser | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)

  const markedSeenRef = useRef(false)

  const { data: analytics, loading, error, refresh: refreshAnalytics } = useAdminApi<AdminUsersAnalyticsResponse>(
    () => adminApi.get<AdminUsersAnalyticsResponse>(`/admin/users/analytics?days=${analyticsDays}`),
    [analyticsDays],
  )

  useEffect(() => {
    if (!analytics || markedSeenRef.current) return
    const needsMark = (analytics.new_count ?? 0) > 0 || analytics.last_seen_at === null
    if (!needsMark) return
    markedSeenRef.current = true
    void adminApi.post('/admin/users/mark-seen', {})
      .then(() => { onUsersSeen?.() })
      .catch(() => { /* ignore mark-seen error */ })
  }, [analytics, onUsersSeen])

  const handleRefreshAll = () => {
    refreshAnalytics()
    setListRefreshTick((t) => t + 1)
  }

  const drillDownToUsers = useCallback((patch: Partial<AdminUsersFilters>, toastHint?: string) => {
    setFilters({ ...DEFAULT_USER_FILTERS, ...patch })
    setPage(1)
    setActiveTab('users')
    if (toastHint) showToast(toastHint)
  }, [])

  const openDeletions = useCallback((reason?: string) => {
    setDeletionInitialReason(reason || 'all')
    setDeletionFilterKey((k) => k + 1)
    setActiveTab('deletions')
  }, [])

  const updateFilters = useCallback((patch: Partial<AdminUsersFilters>) => {
    setFilters((prev) => ({ ...prev, ...patch }))
    setPage(1)
  }, [])

  const resetFilters = useCallback(() => {
    setFilters(DEFAULT_USER_FILTERS)
    setPage(1)
  }, [])

  const toggleSort = useCallback((key: AdminUsersSortKey) => {
    setSort((prev) => {
      if (prev.key !== key) return { key, dir: 'desc' }
      if (prev.dir === 'desc') return { key, dir: 'asc' }
      return { key: null, dir: null }
    })
    setPage(1)
  }, [])

  const removeUser = async () => {
    if (!pendingDelete || deletingId) return
    const target = pendingDelete
    setDeletingId(target.user_id)
    try {
      await adminApi.del(`/admin/users/${encodeURIComponent(target.user_id)}`)
      setPendingDelete(null)
      if (inspectingUser?.user_id === target.user_id) setInspectingUser(null)
      showToast(`已删除用户 ${userIdentity(target)}`)
      handleRefreshAll()
    } catch (e) {
      setPendingDelete(null)
      showToast(e instanceof Error ? e.message : '删除用户失败')
    } finally {
      setDeletingId(null)
    }
  }

  const drawerIndex = inspectingUser
    ? currentItems.findIndex((item) => item.user_id === inspectingUser.user_id)
    : -1

  if (loading && !analytics) return <LoadingDots />
  if (error && !analytics) return <ErrorState message={error} onRetry={refreshAnalytics} />
  if (!analytics) return null

  const dash = analytics.dashboard
  const totalDeleted = analytics.deletion_summary?.total_deleted ?? 0
  const newCount = analytics.new_count ?? 0
  const todayCount = analytics.today_count ?? 0
  const checkinPct = pct(dash.total_checkin_users, dash.total_users)
  const wauPct = pct(dash.active_7d, dash.total_users)
  const isCheckinPrevBizDay = dash.checkin_date !== dash.as_of_date

  const kpiCards: Array<{
    key: string
    tone: 'violet' | 'emerald' | 'amber' | 'blue'
    title: string
    badge: string
    hero: string
    unit: string
    meta: string
    foot: string
    icon: typeof UserPlus
    isActive: boolean
    onClick: () => void
  }> = [
    {
      key: 'reg',
      tone: 'violet',
      title: '新增注册',
      badge: '今日新增',
      hero: `+${dash.new_today}`,
      unit: '人',
      meta: `昨日 +${dash.new_yesterday} · 近 7 日 +${dash.new_7d} · 近 30 日 +${dash.new_30d}`,
      foot: `累计 ${dash.total_users} 位注册用户`,
      icon: UserPlus,
      isActive: activeTab === 'users' && filters.activity === 'registered_today',
      onClick: () => drillDownToUsers({ activity: 'registered_today' }, '已筛选：今日新增注册用户'),
    },
    {
      key: 'checkin',
      tone: 'emerald',
      title: '完成打卡',
      badge: isCheckinPrevBizDay ? `课程日 ${shortMonthDay(dash.checkin_date)}` : '今日已打卡',
      hero: `${dash.checked_in_today}`,
      unit: '人',
      meta: `昨日 ${dash.checked_in_yesterday} · 近 7 日 ${dash.checked_in_7d_users} 人`,
      foot: `累计打卡 ${dash.total_checkin_users} 人（${checkinPct}%）`,
      icon: CalendarCheck2,
      isActive: activeTab === 'users' && filters.activity === 'checked_in_today',
      onClick: () => drillDownToUsers({ activity: 'checked_in_today' }, '已筛选：今日已完成打卡用户'),
    },
    {
      key: 'streak',
      tone: 'amber',
      title: '连续在学习',
      badge: '连续 >=2 天',
      hero: `${dash.streak_2_plus_users}`,
      unit: '人',
      meta: `>=3 天 ${dash.streak_3_plus_users} 人 · >=7 天 ${dash.streak_7_plus_users} 人`,
      foot: `当前最长连续 ${dash.max_active_streak} 天`,
      icon: Flame,
      isActive: activeTab === 'users' && filters.streak === '2_plus',
      onClick: () => drillDownToUsers({ streak: '2_plus' }, '已筛选：连续学习 >=2 天用户'),
    },
    {
      key: 'active',
      tone: 'blue',
      title: '活跃学习',
      badge: '今日活跃',
      hero: `${dash.active_today}`,
      unit: '人',
      meta: `昨日 ${dash.active_yesterday} · 近 7 日 ${dash.active_7d} 人`,
      foot: `近 7 日活跃率 ${wauPct}%`,
      icon: TrendingUp,
      isActive: activeTab === 'users' && filters.activity === 'active_today',
      onClick: () => drillDownToUsers({ activity: 'active_today' }, '已筛选：今日活跃学习用户'),
    },
  ]

  return (
    <section className="au-workspace" aria-label="用户管理工作台">
      <div className="au-workspace__head">
        <div>
          <h1 className="admin-panel__title" style={{ fontSize: 21 }}>用户管理</h1>
          <p className="admin-panel__sub">
            共 {analytics.total} 位注册用户
            {todayCount > 0 ? ` · 今日新增 ${todayCount} 位` : ''}
            {totalDeleted > 0 ? ` · 累计注销 ${totalDeleted} 位` : ''}
            {` · 近 7 日活跃 ${dash.active_7d} 人（${wauPct}%），点击任意行可滑出查看详情与学习轨迹`}
          </p>
        </div>

        <div className="au-workspace__head-actions">
          {newCount > 0 && (
            <button
              type="button"
              className="au-new-pill"
              onClick={() => drillDownToUsers({ onlyNew: true }, `已筛选：自上次查看以来新增 ${newCount} 位用户`)}
            >
              <span className="au-new-pill__dot" aria-hidden />
              <span>新增 {newCount} 位用户</span>
              <span className="au-new-pill__cta">查看列表</span>
              <ArrowRight size={13} aria-hidden />
            </button>
          )}
          <button
            type="button"
            className="icon-button"
            aria-label="刷新用户数据"
            title="刷新"
            onClick={handleRefreshAll}
          >
            <RefreshCw size={16} className={loading ? 'spin' : undefined} />
          </button>
        </div>
      </div>

      {/* Compact 4-KPI Summary Strip */}
      <section className="au-kpi-strip" aria-label="用户运营看板">
        {kpiCards.map((card) => {
          const Icon = card.icon
          return (
            <button
              key={card.key}
              type="button"
              className={`au-kpi-card is-${card.tone}${card.isActive ? ' is-active' : ''}`}
              aria-pressed={card.isActive}
              onClick={card.onClick}
            >
              <div className="au-kpi-card__head">
                <span className="au-kpi-card__label"><Icon size={14} aria-hidden />{card.title}</span>
                <span className="au-kpi-card__badge">{card.badge}</span>
              </div>
              <div className="au-kpi-card__val num">
                <strong>{card.hero}</strong>
                <span>{card.unit}</span>
              </div>
              <div className="au-kpi-card__meta num">{card.meta}</div>
              <div className="au-kpi-card__foot">{card.foot}</div>
            </button>
          )
        })}
      </section>

      {/* Sub-view Navigation */}
      <div className="au-subnav-bar">
        <div className="au-subnav-tabs" role="tablist" aria-label="用户管理视图">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'analytics'}
            className={`au-subnav-tab${activeTab === 'analytics' ? ' is-active' : ''}`}
            onClick={() => setActiveTab('analytics')}
          >
            <BarChart3 size={15} aria-hidden />
            <span>运营分析</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'funnel'}
            className={`au-subnav-tab${activeTab === 'funnel' ? ' is-active' : ''}`}
            onClick={() => setActiveTab('funnel')}
          >
            <Filter size={15} aria-hidden />
            <span>学习漏斗</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'users'}
            className={`au-subnav-tab${activeTab === 'users' ? ' is-active' : ''}`}
            onClick={() => setActiveTab('users')}
          >
            <Table2 size={15} aria-hidden />
            <span>用户列表</span>
            <span className="au-subnav-tab__count num">{analytics.total}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'camp'}
            className={`au-subnav-tab${activeTab === 'camp' ? ' is-active' : ''}`}
            onClick={() => setActiveTab('camp')}
          >
            <Tent size={15} aria-hidden />
            <span>训练营</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'deletions'}
            className={`au-subnav-tab${activeTab === 'deletions' ? ' is-active' : ''}`}
            onClick={() => setActiveTab('deletions')}
          >
            <UserX size={15} aria-hidden />
            <span>注销记录</span>
            {totalDeleted > 0 && <span className="au-subnav-tab__count num">{totalDeleted}</span>}
          </button>
        </div>
        <div className="au-subnav-hint">
          {activeTab === 'camp'
            ? '可按期数切换训练营，搜索学员并查看每日/步骤级学习进度'
            : activeTab === 'deletions'
              ? '追踪自主注销账号的使用周期、流失原因与用户选填反馈'
              : '点击总览指标或图表任意维度，可自动筛选并跳转至用户列表'}
        </div>
      </div>

      {activeTab === 'analytics' && (
        <AdminUsersAnalyticsTab
          analytics={analytics}
          days={analyticsDays}
          onDaysChange={setAnalyticsDays}
          onDrillDown={drillDownToUsers}
          onOpenDeletions={openDeletions}
        />
      )}

      {activeTab === 'funnel' && <AdminLearningFunnelTab />}

      {activeTab === 'users' && (
        <AdminUsersTableTab
          filters={filters}
          sort={sort}
          page={page}
          pageSize={pageSize}
          latestAppVersion={dash.app_version}
          refreshTick={listRefreshTick}
          onFiltersChange={updateFilters}
          onResetFilters={resetFilters}
          onSortChange={toggleSort}
          onPageChange={setPage}
          onPageSizeChange={(nextSize) => { setPageSize(nextSize); setPage(1) }}
          onOpenDetail={setInspectingUser}
          onRequestAdjustQuota={setAdjustingQuota}
          onRequestDelete={setPendingDelete}
          onItemsLoaded={setCurrentItems}
        />
      )}

      {activeTab === 'camp' && <AdminCampPanel refreshTick={listRefreshTick} />}

      {activeTab === 'deletions' && (
        <AdminAccountDeletionsTab
          key={deletionFilterKey}
          initialReason={deletionInitialReason}
          refreshTick={listRefreshTick}
        />
      )}

      {inspectingUser && (
        <AdminUserDrawer
          user={inspectingUser}
          latestAppVersion={dash.app_version}
          hasPrev={drawerIndex > 0}
          hasNext={drawerIndex !== -1 && drawerIndex < currentItems.length - 1}
          onPrev={() => {
            if (drawerIndex > 0) setInspectingUser(currentItems[drawerIndex - 1])
          }}
          onNext={() => {
            if (drawerIndex !== -1 && drawerIndex < currentItems.length - 1) {
              setInspectingUser(currentItems[drawerIndex + 1])
            }
          }}
          onClose={() => setInspectingUser(null)}
          onRequestAdjustQuota={(target) => setAdjustingQuota(target)}
          onRequestDelete={(target) => setPendingDelete(target)}
        />
      )}

      {adjustingQuota && (
        <AdminUserQuotaDialog
          key={adjustingQuota.user_id}
          user={adjustingQuota}
          onClose={() => setAdjustingQuota(null)}
          onSaved={(res) => {
            const target = adjustingQuota
            setAdjustingQuota(null)
            if (inspectingUser?.user_id === target.user_id) {
              setInspectingUser({
                ...inspectingUser,
                balance_seconds: res.balance_seconds,
                quota_initialized: true,
              })
            }
            showToast(`已将 ${userIdentity(target)} 余额调整为 ${durationText(res.balance_seconds)}`)
            handleRefreshAll()
          }}
        />
      )}

      {pendingDelete && (
        <Confirm
          title="永久删除这个用户？"
          desc={(
            <>
              将删除 {userIdentity(pendingDelete)} 的学习记录、收藏、额度与对话数据，
              且无法恢复。已使用兑换码会保留核销记录。
            </>
          )}
          confirmText={deletingId ? '删除中…' : '永久删除'}
          onConfirm={() => void removeUser()}
          onCancel={() => {
            if (!deletingId) setPendingDelete(null)
          }}
        />
      )}
    </section>
  )
}

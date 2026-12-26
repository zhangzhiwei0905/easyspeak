import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Check, ChevronLeft, ChevronRight, Copy, Eye, Loader2, Lock, Plus, RefreshCw,
  RotateCcw, Search, Sparkles, Unlock, X,
} from 'lucide-react'
import { adminApi } from '../lib/adminApi'
import { toast } from '../lib/toast'
import { formatDateTime } from '../lib/format'
import { Confirm } from './Toast'
import { ErrorState, LoadingDots } from './States'
import AdminEChart, { type AdminChartOption, type AdminChartPalette } from './admin/AdminEChart'
import type {
  AdminCampCatalogItem,
  AdminCampCatalogResponse,
  AdminCampOrderItem,
  AdminCampOverview,
  AdminCampRedeemCodeItem,
  AdminCampSettings,
  AdminCampStudentDetail,
  AdminCampStudentItem,
  CampFreeOpenMode,
  CampReleaseStatus,
} from '../types/api'
import {
  formatCampScheduleTime,
  fromShanghaiDatetimeLocal,
  getCampFreeWindowState,
  toShanghaiDatetimeLocal,
} from '../lib/camp'

type SubTab = 'overview' | 'students' | 'orders' | 'codes' | 'settings'
type DrawerTab = 'days' | 'attempts' | 'roleplays' | 'funnel'

const STUDENT_PAGE_SIZE = 20

const STATUS_LABELS: Record<string, string> = {
  onboarding: '待开营',
  active: '学习中',
  finished: '已结营',
  expired: '已过期',
}

const STEP_LABELS_ZH: Record<string, string> = {
  goal: '定目标',
  baseline_speak: '基线口语',
  baseline_listen: '基线听力',
  lifesavers: '救命句',
  review: '复习巩固',
  learn: '核心表达',
  listen: '听力辨认',
  speak: '情景口语',
  roleplay: 'AI 实战演练',
  checkin: '每日打卡',
  weak_review: '薄弱复盘',
  final: '结营实战考核',
}

const FALLBACK_STEPS_BY_DAY: Record<number, string[]> = {
  0: ['goal', 'baseline_speak', 'baseline_listen', 'lifesavers'],
  1: ['review', 'learn', 'listen', 'speak', 'roleplay', 'checkin'],
  2: ['review', 'learn', 'listen', 'speak', 'roleplay', 'checkin'],
  3: ['review', 'learn', 'listen', 'speak', 'roleplay', 'checkin'],
  4: ['review', 'learn', 'listen', 'speak', 'roleplay', 'checkin'],
  5: ['review', 'learn', 'listen', 'speak', 'roleplay', 'checkin'],
  6: ['review', 'learn', 'listen', 'speak', 'roleplay', 'checkin'],
  7: ['weak_review', 'final', 'checkin'],
}

const FUNNEL_EVENT_LABELS_ZH: Record<string, string> = {
  camp_ad_viewed: '看到训练营广告',
  camp_ad_clicked: '点击训练营广告',
  camp_ad_dismissed: '关闭训练营广告',
  camp_landing_viewed: '访问训练营落地页',
  camp_enroll_clicked: '点击报名领取',
  camp_redeem_submitted: '提交训练营兑换码',
  camp_onboarding_step: '完成开营引导步骤',
  camp_day_opened: '打开当天课程',
  camp_step_entered: '进入学习步骤',
  camp_step_completed: '完成学习步骤',
  camp_lesson_exited: '退出课程学习',
  camp_card_shared: '分享打卡海报',
  camp_phrasebook_viewed: '查看随身句卡',
  camp_report_viewed: '查看结营报告',
}

function inputModeLabel(mode: string | null | undefined, skipped?: boolean): string {
  if (skipped || mode === 'skip') return '跳过'
  if (mode === 'voice') return '语音'
  if (mode === 'text') return '打字'
  return '作答'
}

function formatFunnelMeta(meta: Record<string, unknown>): string {
  const parts: string[] = []
  if (typeof meta.day === 'number') parts.push(`Day ${meta.day}`)
  if (typeof meta.camp_step === 'string' && meta.camp_step) {
    parts.push(STEP_LABELS_ZH[meta.camp_step] || meta.camp_step)
  }
  if (typeof meta.source === 'string' && meta.source) parts.push(`来源 ${meta.source}`)
  return parts.join(' · ')
}

function dayStatusLabel(status: 'completed' | 'in_progress' | 'not_started', stepsDone: number, stepsTotal: number, score: number | null, unlocked?: boolean): string {
  if (status === 'completed') return score != null ? `已打卡 · ${score}分` : '已打卡'
  if (status === 'in_progress') return `进行中 · ${stepsDone}/${stepsTotal} 步`
  if (unlocked === false) return '未解锁'
  return '未开始'
}

const RELEASE_STATUS_META: Record<CampReleaseStatus, { label: string; desc: string }> = {
  coming_soon: { label: '敬请期待', desc: '仅向已有训练营入口权限的用户预览 7 天课表，暂不可报名' },
  allowlist: { label: '白名单灰度', desc: '仅白名单内用户与已报名/持兑换码用户可见并参与' },
  public: { label: '全量开放', desc: '按下方限时免费窗口自动开放：未到开始时间展示倒计时预告，窗口内免费参与，结束后自动转为兑换码参与' },
  hidden: { label: '已隐藏', desc: '对所有前端用户隐藏（仅已报名学员后台可见记录）' },
}

const FREE_OPEN_MODE_META: Record<CampFreeOpenMode, { label: string; desc: string }> = {
  timed: { label: '定时限时免费', desc: '到点开放（默认 3 天内免费参与），到期自动切换为兑换码参与' },
  always_free: { label: '长期免费参与', desc: '不设截止时间，用户可直接免费参与' },
  redeem_only: { label: '仅兑换码参与', desc: '不开放免费名额，需输入训练营兑换码加入' },
}

function deriveReleaseStatus(s: Pick<AdminCampSettings, 'enabled' | 'public' | 'coming_soon' | 'release_status'>): CampReleaseStatus {
  if (s.release_status) return s.release_status
  if (!s.enabled) return 'hidden'
  if (s.public) return 'public'
  if (s.coming_soon) return 'coming_soon'
  return 'allowlist'
}

function fmtTime(raw: string | null) {
  if (!raw) return '—'
  return formatDateTime(raw).slice(0, 16)
}

export default function AdminCampPanel({ refreshTick = 0 }: { refreshTick?: number }) {
  const [catalog, setCatalog] = useState<AdminCampCatalogItem[]>([])
  const [activeSlug, setActiveSlug] = useState<string>('travel')
  const [tab, setTab] = useState<SubTab>('overview')
  const [overview, setOverview] = useState<AdminCampOverview | null>(null)
  const [students, setStudents] = useState<{
    items: AdminCampStudentItem[]
    total: number
    all_total?: number
    page?: number
    size?: number
    pages?: number
  } | null>(null)
  const [statusFilter, setStatusFilter] = useState<string>('all')
  const [studentSearch, setStudentSearch] = useState('')
  const [debouncedStudentSearch, setDebouncedStudentSearch] = useState('')
  const [studentPage, setStudentPage] = useState(1)
  const [orders, setOrders] = useState<{ items: AdminCampOrderItem[]; total: number } | null>(null)
  const [codes, setCodes] = useState<{ items: AdminCampRedeemCodeItem[]; total: number } | null>(null)
  const [codeFilter, setCodeFilter] = useState<'all' | 'unused' | 'used'>('all')
  const [settings, setSettings] = useState<AdminCampSettings | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Settings draft
  const [releaseDraft, setReleaseDraft] = useState<CampReleaseStatus>('allowlist')
  const [allowlistDraft, setAllowlistDraft] = useState('')
  const [freeOpenModeDraft, setFreeOpenModeDraft] = useState<CampFreeOpenMode>('always_free')
  const [freeStartDraft, setFreeStartDraft] = useState('')
  const [freeEndDraft, setFreeEndDraft] = useState('')
  const [savingSettings, setSavingSettings] = useState(false)

  // Code generation
  const [genCount, setGenCount] = useState('10')
  const [genBatch, setGenBatch] = useState('')
  const [genNote, setGenNote] = useState('')
  const [generating, setGenerating] = useState(false)
  const [generatedCodes, setGeneratedCodes] = useState<Array<{ code: string; batch: string | null }> | null>(null)
  const [copiedAll, setCopiedAll] = useState(false)

  // Student drawer
  const [selectedOpenid, setSelectedOpenid] = useState<string | null>(null)
  const [detail, setDetail] = useState<AdminCampStudentDetail | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [drawerTab, setDrawerTab] = useState<DrawerTab>('days')
  const [attemptDayFilter, setAttemptDayFilter] = useState<'all' | number>('all')
  const [actionBusy, setActionBusy] = useState(false)
  const [confirmReset, setConfirmReset] = useState(false)
  const prevRefreshTickRef = useRef(refreshTick)

  useEffect(() => {
    const delay = studentSearch.trim() ? 220 : 0
    const timer = window.setTimeout(() => {
      setDebouncedStudentSearch(studentSearch.trim())
      setStudentPage(1)
    }, delay)
    return () => window.clearTimeout(timer)
  }, [studentSearch])

  useEffect(() => {
    if (!selectedOpenid || confirmReset) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSelectedOpenid(null)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [confirmReset, selectedOpenid])

  const loadCatalog = useCallback(async () => {
    try {
      const res = await adminApi.get<Partial<AdminCampCatalogResponse>>('/admin/camp/catalog')
      if (Array.isArray(res?.items) && res.items.length > 0) {
        setCatalog(res.items)
      }
    } catch {
      /* Legacy environments or mocks without /catalog fallback smoothly to travel */
    }
  }, [])

  useEffect(() => {
    void loadCatalog()
  }, [loadCatalog])

  const slugQuery = `slug=${encodeURIComponent(activeSlug)}`

  const applySettingsToDraft = (res: AdminCampSettings) => {
    setSettings(res)
    setReleaseDraft(deriveReleaseStatus(res))
    setAllowlistDraft(res.allowlist)
    setFreeOpenModeDraft(res.free_open_mode ?? (res.price_cents === 0 ? 'always_free' : 'redeem_only'))
    setFreeStartDraft(toShanghaiDatetimeLocal(res.free_open_start_at))
    setFreeEndDraft(toShanghaiDatetimeLocal(res.free_open_end_at))
  }

  const loadTab = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      if (tab === 'overview') {
        setOverview(await adminApi.get<AdminCampOverview>(`/admin/camp/overview?days=30&${slugQuery}`))
      } else if (tab === 'students') {
        const statusParam = statusFilter !== 'all' ? `&status=${encodeURIComponent(statusFilter)}` : ''
        const qParam = debouncedStudentSearch ? `&q=${encodeURIComponent(debouncedStudentSearch)}` : ''
        setStudents(
          await adminApi.get(`/admin/camp/students?page=${studentPage}&size=${STUDENT_PAGE_SIZE}${statusParam}${qParam}&${slugQuery}`),
        )
      } else if (tab === 'orders') {
        setOrders(await adminApi.get(`/admin/camp/orders?page=1&size=50&${slugQuery}`))
      } else if (tab === 'codes') {
        setCodes(await adminApi.get(`/admin/camp/redeem-codes?page=1&size=50&status=${codeFilter}&${slugQuery}`))
      } else {
        const res = await adminApi.get<AdminCampSettings>(`/admin/camp/settings?${slugQuery}`)
        applySettingsToDraft(res)
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : '加载失败')
    } finally {
      setLoading(false)
    }
  }, [codeFilter, debouncedStudentSearch, slugQuery, statusFilter, studentPage, tab])

  useEffect(() => {
    void loadTab()
  }, [loadTab])

  useEffect(() => {
    if (prevRefreshTickRef.current === refreshTick) return
    prevRefreshTickRef.current = refreshTick
    if (refreshTick > 0) {
      void loadCatalog()
      void loadTab()
    }
  }, [loadCatalog, loadTab, refreshTick])

  const openStudent = async (openid: string) => {
    setSelectedOpenid(openid)
    setDrawerTab('days')
    setAttemptDayFilter('all')
    setDetailLoading(true)
    try {
      setDetail(await adminApi.get<AdminCampStudentDetail>(`/admin/camp/students/${encodeURIComponent(openid)}?${slugQuery}`))
    } catch (caught) {
      toast(caught instanceof Error ? caught.message : '加载学员详情失败')
      setSelectedOpenid(null)
    } finally {
      setDetailLoading(false)
    }
  }

  const runStudentAction = async (action: 'unlock_all' | 'lock_normal' | 'extend_window' | 'reset') => {
    if (!selectedOpenid || actionBusy) return
    setActionBusy(true)
    try {
      await adminApi.post(`/admin/camp/students/${encodeURIComponent(selectedOpenid)}/actions?${slugQuery}`, { action })
      toast('操作已生效')
      setConfirmReset(false)
      if (action === 'reset') {
        setSelectedOpenid(null)
        setDetail(null)
      } else {
        await openStudent(selectedOpenid)
      }
      await Promise.all([loadTab(), loadCatalog()])
    } catch (caught) {
      toast(caught instanceof Error ? caught.message : '操作失败')
    } finally {
      setActionBusy(false)
    }
  }

  const applyQuickFreeWindow = (days: number, fromStart = false) => {
    let baseMs = Date.now()
    if (fromStart && freeStartDraft) {
      const startIso = fromShanghaiDatetimeLocal(freeStartDraft)
      if (startIso) baseMs = new Date(startIso).getTime()
    }
    const startIso = new Date(baseMs).toISOString()
    const endIso = new Date(baseMs + days * 24 * 60 * 60 * 1000).toISOString()
    setFreeOpenModeDraft('timed')
    if (!fromStart) {
      setReleaseDraft('public')
      setFreeStartDraft(toShanghaiDatetimeLocal(startIso))
    } else if (!freeStartDraft) {
      setFreeStartDraft(toShanghaiDatetimeLocal(startIso))
    }
    setFreeEndDraft(toShanghaiDatetimeLocal(endIso))
  }

  const commitSettings = async () => {
    if (savingSettings) return
    let startUtc: string | null = null
    let endUtc: string | null = null
    if (freeOpenModeDraft === 'timed') {
      startUtc = freeStartDraft.trim() ? fromShanghaiDatetimeLocal(freeStartDraft) : null
      endUtc = freeEndDraft.trim() ? fromShanghaiDatetimeLocal(freeEndDraft) : null
      if (!startUtc && !endUtc) {
        toast('请设置限时免费开放的开始或结束时间')
        return
      }
      if ((freeStartDraft.trim() && !startUtc) || (freeEndDraft.trim() && !endUtc)) {
        toast('开放时间格式无效')
        return
      }
      if (startUtc && !endUtc) {
        endUtc = new Date(new Date(startUtc).getTime() + 3 * 24 * 60 * 60 * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z')
        setFreeEndDraft(toShanghaiDatetimeLocal(endUtc))
      }
      if (startUtc && endUtc && new Date(endUtc).getTime() <= new Date(startUtc).getTime()) {
        toast('限时免费结束时间必须晚于开始时间')
        return
      }
    }
    setSavingSettings(true)
    try {
      const updated = await adminApi.put<AdminCampSettings>(`/admin/camp/settings?${slugQuery}`, {
        slug: activeSlug,
        release_status: releaseDraft,
        enabled: releaseDraft !== 'hidden',
        public: releaseDraft === 'public',
        coming_soon: releaseDraft === 'coming_soon',
        allowlist: allowlistDraft,
        free_open_mode: freeOpenModeDraft,
        free_open_start_at: freeOpenModeDraft === 'timed' ? (startUtc ?? '') : '',
        free_open_end_at: freeOpenModeDraft === 'timed' ? (endUtc ?? '') : '',
      })
      applySettingsToDraft(updated)
      await loadCatalog()
      toast('训练营设置已保存')
    } catch (caught) {
      toast(caught instanceof Error ? caught.message : '保存失败')
    } finally {
      setSavingSettings(false)
    }
  }

  const generateCodes = async () => {
    const count = Number(genCount)
    if (!Number.isInteger(count) || count < 1 || count > 200) {
      toast('数量需在 1–200 之间')
      return
    }
    setGenerating(true)
    try {
      const res = await adminApi.post<{ count: number; codes: Array<{ code: string; batch: string | null }> }>(
        `/admin/camp/redeem-codes?${slugQuery}`,
        { slug: activeSlug, count, batch: genBatch.trim() || null, note: genNote.trim() || null },
      )
      setGeneratedCodes(res.codes)
      setCopiedAll(false)
      toast(`已生成 ${res.count} 个训练营兑换码`)
      await Promise.all([loadTab(), loadCatalog()])
    } catch (caught) {
      toast(caught instanceof Error ? caught.message : '生成失败')
    } finally {
      setGenerating(false)
    }
  }

  const copyAllCodes = async () => {
    if (!generatedCodes?.length) return
    try {
      await navigator.clipboard.writeText(generatedCodes.map((c) => c.code).join('\n'))
      setCopiedAll(true)
      toast('已复制全部明文码')
    } catch {
      toast('复制失败，请手动选中复制')
    }
  }

  const buildTrendChart = useMemo(() => {
    return (palette: AdminChartPalette): AdminChartOption => {
      const pts = overview?.daily ?? []
      return {
        tooltip: { trigger: 'axis' },
        legend: { data: ['报名', '打卡'], textStyle: { color: palette.textSecondary, fontSize: 12 } },
        grid: { left: 32, right: 16, top: 32, bottom: 26 },
        xAxis: {
          type: 'category',
          data: pts.map((p) => p.date.slice(5)),
          axisLabel: { color: palette.textMuted, fontSize: 11 },
          axisLine: { lineStyle: { color: palette.border } },
        },
        yAxis: {
          type: 'value',
          minInterval: 1,
          axisLabel: { color: palette.textMuted, fontSize: 11 },
          splitLine: { lineStyle: { color: palette.border } },
        },
        series: [
          {
            name: '报名',
            type: 'bar',
            data: pts.map((p) => p.enrolls),
            itemStyle: { color: palette.primary },
          },
          {
            name: '打卡',
            type: 'line',
            smooth: true,
            data: pts.map((p) => p.checkins),
            itemStyle: { color: palette.emerald },
          },
        ],
      }
    }
  }, [overview])

  const activeCatalogItem = catalog.find((c) => c.slug === activeSlug) ?? null

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <section className="admin-panel">
        <div className="admin-panel__head">
          <div>
            <h2 className="admin-panel__title">
              训练营运营与开放管理{activeCatalogItem ? ` · 第 ${activeCatalogItem.episode} 期 ${activeCatalogItem.short_title}` : ''}
            </h2>
            <p className="admin-panel__sub">
              {activeCatalogItem?.subtitle || '查看 7 天打卡营参与转化、学习进度、兑换码与限时开放配置'}
            </p>
          </div>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            onClick={() => {
              void loadCatalog()
              void loadTab()
            }}
          >
            <RefreshCw size={14} /> 刷新
          </button>
        </div>

        {catalog.length > 0 && (
          <div className="camp-admin-catalog" role="listbox" aria-label="选择训练营期数">
            {catalog.map((item) => {
              const stLabel = RELEASE_STATUS_META[item.settings.release_status]?.label || item.settings.release_status
              const winState = getCampFreeWindowState(item.settings)
              const startText = formatCampScheduleTime(item.settings.free_open_start_at)
              const accessLabel = item.settings.release_status === 'coming_soon'
                ? '待定时开放'
                : winState === 'scheduled' && startText
                  ? `定时开放 ${startText}`
                  : winState === 'open'
                    ? '限时免费中'
                    : winState === 'always_free'
                      ? '长期免费'
                      : '凭兑换码'
              return (
                <button
                  key={item.slug}
                  type="button"
                  role="option"
                  aria-selected={activeSlug === item.slug}
                  className={`camp-admin-catalog__card${activeSlug === item.slug ? ' is-active' : ''}`}
                  onClick={() => {
                    if (activeSlug !== item.slug) {
                      setActiveSlug(item.slug)
                      setStudentPage(1)
                      setSelectedOpenid(null)
                      setDetail(null)
                      setGeneratedCodes(null)
                    }
                  }}
                >
                  <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', fontSize: 11 }}>
                    <span style={{ fontWeight: 800 }}>第 {item.episode} 期 · {item.level_tag}</span>
                    <span className="camp-soon-pill">{stLabel}</span>
                  </div>
                  <div style={{ fontWeight: 800, fontSize: 14 }}>
                    {item.icon} {item.short_title}
                  </div>
                  <div className="hint" style={{ fontSize: 11 }}>
                    {accessLabel} · 学员 {item.stats.students_total} · 码 {item.stats.codes_unused}
                  </div>
                </button>
              )
            })}
          </div>
        )}

        <div className="camp-admin-subbar">
          <div className="admin-tabs admin-tabs--sub" role="tablist" aria-label="训练营管理分区">
            {([
              ['overview', '概览'],
              ['students', '学员'],
              ['orders', '订单'],
              ['codes', '兑换码'],
              ['settings', '设置'],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={tab === key}
                className={`admin-tab${tab === key ? ' is-active' : ''}`}
                onClick={() => setTab(key)}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="admin-library__search au-search-box camp-admin-search">
            <Search size={15} aria-hidden />
            <input
              aria-label="搜索训练营学员"
              placeholder="搜索手机号、邮箱、昵称、账号或场景"
              value={studentSearch}
              maxLength={80}
              onChange={(e) => {
                const next = e.target.value
                setStudentSearch(next)
                if (next.trim() && tab !== 'students') setTab('students')
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && tab !== 'students') setTab('students')
              }}
            />
            {studentSearch && (
              <button
                type="button"
                className="icon-button"
                aria-label="清空学员搜索"
                onClick={() => {
                  setStudentSearch('')
                  setDebouncedStudentSearch('')
                  setStudentPage(1)
                }}
              >
                <X size={14} />
              </button>
            )}
          </div>
        </div>
      </section>

      {loading && !overview && !students && !orders && !codes && !settings ? (
        <LoadingDots />
      ) : error ? (
        <ErrorState message={error} onRetry={() => void loadTab()} />
      ) : (
        <>
          {tab === 'overview' && overview && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 10 }}>
                <div className="admin-panel">
                  <div className="hint" style={{ fontSize: 12 }}>累计报名</div>
                  <strong style={{ fontSize: 24 }}>{overview.totals.enrolled}</strong>
                  <div className="hint" style={{ fontSize: 11 }}>
                    0元 {overview.by_channel.free} · 兑换码 {overview.by_channel.redeem}
                  </div>
                </div>
                <div className="admin-panel">
                  <div className="hint" style={{ fontSize: 12 }}>结营完课</div>
                  <strong style={{ fontSize: 24 }}>{overview.totals.finished}</strong>
                  <div className="hint" style={{ fontSize: 11 }}>通关 {overview.totals.passed} 人</div>
                </div>
                <div className="admin-panel">
                  <div className="hint" style={{ fontSize: 12 }}>兑换码使用</div>
                  <strong style={{ fontSize: 24 }}>{overview.codes.used} / {overview.codes.total}</strong>
                  <div className="hint" style={{ fontSize: 11 }}>已核销 / 总发放</div>
                </div>
              </div>

              <div className="admin-panel">
                <div className="admin-form__head" style={{ marginBottom: 10 }}>
                  <span>近 30 天转化漏斗（广告 → 报名 → Day0~7 → 通关）</span>
                </div>
                <div className="camp-admin-funnel">
                  {overview.funnel.map((step, i) => {
                    const maxCount = Math.max(1, ...overview.funnel.map((s) => s.count))
                    const width = Math.round((step.count / maxCount) * 100)
                    const prev = i > 0 ? overview.funnel[i - 1].count : step.count
                    const rate = i === 0 ? 100 : (prev > 0 ? Math.round((step.count / prev) * 100) : 0)
                    return (
                      <div key={step.key} className="camp-admin-funnel__row">
                        <span>{step.label}</span>
                        <div className="camp-admin-funnel__track">
                          <div className="camp-admin-funnel__fill" style={{ width: `${width}%`, opacity: 0.25 + 0.75 * (width / 100) }} />
                          <span className="camp-admin-funnel__num">{step.count}</span>
                        </div>
                        <span className="hint" style={{ textAlign: 'right' }}>
                          {i === 0 ? '基准' : `步转化 ${rate}%`}
                        </span>
                      </div>
                    )
                  })}
                </div>
              </div>

              <div className="admin-panel">
                <div className="admin-form__head" style={{ marginBottom: 8 }}><span>近 30 天每日报名与打卡</span></div>
                <AdminEChart buildOption={buildTrendChart} height={220} ariaLabel="近 30 天训练营报名与打卡趋势" />
              </div>
            </div>
          )}

          {tab === 'students' && students && (
            <div className="admin-panel">
              <div className="admin-form__head" style={{ marginBottom: 12, flexWrap: 'wrap', gap: 10 }}>
                <span>
                  学员列表（共 {students.total} 人
                  {students.all_total != null && students.all_total !== students.total ? ` / 全部 ${students.all_total} 人` : ''}）
                </span>
                <div className="admin-segment admin-segment--compact" role="tablist" aria-label="按学员状态筛选">
                  {([
                    ['all', '全部'],
                    ['onboarding', '待开营'],
                    ['active', '学习中'],
                    ['finished', '已结营'],
                    ['expired', '已过期'],
                  ] as const).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      className={`admin-segment__btn${statusFilter === val ? ' is-active' : ''}`}
                      onClick={() => {
                        setStatusFilter(val)
                        setStudentPage(1)
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {students.items.length === 0 ? (
                <div className="admin-empty">
                  {debouncedStudentSearch || statusFilter !== 'all' ? (
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>
                      <span>未找到匹配的学员</span>
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        onClick={() => {
                          setStudentSearch('')
                          setDebouncedStudentSearch('')
                          setStatusFilter('all')
                          setStudentPage(1)
                        }}
                      >
                        清空筛选
                      </button>
                    </div>
                  ) : (
                    '暂无学员报名记录'
                  )}
                </div>
              ) : (
                <>
                  <div className="admin-users__scroll">
                    <table className="admin-users__table">
                      <thead>
                        <tr>
                          <th>用户</th>
                          <th>渠道</th>
                          <th>场景方向</th>
                          <th>状态</th>
                          <th>学习进度</th>
                          <th>基线 / 结营</th>
                          <th>最近活跃</th>
                          <th>操作</th>
                        </tr>
                      </thead>
                      <tbody>
                        {students.items.map((st) => {
                          const hasStepInfo = st.current_day_steps_done != null && st.current_day_steps_total != null
                          const destText = st.destination_zh || (st.destination === 'undecided' ? '还没确定' : (st.destination || '—'))
                          return (
                            <tr key={st.openid} style={{ cursor: 'pointer' }} onClick={() => void openStudent(st.openid)}>
                              <td>
                                <div style={{ fontWeight: 700 }}>{st.nickname}</div>
                                <div className="hint mono" style={{ fontSize: 11 }}>
                                  {st.account_label}
                                  {st.phone && st.phone !== st.account_label ? ` · ${st.phone}` : ''}
                                  {st.email && st.email !== st.account_label ? ` · ${st.email}` : ''}
                                </div>
                              </td>
                              <td>{st.channel === 'redeem' ? '兑换码' : '0元领取'}</td>
                              <td>{destText}</td>
                              <td>
                                <span className={`camp-status-pill is-${st.status}`}>
                                  {STATUS_LABELS[st.status] || st.status}
                                </span>
                                {st.unlock_all && <span className="hint" style={{ fontSize: 11, marginLeft: 4 }}>全解锁</span>}
                              </td>
                              <td>
                                <div style={{ fontWeight: 600 }}>
                                  已完成 {st.completed_days}/7 天 · Day {st.current_day}
                                  {hasStepInfo ? ` (${st.current_day_steps_done}/${st.current_day_steps_total} 步)` : ''}
                                </div>
                                {st.days_summary && st.days_summary.length > 0 && (
                                  <div className="camp-day-dots" aria-label="每日完成情况">
                                    {st.days_summary.map((ds) => (
                                      <span
                                        key={ds.day}
                                        className={`camp-day-dot is-${ds.status}`}
                                        title={`Day ${ds.day}：${dayStatusLabel(ds.status, ds.steps_done, ds.steps_total, ds.score)}`}
                                      >
                                        D{ds.day}
                                      </span>
                                    ))}
                                  </div>
                                )}
                              </td>
                              <td className="num">{st.baseline_score ?? '—'} / {st.final_score ?? '—'}</td>
                              <td className="mono" style={{ fontSize: 12 }}>{fmtTime(st.last_active_at)}</td>
                              <td>
                                <button
                                  type="button"
                                  className="text-action"
                                  aria-label={`查看 ${st.nickname} 学习进度`}
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    void openStudent(st.openid)
                                  }}
                                >
                                  <Eye size={14} />
                                  <span>查看进度</span>
                                </button>
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                  {(students.pages ?? 1) > 1 && (
                    <div className="camp-admin-pager">
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        disabled={studentPage <= 1 || loading}
                        onClick={() => setStudentPage((p) => Math.max(1, p - 1))}
                      >
                        <ChevronLeft size={14} /> 上一页
                      </button>
                      <span className="hint num">
                        第 {students.page ?? studentPage} / {students.pages} 页
                      </span>
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        disabled={studentPage >= (students.pages ?? 1) || loading}
                        onClick={() => setStudentPage((p) => p + 1)}
                      >
                        下一页 <ChevronRight size={14} />
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {tab === 'orders' && orders && (
            <div className="admin-panel">
              <div className="admin-form__head" style={{ marginBottom: 12 }}>
                <span>订单记录（共 {orders.total} 笔）</span>
              </div>
              {orders.items.length === 0 ? (
                <div className="admin-empty">暂无订单</div>
              ) : (
                <div className="admin-users__scroll">
                  <table className="admin-users__table">
                    <thead>
                      <tr>
                        <th>订单号</th>
                        <th>用户</th>
                        <th>渠道</th>
                        <th>兑换码</th>
                        <th>平台</th>
                        <th>创建时间</th>
                      </tr>
                    </thead>
                    <tbody>
                      {orders.items.map((o) => (
                        <tr key={o.order_no}>
                          <td className="mono">{o.order_no}</td>
                          <td>{o.user.nickname} <span className="hint mono">{o.user.account_label}</span></td>
                          <td>{o.channel === 'redeem' ? '兑换码加入' : '限时免费参与'}</td>
                          <td className="mono">{o.redeem_code_masked || '—'}</td>
                          <td>{o.client_platform || '—'}</td>
                          <td>{fmtTime(o.created_at)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {tab === 'codes' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="admin-panel admin-form">
                <div className="admin-form__head">
                  <span>生成训练营兑换码（CAMP- 开头 · {activeCatalogItem ? activeCatalogItem.title : activeSlug}）</span>
                </div>
                <div className="admin-redeem__form">
                  <label className="admin-field">
                    <span className="admin-field__label">数量（1–200）</span>
                    <input className="admin-input" type="number" value={genCount} onChange={(e) => setGenCount(e.target.value)} />
                  </label>
                  <label className="admin-field">
                    <span className="admin-field__label">批次（可选）</span>
                    <input className="admin-input" value={genBatch} placeholder="如 pilot-1" onChange={(e) => setGenBatch(e.target.value)} />
                  </label>
                  <label className="admin-field">
                    <span className="admin-field__label">备注（可选）</span>
                    <input className="admin-input" value={genNote} placeholder="说明用途" onChange={(e) => setGenNote(e.target.value)} />
                  </label>
                </div>
                <div>
                  <button type="button" className="btn btn-primary" disabled={generating} onClick={() => void generateCodes()}>
                    {generating ? <Loader2 size={14} className="spin" /> : <Plus size={14} />} 生成训练营兑换码
                  </button>
                </div>
              </div>

              {generatedCodes && (
                <div className="card card--md">
                  <div className="admin-form__head">
                    <span>本次生成（{generatedCodes.length} 个 · 明文仅展示一次）</span>
                    <button type="button" className="btn btn-outline btn-sm" onClick={() => void copyAllCodes()}>
                      {copiedAll ? <Check size={14} /> : <Copy size={14} />} 复制全部
                    </button>
                  </div>
                  <div className="admin-redeem__codes">
                    {generatedCodes.map((c) => (
                      <div key={c.code} className="admin-redeem__code">
                        <span className="mono">{c.code}</span>
                        <span className="hint" style={{ fontSize: 12 }}>{c.batch || '—'}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {codes && (
                <div className="admin-panel">
                  <div className="admin-form__head" style={{ marginBottom: 10 }}>
                    <span>兑换码记录（共 {codes.total} 个）</span>
                    <div className="admin-segment admin-segment--compact">
                      {([['all', '全部'], ['unused', '未使用'], ['used', '已使用']] as const).map(([v, l]) => (
                        <button
                          key={v}
                          type="button"
                          className={`admin-segment__btn${codeFilter === v ? ' is-active' : ''}`}
                          onClick={() => setCodeFilter(v)}
                        >
                          {l}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="admin-users__scroll">
                    <table className="admin-users__table">
                      <thead>
                        <tr>
                          <th>兑换码</th>
                          <th>批次</th>
                          <th>使用者</th>
                          <th>使用时间</th>
                          <th>生成时间</th>
                        </tr>
                      </thead>
                      <tbody>
                        {codes.items.map((item, idx) => (
                          <tr key={idx}>
                            <td className="mono">{item.code_masked}</td>
                            <td>{item.batch || '—'}</td>
                            <td className="mono">{item.used_by || '—'}</td>
                            <td>{fmtTime(item.used_at)}</td>
                            <td>{fmtTime(item.created_at)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === 'settings' && settings && (
            <div className="admin-panel" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                <div>
                  <strong style={{ fontSize: 15 }}>
                    {settings.icon ? `${settings.icon} ` : ''}{settings.title}
                  </strong>
                  <div className="hint" style={{ fontSize: 12 }}>
                    内容版本：{settings.content_version}
                  </div>
                </div>
              </div>

              <div>
                <div className="admin-field__label" style={{ marginBottom: 6 }}>发布状态（release_status）</div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 8 }}>
                  {(['coming_soon', 'allowlist', 'public', 'hidden'] as const).map((statusKey) => {
                    const meta = RELEASE_STATUS_META[statusKey]
                    const checked = releaseDraft === statusKey
                    return (
                      <div
                        key={statusKey}
                        className="camp-card--flat"
                        style={{
                          padding: 10,
                          cursor: 'pointer',
                          borderColor: checked ? 'var(--color-primary)' : undefined,
                          background: checked ? 'var(--tint-primary)' : undefined,
                        }}
                        onClick={() => setReleaseDraft(statusKey)}
                      >
                        <div className="row" style={{ gap: 6, alignItems: 'center' }}>
                          <input
                            type="radio"
                            name="camp_release_status"
                            value={statusKey}
                            aria-label={`发布状态 ${statusKey}`}
                            checked={checked}
                            onChange={() => setReleaseDraft(statusKey)}
                          />
                          <strong style={{ fontSize: 13 }}>{meta.label}</strong>
                        </div>
                        <div className="hint" style={{ fontSize: 11, marginTop: 4 }}>{meta.desc}</div>
                      </div>
                    )
                  })}
                </div>
                {releaseDraft === 'public' && (
                  <div className="hint" style={{ fontSize: 12, marginTop: 6, color: 'var(--color-warning, #b45309)' }}>
                    提示：点击「保存设置」后，将按下方限时开放规则对所有注册用户生效。
                  </div>
                )}
              </div>

              <div>
                <div className="admin-field__label" style={{ marginBottom: 6 }}>参与方式与限时开放</div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 8 }}>
                  {(['timed', 'always_free', 'redeem_only'] as const).map((modeKey) => {
                    const meta = FREE_OPEN_MODE_META[modeKey]
                    const checked = freeOpenModeDraft === modeKey
                    return (
                      <div
                        key={modeKey}
                        className="camp-card--flat"
                        style={{
                          padding: 10,
                          cursor: 'pointer',
                          borderColor: checked ? 'var(--color-primary)' : undefined,
                          background: checked ? 'var(--tint-primary)' : undefined,
                        }}
                        onClick={() => setFreeOpenModeDraft(modeKey)}
                      >
                        <div className="row" style={{ gap: 6, alignItems: 'center' }}>
                          <input
                            type="radio"
                            name="camp_free_open_mode"
                            value={modeKey}
                            aria-label={`参与方式 ${modeKey}`}
                            checked={checked}
                            onChange={() => setFreeOpenModeDraft(modeKey)}
                          />
                          <strong style={{ fontSize: 13 }}>{meta.label}</strong>
                        </div>
                        <div className="hint" style={{ fontSize: 11, marginTop: 4 }}>{meta.desc}</div>
                      </div>
                    )
                  })}
                </div>
              </div>

              {freeOpenModeDraft === 'timed' && (
                <div className="camp-card--flat" style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>
                    <label className="admin-field">
                      <span className="admin-field__label">开放开始时间（上海时间）</span>
                      <input
                        className="admin-input"
                        type="datetime-local"
                        aria-label="开放开始时间"
                        value={freeStartDraft}
                        onChange={(e) => setFreeStartDraft(e.target.value)}
                      />
                    </label>
                    <label className="admin-field">
                      <span className="admin-field__label">限时免费结束时间（上海时间）</span>
                      <input
                        className="admin-input"
                        type="datetime-local"
                        aria-label="限时免费结束时间"
                        value={freeEndDraft}
                        onChange={(e) => setFreeEndDraft(e.target.value)}
                      />
                    </label>
                  </div>
                  <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={() => applyQuickFreeWindow(3, false)}
                    >
                      立即开放 3 天免费
                    </button>
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={() => applyQuickFreeWindow(3, true)}
                    >
                      设为开始后 3 天
                    </button>
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={() => applyQuickFreeWindow(7, true)}
                    >
                      设为开始后 7 天
                    </button>
                  </div>
                  <div className="hint" style={{ fontSize: 12 }}>
                    未填写结束时间时，保存会自动按开始时间后 3 天计算；到期后自动切换为仅支持兑换码加入。
                  </div>
                </div>
              )}

              <label className="admin-field">
                <span className="admin-field__label">白名单（每行或逗号分隔一个：openid / 邮箱 / 手机号尾号）</span>
                <textarea
                  className="admin-textarea"
                  rows={4}
                  value={allowlistDraft}
                  onChange={(e) => setAllowlistDraft(e.target.value)}
                />
              </label>

              {settings.disclaimer_zh && (
                <div className="camp-disclaimer-box">{settings.disclaimer_zh}</div>
              )}

              <div>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={savingSettings}
                  onClick={() => void commitSettings()}
                >
                  {savingSettings ? '保存中…' : '保存设置'}
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {selectedOpenid && (() => {
        const studentItems = students?.items ?? []
        const drawerIndex = studentItems.findIndex((item) => item.openid === selectedOpenid)
        const hasPrev = drawerIndex > 0
        const hasNext = drawerIndex !== -1 && drawerIndex < studentItems.length - 1

        const computedDays = detail?.days.map((d) => {
          const reqKeys = d.required_steps ?? FALLBACK_STEPS_BY_DAY[d.day] ?? Object.keys(d.steps)
          const stepsDetail = d.steps_detail ?? reqKeys.map((k) => {
            const val = d.steps[k]
            return {
              key: k,
              label: STEP_LABELS_ZH[k] || k,
              done: k in d.steps,
              done_at: val?.done_at ?? null,
              score: val?.score ?? null,
            }
          })
          const doneCnt = d.steps_done ?? stepsDetail.filter((s) => s.done).length
          const totalCnt = d.steps_total ?? stepsDetail.length
          const st: 'completed' | 'in_progress' | 'not_started' = d.status
            ?? (d.completed_at ? 'completed' : (doneCnt > 0 || d.started_at ? 'in_progress' : 'not_started'))
          return { ...d, stepsDetail, doneCnt, totalCnt, st }
        }) ?? []

        const fallbackTotalStepsDone = computedDays.reduce((acc, d) => acc + d.doneCnt, 0)
        const fallbackTotalSteps = computedDays.reduce((acc, d) => acc + d.totalCnt, 0)
        const fallbackCompletedDays = computedDays.filter((d) => d.day >= 1 && d.st === 'completed').length
        const fallbackDay0Done = computedDays.some((d) => d.day === 0 && d.st === 'completed')
        const dayScores = computedDays
          .filter((d) => d.day >= 1 && d.st === 'completed' && d.score != null)
          .map((d) => Number(d.score))
        const fallbackAvgScore = dayScores.length > 0
          ? Math.round(dayScores.reduce((a, b) => a + b, 0) / dayScores.length)
          : null

        const summary = detail?.summary ?? {
          completed_days: fallbackCompletedDays,
          day0_completed: fallbackDay0Done,
          current_day: computedDays.find((d) => d.st !== 'completed')?.day ?? 7,
          total_steps_done: fallbackTotalStepsDone,
          total_steps: fallbackTotalSteps,
          total_attempts: detail?.attempts.length ?? 0,
          total_roleplays: detail?.roleplays.length ?? 0,
          avg_day_score: fallbackAvgScore,
          days_left: null,
        }
        const totalStepPct = summary.total_steps > 0
          ? Math.round((summary.total_steps_done / summary.total_steps) * 100)
          : 0
        const attemptDays = Array.from(new Set((detail?.attempts ?? []).map((a) => a.day))).sort((a, b) => a - b)
        const filteredAttempts = attemptDayFilter === 'all'
          ? (detail?.attempts ?? [])
          : (detail?.attempts ?? []).filter((a) => a.day === attemptDayFilter)

        return (
          <>
            <div className="au-drawer-backdrop" onClick={() => setSelectedOpenid(null)} aria-hidden />
            <aside
              className="au-drawer"
              role="dialog"
              aria-modal="true"
              aria-label="学员详情"
            >
              <div className="au-drawer__head">
                <div className="au-drawer__top">
                  <div>
                    <div className="au-drawer__title-row">
                      <h2>{detail?.user.nickname || selectedOpenid}</h2>
                      {detail && (
                        <span className={`camp-status-pill is-${detail.enrollment.status}`}>
                          {STATUS_LABELS[detail.enrollment.status] || detail.enrollment.status}
                        </span>
                      )}
                      {detail?.enrollment.unlock_all && (
                        <span className="admin-pill is-published">全解锁</span>
                      )}
                    </div>
                    {detail && (
                      <p className="au-drawer__sub">
                        {detail.user.account_label}
                        {detail.user.phone && detail.user.phone !== detail.user.account_label ? ` · ${detail.user.phone}` : ''}
                        {detail.user.email && detail.user.email !== detail.user.account_label ? ` · ${detail.user.email}` : ''}
                        {` · ${detail.enrollment.channel === 'redeem' ? '兑换码' : '0元领取'}`}
                        {` · ${detail.camp?.context_label_zh || '目的地'}：${detail.enrollment.destination_zh || (detail.enrollment.destination === 'undecided' ? '还没确定' : (detail.enrollment.destination || '—'))}`}
                        {detail.enrollment.expires_on ? ` · 营期至 ${detail.enrollment.expires_on}` : ''}
                      </p>
                    )}
                  </div>
                  <button type="button" className="icon-button" aria-label="关闭详情" onClick={() => setSelectedOpenid(null)}>
                    <X size={18} />
                  </button>
                </div>

                <div className="au-drawer__actions">
                  <div className="au-drawer__pager">
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      disabled={!hasPrev}
                      onClick={() => { if (hasPrev) void openStudent(studentItems[drawerIndex - 1].openid) }}
                    >
                      <ChevronLeft size={14} /> 上一位
                    </button>
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      disabled={!hasNext}
                      onClick={() => { if (hasNext) void openStudent(studentItems[drawerIndex + 1].openid) }}
                    >
                      下一位 <ChevronRight size={14} />
                    </button>
                  </div>
                  {detail && (
                    <div className="au-drawer__pager">
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        disabled={actionBusy}
                        onClick={() => void runStudentAction(detail.enrollment.unlock_all ? 'lock_normal' : 'unlock_all')}
                      >
                        {detail.enrollment.unlock_all ? <Lock size={13} /> : <Unlock size={13} />}
                        {detail.enrollment.unlock_all ? '恢复按日解锁' : '解锁全部天数'}
                      </button>
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        disabled={actionBusy}
                        onClick={() => void runStudentAction('extend_window')}
                      >
                        <Sparkles size={13} /> 延长 3 天
                      </button>
                      <button
                        type="button"
                        className="btn btn-outline btn-sm is-danger"
                        disabled={actionBusy}
                        onClick={() => setConfirmReset(true)}
                      >
                        <RotateCcw size={13} /> 重置学员
                      </button>
                    </div>
                  )}
                </div>
              </div>

              <div className="au-drawer__tabs" role="tablist" aria-label="学员详情分区">
                {([
                  ['days', '每日进度'],
                  ['attempts', `作答记录 (${detail?.attempts.length ?? 0})`],
                  ['roleplays', `角色扮演 (${detail?.roleplays.length ?? 0})`],
                  ['funnel', `埋点轨迹 (${detail?.funnel_timeline.length ?? 0})`],
                ] as const).map(([k, l]) => (
                  <button
                    key={k}
                    type="button"
                    role="tab"
                    aria-selected={drawerTab === k}
                    className={`au-drawer__tab${drawerTab === k ? ' is-active' : ''}`}
                    onClick={() => setDrawerTab(k)}
                  >
                    {l}
                  </button>
                ))}
              </div>

              <div className="au-drawer__body">
                {detailLoading || !detail ? (
                  <LoadingDots />
                ) : (
                  <>
                    <div className="camp-drawer-kpis">
                      <div className="camp-drawer-kpi">
                        <span>已完课天数</span>
                        <strong className="num">{summary.completed_days} / 7 天</strong>
                        <small>{summary.day0_completed ? 'Day 0 已开营' : 'Day 0 未完成'}</small>
                      </div>
                      <div className="camp-drawer-kpi">
                        <span>总步骤进度</span>
                        <strong className="num">{summary.total_steps_done} / {summary.total_steps}</strong>
                        <div className="camp-progress-track" aria-hidden>
                          <i style={{ width: `${totalStepPct}%` }} />
                        </div>
                      </div>
                      <div className="camp-drawer-kpi">
                        <span>基线 → 结营</span>
                        <strong className="num">
                          {detail.enrollment.baseline?.score ?? '—'} → {detail.enrollment.final?.total ?? '—'}
                        </strong>
                        <small>{summary.avg_day_score != null ? `打卡均分 ${summary.avg_day_score}` : '暂无打卡均分'}</small>
                      </div>
                      <div className="camp-drawer-kpi">
                        <span>作答与实战</span>
                        <strong className="num">{summary.total_attempts} / {summary.total_roleplays}</strong>
                        <small>作答次数 / 演练次数</small>
                      </div>
                    </div>

                    {drawerTab === 'days' && (
                      <div className="camp-progress-list">
                        {computedDays.map((d) => {
                          const pct = d.totalCnt > 0 ? Math.round((d.doneCnt / d.totalCnt) * 100) : 0
                          return (
                            <article key={d.day} className={`camp-progress-day is-${d.st}`}>
                              <div className="camp-progress-day__head">
                                <div>
                                  <strong>Day {d.day} · {d.title}</strong>
                                  <div className="hint" style={{ fontSize: 11, marginTop: 2 }}>
                                    {d.started_at ? `开始 ${fmtTime(d.started_at)}` : '尚未开始'}
                                    {d.completed_at ? ` · 完成 ${fmtTime(d.completed_at)}` : ''}
                                    {(d.attempt_count ?? 0) > 0 ? ` · 作答 ${d.attempt_count} 次` : ''}
                                    {(d.roleplay_count ?? 0) > 0 ? ` · 演练 ${d.roleplay_count} 次` : ''}
                                  </div>
                                </div>
                                <span className={`camp-progress-badge is-${d.st}`}>
                                  {dayStatusLabel(d.st, d.doneCnt, d.totalCnt, d.score, d.unlocked)}
                                </span>
                              </div>
                              <div className="camp-progress-track" aria-hidden>
                                <i style={{ width: `${pct}%` }} />
                              </div>
                              <div className="camp-step-chips">
                                {d.stepsDetail.map((step) => (
                                  <span key={step.key} className={`camp-step-chip${step.done ? ' is-done' : ''}`}>
                                    {step.done && <Check size={11} aria-hidden />}
                                    <span>{step.label}</span>
                                    {step.score != null && <b className="num">{step.score}</b>}
                                  </span>
                                ))}
                              </div>
                            </article>
                          )
                        })}
                      </div>
                    )}

                    {drawerTab === 'attempts' && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                        {attemptDays.length > 1 && (
                          <div className="camp-attempt-filters">
                            <button
                              type="button"
                              className={`admin-segment__btn${attemptDayFilter === 'all' ? ' is-active' : ''}`}
                              onClick={() => setAttemptDayFilter('all')}
                            >
                              全部
                            </button>
                            {attemptDays.map((dNum) => (
                              <button
                                key={dNum}
                                type="button"
                                className={`admin-segment__btn${attemptDayFilter === dNum ? ' is-active' : ''}`}
                                onClick={() => setAttemptDayFilter(dNum)}
                              >
                                Day {dNum}
                              </button>
                            ))}
                          </div>
                        )}
                        {filteredAttempts.length === 0 ? (
                          <div className="admin-empty">暂无作答记录</div>
                        ) : filteredAttempts.map((a) => (
                          <article key={a.id} className="camp-attempt-card">
                            <div className="camp-attempt-card__head">
                              <div className="camp-attempt-card__tags">
                                <strong>Day {a.day}</strong>
                                <span className="camp-step-chip is-done">{a.step_label || STEP_LABELS_ZH[a.step] || a.step}</span>
                                <span className="camp-mode-pill">{inputModeLabel(a.input_mode, a.skipped)}</span>
                              </div>
                              <div className="camp-attempt-card__right">
                                <span className="num" style={{ fontWeight: 700 }}>
                                  {a.skipped ? '跳过' : (a.score != null ? `${a.score} 分` : (a.correct ? '正确' : '待加强'))}
                                </span>
                                <span className="hint mono">{fmtTime(a.created_at)}</span>
                              </div>
                            </div>
                            {a.prompt_zh && <div className="camp-attempt-card__prompt">{a.prompt_zh}</div>}
                            {a.transcript && <div className="camp-attempt-card__transcript">“{a.transcript}”</div>}
                          </article>
                        ))}
                      </div>
                    )}

                    {drawerTab === 'roleplays' && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                        {detail.roleplays.length === 0 ? (
                          <div className="admin-empty">暂无角色扮演会话</div>
                        ) : detail.roleplays.map((rp) => {
                          const taskEntries = Object.entries(rp.tasks ?? {})
                          return (
                            <article key={rp.id} className="camp-attempt-card">
                              <div className="camp-attempt-card__head">
                                <div className="camp-attempt-card__tags">
                                  <strong>Day {rp.day}</strong>
                                  <span className={`camp-progress-badge is-${rp.passed ? 'completed' : 'in_progress'}`}>
                                    {rp.passed ? '已通过' : (rp.status === 'completed' ? '已完成' : '进行中')}
                                  </span>
                                  {rp.result?.score != null && <span className="num" style={{ fontWeight: 700 }}>{rp.result.score} 分</span>}
                                </div>
                                <span className="hint mono">轮次 {rp.user_turns} · {fmtTime(rp.created_at)}</span>
                              </div>
                              {taskEntries.length > 0 && (
                                <div className="camp-step-chips">
                                  {taskEntries.map(([taskKey, ok]) => (
                                    <span key={taskKey} className={`camp-step-chip${ok ? ' is-done' : ''}`}>
                                      {ok && <Check size={11} aria-hidden />}
                                      <span>{taskKey}</span>
                                    </span>
                                  ))}
                                </div>
                              )}
                              <div className="camp-roleplay-turns">
                                {rp.turns.map((t, i) => (
                                  <div key={i}><strong>{t.role === 'ai' ? 'AI' : '学员'}:</strong> {t.text}</div>
                                ))}
                              </div>
                              {rp.result?.corrections && rp.result.corrections.length > 0 && (
                                <div className="camp-roleplay-corrections">
                                  {rp.result.corrections.map((c, idx) => (
                                    <div key={idx} className="hint">
                                      <strong>纠错：</strong>{c.said} → <strong>{c.better}</strong>（{c.why_zh}）
                                    </div>
                                  ))}
                                </div>
                              )}
                            </article>
                          )
                        })}
                      </div>
                    )}

                    {drawerTab === 'funnel' && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12 }}>
                        {detail.funnel_timeline.length === 0 ? (
                          <div className="admin-empty">暂无埋点记录</div>
                        ) : detail.funnel_timeline.map((ev, idx) => {
                          const metaText = formatFunnelMeta(ev.metadata ?? {})
                          return (
                            <div key={idx} className="camp-attempt-card" style={{ padding: '8px 10px' }}>
                              <div className="row" style={{ justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
                                <div>
                                  <strong>{FUNNEL_EVENT_LABELS_ZH[ev.event] || ev.event}</strong>
                                  {metaText && <span className="hint" style={{ marginLeft: 8 }}>{metaText}</span>}
                                </div>
                                <span className="hint mono">{fmtTime(ev.at)}</span>
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </>
                )}
              </div>
            </aside>
          </>
        )
      })()}

      {confirmReset && (
        <Confirm
          title="重置该学员的训练营记录？"
          desc="将删除该用户的报名、进度、作答、角色扮演和订单，并恢复其使用过的兑换码。"
          confirmText={actionBusy ? '重置中…' : '确认重置'}
          onConfirm={() => void runStudentAction('reset')}
          onCancel={() => setConfirmReset(false)}
        />
      )}
    </div>
  )
}

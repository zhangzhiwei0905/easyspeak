import { useCallback, useEffect, useMemo, useState } from 'react'
import { Check, Copy, Loader2, Lock, Plus, RefreshCw, RotateCcw, Sparkles, Unlock, X } from 'lucide-react'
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
  CampReleaseStatus,
} from '../types/api'
import { formatCampYuan } from '../lib/camp'

type SubTab = 'overview' | 'students' | 'orders' | 'codes' | 'settings'
type DrawerTab = 'days' | 'attempts' | 'roleplays' | 'funnel'

const STATUS_LABELS: Record<string, string> = {
  onboarding: '待开营',
  active: '学习中',
  finished: '已结营',
  expired: '已过期',
}

const RELEASE_STATUS_META: Record<CampReleaseStatus, { label: string; desc: string }> = {
  coming_soon: { label: '敬请期待', desc: '仅向已有训练营入口权限的用户预览 7 天课表，暂不可报名' },
  allowlist: { label: '白名单灰度', desc: '仅白名单内用户与已报名/持兑换码用户可见并参与' },
  public: { label: '全量开放', desc: '所有注册用户均可在首页与练习中心看到并参与本期' },
  hidden: { label: '已隐藏', desc: '对所有前端用户隐藏（仅已报名学员后台可见记录）' },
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

export default function AdminCampPanel() {
  const [catalog, setCatalog] = useState<AdminCampCatalogItem[]>([])
  const [activeSlug, setActiveSlug] = useState<string>('travel')
  const [tab, setTab] = useState<SubTab>('overview')
  const [overview, setOverview] = useState<AdminCampOverview | null>(null)
  const [students, setStudents] = useState<{ items: AdminCampStudentItem[]; total: number } | null>(null)
  const [statusFilter, setStatusFilter] = useState<string>('all')
  const [orders, setOrders] = useState<{ items: AdminCampOrderItem[]; total: number } | null>(null)
  const [codes, setCodes] = useState<{ items: AdminCampRedeemCodeItem[]; total: number } | null>(null)
  const [codeFilter, setCodeFilter] = useState<'all' | 'unused' | 'used'>('all')
  const [settings, setSettings] = useState<AdminCampSettings | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Settings draft
  const [releaseDraft, setReleaseDraft] = useState<CampReleaseStatus>('allowlist')
  const [allowlistDraft, setAllowlistDraft] = useState('')
  const [priceYuanDraft, setPriceYuanDraft] = useState('0')
  const [origYuanDraft, setOrigYuanDraft] = useState('9.9')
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
  const [actionBusy, setActionBusy] = useState(false)
  const [confirmReset, setConfirmReset] = useState(false)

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
    setPriceYuanDraft(formatCampYuan(res.price_cents))
    setOrigYuanDraft(formatCampYuan(res.original_price_cents))
  }

  const loadTab = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      if (tab === 'overview') {
        setOverview(await adminApi.get<AdminCampOverview>(`/admin/camp/overview?days=30&${slugQuery}`))
      } else if (tab === 'students') {
        const q = statusFilter !== 'all' ? `&status=${statusFilter}` : ''
        setStudents(await adminApi.get(`/admin/camp/students?page=1&size=50${q}&${slugQuery}`))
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
  }, [codeFilter, slugQuery, statusFilter, tab])

  useEffect(() => {
    void loadTab()
  }, [loadTab])

  const openStudent = async (openid: string) => {
    setSelectedOpenid(openid)
    setDrawerTab('days')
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

  const commitSettings = async () => {
    if (savingSettings) return
    const parsedPrice = Number(priceYuanDraft.trim())
    const parsedOrig = Number(origYuanDraft.trim())
    if (!Number.isFinite(parsedPrice) || parsedPrice < 0 || !Number.isFinite(parsedOrig) || parsedOrig < 0) {
      toast('请输入合法的价格数字（单位：元）')
      return
    }
    const priceCents = Math.round(parsedPrice * 100)
    const origCents = Math.round(parsedOrig * 100)
    if (origCents < priceCents) {
      toast('原价不能低于当前售价')
      return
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
        price_cents: priceCents,
        original_price_cents: origCents,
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
              训练营运营与定价放量{activeCatalogItem ? ` · 第 ${activeCatalogItem.episode} 期 ${activeCatalogItem.short_title}` : ''}
            </h2>
            <p className="admin-panel__sub">
              {activeCatalogItem?.subtitle || '查看 7 天打卡营购买转化、学习进度、兑换码、定价与发布状态配置'}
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
              const priceLabel = item.settings.price_configured
                ? `¥${formatCampYuan(item.settings.price_cents)}`
                : '待定价'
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
                    {priceLabel} · 学员 {item.stats.students_total} · 码 {item.stats.codes_unused}
                  </div>
                </button>
              )
            })}
          </div>
        )}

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
                <span>学员列表（共 {students.total} 人）</span>
                <div className="admin-segment admin-segment--compact" role="tablist">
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
                      onClick={() => setStatusFilter(val)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {students.items.length === 0 ? (
                <div className="admin-empty">暂无学员报名记录</div>
              ) : (
                <div className="admin-users__scroll">
                  <table className="admin-users__table">
                    <thead>
                      <tr>
                        <th>用户</th>
                        <th>渠道</th>
                        <th>场景方向 / 难度</th>
                        <th>状态</th>
                        <th>进度</th>
                        <th>基线 / 结营</th>
                        <th>最近活跃</th>
                      </tr>
                    </thead>
                    <tbody>
                      {students.items.map((st) => (
                        <tr key={st.openid} style={{ cursor: 'pointer' }} onClick={() => void openStudent(st.openid)}>
                          <td>
                            <div style={{ fontWeight: 700 }}>{st.nickname}</div>
                            <div className="hint mono" style={{ fontSize: 11 }}>{st.account_label}</div>
                          </td>
                          <td>{st.channel === 'redeem' ? '兑换码' : '0元领取'}</td>
                          <td>{st.destination_zh || (st.destination === 'undecided' ? '还没确定' : (st.destination || '—'))} · {st.level === 'advanced' ? '进阶' : '基础'}</td>
                          <td>{STATUS_LABELS[st.status] || st.status}{st.unlock_all ? ' (全解锁)' : ''}</td>
                          <td>{st.completed_days}/7 · Day{st.current_day}</td>
                          <td>{st.baseline_score ?? '—'} / {st.final_score ?? '—'}</td>
                          <td>{fmtTime(st.last_active_at)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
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
                        <th>实付 / 原价</th>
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
                          <td>{o.channel === 'redeem' ? '兑换码' : '0元领取'}</td>
                          <td>¥{(o.amount_cents / 100).toFixed(1)} / ¥{(o.original_cents / 100).toFixed(1)}</td>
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
                    {settings.suggested_price_zh ? ` · 建议定价：${settings.suggested_price_zh}` : ''}
                    {settings.price_configured === false ? ' · 当前状态：待管理员定价' : ''}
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
                    提示：点击「保存设置」后，所有注册用户都能在首页和练习中心看到并参与本期训练营。
                  </div>
                )}
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
                <label className="admin-field">
                  <span className="admin-field__label">当前售价（元，0 表示免费）</span>
                  <input
                    className="admin-input"
                    type="number"
                    min="0"
                    step="0.1"
                    value={priceYuanDraft}
                    onChange={(e) => setPriceYuanDraft(e.target.value)}
                  />
                </label>
                <label className="admin-field">
                  <span className="admin-field__label">划线原价（元）</span>
                  <input
                    className="admin-input"
                    type="number"
                    min="0"
                    step="0.1"
                    value={origYuanDraft}
                    onChange={(e) => setOrigYuanDraft(e.target.value)}
                  />
                </label>
              </div>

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

      {selectedOpenid && (
        <div className="camp-modal-mask" onClick={() => setSelectedOpenid(null)}>
          <div
            className="camp-modal-sheet"
            style={{ maxWidth: 680, maxHeight: '85dvh', overflowY: 'auto' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <strong>学员详情 · {detail?.user.nickname || selectedOpenid}</strong>
              <button type="button" aria-label="关闭详情" onClick={() => setSelectedOpenid(null)}>
                <X size={18} />
              </button>
            </div>

            {detailLoading || !detail ? (
              <LoadingDots />
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div className="camp-card--flat" style={{ fontSize: 12 }}>
                  <div>账号：{detail.user.account_label} · 渠道：{detail.enrollment.channel} · 状态：{STATUS_LABELS[detail.enrollment.status]}</div>
                  <div>{detail.camp?.context_label_zh || '目的地'}：{detail.enrollment.destination_zh || (detail.enrollment.destination === 'undecided' ? '还没确定' : (detail.enrollment.destination || '—'))} · 营期至：{detail.enrollment.expires_on || '—'}</div>
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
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
                    className="btn btn-outline btn-sm"
                    style={{ color: 'var(--color-error)' }}
                    disabled={actionBusy}
                    onClick={() => setConfirmReset(true)}
                  >
                    <RotateCcw size={13} /> 重置学员
                  </button>
                </div>

                <div className="admin-tabs admin-tabs--sub">
                  {([
                    ['days', '每日进度'],
                    ['attempts', '作答记录'],
                    ['roleplays', '角色扮演'],
                    ['funnel', '埋点轨迹'],
                  ] as const).map(([k, l]) => (
                    <button
                      key={k}
                      type="button"
                      className={`admin-tab${drawerTab === k ? ' is-active' : ''}`}
                      onClick={() => setDrawerTab(k)}
                    >
                      {l}
                    </button>
                  ))}
                </div>

                {drawerTab === 'days' && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12 }}>
                    {detail.days.map((d) => (
                      <div key={d.day} className="camp-card--flat">
                        <div className="row" style={{ justifyContent: 'space-between' }}>
                          <strong>Day {d.day} · {d.title}</strong>
                          <span>{d.completed_at ? `已打卡 (${d.score ?? 0}分)` : '未完成'}</span>
                        </div>
                        <div className="hint">已完成步骤：{Object.keys(d.steps).join(', ') || '无'}</div>
                      </div>
                    ))}
                  </div>
                )}

                {drawerTab === 'attempts' && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12 }}>
                    {detail.attempts.length === 0 ? <div className="hint">暂无作答记录</div> : detail.attempts.map((a) => (
                      <div key={a.id} className="camp-card--flat">
                        <div>Day{a.day} · {a.step} ({a.item_id}) · {a.skipped ? '跳过' : `${a.score ?? 0}分`}</div>
                        {a.transcript && <div className="hint">“{a.transcript}”</div>}
                      </div>
                    ))}
                  </div>
                )}

                {drawerTab === 'roleplays' && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12 }}>
                    {detail.roleplays.length === 0 ? <div className="hint">暂无角色扮演会话</div> : detail.roleplays.map((rp) => (
                      <div key={rp.id} className="camp-card--flat">
                        <div><strong>Day{rp.day}</strong> · {rp.passed ? '通过' : rp.status} · 轮次 {rp.user_turns}</div>
                        <div style={{ marginTop: 4, display: 'flex', flexDirection: 'column', gap: 2 }}>
                          {rp.turns.map((t, i) => (
                            <div key={i}><strong>{t.role === 'ai' ? 'AI' : '学员'}:</strong> {t.text}</div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {drawerTab === 'funnel' && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                    {detail.funnel_timeline.length === 0 ? <div className="hint">暂无埋点记录</div> : detail.funnel_timeline.map((ev, idx) => (
                      <div key={idx} className="row" style={{ justifyContent: 'space-between' }}>
                        <span className="mono">{ev.event}</span>
                        <span className="hint">{fmtTime(ev.at)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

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

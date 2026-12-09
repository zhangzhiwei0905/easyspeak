import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import {
  AlertTriangle, ArrowLeft, BookOpen, Check, ChevronDown, ChevronLeft, ChevronRight,
  Copy, Download, Eye, FileClock, Filter, Image as ImageIcon, Loader2, LogOut, MessageSquare, Mic,
  Pencil, Plus, Radio, RefreshCw, Search, Sliders, Sparkles, Ticket, Trash2, Upload, Users, X, ZoomIn,
} from 'lucide-react'
import Navbar from '../components/Navbar'
import { Confirm } from '../components/Toast'
import { LoadingDots, ErrorState } from '../components/States'
import { toast as showToast } from '../lib/toast'
import { adminApi, adminStorage, AdminKeyError, apiUrl } from '../lib/adminApi'
import { useAdminApi } from '../hooks/useAdminApi'
import ConversationSettingsPanel from '../components/ConversationSettingsPanel'
import AdminAISettingsPanel from '../components/AdminAISettingsPanel'
import AdminContentWorkspace from '../components/AdminContentWorkspace'
import AdminDayAuditModal from '../components/AdminDayAuditModal'
import AdminSpeakingWorkspace from '../components/AdminSpeakingWorkspace'
import AdminLearningFunnel from '../components/AdminLearningFunnel'
import AdminUserExceptions from '../components/AdminUserExceptions'
import AdminFeedbackPanel from '../components/AdminFeedbackPanel'
import AdminAppReleasePanel from '../components/AdminAppReleasePanel'
import AdminUsersDashboardPanel, { type UserQuickFilter } from '../components/AdminUsersDashboard'
import ChangelogList from '../components/ChangelogList'
import { durationText, formatDateTime } from '../lib/format'
import { backTo } from '../lib/navigation'
import { DIFFICULTY_OPTIONS, LEARNING_SCENARIOS, difficultyMeta, normalizeDifficultyTier, scenarioLabel } from '../lib/difficulty'
import { describeExceptionImpact } from '../lib/exceptionLabels'
import { formatJourneyStop, formatTimelineSummary } from '../lib/funnelLabels'
import { PUBLICATION_LABELS } from '../lib/publicationState'
import type { DifficultyTier } from '../types/api'
import type {
  AdminDay, AdminPhrase, AdminWord, ApplyResult,
  AdminQuotaAdjustMode, AdminQuotaAdjustResponse,
  AdminFeedbackSummary, AdminUser, AdminUserClientVersion, AdminUserLearningJourney, AdminUserListResponse, AdminUsersNewSummary, CoverCategory, CoverDay, CoversResponse,
  DistractorEntry, DistractorListResponse, DraftDay, GenJob,
  RedeemCodeGenerateResponse, RedeemCodeItem, RedeemCodeListResponse, RedeemCodePlain,
} from '../types/admin'
import '../styles/admin.css'

/** 生成任务跑在服务端后台，这里轮询到终态（最长 15 分钟） */
async function waitForJob(jobId: string, intervalMs = 3000): Promise<GenJob> {
  for (let i = 0; i < 300; i++) {
    const job = await adminApi.get<GenJob>(`/admin/generate/job/${jobId}`)
    if (job.status === 'done') return job
    if (job.status === 'failed') throw new Error(job.error || '生成失败')
    await new Promise((r) => setTimeout(r, intervalMs))
  }
  throw new Error('等待超时（15 分钟），可稍后刷新后台查看结果')
}

/** 后台内容管理：按日管理 AI 生成的短语/单词/干扰项，配置中转站模型与提示词 */

const QTYPE_LABELS: Record<string, string> = {
  phrase_meaning_choice: '短语→释义',
  meaning_to_phrase_choice: '释义→短语',
  phrase_listening_choice: '听音辨义',
  phrase_fill_input: '短语填空',
  word_meaning_choice: '单词→释义',
  meaning_to_word_choice: '释义→单词',
  word_phonetic_choice: '发音辨词',
  word_context_choice: '语境词义',
}

function qtypeLabel(t: string) {
  return QTYPE_LABELS[t] ?? t
}

type AdminSection =
  | 'courses'
  | 'speaking'
  | 'covers'
  | 'users'
  | 'funnel'
  | 'feedback'
  | 'redeem'
  | 'exceptions'
  | 'voice'
  | 'ai'
  | 'app_release'
  | 'changelog'

const NAV_GROUPS: Array<{
  title: string
  items: Array<{ id: AdminSection; label: string; icon: typeof BookOpen }>
}> = [
  {
    title: '内容运营',
    items: [
      { id: 'courses', label: '每日课程', icon: BookOpen },
      { id: 'speaking', label: '口语题库', icon: Mic },
      { id: 'covers', label: '大类封面', icon: ImageIcon },
    ],
  },
  {
    title: '用户与服务',
    items: [
      { id: 'users', label: '用户管理', icon: Users },
      { id: 'funnel', label: '学习漏斗', icon: Filter },
      { id: 'feedback', label: '用户反馈', icon: MessageSquare },
      { id: 'redeem', label: '兑换码', icon: Ticket },
      { id: 'exceptions', label: '异常监控', icon: AlertTriangle },
    ],
  },
  {
    title: '系统配置',
    items: [
      { id: 'voice', label: '语音对话', icon: Radio },
      { id: 'ai', label: 'AI 模型与提示词', icon: Sliders },
      { id: 'app_release', label: '热更新发布', icon: Download },
      { id: 'changelog', label: '版本日志', icon: FileClock },
    ],
  },
]

export default function Admin() {
  const navigate = useNavigate()
  const location = useLocation()
  const exitAdmin = () => backTo(navigate, location, '/')
  const [hasKey, setHasKey] = useState(() => Boolean(adminStorage.get()))
  const [keyInput, setKeyInput] = useState('')
  const [checking, setChecking] = useState(false)
  const [section, setSection] = useState<AdminSection>('courses')
  const [selectedDay, setSelectedDay] = useState<{ date: string; difficulty?: DifficultyTier } | null>(null)
  const [newUsersCount, setNewUsersCount] = useState(0)
  const [feedbackSummary, setFeedbackSummary] = useState<AdminFeedbackSummary>({
    pending_count: 0,
    unread_admin_count: 0,
  })

  useEffect(() => {
    if (!hasKey) {
      setNewUsersCount(0)
      return
    }
    let cancelled = false
    const loadSummary = async () => {
      const [usersRes, feedbackRes] = await Promise.allSettled([
        adminApi.get<AdminUsersNewSummary>('/admin/users/new-summary'),
        adminApi.get<AdminFeedbackSummary>('/admin/feedback/summary'),
      ])
      if (cancelled) return
      if (usersRes.status === 'fulfilled') {
        setNewUsersCount(Math.max(0, usersRes.value.new_count ?? 0))
      }
      if (feedbackRes.status === 'fulfilled') {
        setFeedbackSummary({
          pending_count: Math.max(0, feedbackRes.value.pending_count ?? 0),
          unread_admin_count: Math.max(0, feedbackRes.value.unread_admin_count ?? 0),
        })
      }
    }
    void loadSummary()
    const timer = window.setInterval(() => {
      if (!document.hidden) void loadSummary()
    }, 60000)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [hasKey])

  const applyKey = async () => {
    setChecking(true)
    adminStorage.set(keyInput.trim())
    try {
      await adminApi.get('/admin/ai/config')
      setHasKey(true)
      showToast('密钥有效')
    } catch (e) {
      adminStorage.clear()
      showToast(e instanceof AdminKeyError ? '密钥无效' : e instanceof Error ? e.message : '验证失败')
    } finally {
      setChecking(false)
    }
  }

  if (!hasKey) {
    return (
      <div className="page page-full">
        <Navbar title="管理后台" backLabel="返回应用" onBack={exitAdmin} />
        <div className="admin-panel admin-keygate">
          <div className="admin-keygate__title">输入管理密钥</div>
          <div className="muted" style={{ fontSize: 13, marginBottom: 14 }}>
            即后端 .env 里的 ADMIN_API_KEY，用于访问管理后台接口。
          </div>
          <input
            className="admin-input"
            type="password"
            placeholder="ADMIN_API_KEY"
            value={keyInput}
            onChange={(e) => setKeyInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void applyKey()}
          />
          <button className="btn btn-primary btn-block" style={{ marginTop: 12 }} disabled={checking} onClick={() => void applyKey()}>
            {checking ? <Loader2 size={14} className="spin" /> : '验证并进入'}
          </button>
        </div>
      </div>
    )
  }

  const pickSection = (next: AdminSection) => {
    setSection(next)
    setSelectedDay(null)
  }

  return (
    <div className="page page-full admin admin--redesign">
      <div className="admin-shell">
        <aside className="admin-sidebar" aria-label="管理后台导航">
          <div className="admin-sidebar__brand">
            <img src="/icons/app-20261106-192.png" width="32" height="32" alt="" />
            <div>
              <strong>EasySpeak</strong>
              <span>管理控制台</span>
            </div>
            <button
              type="button"
              className="icon-button admin-sidebar__back"
              aria-label="返回应用"
              title="返回应用"
              onClick={exitAdmin}
            >
              <ArrowLeft size={16} />
            </button>
          </div>

          <nav className="admin-sidebar__nav" role="tablist" aria-label="管理后台">
            {NAV_GROUPS.map((group) => (
              <div key={group.title} className="admin-nav-group">
                <div className="admin-nav-group__title">{group.title}</div>
                <div className="admin-nav-group__items">
                  {group.items.map(({ id, label, icon: Icon }) => (
                    <button
                      key={id}
                      type="button"
                      role="tab"
                      aria-selected={section === id}
                      className={`admin-nav-item${section === id ? ' is-active' : ''}`}
                      onClick={() => pickSection(id)}
                    >
                      <Icon size={16} aria-hidden />
                      <span>{label}</span>
                      {id === 'users' && newUsersCount > 0 && (
                        <span
                          className="admin-nav-badge"
                          title={`自上次查看以来新增 ${newUsersCount} 位注册用户`}
                          aria-label={`新增 ${newUsersCount} 位用户`}
                        >
                          +{newUsersCount}
                        </span>
                      )}
                      {id === 'feedback' && feedbackSummary.pending_count > 0 && (
                        <span
                          className="admin-nav-badge admin-nav-badge--feedback"
                          title={
                            feedbackSummary.unread_admin_count > 0
                              ? `待处理反馈 ${feedbackSummary.pending_count} 条，其中 ${feedbackSummary.unread_admin_count} 条有用户新消息`
                              : `待处理反馈 ${feedbackSummary.pending_count} 条`
                          }
                          aria-label={`待处理反馈 ${feedbackSummary.pending_count} 条`}
                        >
                          {feedbackSummary.pending_count > 99 ? '99+' : feedbackSummary.pending_count}
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </nav>

          <div className="admin-sidebar__foot">
            <button
              type="button"
              className="admin-nav-item admin-nav-item--logout"
              onClick={() => {
                adminStorage.clear()
                setFeedbackSummary({ pending_count: 0, unread_admin_count: 0 })
                setHasKey(false)
              }}
            >
              <LogOut size={15} aria-hidden />
              <span>退出管理</span>
            </button>
          </div>
        </aside>

        <main className="admin-main">
          {section === 'courses' && (selectedDay
            ? <DayEditor
                dateStr={selectedDay.date}
                initialDifficulty={selectedDay.difficulty}
                onBack={() => setSelectedDay(null)}
              />
            : <AdminContentWorkspace onPick={(date, difficulty) => setSelectedDay({ date, difficulty })} />)}
          {section === 'speaking' && <AdminSpeakingWorkspace />}
          {section === 'covers' && <AdminCoversPanel />}
          {section === 'users' && <UsersPanel onUsersSeen={() => setNewUsersCount(0)} />}
          {section === 'funnel' && <AdminLearningFunnel />}
          {section === 'feedback' && <AdminFeedbackPanel onSummaryChange={setFeedbackSummary} />}
          {section === 'redeem' && <RedeemCodesPanel />}
          {section === 'exceptions' && <AdminUserExceptions />}
          {section === 'voice' && <ConversationSettingsPanel />}
          {section === 'ai' && <AdminAISettingsPanel />}
          {section === 'app_release' && <AdminAppReleasePanel />}
          {section === 'changelog' && (
            <section className="admin-panel" aria-label="版本日志">
              <div className="admin-panel__head">
                <div>
                  <h2 className="admin-panel__title">版本日志</h2>
                  <p className="admin-panel__sub">查看 EasySpeak 全部历史版本发布记录</p>
                </div>
              </div>
              <ChangelogList onOpenAppRelease={() => setSection('app_release')} />
            </section>
          )}
        </main>
      </div>
    </div>
  )
}

/* ==================== 封面素材 ==================== */

interface CoverPreviewState {
  src: string
  alt: string
  title: string
}

function CoverPreviewDialog({ preview, onClose }: {
  preview: CoverPreviewState
  onClose: () => void
}) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const titleId = useId()

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    const returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const overflow = document.body.style.overflow
    if (!dialog.open) dialog.showModal()
    document.body.style.overflow = 'hidden'
    const frame = requestAnimationFrame(() => closeRef.current?.focus())
    return () => {
      cancelAnimationFrame(frame)
      if (dialog.open) dialog.close()
      document.body.style.overflow = overflow
      if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true })
    }
  }, [])

  return (
    <dialog
      ref={dialogRef}
      className="admin-cover-preview"
      aria-labelledby={titleId}
      onClose={(event) => {
        if (!event.currentTarget.open) onClose()
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) dialogRef.current?.close()
      }}
    >
      <div className="admin-cover-preview__content">
        <div className="admin-cover-preview__head">
          <h2 id={titleId}>{preview.title}</h2>
          <button
            ref={closeRef}
            type="button"
            className="admin-cover-preview__close"
            aria-label="关闭封面预览"
            title="关闭封面预览"
            onClick={() => dialogRef.current?.close()}
          >
            <X size={20} aria-hidden />
          </button>
        </div>
        <img src={preview.src} alt={preview.alt} />
      </div>
    </dialog>
  )
}

function AdminCoversPanel() {
  const { data, loading, error, refresh } = useAdminApi<CoversResponse>(
    () => adminApi.get('/admin/covers'), [],
  )
  const [busy, setBusy] = useState<string | null>(null)
  const [applying, setApplying] = useState(false)
  const [categoryImageStates, setCategoryImageStates] = useState<
    Record<string, { url: string; status: 'ready' | 'missing' }>
  >({})
  const [dayImageFailures, setDayImageFailures] = useState<Record<string, string>>({})
  const [preview, setPreview] = useState<CoverPreviewState | null>(null)

  const openPreview = (src: string, alt: string, title: string) => {
    setPreview({ src, alt, title })
  }

  const categoryStatus = (category: CoverCategory) => {
    const known = categoryImageStates[category.key]
    if (known?.url === category.url) return known.status
    if (category.status === 'ready' && !category.url) return 'missing'
    return category.status
  }

  const regenerateCategory = async (category: string) => {
    setBusy(`cat:${category}`)
    try {
      const { job_id } = await adminApi.post<{ job_id: string }>(`/admin/covers/category/${category}/generate`, {})
      const job = await waitForJob(job_id)
      showToast(job.status === 'done' ? '大类封面已更新' : job.error || '生成失败')
      refresh()
    } catch (e) {
      showToast(e instanceof Error ? e.message : '生成失败')
    } finally {
      setBusy(null)
    }
  }

  const uploadCategory = async (category: string, file: File) => {
    setBusy(`cat:${category}`)
    try {
      await adminApi.upload(`/admin/covers/category/${category}/upload`, file)
      showToast('封面已替换')
      refresh()
    } catch (e) {
      showToast(e instanceof Error ? e.message : '上传失败')
    } finally {
      setBusy(null)
    }
  }

  const regenerateDay = async (day: CoverDay) => {
    setBusy(`day:${day.date}`)
    try {
      const { job_id } = await adminApi.post<{ job_id: string }>(`/admin/content/day/${day.date}/image`, {})
      const job = await waitForJob(job_id)
      showToast(job.status === 'done' ? '封面已生成' : job.error || '生成失败')
      refresh()
    } catch (e) {
      showToast(e instanceof Error ? e.message : '生成失败')
    } finally {
      setBusy(null)
    }
  }

  const uploadDay = async (day: CoverDay, file: File) => {
    setBusy(`day:${day.date}`)
    try {
      await adminApi.upload(`/admin/content/day/${day.date}/image/upload`, file)
      showToast('封面已替换')
      refresh()
    } catch (e) {
      showToast(e instanceof Error ? e.message : '上传失败')
    } finally {
      setBusy(null)
    }
  }

  const applyDay = async (day: CoverDay) => {
    setBusy(`day:${day.date}`)
    try {
      const res = await adminApi.post<{ status: string }>(`/admin/content/day/${day.date}/image/category`, {})
      showToast(res.status === 'kept' ? '已有专属封面，未覆盖' : '已套用大类默认图')
      refresh()
    } catch (e) {
      showToast(e instanceof Error ? e.message : '套用失败')
    } finally {
      setBusy(null)
    }
  }

  const applyDefaults = async () => {
    setApplying(true)
    try {
      const result = await adminApi.post<{ applied: number; skipped: number; failed: number }>(
        '/admin/covers/apply-category-defaults', {},
      )
      showToast(`已套用 ${result.applied} 天（跳过 ${result.skipped}，失败 ${result.failed}）`)
      refresh()
    } catch (e) {
      showToast(e instanceof Error ? e.message : '套用失败')
    } finally {
      setApplying(false)
    }
  }

  if (loading) return <LoadingDots />
  if (error) return <ErrorState message={error} onRetry={refresh} />
  if (!data) return null

  return (
    <div className="admin-covers">
      <div className="admin-covers__head">
        <div>
          <div className="admin-covers__title">大类默认封面</div>
          <div className="hint" style={{ fontSize: 12 }}>
            无专属配图时兜底展示；重新生成会产生一张图的费用。点击图片查看原图。
          </div>
        </div>
        <button className="btn btn-outline" disabled={applying} onClick={() => void applyDefaults()}>
          {applying ? <Loader2 size={14} className="spin" /> : <Check size={14} />}
          为无封面的已发布内容套用默认图
        </button>
      </div>
      <div className="admin-covers__grid">
        {data.categories.map((category) => {
          const status = categoryStatus(category)
          const src = status === 'missing' ? null : apiUrl(category.url)
          const imageUrl = category.url
          return (
            <div key={category.key} className="admin-cover-card">
              {src ? (
                <button
                  type="button"
                  className="admin-cover-card__media"
                  aria-label={`查看${category.label}默认封面大图`}
                  title={`查看${category.label}默认封面大图`}
                  onClick={() => openPreview(src, `${category.label} 默认封面`, `${category.label}默认封面`)}
                >
                  <img
                    src={src}
                    alt={`${category.label} 默认封面`}
                    loading="lazy"
                    onLoad={() => {
                      if (imageUrl) {
                        setCategoryImageStates((states) => ({
                          ...states,
                          [category.key]: { url: imageUrl, status: 'ready' },
                        }))
                      }
                    }}
                    onError={() => {
                      if (imageUrl) {
                        setCategoryImageStates((states) => ({
                          ...states,
                          [category.key]: { url: imageUrl, status: 'missing' },
                        }))
                      }
                    }}
                  />
                  <span className={`admin-cover-card__media-state is-${status}`}>
                    {status === 'loading'
                      ? <><Loader2 size={15} className="spin" aria-hidden />加载中</>
                      : <><ZoomIn size={15} aria-hidden />查看大图</>}
                  </span>
                </button>
              ) : (
                <div className="admin-cover-card__media is-empty">未生成</div>
              )}
              <div className="admin-cover-card__meta">
                <span>{category.label}</span>
                <span className={`src-badge${status === 'ready' ? '' : ' is-warn'}`}>
                  {status === 'ready' ? '就绪' : status === 'loading' ? '加载中' : '缺失'}
                </span>
              </div>
              <div className="admin-cover-card__actions">
                <button className="text-action" disabled={busy === `cat:${category.key}`}
                  onClick={() => void regenerateCategory(category.key)}>
                  {busy === `cat:${category.key}` ? <Loader2 size={13} className="spin" /> : <RefreshCw size={13} />}
                  重新生成
                </button>
                <label className="text-action" style={{ cursor: 'pointer' }}>
                  <Upload size={13} />
                  上传替换
                  <input type="file" accept="image/png,image/jpeg,image/webp" style={{ display: 'none' }}
                    disabled={busy === `cat:${category.key}`}
                    onChange={(e) => {
                      const file = e.target.files?.[0]
                      e.target.value = ''
                      if (file) void uploadCategory(category.key, file)
                    }} />
                </label>
              </div>
            </div>
          )
        })}
      </div>

      <details className="admin-collapse" style={{ marginTop: 24 }}>
        <summary className="admin-collapse__summary">
          <div>
            <strong>每日专属封面（{data.days.length} 天）</strong>
            <span className="hint" style={{ fontSize: 12, marginLeft: 8 }}>
              日常推荐在「每日课程」审核或单日编辑中直接查看与替换
            </span>
          </div>
          <ChevronDown size={16} className="admin-collapse__chevron" aria-hidden />
        </summary>
        <div className="admin-covers__days" style={{ marginTop: 14 }}>
          {data.days.map((day) => {
            const failedUrl = dayImageFailures[day.date]
            const src = failedUrl === day.effective_url ? null : apiUrl(day.effective_url)
            return (
              <div key={day.date} className="admin-cover-row">
                {src ? (
                  <button
                    type="button"
                    className="admin-cover-row__media"
                    aria-label={`查看${day.theme_zh}封面大图`}
                    title={`查看${day.theme_zh}封面大图`}
                    onClick={() => openPreview(src, `${day.theme_zh} 封面`, `${day.theme_zh} · ${day.date}`)}
                  >
                    <img
                      src={src}
                      alt={`${day.theme_zh} 封面`}
                      loading="lazy"
                      onError={() => setDayImageFailures((states) => ({
                        ...states,
                        [day.date]: day.effective_url ?? '',
                      }))}
                    />
                  </button>
                ) : (
                  <div className="admin-cover-row__media is-empty">无图</div>
                )}
                <div className="admin-cover-row__info">
                  <div className="admin-cover-row__theme">{day.theme_zh}</div>
                  <div className="hint" style={{ fontSize: 12 }}>
                    {day.date} · {day.category_zh}
                    <span className="src-badge" style={{ marginLeft: 6 }}>
                      {day.has_cover ? '专属封面' : '大类默认'}
                    </span>
                    {day.publication_state && (
                      <span className={`admin-status is-${day.publication_state}`} style={{ marginLeft: 6 }}>
                        {PUBLICATION_LABELS[day.publication_state]}
                      </span>
                    )}
                  </div>
                </div>
                <div className="admin-cover-row__actions">
                  <button className="text-action" disabled={busy === `day:${day.date}`}
                    onClick={() => void regenerateDay(day)}>
                    {busy === `day:${day.date}` ? <Loader2 size={13} className="spin" /> : <RefreshCw size={13} />}
                    重新生成
                  </button>
                  {!day.has_cover && (
                    <button className="text-action" disabled={busy === `day:${day.date}`} onClick={() => void applyDay(day)}>
                      <Check size={13} />套用大类默认
                    </button>
                  )}
                  <label className="text-action" style={{ cursor: 'pointer' }}>
                    <Upload size={13} />上传替换
                    <input type="file" accept="image/png,image/jpeg,image/webp" style={{ display: 'none' }}
                      disabled={busy === `day:${day.date}`}
                      onChange={(e) => {
                        const file = e.target.files?.[0]
                        e.target.value = ''
                        if (file) void uploadDay(day, file)
                      }} />
                  </label>
                </div>
              </div>
            )
          })}
          {!data.days.length && <div className="admin-empty">暂无每日内容。</div>}
        </div>
      </details>
      {preview && <CoverPreviewDialog preview={preview} onClose={() => setPreview(null)} />}
    </div>
  )
}

/* ==================== 单日管理 ==================== */

function DayEditor({ dateStr, initialDifficulty, onBack }: {
  dateStr: string
  initialDifficulty?: DifficultyTier
  onBack: () => void
}) {
  const [tier, setTier] = useState<DifficultyTier>(() => normalizeDifficultyTier(initialDifficulty))
  useEffect(() => {
    setTier(normalizeDifficultyTier(initialDifficulty))
  }, [dateStr, initialDifficulty])

  const diffQuery = `?difficulty=${tier}`
  const { data: day, loading, error, refresh } = useAdminApi<AdminDay>(
    () => adminApi.get(`/admin/content/day/${dateStr}${diffQuery}`), [dateStr, tier],
  )
  // 生成弹框：running(进度条) → failed(错误) ；draft 存在时弹框显示勾选替换
  const [modal, setModal] = useState<{ phase: 'running' | 'failed'; jobId: string; progress: number; error?: string } | null>(null)
  const [draft, setDraft] = useState<DraftDay | null>(null)
  const [waited, setWaited] = useState(0)
  const [section, setSection] = useState<'phrase' | 'word' | 'distractor'>('phrase')
  const [generatingImage, setGeneratingImage] = useState(false)
  const [uploadingImage, setUploadingImage] = useState(false)
  const [auditModalOpen, setAuditModalOpen] = useState(false)

  /** 后端返回的 image_url 是 /api/v1/... 相对路径，展示时拼上 API 基地址 */
  // 有效封面：专属配图优先，否则回落到大类默认图（均可点击看原图）
  const coverSrc = apiUrl(day?.effective_image_url ?? day?.image_url)
  const hasCustomCover = Boolean(day?.image_url)

  const applyCategoryCover = async () => {
    setGeneratingImage(true)
    try {
      const res = await adminApi.post<{ status: string }>(`/admin/content/day/${dateStr}/image/category${diffQuery}`, {})
      showToast(res.status === 'kept' ? '已有专属封面，未覆盖' : '已套用大类默认图')
      refresh()
    } catch (error) {
      showToast(error instanceof Error ? error.message : '套用失败')
    } finally {
      setGeneratingImage(false)
    }
  }

  const generateImage = async () => {
    setGeneratingImage(true)
    try {
      const { job_id } = await adminApi.post<{ job_id: string }>(`/admin/content/day/${dateStr}/image${diffQuery}`, {})
      const job = await waitForJob(job_id)
      showToast(job.status === 'done' ? '主题配图已就绪' : job.error || '配图失败，已保留兜底图')
      refresh()
    } catch (error) {
      showToast(error instanceof Error ? error.message : '配图失败')
    } finally {
      setGeneratingImage(false)
    }
  }

  const uploadImage = async (file: File) => {
    setUploadingImage(true)
    try {
      await adminApi.upload<{ status: string }>(`/admin/content/day/${dateStr}/image/upload${diffQuery}`, file)
      showToast('封面已更新')
      refresh()
    } catch (error) {
      showToast(error instanceof Error ? error.message : '上传失败')
    } finally {
      setUploadingImage(false)
    }
  }

  const runningJobId = modal?.phase === 'running' ? modal.jobId : null
  useEffect(() => {
    if (!runningJobId) return
    let stop = false
    const tick = async () => {
      try {
        const job = await adminApi.get<GenJob>(`/admin/generate/job/${runningJobId}`)
        if (stop) return
        if (job.status === 'done') {
          setDraft(job.result as unknown as DraftDay)
          setModal(null)
          showToast(`待审核草稿已生成（${job.model}，${Math.round((job.duration_ms ?? 0) / 1000)}s）`)
        } else if (job.status === 'failed') {
          setModal({ phase: 'failed', jobId: runningJobId, progress: 0, error: job.error ?? '生成失败' })
        } else {
          setModal((m) => (m && m.phase === 'running' ? { ...m, progress: job.progress ?? m.progress } : m))
        }
      } catch {
        /* 网络抖动，下一秒再试 */
      }
    }
    void tick()
    const poll = window.setInterval(() => void tick(), 1000)
    const timer = window.setInterval(() => setWaited((s) => s + 1), 1000)
    return () => {
      stop = true
      window.clearInterval(poll)
      window.clearInterval(timer)
    }
  }, [runningJobId])

  const startPreview = () => {
    setDraft(null)
    setWaited(0)
    void adminApi
      .post<{ job_id: string }>(`/admin/generate/day/${dateStr}/preview${diffQuery}`, {})
      .then(({ job_id }) => setModal({ phase: 'running', jobId: job_id, progress: 0 }))
      .catch((e: unknown) => showToast(e instanceof Error ? e.message : '启动失败'))
  }

  const applyDraft = async (payload: Record<string, unknown>) => {
    const r = await adminApi.post<ApplyResult>(`/admin/content/day/${dateStr}/apply${diffQuery}`, payload)
    setDraft(null)
    refresh()
    return r
  }

  const availableTiers = day?.available_difficulties ?? []
  const tierBar = (
    <div className="admin-day__tiers" role="tablist" aria-label="课程难度档位">
      {DIFFICULTY_OPTIONS.map((opt) => {
        const active = tier === opt.tier
        const exists = availableTiers.includes(opt.tier)
        return (
          <button
            key={opt.tier}
            type="button"
            role="tab"
            aria-selected={active}
            className={`admin-day__tier-btn${active ? ' is-active' : ''}${exists ? ' has-content' : ''}`}
            onClick={() => setTier(opt.tier)}
          >
            <span>{opt.shortLabel}</span>
            {day && !exists && <span className="admin-day__tier-miss">未建</span>}
          </button>
        )
      })}
    </div>
  )

  if (loading) {
    return (
      <div className="admin-day">
        <div className="row" style={{ justifyContent: 'space-between', marginBottom: 12 }}>
          {tierBar}
          <button className="btn btn-outline" onClick={onBack}><ArrowLeft size={14} />返回</button>
        </div>
        <LoadingDots />
      </div>
    )
  }
  if (error || !day) {
    const tierInfo = difficultyMeta(tier)
    return (
      <div className="admin-day">
        <div className="row" style={{ justifyContent: 'space-between', marginBottom: 12 }}>
          {tierBar}
          <button className="btn btn-outline" onClick={onBack}><ArrowLeft size={14} />返回</button>
        </div>
        <ErrorState message={error || `${dateStr}（${tierInfo.badgeText}）暂无已入库课程`} onRetry={refresh} />
      </div>
    )
  }

  const dayDiffMeta = difficultyMeta(day.difficulty ?? tier, day.cefr_level)

  return (
    <div className="admin-day">
      {tierBar}
      <div className="admin-day__head">
        <div>
          <span className="mono" style={{ fontSize: 13 }}>{day.date}</span>
          <span className={`admin-difficulty-pill is-${dayDiffMeta.tier}`}>{dayDiffMeta.badgeText}</span>
          <span className="admin-day__theme">{day.theme_zh}</span>
          <span className="src-badge">{day.category_zh}</span>
          {day.publication_state && <span className={`admin-status is-${day.publication_state}`}>{PUBLICATION_LABELS[day.publication_state]}</span>}
          {day.publication_state === 'approved' && <div className="admin-release-time">定时开放：{formatDateTime(day.release_at)}（上海时间）</div>}
          {coverSrc && (
            <a className="admin-day__cover-link" href={coverSrc} target="_blank" rel="noreferrer" title="点击查看原图">
              <img className="admin-day__cover" src={coverSrc} alt="当前封面" loading="lazy" />
              <span className="admin-day__cover-tag">{hasCustomCover ? '专属封面' : '大类默认'}</span>
            </a>
          )}
        </div>
        <div className="row" style={{ gap: 8 }}>
          <button className="btn btn-outline" onClick={onBack}><ArrowLeft size={14} />返回</button>
          <button className="btn btn-outline" disabled={generatingImage} onClick={() => void generateImage()}>
            {generatingImage ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />}
            {generatingImage ? '配图中' : day.image_url ? '检查配图' : '生成配图'}
          </button>
          {!hasCustomCover && (
            <button className="btn btn-outline" disabled={generatingImage} onClick={() => void applyCategoryCover()}>
              <Check size={14} />套用大类默认封面
            </button>
          )}
          <label className={`btn btn-outline${uploadingImage ? ' is-disabled' : ''}`} style={{ cursor: uploadingImage ? 'default' : 'pointer' }}>
            {uploadingImage ? <Loader2 size={14} className="spin" /> : <Upload size={14} />}
            {uploadingImage ? '上传中' : '上传封面'}
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              style={{ display: 'none' }}
              disabled={uploadingImage}
              onChange={(e) => {
                const file = e.target.files?.[0]
                e.target.value = '' // 允许重复选择同一文件
                if (file) void uploadImage(file)
              }}
            />
          </label>
          <button className="btn btn-outline" onClick={() => setAuditModalOpen(true)}>
            <Sparkles size={14} />AI 审核本日
          </button>
          <button className="btn btn-primary" disabled={modal?.phase === 'running'} onClick={startPreview}>
            {modal?.phase === 'running' ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />}
            AI 重新生成
          </button>
        </div>
      </div>

      <DayMetaForm day={day} onSaved={refresh} />

      <div className="admin-tabs admin-tabs--sub">
        {([['phrase', `短语 ${day.phrases.length}`], ['word', `单词 ${day.words.length}`], ['distractor', '干扰项']] as const).map(([key, label]) => (
          <button
            key={key}
            className={`admin-tab${section === key ? ' is-active' : ''}`}
            onClick={() => setSection(key)}
          >
            {label}
          </button>
        ))}
      </div>

      {section === 'phrase' && <PhraseSection day={day} onChanged={refresh} />}
      {section === 'word' && <WordSection day={day} onChanged={refresh} />}
      {section === 'distractor' && <DistractorSection contentId={day.id} />}

      {(modal || draft) && (
        <div
          className="modal-mask"
          role="dialog"
          aria-modal="true"
          aria-label="AI 重新生成"
          onClick={(e) => {
            if (e.target === e.currentTarget && modal?.phase !== 'running') { setModal(null); setDraft(null) }
          }}
        >
          <div className="modal">
            {modal?.phase === 'running' && (
              <div className="modal__body">
                <div className="modal__title">AI 正在生成替换草稿</div>
                <div className="hint" style={{ fontSize: 13, marginBottom: 12 }}>
                  {day.theme_zh} · 已等待 {waited}s
                </div>
                <div className="track" style={{ height: 10 }}>
                  <div className="fill" style={{ width: `${modal.progress}%`, transition: 'width .4s ease' }} />
                </div>
                <div className="row" style={{ justifyContent: 'space-between', marginTop: 6 }}>
                  <span className="hint mono" style={{ fontSize: 12 }}>{modal.progress}%</span>
                  <span className="hint" style={{ fontSize: 12 }}>进度按模型输出量估算</span>
                </div>
              </div>
            )}
            {modal?.phase === 'failed' && (
              <div className="modal__body">
                <div className="modal__title" style={{ color: 'var(--color-error)' }}>生成失败</div>
                <div className="hint" style={{ fontSize: 13, wordBreak: 'break-all', margin: '8px 0 14px' }}>
                  {modal.error}
                </div>
                <div className="hint" style={{ fontSize: 12, marginBottom: 12 }}>
                  常见原因：API Key 无效（401）、中转站上游不可用（502）、模型输出不合规。
                </div>
                <div className="row" style={{ gap: 8 }}>
                  <button className="btn btn-primary" onClick={startPreview}><RefreshCw size={14} />重试</button>
                  <button className="btn btn-outline" onClick={() => setModal(null)}><X size={14} />关闭</button>
                </div>
              </div>
            )}
            {!modal && draft && (
              <RegenPreview
                day={day}
                draft={draft}
                onApply={applyDraft}
                onDiscard={() => setDraft(null)}
              />
            )}
          </div>
        </div>
      )}

      <AdminDayAuditModal
        open={auditModalOpen}
        initialDate={day.date}
        onClose={() => setAuditModalOpen(false)}
        onCompleted={refresh}
      />
    </div>
  )
}

/* ==================== 替换预览 ==================== */

function toggleIn(set: Set<number>, i: number): Set<number> {
  const next = new Set(set)
  if (next.has(i)) next.delete(i)
  else next.add(i)
  return next
}

function RegenPreview({ day, draft, onApply, onDiscard }: {
  day: AdminDay
  draft: DraftDay
  onApply: (payload: Record<string, unknown>) => Promise<ApplyResult>
  onDiscard: () => void
}) {
  // 默认全替换：旧条目不勾保留、新条目全部勾采用；主题信息默认采用新的
  const [keepPhrases, setKeepPhrases] = useState<Set<number>>(new Set())
  const [adoptPhrases, setAdoptPhrases] = useState<Set<number>>(new Set(draft.phrases.map((_, i) => i)))
  const [keepWords, setKeepWords] = useState<Set<number>>(new Set())
  const [adoptWords, setAdoptWords] = useState<Set<number>>(new Set(draft.words.map((_, i) => i)))
  const [useMeta, setUseMeta] = useState(true)
  const [applying, setApplying] = useState(false)

  const apply = async () => {
    if (keepPhrases.size + adoptPhrases.size + keepWords.size + adoptWords.size === 0) {
      showToast('至少保留或采用一条内容')
      return
    }
    setApplying(true)
    try {
      const r = await onApply({
        keep_phrase_ids: [...keepPhrases],
        new_phrases: draft.phrases.filter((_, i) => adoptPhrases.has(i)),
        keep_word_ids: [...keepWords],
        new_words: draft.words.filter((_, i) => adoptWords.has(i)),
        ...(useMeta ? {
          theme_zh: draft.theme_zh, theme_en: draft.theme_en,
          introduction: draft.introduction, practice_tips: draft.practice_tips,
        } : {}),
      })
      showToast(`已存为待审核草稿：短语 ${r.kept_phrases + r.added_phrases}，单词 ${r.kept_words + r.added_words}`)
    } catch (e) {
      showToast(e instanceof Error ? e.message : '应用失败')
    } finally {
      setApplying(false)
    }
  }

  const metaChanged =
    day.introduction !== draft.introduction || day.practice_tips !== draft.practice_tips
    || day.theme_zh !== draft.theme_zh

  return (
    <div className="regen">
      {metaChanged && (
        <div className="card card--md regen-meta">
          <label className="row" style={{ gap: 8, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={useMeta}
              onChange={(e) => setUseMeta(e.target.checked)}
            />
            <span style={{ fontWeight: 600 }}>同时更新主题信息</span>
          </label>
          <div className="regen-meta__diff">
            <div><span className="hint">当前介绍</span>{day.introduction || '（无）'}</div>
            {draft.introduction && <div><span className="hint">新介绍</span>{draft.introduction}</div>}
            {day.theme_zh !== draft.theme_zh && (
              <div><span className="hint">新主题</span>{draft.theme_zh}（{draft.theme_en}）</div>
            )}
          </div>
        </div>
      )}

      <div className="card card--md regen-block">
        <div className="regen-block__head">
          <span style={{ fontWeight: 700 }}>短语</span>
          <span className="hint" style={{ fontSize: 12 }}>
            保留 {keepPhrases.size} + 采用 {adoptPhrases.size} = {keepPhrases.size + adoptPhrases.size} 条
          </span>
        </div>
        <div className="regen-list">
          <div className="regen-list__title">当前（勾选要保留的）</div>
          {day.phrases.map((p) => (
            <CheckRow
              key={p.id}
              checked={keepPhrases.has(p.id)}
              onToggle={() => setKeepPhrases((s) => toggleIn(s, p.id))}
              title={p.phrase}
              sub={p.meaning}
            />
          ))}
        </div>
        <div className="regen-list regen-list--new">
          <div className="regen-list__title">新生成（取消勾选 = 不采用，{draft.model}）</div>
          {draft.phrases.map((p, i) => (
            <CheckRow
              key={i}
              checked={adoptPhrases.has(i)}
              onToggle={() => setAdoptPhrases((s) => toggleIn(s, i))}
              title={p.phrase}
              sub={p.meaning}
            />
          ))}
        </div>
      </div>

      <div className="card card--md regen-block">
        <div className="regen-block__head">
          <span style={{ fontWeight: 700 }}>单词</span>
          <span className="hint" style={{ fontSize: 12 }}>
            保留 {keepWords.size} + 采用 {adoptWords.size} = {keepWords.size + adoptWords.size} 个
          </span>
        </div>
        <div className="regen-list">
          <div className="regen-list__title">当前（勾选要保留的）</div>
          {day.words.map((w) => (
            <CheckRow
              key={w.id}
              checked={keepWords.has(w.id)}
              onToggle={() => setKeepWords((s) => toggleIn(s, w.id))}
              title={w.word}
              sub={w.meaning ?? ''}
            />
          ))}
        </div>
        <div className="regen-list regen-list--new">
          <div className="regen-list__title">新生成（取消勾选 = 不采用）</div>
          {draft.words.map((w, i) => (
            <CheckRow
              key={i}
              checked={adoptWords.has(i)}
              onToggle={() => setAdoptWords((s) => toggleIn(s, i))}
              title={w.word}
              sub={w.meaning ?? ''}
            />
          ))}
        </div>
      </div>

      <div className="row" style={{ gap: 8 }}>
        <button className="btn btn-primary grow" disabled={applying} onClick={() => void apply()}>
          {applying ? <Loader2 size={14} className="spin" /> : <Check size={14} />}
          保存待审核草稿（保留 {keepPhrases.size + keepWords.size} · 换入 {adoptPhrases.size + adoptWords.size}）
        </button>
        <button className="btn btn-outline" disabled={applying} onClick={onDiscard}>
          <X size={14} />放弃草稿
        </button>
      </div>
      <div className="hint" style={{ fontSize: 12, textAlign: 'center' }}>
        被替换条目的干扰项缓存会一并失效；保留条目的缓存继续沿用。
      </div>
    </div>
  )
}

function CheckRow({ checked, onToggle, title, sub }: {
  checked: boolean
  onToggle: () => void
  title: string
  sub: string | null
}) {
  return (
    <label className={`regen-row${checked ? ' is-on' : ''}`}>
      <input type="checkbox" checked={checked} onChange={onToggle} />
      <span className="grow" style={{ minWidth: 0 }}>
        <span className="regen-row__title">{title}</span>
        {sub && <span className="hint" style={{ fontSize: 12, marginLeft: 6 }}>{sub}</span>}
      </span>
    </label>
  )
}

function DayMetaForm({ day, onSaved }: { day: AdminDay; onSaved: () => void }) {
  const [editing, setEditing] = useState(false)
  const [form, setForm] = useState(day)
  const [saving, setSaving] = useState(false)

  const save = async () => {
    setSaving(true)
    try {
      await adminApi.put(`/admin/content/day/${day.date}?difficulty=${day.difficulty ?? 'intermediate'}`, {
        theme_zh: form.theme_zh,
        theme_en: form.theme_en,
        introduction: form.introduction,
        practice_tips: form.practice_tips,
        status: form.status,
      })
      showToast('已保存')
      setEditing(false)
      onSaved()
    } catch (e) {
      showToast(e instanceof Error ? e.message : '保存失败')
    } finally {
      setSaving(false)
    }
  }

  if (!editing) {
    return (
      <div className="card card--md admin-meta" onClick={() => { setForm(day); setEditing(true) }} role="button">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 14 }}>{day.introduction || '（无介绍）'}</div>
            {day.practice_tips && <div className="hint" style={{ fontSize: 12, marginTop: 2 }}>{day.practice_tips}</div>}
          </div>
          <Pencil size={15} className="hint" />
        </div>
      </div>
    )
  }
  return (
    <div className="card card--md admin-form">
      <Field label="主题（中文）" value={form.theme_zh} onChange={(v) => setForm({ ...form, theme_zh: v })} />
      <Field label="主题（英文）" value={form.theme_en} onChange={(v) => setForm({ ...form, theme_en: v })} />
      <Field label="介绍" value={form.introduction ?? ''} onChange={(v) => setForm({ ...form, introduction: v })} />
      <Field label="练习建议" value={form.practice_tips ?? ''} onChange={(v) => setForm({ ...form, practice_tips: v })} />
      <div className="row" style={{ gap: 8 }}>
        <button className="btn btn-primary" disabled={saving} onClick={() => void save()}>
          {saving ? <Loader2 size={14} className="spin" /> : <Check size={14} />}保存
        </button>
        <button className="btn btn-outline" onClick={() => { setEditing(false); setForm(day) }}>
          <X size={14} />取消
        </button>
      </div>
    </div>
  )
}

/* ==================== 短语 / 单词编辑 ==================== */

function PhraseSection({ day, onChanged }: { day: AdminDay; onChanged: () => void }) {
  const [adding, setAdding] = useState(false)

  return (
    <div className="admin-items">
      {day.phrases.map((p) => (
        <PhraseItemForm key={p.id} phrase={p} onChanged={onChanged} />
      ))}
      {adding && (
        <PhraseItemForm
          key="new-phrase"
          phrase={{
            id: 0, content_id: day.id, phrase: '', meaning: '', explanation: '',
            examples: [{ en: '', cn: '' }], source: '场景编写', sort_order: 0,
          }}
          onCancel={() => setAdding(false)}
          onChanged={onChanged}
        />
      )}
      <button className="btn btn-outline btn-block" onClick={() => setAdding(true)}>
        <Plus size={14} />添加短语
      </button>
    </div>
  )
}

function PhraseItemForm({ phrase, onChanged, onCancel }: {
  phrase: AdminPhrase
  onChanged: () => void
  onCancel?: () => void
}) {
  const isNew = phrase.id === 0
  const [open, setOpen] = useState(isNew)
  const [form, setForm] = useState(phrase)
  const [example, setExample] = useState(phrase.examples[0] ?? { en: '', cn: '' })
  const [saving, setSaving] = useState(false)
  const [confirmDel, setConfirmDel] = useState(false)

  const save = async () => {
    if (!form.phrase.trim() || !form.explanation.trim()) {
      showToast('短语和讲解必填')
      return
    }
    setSaving(true)
    const payload = {
      phrase: form.phrase, meaning: form.meaning, explanation: form.explanation,
      source: form.source, examples: example.en ? [example] : [],
    }
    try {
      if (isNew) {
        await adminApi.post(`/admin/content/${phrase.content_id}/phrase`, payload)
        onCancel?.()
      } else {
        await adminApi.put(`/admin/phrase/${phrase.id}`, payload)
      }
      showToast('已保存')
      setOpen(false)
      onChanged()
    } catch (e) {
      showToast(e instanceof Error ? e.message : '保存失败')
    } finally {
      setSaving(false)
    }
  }

  const remove = async () => {
    setConfirmDel(false)
    try {
      await adminApi.del(`/admin/phrase/${phrase.id}`)
      showToast('已删除')
      onChanged()
    } catch (e) {
      showToast(e instanceof Error ? e.message : '删除失败')
    }
  }

  if (!open) {
    return (
      <div className="card card--md admin-item" onClick={() => setOpen(true)} role="button">
        <div className="row" style={{ justifyContent: 'space-between', gap: 8 }}>
          <div style={{ minWidth: 0 }}>
            <div className="admin-item__title">{form.phrase}</div>
            <div className="hint" style={{ fontSize: 12 }}>{form.meaning}</div>
          </div>
          <Pencil size={15} className="hint" />
        </div>
      </div>
    )
  }
  return (
    <div className="card card--md admin-form">
      <div className="admin-form__head">
        <span>{isNew ? '新短语' : '编辑短语'}</span>
        {!isNew && (
          <button className="text-action" style={{ color: 'var(--color-error)' }} onClick={() => setConfirmDel(true)}>
            <Trash2 size={14} />删除
          </button>
        )}
      </div>
      <Field label="短语（建议 2-6 个单词，不写整句）" value={form.phrase} onChange={(v) => setForm({ ...form, phrase: v })} />
      <Field label="中文释义" value={form.meaning ?? ''} onChange={(v) => setForm({ ...form, meaning: v })} />
      <Field label="讲解" value={form.explanation} onChange={(v) => setForm({ ...form, explanation: v })} textarea />
      <Field label="出处" value={form.source ?? ''} onChange={(v) => setForm({ ...form, source: v })} />
      <Field label="例句（英文，需包含短语）" value={example.en} onChange={(en) => setExample({ ...example, en })} />
      <Field label="例句（中文）" value={example.cn} onChange={(cn) => setExample({ ...example, cn })} />
      <div className="row" style={{ gap: 8 }}>
        <button className="btn btn-primary" disabled={saving} onClick={() => void save()}>
          {saving ? <Loader2 size={14} className="spin" /> : <Check size={14} />}保存
        </button>
        <button className="btn btn-outline" onClick={() => (isNew ? onCancel?.() : setOpen(false))}>
          <X size={14} />取消
        </button>
      </div>
      {confirmDel && (
        <Confirm title="删除这条短语？" desc={`${form.phrase} 将从当天内容中移除。`}
          confirmText="删除" onConfirm={() => void remove()} onCancel={() => setConfirmDel(false)} />
      )}
    </div>
  )
}

function WordSection({ day, onChanged }: { day: AdminDay; onChanged: () => void }) {
  const [adding, setAdding] = useState(false)

  return (
    <div className="admin-items">
      {day.words.map((w) => (
        <WordItemForm key={w.id} word={w} onChanged={onChanged} />
      ))}
      {adding && (
        <WordItemForm
          key="new-word"
          word={{
            id: 0, content_id: day.id, word: '', phonetic: '', part_of_speech: '',
            meaning: '', example: '', example_cn: '', usage_note: '',
            context_meanings: [], sort_order: 0,
          }}
          onCancel={() => setAdding(false)}
          onChanged={onChanged}
        />
      )}
      <button className="btn btn-outline btn-block" onClick={() => setAdding(true)}>
        <Plus size={14} />添加单词
      </button>
    </div>
  )
}

function WordItemForm({ word, onChanged, onCancel }: {
  word: AdminWord
  onChanged: () => void
  onCancel?: () => void
}) {
  const isNew = word.id === 0
  const [open, setOpen] = useState(isNew)
  const [form, setForm] = useState(word)
  const [saving, setSaving] = useState(false)
  const [confirmDel, setConfirmDel] = useState(false)

  const save = async () => {
    if (!form.word.trim()) {
      showToast('单词必填')
      return
    }
    setSaving(true)
    try {
      if (isNew) {
        await adminApi.post(`/admin/content/${word.content_id}/word`, form)
        onCancel?.()
      } else {
        await adminApi.put(`/admin/word/${word.id}`, form)
      }
      showToast('已保存')
      setOpen(false)
      onChanged()
    } catch (e) {
      showToast(e instanceof Error ? e.message : '保存失败')
    } finally {
      setSaving(false)
    }
  }

  const remove = async () => {
    setConfirmDel(false)
    try {
      await adminApi.del(`/admin/word/${word.id}`)
      showToast('已删除')
      onChanged()
    } catch (e) {
      showToast(e instanceof Error ? e.message : '删除失败')
    }
  }

  if (!open) {
    return (
      <div className="card card--md admin-item" onClick={() => setOpen(true)} role="button">
        <div className="row" style={{ justifyContent: 'space-between', gap: 8 }}>
          <div style={{ minWidth: 0 }}>
            <div className="admin-item__title">
              {form.word}
              {form.part_of_speech && <span className="hint" style={{ fontSize: 12, marginLeft: 6 }}>{form.part_of_speech}</span>}
            </div>
            <div className="hint" style={{ fontSize: 12 }}>{form.meaning}</div>
          </div>
          <Pencil size={15} className="hint" />
        </div>
      </div>
    )
  }
  return (
    <div className="card card--md admin-form">
      <div className="admin-form__head">
        <span>{isNew ? '新单词' : '编辑单词'}</span>
        {!isNew && (
          <button className="text-action" style={{ color: 'var(--color-error)' }} onClick={() => setConfirmDel(true)}>
            <Trash2 size={14} />删除
          </button>
        )}
      </div>
      <Field label="单词" value={form.word} onChange={(v) => setForm({ ...form, word: v })} />
      <Field label="音标" value={form.phonetic ?? ''} onChange={(v) => setForm({ ...form, phonetic: v })} />
      <Field label="词性" value={form.part_of_speech ?? ''} onChange={(v) => setForm({ ...form, part_of_speech: v })} />
      <Field label="中文释义" value={form.meaning ?? ''} onChange={(v) => setForm({ ...form, meaning: v })} />
      <Field label="例句（英文）" value={form.example ?? ''} onChange={(v) => setForm({ ...form, example: v })} />
      <Field label="例句（中文）" value={form.example_cn ?? ''} onChange={(v) => setForm({ ...form, example_cn: v })} />
      <Field label="用法注记" value={form.usage_note ?? ''} onChange={(v) => setForm({ ...form, usage_note: v })} textarea />
      <div className="row" style={{ gap: 8 }}>
        <button className="btn btn-primary" disabled={saving} onClick={() => void save()}>
          {saving ? <Loader2 size={14} className="spin" /> : <Check size={14} />}保存
        </button>
        <button className="btn btn-outline" onClick={() => (isNew ? onCancel?.() : setOpen(false))}>
          <X size={14} />取消
        </button>
      </div>
      {confirmDel && (
        <Confirm title="删除这个单词？" desc={`${form.word} 将从当天内容中移除。`}
          confirmText="删除" onConfirm={() => void remove()} onCancel={() => setConfirmDel(false)} />
      )}
    </div>
  )
}

/* ==================== 干扰项管理 ==================== */

function DistractorSection({ contentId }: { contentId: number }) {
  const { data, loading, error, refresh } = useAdminApi<DistractorListResponse>(
    () => adminApi.get(`/admin/distractors?content_id=${contentId}`), [contentId],
  )
  const [edits, setEdits] = useState<Record<number, string>>({})
  const [savingId, setSavingId] = useState<number | null>(null)
  const [prewarming, setPrewarming] = useState(false)

  /** 预热/补齐该课全部选择题的 AI 干扰项（后台任务，已缓存的跳过） */
  const prewarm = async () => {
    setPrewarming(true)
    try {
      const { job_id } = await adminApi.post<{ job_id: string }>(`/admin/content/${contentId}/distractors/prewarm`, {})
      const job = await waitForJob(job_id)
      if (job.status === 'done') {
        showToast(job.summary || '干扰项已预热')
      } else {
        showToast(job.error || '部分题目预热失败，可重试补齐')
      }
      refresh()
    } catch (e) {
      showToast(e instanceof Error ? e.message : '预热失败')
    } finally {
      setPrewarming(false)
    }
  }

  const save = async (entry: DistractorEntry) => {
    const raw = edits[entry.id] ?? entry.distractors.join('、')
    const list = raw.split(/[,，、]/).map((s) => s.trim()).filter(Boolean)
    if (list.length === 0) {
      showToast('至少填一个干扰项')
      return
    }
    setSavingId(entry.id)
    try {
      await adminApi.put(`/admin/distractors/${entry.id}`, { distractors: list })
      showToast('已保存')
      refresh()
    } catch (e) {
      showToast(e instanceof Error ? e.message : '保存失败')
    } finally {
      setSavingId(null)
    }
  }

  const remove = async (entry: DistractorEntry) => {
    try {
      await adminApi.del(`/admin/distractors/${entry.id}`)
      showToast('已删除，出题时会重新生成')
      refresh()
    } catch (e) {
      showToast(e instanceof Error ? e.message : '删除失败')
    }
  }

  if (loading) return <LoadingDots />
  if (error) return <ErrorState message={error} onRetry={refresh} />
  if (!data) return null

  // 预热按钮：发布后自动预热失败、或想给存量课补齐时手动触发（已缓存的组合会跳过）
  const prewarmBar = (
    <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, flexWrap: 'wrap', gap: 8 }}>
      <span className="hint" style={{ fontSize: 12 }}>
        发布时会自动预热全部选择题；这里可手动补齐缺失的（已缓存的不会重复生成）。
      </span>
      <button className="btn btn-outline" disabled={prewarming} onClick={() => void prewarm()}>
        {prewarming ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />}
        {prewarming ? '预热中…' : '预热干扰项'}
      </button>
    </div>
  )

  if (data.items.length === 0) {
    return (
      <div className="admin-items">
        {prewarmBar}
        <div className="card card--md muted" style={{ fontSize: 13 }}>
          这天还没有干扰项缓存。学员进入学习/测验后 AI 会按需生成，也可以直接预热。
        </div>
      </div>
    )
  }


  const grouped = new Map<string, DistractorEntry[]>()
  for (const it of data.items) {
    const key = `${it.item_type}:${it.item_text}`
    grouped.set(key, [...(grouped.get(key) ?? []), it])
  }

  return (
    <div className="admin-items">
      {prewarmBar}
      {[...grouped.entries()].map(([key, entries]) => (
        <div key={key} className="card card--md admin-dgroup">
          <div className="admin-dgroup__title">
            {key.split(':')[1]} <span className="hint">（{key.split(':')[0] === 'phrase' ? '短语' : '单词'}）</span>
          </div>
          {entries.map((entry) => (
            <div key={entry.id} className="admin-drow">
              <div className="row" style={{ justifyContent: 'space-between', marginBottom: 4 }}>
                <span className="hint" style={{ fontSize: 12 }}>
                  {qtypeLabel(entry.question_type)}
                  <span className="src-badge" style={{ marginLeft: 6 }}>{entry.scope === 'learn' ? '学习' : '测验'}</span>
                  {entry.expired && <span className="src-badge" style={{ marginLeft: 6, color: 'var(--color-warning)' }}>已过期</span>}
                </span>
                <button className="text-action" style={{ color: 'var(--color-error)', fontSize: 12 }} onClick={() => void remove(entry)}>
                  <Trash2 size={13} />
                </button>
              </div>
              <div className="row" style={{ gap: 6 }}>
                <input
                  className="admin-input grow"
                  value={edits[entry.id] ?? entry.distractors.join('、')}
                  placeholder="用、分隔各干扰项"
                  onChange={(e) => setEdits({ ...edits, [entry.id]: e.target.value })}
                />
                <button className="btn btn-outline" disabled={savingId === entry.id} onClick={() => void save(entry)}>
                  {savingId === entry.id ? <Loader2 size={13} className="spin" /> : <Check size={13} />}
                </button>
              </div>
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}

/* ==================== AI 设置 ==================== */



/* ==================== 用户记录 ==================== */

function fmtDateTime(value?: string | null) {
  return formatDateTime(value)
}

function accountTypeLabel(type: AdminUser['account_type']) {
  return type === 'sms' ? '短信账号'
    : type === 'email' ? '邮箱账号'
      : type === 'web' ? '网页账号'
        : type === 'wechat' ? '微信账号' : '其他账号'
}

function platformLabel(platform?: AdminUser['register_platform']) {
  if (platform === 'ios') return 'iOS'
  if (platform === 'android') return 'Android'
  if (platform === 'web') return 'Web'
  if (platform === 'wechat') return '小程序'
  return '历史未知'
}

function platformTone(platform?: AdminUser['register_platform']) {
  if (platform === 'ios' || platform === 'android' || platform === 'web' || platform === 'wechat') {
    return platform
  }
  return 'unknown'
}

function studyPlatformsSummary(user: AdminUser): string {
  const list = user.study_platforms && user.study_platforms.length > 0
    ? user.study_platforms
    : (user.last_study_platform ? [user.last_study_platform] : [])
  return list.length > 0 ? list.map((p) => platformLabel(p)).join('、') : '暂无记录'
}

function userIdentity(user: AdminUser) {
  return user.phone ?? user.email ?? user.account_label
}

function notificationKindLabel(kind: string): string {
  switch (kind) {
    case 'morning_theme':
      return '09:00 主题'
    case 'ai_practice':
      return '打卡后实战'
    case 'streak_guard':
      return '连胜守护'
    case 'streak_broken':
      return '断签重拾'
    case 'inactive_nudge':
      return '未上线唤醒'
    case 'daily_checkin':
      return '打卡提醒'
    default:
      return '学习通知'
  }
}

function fmtShortNotifTime(iso?: string | null): string {
  const full = fmtDateTime(iso)
  return full && full.length >= 16 ? full.slice(5, 16) : full
}

function emptyNotifReason(permissionState?: string | null, detailed = false): string {
  if (permissionState === 'denied') {
    return detailed
      ? '系统通知权限未开启，无法向设备发送通知。'
      : '系统权限未开启，无法送达'
  }
  if (permissionState === 'granted') {
    return detailed
      ? '暂无已送达的通知记录（等待下次到点自动记录）。'
      : '暂无已送达通知（等待下次到点）'
  }
  return detailed
    ? '待客户端打开热更新后同步，或尚未到首次提醒时间。'
    : '待客户端更新同步'
}

function formatNativeVersionText(cv?: AdminUserClientVersion | null): string | null {
  if (!cv?.native_version) return null
  return cv.native_build !== null && cv.native_build !== undefined
    ? `${cv.native_version} (${cv.native_build})`
    : cv.native_version
}

function nativeVersionTargetTitle(cv?: AdminUserClientVersion | null): string | undefined {
  if (!cv?.target_native_version) return undefined
  const target = cv.target_native_build !== null && cv.target_native_build !== undefined
    ? `${cv.target_native_version} (${cv.target_native_build})`
    : cv.target_native_version
  return cv.native_latest ? `已是最新底座（目标 ${target}）` : `需更新底座至 ${target}`
}

function otaVersionTargetTitle(cv?: AdminUserClientVersion | null): string | undefined {
  if (!cv?.target_ota_version) return undefined
  return cv.ota_latest
    ? `OTA 已是最新（v${cv.target_ota_version}）`
    : `需更新 OTA 至 v${cv.target_ota_version}`
}

function UserDetailDialog({ user, latestAppVersion, onClose, onRequestAdjustQuota, onRequestDelete }: {
  user: AdminUser
  latestAppVersion?: string | null
  onClose: () => void
  onRequestAdjustQuota: (user: AdminUser) => void
  onRequestDelete: (user: AdminUser) => void
}) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const journey = useAdminApi<AdminUserLearningJourney>(
    () => adminApi.get(`/admin/users/${encodeURIComponent(user.user_id)}/learning-journey`),
    [user.user_id],
  )
  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (!dialog.open) dialog.showModal()
    return () => { if (dialog.open) dialog.close() }
  }, [user.user_id])

  const surveyStatus = user.survey_completed
    ? '已完成问卷'
    : user.survey_skipped
      ? '已跳过问卷'
      : '待填写问卷'
  const scenarioText = user.learning_scenarios && user.learning_scenarios.length > 0
    ? user.learning_scenarios.map(scenarioLabel).join('、')
    : '—'
  const conversationSecs = user.conversation_seconds ?? 0
  const conversationCnt = user.conversation_sessions ?? 0
  const conversationDurationText = conversationCnt > 0
    ? `${durationText(conversationSecs)}（${conversationCnt} 次）`
    : durationText(conversationSecs)
  const cv = user.client_version
  const nativeText = formatNativeVersionText(cv)
  const nativePlatText = cv?.native_platform ? platformLabel(cv.native_platform) : ''
  const nativeDetailText = nativeText
    ? `${nativePlatText ? `${nativePlatText} ` : ''}${nativeText}${
      cv?.native_latest === true ? '（最新）' : cv?.native_latest === false ? '（待更新）' : ''
    }`
    : '待上报'
  const otaDetailText = cv?.ota_version
    ? `v${cv.ota_version}${
      cv.ota_latest === true
        ? '（已是最新）'
        : cv.ota_latest === false
          ? `（待更新至 v${cv.target_ota_version}）`
          : ''
    }`
    : '待上报'
  const targetWeb = latestAppVersion || cv?.target_ota_version
  const webDetailText = cv?.web_version
    ? `v${cv.web_version}${
      targetWeb ? (cv.web_version === targetWeb ? '（最新）' : `（线上 v${targetWeb}）`) : ''
    }`
    : null

  const stats: Array<[string, string | number]> = [
    ['注册来源端', platformLabel(user.register_platform)],
    ['最近学习端', user.last_study_platform ? platformLabel(user.last_study_platform) : '暂无记录'],
    ['学习使用端', studyPlatformsSummary(user)],
    ['客户端底座', nativeDetailText],
    ['OTA 热更新', otaDetailText],
    ...(webDetailText ? [['网页端版本', webDetailText] as [string, string]] : []),
    ...(cv?.updated_at ? [['版本上报时间', fmtDateTime(cv.updated_at)] as [string, string]] : []),
    ['推送难度', difficultyMeta(user.difficulty_preference).badgeText],
    ['问卷状态', surveyStatus],
    ['学习场景', scenarioText],
    ['AI 对话使用时长', conversationDurationText],
    ['AI 语音余额', user.quota_initialized === false
      ? `${durationText(user.balance_seconds)}（未激活）`
      : durationText(user.balance_seconds)],
    ['当前连续学习', `${user.active_streak_days ?? user.study_streak} 天`],
    ...(user.checked_in_today !== undefined
      ? [
          ['今日打卡', user.checked_in_today ? '已打卡' : '未打卡'] as [string, string],
          ['累计打卡天数', `${user.checkin_days ?? 0} 天`] as [string, string],
        ]
      : []),
    ['累计学习天数', `${user.total_study_days} 天`],
    ['最近学习日', user.last_study_date ?? '—'],
    ['已学条目', user.learned_items],
    ['平均记忆等级', user.avg_mastery ?? '—'],
    ['学习次数', user.learn_sessions],
    ['学习时长', durationText(user.learn_seconds)],
    ['最近学习', fmtDateTime(user.last_learn_at)],
    ['测验答题', user.quiz_answers],
    ['复习次数', user.review_count],
    ['已获成就', user.achievements],
  ]

  return (
    <dialog
      ref={dialogRef}
      className="admin-review-dialog admin-user-dialog"
      aria-label="用户详情"
      onCancel={onClose}
      onClose={(event) => { if (!event.currentTarget.open) onClose() }}
      onClick={(event) => { if (event.target === event.currentTarget) dialogRef.current?.close() }}
    >
      <div className="admin-section-head">
        <div>
          <h2>{userIdentity(user)}</h2>
          <p className="hint" style={{ fontSize: 12 }}>
            {accountTypeLabel(user.account_type)} · {user.openid}{user.nickname ? ` · ${user.nickname}` : ''}
          </p>
        </div>
        <button type="button" className="icon-button" aria-label="关闭用户详情" onClick={onClose}>
          <X size={18} />
        </button>
      </div>

      <div className="admin-user-kpi-grid">
        {stats.map(([label, value]) => (
          <div key={label} className="admin-user-kpi">
            <span>{label}</span>
            <strong>{value}</strong>
          </div>
        ))}
      </div>

      <section className="admin-user-notif-panel" aria-label="用户通知偏好与最近推送">
        <div className="admin-user-notif-panel__head">
          <strong>通知提醒偏好</strong>
          {user.reminder_settings?.reminder_enabled ? (
            <span className="admin-notif-status is-on">已开启通知</span>
          ) : (
            <span className="admin-notif-status is-off">已关闭通知</span>
          )}
        </div>

        {user.reminder_settings?.reminder_enabled ? (
          <>
            <div className="admin-user-notif-prefs-grid">
              <div className="admin-user-notif-pref">
                <span>09:00 每日主题推送</span>
                <strong>{user.reminder_settings.morning_reminder_enabled !== false ? '已开启' : '已关闭'}</strong>
              </div>
              <div className="admin-user-notif-pref">
                <span>每日打卡状态提醒</span>
                <strong>
                  {user.reminder_settings.evening_nudge_enabled !== false
                    ? `已开启（${user.reminder_settings.evening_nudge_time || '20:30'}）`
                    : '已关闭'}
                </strong>
              </div>
              <div className="admin-user-notif-pref">
                <span>打卡后 AI 场景实战</span>
                <strong>{user.reminder_settings.ai_practice_reminder_enabled !== false ? '已开启' : '已关闭'}</strong>
              </div>
            </div>

            <div className="admin-user-notif-recent">
              <div className="admin-user-notif-recent__title">最近收到的两次通知</div>
              {(user.recent_notifications ?? []).length > 0 ? (
                <div className="admin-notif-list">
                  {(user.recent_notifications ?? []).slice(0, 2).map((item, idx) => (
                    <div key={`${item.sent_at}-${item.kind}-${idx}`} className={`admin-notif-item is-${item.kind}`}>
                      <div className="admin-notif-item__meta">
                        <span className="admin-notif-item__meta-left">
                          <span className="admin-notif-item__seq">{idx === 0 ? '最新' : '上一条'}</span>
                          <span className="admin-notif-item__tag">{notificationKindLabel(item.kind)}</span>
                        </span>
                        <span className="admin-notif-item__time mono">{fmtDateTime(item.sent_at)}</span>
                      </div>
                      <div className="admin-notif-item__title">{item.title}</div>
                      <div className="admin-notif-item__body">{item.body}</div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="admin-user-notif-empty">
                  {emptyNotifReason(user.reminder_settings.permission_state, true)}
                </p>
              )}
            </div>
          </>
        ) : (
          <p className="admin-user-notif-empty">该用户未开启或已关闭通知提醒。</p>
        )}
      </section>

      <section className="admin-user-notif-panel admin-user-journey-panel" aria-label="学习轨迹">
        <div className="admin-user-notif-panel__head">
          <strong>学习轨迹</strong>
          {journey.data?.last_stop && (
            <span className="admin-journey-stop">{formatJourneyStop(journey.data.last_stop)}</span>
          )}
        </div>
        {journey.loading && !journey.data ? (
          <p className="admin-user-notif-empty">正在读取学习轨迹…</p>
        ) : journey.error || !journey.data ? (
          <p className="admin-user-notif-empty">暂无学习轨迹记录。</p>
        ) : (
          <>
            {journey.data.problems.length > 0 && (
              <div className="admin-journey-problems">
                {journey.data.problems.map((prob) => {
                  const impact = describeExceptionImpact(prob.error_code, prob.stage).impact
                  return (
                    <div key={`${prob.error_code}:${prob.stage ?? ''}`} className="admin-journey-problem">
                      <span>{impact || prob.reason}</span>
                      <span className="mono">{prob.count} 次 · {fmtDateTime(prob.last_at)}</span>
                    </div>
                  )
                })}
              </div>
            )}
            {journey.data.timeline.length > 0 ? (
              <div className="admin-journey-timeline">
                {journey.data.timeline.map((item, idx) => {
                  const summary = formatTimelineSummary(item)
                  return (
                    <div key={`${item.at}-${item.event}-${idx}`} className={`admin-journey-item is-${item.kind}`}>
                      <div className="admin-journey-item__main">
                        <strong>{summary.title}</strong>
                        {summary.detail && <span>{summary.detail}</span>}
                      </div>
                      <time className="mono">{fmtDateTime(item.at)}</time>
                    </div>
                  )
                })}
              </div>
            ) : (
              <p className="admin-user-notif-empty">暂无漏斗与学习事件记录。</p>
            )}
          </>
        )}
      </section>

      <div className="admin-user-dialog__foot">
        <span className="hint" style={{ fontSize: 12 }}>注册时间：{fmtDateTime(user.created_at)}</span>
        <div className="row" style={{ gap: 8 }}>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            onClick={() => {
              onClose()
              onRequestAdjustQuota(user)
            }}
          >
            <Sliders size={14} />调整额度
          </button>
          <button
            type="button"
            className="btn btn-outline btn-sm is-danger"
            onClick={() => {
              onClose()
              onRequestDelete(user)
            }}
          >
            <Trash2 size={14} />删除用户
          </button>
        </div>
      </div>
    </dialog>
  )
}

const MAX_ADMIN_ADJUST_SECONDS = 600_000
const DELTA_MINUTE_PRESETS = [5, 15, 30, 60, -5, -15]
const SET_MINUTE_PRESETS = [0, 15, 30, 60]

function UserQuotaDialog({ user, onClose, onSaved }: {
  user: AdminUser
  onClose: () => void
  onSaved: (res: AdminQuotaAdjustResponse) => void
}) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const [mode, setMode] = useState<AdminQuotaAdjustMode>('delta')
  const [minutesInput, setMinutesInput] = useState('15')
  const [note, setNote] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (!dialog.open) dialog.showModal()
    return () => { if (dialog.open) dialog.close() }
  }, [user.user_id])

  const trimmed = minutesInput.trim()
  const validFormat = mode === 'delta' ? /^-?\d+$/.test(trimmed) : /^\d+$/.test(trimmed)
  const parsedMinutes = validFormat ? Number(trimmed) : null
  const deltaSeconds = parsedMinutes === null
    ? null
    : (mode === 'delta' ? parsedMinutes * 60 : parsedMinutes * 60 - user.balance_seconds)
  const targetSeconds = parsedMinutes === null
    ? null
    : (mode === 'delta' ? user.balance_seconds + parsedMinutes * 60 : parsedMinutes * 60)

  let validationError: string | null = null
  if (parsedMinutes === null) {
    validationError = mode === 'delta' ? '请输入整数分钟数（可为负数）' : '请输入非负整数分钟数'
  } else if (targetSeconds !== null && targetSeconds < 0) {
    validationError = '扣减超出当前余额'
  } else if (
    (targetSeconds !== null && targetSeconds > MAX_ADMIN_ADJUST_SECONDS)
    || (deltaSeconds !== null && Math.abs(deltaSeconds) > MAX_ADMIN_ADJUST_SECONDS)
  ) {
    validationError = '超出上限（10000 分钟）'
  } else if (deltaSeconds === 0) {
    validationError = '余额无变化'
  }

  const switchMode = (nextMode: AdminQuotaAdjustMode) => {
    if (nextMode === mode) return
    setMode(nextMode)
    setError(null)
    setMinutesInput(nextMode === 'delta' ? '15' : String(Math.floor(user.balance_seconds / 60)))
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (submitting || validationError !== null || deltaSeconds === null || targetSeconds === null) return
    setSubmitting(true)
    setError(null)
    try {
      const payload = {
        mode,
        seconds: mode === 'delta' ? deltaSeconds : targetSeconds,
        ...(note.trim() ? { note: note.trim() } : {}),
      }
      const res = await adminApi.post<AdminQuotaAdjustResponse>(
        `/admin/users/${encodeURIComponent(user.user_id)}/quota`,
        payload,
      )
      onSaved(res)
    } catch (e) {
      setError(e instanceof Error ? e.message : '调整额度失败')
    } finally {
      setSubmitting(false)
    }
  }

  const presets = mode === 'delta' ? DELTA_MINUTE_PRESETS : SET_MINUTE_PRESETS

  return (
    <dialog
      ref={dialogRef}
      className="admin-review-dialog admin-quota-dialog"
      aria-label="调整 AI 对话额度"
      onCancel={(event) => {
        if (submitting) event.preventDefault()
        else onClose()
      }}
      onClose={(event) => { if (!event.currentTarget.open && !submitting) onClose() }}
      onClick={(event) => { if (event.target === event.currentTarget && !submitting) dialogRef.current?.close() }}
    >
      <div className="admin-section-head">
        <div>
          <h2>调整 AI 对话额度</h2>
          <p className="hint" style={{ fontSize: 12 }}>
            {userIdentity(user)} · {accountTypeLabel(user.account_type)} · {user.openid}
            {user.nickname ? ` · ${user.nickname}` : ''}
          </p>
        </div>
        <button
          type="button"
          className="icon-button"
          aria-label="关闭调额弹窗"
          disabled={submitting}
          onClick={onClose}
        >
          <X size={18} />
        </button>
      </div>

      <form className="admin-quota-form" onSubmit={(e) => void submit(e)}>
        <div className="admin-quota-summary">
          <span>当前余额</span>
          <strong>{durationText(user.balance_seconds)}</strong>
        </div>

        {user.quota_initialized === false && (
          <div className="admin-quota-notice" role="note">
            该用户尚未触发新手 15 分钟懒赠送；直接调整会立即创建额度账户并以此处设定为准（不再重复发放新手 15 分钟）。
          </div>
        )}

        <div className="admin-quota-mode" role="radiogroup" aria-label="调整方式">
          <div className="admin-segment">
            <button
              type="button"
              className={`admin-segment__btn${mode === 'delta' ? ' is-active' : ''}`}
              aria-pressed={mode === 'delta'}
              onClick={() => switchMode('delta')}
            >
              增减时长
            </button>
            <button
              type="button"
              className={`admin-segment__btn${mode === 'set' ? ' is-active' : ''}`}
              aria-pressed={mode === 'set'}
              onClick={() => switchMode('set')}
            >
              直接设为
            </button>
          </div>
        </div>

        <label className="admin-field">
          <span className="admin-field__label">
            {mode === 'delta' ? '调整分钟数（正数增加，负数扣减）' : '目标分钟数'}
          </span>
          <input
            type="number"
            step={1}
            value={minutesInput}
            onChange={(e) => { setMinutesInput(e.target.value); setError(null) }}
          />
        </label>

        <div className="admin-quota-presets" aria-label="快捷分钟数">
          {presets.map((preset) => (
            <button
              key={preset}
              type="button"
              className={`btn btn-outline btn-sm${trimmed === String(preset) ? ' is-selected' : ''}`}
              onClick={() => { setMinutesInput(String(preset)); setError(null) }}
            >
              {mode === 'delta' && preset > 0 ? `+${preset} 分` : `${preset} 分`}
            </button>
          ))}
        </div>

        <div className={`admin-quota-preview${validationError ? ' is-error' : ''}`}>
          {validationError
            ? validationError
            : `调整后余额：${durationText(targetSeconds ?? 0)}`}
        </div>

        <label className="admin-field">
          <span className="admin-field__label">备注（选填）</span>
          <input
            type="text"
            maxLength={200}
            value={note}
            placeholder="选填：如补发新手 15 分钟、线下充值或测试调整"
            onChange={(e) => setNote(e.target.value)}
          />
        </label>

        {error && <div className="admin-quota-error" role="alert">{error}</div>}

        <div className="admin-quota-dialog__foot">
          <button type="button" className="btn btn-outline btn-sm" disabled={submitting} onClick={onClose}>
            取消
          </button>
          <button
            type="submit"
            className="btn btn-primary btn-sm"
            disabled={submitting || validationError !== null}
          >
            {submitting ? <Loader2 size={14} className="spin" /> : null}
            确认调整
          </button>
        </div>
      </form>
    </dialog>
  )
}

const USER_QUICK_FILTERS: Array<{ key: UserQuickFilter; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'registered_today', label: '今日新增' },
  { key: 'checked_in_today', label: '今日已打卡' },
  { key: 'streak_active', label: '连续 ≥2 天' },
  { key: 'streak_7_plus', label: '连续 ≥7 天' },
  { key: 'active_today', label: '今日活跃' },
  { key: 'active_7d', label: '近 7 日活跃' },
  { key: 'platform_ios', label: 'iOS' },
  { key: 'platform_android', label: 'Android' },
  { key: 'platform_web', label: 'Web' },
  { key: 'has_conversation', label: '用过 AI 对话' },
  { key: 'reminder_enabled', label: '已开通知' },
  { key: 'outdated_native', label: '底座待更新' },
  { key: 'outdated_ota', label: 'OTA 待更新' },
]

function matchesUserQuickFilter(user: AdminUser, filter: UserQuickFilter): boolean {
  const usesPlatform = (target: 'ios' | 'android' | 'web') => (
    user.register_platform === target
    || user.last_study_platform === target
    || (user.study_platforms ?? []).includes(target)
  )
  switch (filter) {
    case 'registered_today':
      return Boolean(user.registered_today)
    case 'checked_in_today':
      return Boolean(user.checked_in_today)
    case 'streak_active':
      return (user.active_streak_days ?? 0) >= 2
    case 'streak_7_plus':
      return (user.active_streak_days ?? 0) >= 7
    case 'active_today':
      return Boolean(user.active_today)
    case 'active_7d':
      return Boolean(user.active_7d)
    case 'platform_ios':
      return usesPlatform('ios')
    case 'platform_android':
      return usesPlatform('android')
    case 'platform_web':
      return usesPlatform('web')
    case 'has_conversation':
      return (user.conversation_seconds ?? 0) > 0
    case 'reminder_enabled':
      return Boolean(user.reminder_settings?.reminder_enabled)
    case 'outdated_native':
      return user.client_version?.native_latest === false
    case 'outdated_ota':
      return user.client_version?.ota_latest === false
    default:
      return true
  }
}

function UsersPanel({ onUsersSeen }: { onUsersSeen?: () => void }) {
  const { data, loading, error, refresh } = useAdminApi<AdminUserListResponse>(
    () => adminApi.get('/admin/users'), [],
  )
  const [query, setQuery] = useState('')
  const [onlyNew, setOnlyNew] = useState(false)
  const [quickFilter, setQuickFilter] = useState<UserQuickFilter>('all')
  const [inspecting, setInspecting] = useState<AdminUser | null>(null)
  const [adjustingQuota, setAdjustingQuota] = useState<AdminUser | null>(null)
  const [pendingDelete, setPendingDelete] = useState<AdminUser | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const markedSeenRef = useRef(false)

  useEffect(() => {
    if (!data || markedSeenRef.current) return
    const needsMark = (data.new_count ?? 0) > 0 || data.last_seen_at === null
    if (!needsMark) return
    markedSeenRef.current = true
    void adminApi.post('/admin/users/mark-seen', {})
      .then(() => { onUsersSeen?.() })
      .catch(() => { /* 忽略标记失败，避免干扰列表浏览 */ })
  }, [data, onUsersSeen])

  const removeUser = async () => {
    if (!pendingDelete || deletingId) return
    const target = pendingDelete
    setDeletingId(target.user_id)
    try {
      await adminApi.del(`/admin/users/${encodeURIComponent(target.user_id)}`)
      setPendingDelete(null)
      showToast(`已删除用户 ${userIdentity(target)}`)
      refresh()
    } catch (e) {
      setPendingDelete(null)
      showToast(e instanceof Error ? e.message : '删除用户失败')
    } finally {
      setDeletingId(null)
    }
  }

  const normalized = query.trim().toLowerCase()
  const userItems = data?.items
  const filtered = useMemo(() => {
    if (!userItems) return []
    return userItems.filter((u) => {
      if (onlyNew && !u.is_new) return false
      if (!matchesUserQuickFilter(u, quickFilter)) return false
      if (!normalized) return true
      const studyLabels = (u.study_platforms ?? []).map((p) => platformLabel(p)).join(' ')
      const versionTokens = [
        u.client_version?.native_version ?? '',
        u.client_version?.ota_version ?? '',
        u.client_version?.web_version ?? '',
      ].join(' ').toLowerCase()
      return (
        (u.phone ?? '').toLowerCase().includes(normalized)
        || (u.email ?? '').toLowerCase().includes(normalized)
        || u.account_label.toLowerCase().includes(normalized)
        || u.openid.toLowerCase().includes(normalized)
        || (u.nickname ?? '').toLowerCase().includes(normalized)
        || platformLabel(u.register_platform).toLowerCase().includes(normalized)
        || studyLabels.toLowerCase().includes(normalized)
        || versionTokens.includes(normalized)
      )
    })
  }, [userItems, onlyNew, quickFilter, normalized])

  if (loading && !data) return <LoadingDots />
  if (error) return <ErrorState message={error} onRetry={refresh} />
  if (!data) return null

  const newCount = data.new_count ?? 0
  const todayCount = data.today_count ?? 0
  const survey = data.survey_summary
  const surveyCompleted = survey?.completed_count ?? 0
  const surveyTotal = survey?.total_users ?? data.total
  const surveyRate = surveyTotal > 0 ? Math.round((surveyCompleted / surveyTotal) * 100) : 0
  const topDifficulty = survey && surveyCompleted > 0
    ? [...DIFFICULTY_OPTIONS].sort(
        (a, b) => (survey.difficulty_counts[b.tier] ?? 0) - (survey.difficulty_counts[a.tier] ?? 0),
      )[0]
    : null
  const selectQuickFilter = (next: UserQuickFilter) => {
    setQuickFilter(next)
    if (next !== 'all') setOnlyNew(false)
  }
  const hasActiveFilter = Boolean(normalized) || onlyNew || quickFilter !== 'all'

  return (
    <section className="admin-panel admin-users" aria-label="注册用户">
      <div className="admin-panel__head">
        <div>
          <h2 className="admin-panel__title">用户管理</h2>
          <p className="admin-panel__sub">
            共 {data.total} 位注册用户
            {todayCount > 0 ? ` · 今日新增 ${todayCount} 位` : ''}
            {hasActiveFilter ? ` · 当前显示 ${filtered.length} 位` : ''}
            ，点击「详情」可查看完整学习与测验数据
          </p>
        </div>
        <button type="button" className="icon-button" aria-label="刷新用户列表" title="刷新" onClick={refresh}>
          <RefreshCw size={16} />
        </button>
      </div>

      {newCount > 0 && (
        <div className="admin-new-users-banner" role="status">
          <span>
            自上次查看以来新增 <strong>{newCount}</strong> 位注册用户
            {todayCount > newCount ? `（今日累计新增 ${todayCount} 位）` : ''}
          </span>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            onClick={() => {
              setOnlyNew((value) => {
                const next = !value
                if (next) setQuickFilter('all')
                return next
              })
            }}
          >
            {onlyNew ? '查看全部用户' : `只看新注册 (${newCount})`}
          </button>
        </div>
      )}

      {data.dashboard && (
        <AdminUsersDashboardPanel
          dashboard={data.dashboard}
          activeFilter={quickFilter}
          onSelectFilter={selectQuickFilter}
        />
      )}

      {survey && (
        <section className="admin-survey-summary" aria-label="问卷与难度分布">
          <div className="admin-survey-summary__head">
            <div>
              <h3>问卷与难度分布</h3>
              <p className="hint" style={{ fontSize: 12 }}>
                已回收 {surveyCompleted} / {surveyTotal} 人（完成率 {surveyRate}% · 跳过 {survey.skipped_count} · 待填写 {survey.pending_count}）
              </p>
            </div>
            {topDifficulty && (
              <span className={`admin-difficulty-pill is-${topDifficulty.tier}`}>
                最多选择：{topDifficulty.cefr} · {topDifficulty.label}
              </span>
            )}
          </div>
          <div className="admin-survey-summary__grid">
            <div className="admin-survey-summary__card">
              <h4>难度档位分布</h4>
              <div className="admin-survey-bars">
                {DIFFICULTY_OPTIONS.map((opt) => {
                  const count = survey.difficulty_counts[opt.tier] ?? 0
                  const pct = surveyCompleted > 0 ? Math.round((count / surveyCompleted) * 100) : 0
                  return (
                    <div key={opt.tier} className="admin-survey-bar">
                      <div className="admin-survey-bar__row">
                        <span>{opt.label} {opt.cefr}</span>
                        <span className="mono">{count} 人 · {pct}%</span>
                      </div>
                      <div className="admin-survey-bar__track">
                        <div className={`admin-survey-bar__fill is-${opt.tier}`} style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
            <div className="admin-survey-summary__card">
              <h4>高频学习场景（多选）</h4>
              <div className="admin-survey-scenarios">
                {LEARNING_SCENARIOS.map((scene) => {
                  const count = survey.scenario_counts[scene.id] ?? 0
                  const pct = surveyCompleted > 0 ? Math.round((count / surveyCompleted) * 100) : 0
                  return (
                    <div key={scene.id} className="admin-survey-scenario-row">
                      <span>{scene.title}</span>
                      <span className="mono">{count} 人（{pct}%）</span>
                    </div>
                  )
                })}
              </div>
            </div>
          </div>
        </section>
      )}

      <div className="admin-users__toolbar">
        <div className="admin-library__search">
          <Search size={16} aria-hidden />
          <input
            aria-label="搜索用户"
            placeholder="搜索手机号、邮箱、账号或昵称"
            value={query}
            maxLength={80}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <button type="button" className="icon-button" aria-label="清空用户搜索" onClick={() => setQuery('')}>
              <X size={15} />
            </button>
          )}
        </div>
        {data.dashboard && (
          <div className="admin-users__filters" role="group" aria-label="用户状态筛选">
            {USER_QUICK_FILTERS.map((item) => {
              const selected = !onlyNew && quickFilter === item.key
              return (
                <button
                  key={item.key}
                  type="button"
                  aria-pressed={selected}
                  className={`admin-users__filter-chip${selected ? ' is-active' : ''}`}
                  onClick={() => selectQuickFilter(item.key)}
                >
                  {item.label}
                </button>
              )
            })}
          </div>
        )}
      </div>

      {filtered.length === 0 ? (
        <div className="admin-empty">{hasActiveFilter ? '没有匹配的用户' : '还没有注册用户'}</div>
      ) : (
        <div className="admin-users__scroll">
          <table className="admin-users__table">
            <thead>
              <tr>
                <th>手机号 / 账号</th>
                <th>端来源与版本</th>
                <th>AI 对话额度 / 时长</th>
                <th>学习进度</th>
                <th>最近活跃</th>
                <th>通知偏好与最近推送</th>
                <th>注册时间</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((u: AdminUser) => {
                const identity = userIdentity(u)
                const diffMeta = difficultyMeta(u.difficulty_preference)
                const studyList = u.study_platforms && u.study_platforms.length > 0
                  ? u.study_platforms
                  : (u.last_study_platform ? [u.last_study_platform] : [])
                const convSecs = u.conversation_seconds ?? 0
                const convCnt = u.conversation_sessions ?? 0
                return (
                <tr key={u.user_id} className={u.is_new ? 'is-new-user' : undefined}>
                  <td title={u.nickname || undefined}>
                    <div className="admin-users__identity-row">
                      <span className="admin-users__identity">{identity}</span>
                      <span className={`admin-difficulty-pill is-${diffMeta.tier}`}>{diffMeta.badgeText}</span>
                      {u.is_new && <span className="admin-pill is-published">新注册</span>}
                    </div>
                    <div className="admin-users__account-meta">
                      {accountTypeLabel(u.account_type)}
                      {(u.phone || u.email) ? ` · ${u.openid}` : ''}
                      {u.nickname ? ` · ${u.nickname}` : ''}
                    </div>
                  </td>
                  <td>
                    <div className="admin-users__platform-cell">
                      <div className="admin-users__platform-line">
                        <span className="admin-users__platform-key">注册</span>
                        <span className={`admin-platform-pill is-${platformTone(u.register_platform)}`}>
                          {platformLabel(u.register_platform)}
                        </span>
                      </div>
                      <div className="admin-users__platform-line">
                        <span className="admin-users__platform-key">学习</span>
                        {studyList.length > 0 ? (
                          studyList.map((p) => (
                            <span key={p} className={`admin-platform-pill is-${platformTone(p)}`}>
                              {platformLabel(p)}
                            </span>
                          ))
                        ) : (
                          <span className="admin-users__account-meta">暂无记录</span>
                        )}
                      </div>
                      {(() => {
                        const cv = u.client_version
                        const nativeLabel = formatNativeVersionText(cv)
                        const otaVer = cv?.ota_version
                        const webVer = cv?.web_version
                        const targetWeb = data.dashboard?.app_version || cv?.target_ota_version
                        const isLatestWeb = webVer && targetWeb ? webVer === targetWeb : null
                        if (!nativeLabel && !otaVer && !webVer) {
                          return (
                            <div className="admin-users__platform-line">
                              <span className="admin-users__platform-key">版本</span>
                              <span className="admin-version-pill is-unknown">待上报</span>
                            </div>
                          )
                        }
                        return (
                          <>
                            {nativeLabel && (
                              <div className="admin-users__platform-line" title={nativeVersionTargetTitle(cv)}>
                                <span className="admin-users__platform-key">底座</span>
                                <span className="admin-users__version-code mono">{nativeLabel}</span>
                                {cv?.native_latest === true && (
                                  <span className="admin-version-pill is-latest">最新</span>
                                )}
                                {cv?.native_latest === false && (
                                  <span className="admin-version-pill is-outdated">待更新</span>
                                )}
                              </div>
                            )}
                            {otaVer && (
                              <div className="admin-users__platform-line" title={otaVersionTargetTitle(cv)}>
                                <span className="admin-users__platform-key">OTA</span>
                                <span className="admin-users__version-code mono">v{otaVer}</span>
                                {cv?.ota_latest === true && (
                                  <span className="admin-version-pill is-latest">最新</span>
                                )}
                                {cv?.ota_latest === false && (
                                  <span className="admin-version-pill is-outdated">待更新</span>
                                )}
                              </div>
                            )}
                            {!nativeLabel && !otaVer && webVer && (
                              <div className="admin-users__platform-line">
                                <span className="admin-users__platform-key">网页</span>
                                <span className="admin-users__version-code mono">v{webVer}</span>
                                {isLatestWeb === true && (
                                  <span className="admin-version-pill is-latest">最新</span>
                                )}
                                {isLatestWeb === false && (
                                  <span className="admin-version-pill is-outdated">旧版</span>
                                )}
                              </div>
                            )}
                          </>
                        )
                      })()}
                    </div>
                  </td>
                  <td
                    className="mono"
                    title={u.quota_initialized === false ? '未激活新手 15 分钟懒赠送' : undefined}
                  >
                    <div>{durationText(u.balance_seconds)}</div>
                    <div className="admin-users__account-meta">
                      已用 {durationText(convSecs)}{convCnt > 0 ? ` · ${convCnt} 次` : ''}
                    </div>
                  </td>
                  <td>
                    <div className="admin-users__progress">
                      <b>连续 {u.active_streak_days ?? u.study_streak} 天</b> · 累计 {u.total_study_days} 天
                      {u.checked_in_today && (
                        <span className="admin-pill is-published admin-users__checkin-pill">今日已打卡</span>
                      )}
                    </div>
                    <div className="admin-users__account-meta">
                      已学 {u.learned_items} 项 · 测验 {u.quiz_answers} · 成就 {u.achievements}
                      {(u.checkin_days ?? 0) > 0 ? ` · 打卡 ${u.checkin_days} 天` : ''}
                    </div>
                  </td>
                  <td>
                    <div>{u.last_study_date ?? '—'}</div>
                    <div className="admin-users__account-meta">{fmtDateTime(u.last_learn_at)}</div>
                  </td>
                  <td className="admin-users__notif-cell">
                    {u.reminder_settings?.reminder_enabled ? (
                      <div className="admin-notif-cell">
                        <div className="admin-notif-prefs">
                          <span className="admin-notif-status is-on">已开启</span>
                          <span className={`admin-notif-chip${u.reminder_settings.morning_reminder_enabled !== false ? ' is-on' : ' is-muted'}`}>
                            {u.reminder_settings.morning_reminder_enabled !== false ? '09:00 主题' : '09:00 主题:关'}
                          </span>
                          <span className={`admin-notif-chip${u.reminder_settings.evening_nudge_enabled !== false ? ' is-on' : ' is-muted'}`}>
                            {u.reminder_settings.evening_nudge_enabled !== false
                              ? `打卡 ${u.reminder_settings.evening_nudge_time || '20:30'}`
                              : '打卡:关'}
                          </span>
                          <span className={`admin-notif-chip${u.reminder_settings.ai_practice_reminder_enabled !== false ? ' is-on' : ' is-muted'}`}>
                            {u.reminder_settings.ai_practice_reminder_enabled !== false ? 'AI 实战' : 'AI 实战:关'}
                          </span>
                          {u.reminder_settings.permission_state === 'denied' && (
                            <span className="admin-notif-chip is-warn">系统权限未开</span>
                          )}
                        </div>
                        {(u.recent_notifications ?? []).length > 0 ? (
                          <div className="admin-notif-list">
                            {(u.recent_notifications ?? []).slice(0, 2).map((item, idx) => (
                              <div
                                key={`${item.sent_at}-${item.kind}-${idx}`}
                                className={`admin-notif-item is-${item.kind}`}
                                title={`${item.title}\n${item.body}`}
                              >
                                <div className="admin-notif-item__meta">
                                  <span className="admin-notif-item__meta-left">
                                    <span className="admin-notif-item__tag">{notificationKindLabel(item.kind)}</span>
                                  </span>
                                  <span className="admin-notif-item__time mono">{fmtShortNotifTime(item.sent_at)}</span>
                                </div>
                                <div className="admin-notif-item__title">{item.title}</div>
                                <div className="admin-notif-item__body is-clamped">{item.body}</div>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div className="admin-users__account-meta">
                            {emptyNotifReason(u.reminder_settings.permission_state)}
                          </div>
                        )}
                      </div>
                    ) : (
                      <span className="admin-notif-status is-off">已关闭通知</span>
                    )}
                  </td>
                  <td>{fmtDateTime(u.created_at)}</td>
                  <td>
                    <div className="row" style={{ gap: 10 }}>
                      <button
                        type="button"
                        className="text-action"
                        aria-label={`调整用户 ${identity} 额度`}
                        onClick={() => setAdjustingQuota(u)}
                      >
                        <Sliders size={14} />调额
                      </button>
                      <button
                        type="button"
                        className="text-action"
                        aria-label={`查看用户 ${identity} 详情`}
                        onClick={() => setInspecting(u)}
                      >
                        <Eye size={14} />详情
                      </button>
                      <button
                        type="button"
                        className="text-action admin-users__delete"
                        aria-label={`删除用户 ${identity}`}
                        onClick={() => setPendingDelete(u)}
                      >
                        <Trash2 size={14} />删除
                      </button>
                    </div>
                  </td>
                </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {inspecting && (
        <UserDetailDialog
          user={inspecting}
          latestAppVersion={data.dashboard?.app_version}
          onClose={() => setInspecting(null)}
          onRequestAdjustQuota={(target) => setAdjustingQuota(target)}
          onRequestDelete={(target) => setPendingDelete(target)}
        />
      )}

      {adjustingQuota && (
        <UserQuotaDialog
          key={adjustingQuota.user_id}
          user={adjustingQuota}
          onClose={() => setAdjustingQuota(null)}
          onSaved={(res) => {
            const target = adjustingQuota
            setAdjustingQuota(null)
            showToast(`已将 ${userIdentity(target)} 余额调整为 ${durationText(res.balance_seconds)}`)
            refresh()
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

/* ==================== 兑换码（对话额度） ==================== */

const REDEEM_PAGE_SIZE = 20

function RedeemCodesPanel() {
  const [page, setPage] = useState(1)
  const [filter, setFilter] = useState<'all' | 'unused' | 'used'>('all')
  const { data, loading, error, refresh } = useAdminApi<RedeemCodeListResponse>(
    () => adminApi.get(`/admin/redeem-codes?page=${page}&size=${REDEEM_PAGE_SIZE}`), [page],
  )
  const [count, setCount] = useState('10')
  const [minutes, setMinutes] = useState('30')
  const [batch, setBatch] = useState('')
  const [busy, setBusy] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [generated, setGenerated] = useState<RedeemCodePlain[] | null>(null)
  const [pendingDelete, setPendingDelete] = useState<RedeemCodeItem | null>(null)
  const [deletingRef, setDeletingRef] = useState<string | null>(null)

  const generate = async () => {
    const n = Number(count)
    const m = Number(minutes)
    if (!Number.isInteger(n) || n < 1 || n > 200) {
      setFormError('数量需为 1-200 的整数')
      return
    }
    if (!Number.isInteger(m) || m < 1 || m > 600) {
      setFormError('每码分钟需为 1-600 的整数')
      return
    }
    setBusy(true)
    setFormError(null)
    try {
      const result = await adminApi.post<RedeemCodeGenerateResponse>('/admin/redeem-codes', {
        count: n,
        minutes: m,
        ...(batch.trim() ? { batch: batch.trim() } : {}),
      })
      setGenerated(result.codes)
      showToast(`已生成 ${result.codes.length} 个兑换码，明文仅显示这一次`)
      refresh()
    } catch (e) {
      setFormError(e instanceof Error ? e.message : '生成失败')
    } finally {
      setBusy(false)
    }
  }

  const copyAll = async () => {
    if (!generated?.length) return
    try {
      await navigator.clipboard.writeText(generated.map((c) => c.code).join('\n'))
      showToast('已复制全部兑换码')
    } catch {
      showToast('复制失败，请手动选择列表复制')
    }
  }

  const removeCode = async () => {
    if (!pendingDelete || deletingRef) return
    const target = pendingDelete
    setDeletingRef(target.delete_ref)
    try {
      await adminApi.del(`/admin/redeem-codes/${encodeURIComponent(target.delete_ref)}`)
      setPendingDelete(null)
      showToast('兑换码已删除')
      if (items.length === 1 && page > 1) setPage(page - 1)
      else refresh()
    } catch (e) {
      setPendingDelete(null)
      showToast(e instanceof Error ? e.message : '删除兑换码失败')
      refresh()
    } finally {
      setDeletingRef(null)
    }
  }

  const total = data?.total ?? 0
  const pages = Math.max(1, Math.ceil(total / REDEEM_PAGE_SIZE))
  const items: RedeemCodeItem[] = data?.items ?? []
  const visibleItems = filter === 'all'
    ? items
    : items.filter((item) => {
      const used = Boolean(item.used_by || item.used_at)
      return filter === 'used' ? used : !used
    })

  return (
    <div className="admin-redeem">
      <div className="admin-panel admin-form">
        <div className="admin-form__head"><span>生成兑换码</span></div>
        <div className="admin-redeem__form">
          <Field label="数量（1-200）" value={count} onChange={setCount} type="number" />
          <Field label="每码分钟（1-600）" value={minutes} onChange={setMinutes} type="number" />
          <Field label="批次备注（可选）" value={batch} onChange={setBatch} placeholder="如 2026-11 内测群" />
        </div>
        <div className="row" style={{ gap: 8 }}>
          <button className="btn btn-primary" disabled={busy} onClick={() => void generate()}>
            {busy ? <Loader2 size={14} className="spin" /> : <Plus size={14} />}生成兑换码
          </button>
        </div>
        {formError && <div className="admin-inline-error" role="alert">{formError}</div>}
        <div className="hint" style={{ fontSize: 12 }}>
          用户在 /recharge 页输入兑换码增加对话额度；明文码仅在生成时显示一次，请及时复制保存。
        </div>
      </div>

      {generated && (
        <div className="card card--md">
          <div className="admin-form__head">
            <span>本次生成（{generated.length} 个 · 明文仅此一次）</span>
            <button className="btn btn-outline" onClick={() => void copyAll()}>
              <Copy size={14} />复制全部
            </button>
          </div>
          <div className="admin-redeem__codes">
            {generated.map((c) => (
              <div key={c.code} className="admin-redeem__code">
                <span className="mono">{c.code}</span>
                <span className="hint" style={{ fontSize: 12 }}>
                  {c.minutes} 分钟{c.batch ? ` · ${c.batch}` : ''}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="admin-panel">
        <div className="admin-form__head" style={{ marginBottom: 12, flexWrap: 'wrap', gap: 10 }}>
          <span>兑换码记录</span>
          <div className="admin-segment admin-segment--compact" role="tablist" aria-label="兑换码状态筛选">
            {([['all', '全部'], ['unused', '未使用'], ['used', '已使用']] as const).map(([value, label]) => (
              <button
                key={value}
                type="button"
                role="tab"
                aria-selected={filter === value}
                className={`admin-segment__btn${filter === value ? ' is-active' : ''}`}
                onClick={() => setFilter(value)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        {loading ? <LoadingDots /> : error ? <ErrorState message={error} onRetry={refresh} /> : visibleItems.length === 0 ? (
          <div className="admin-empty">{items.length === 0 ? '还没有生成过兑换码' : '当前筛选下无兑换码'}</div>
        ) : (
          <>
            <div className="admin-users__scroll">
              <table className="admin-users__table admin-redeem__table">
                <thead>
                  <tr>
                    <th>兑换码</th>
                    <th>分钟</th>
                    <th>批次</th>
                    <th>使用者</th>
                    <th>使用时间</th>
                    <th>生成时间</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleItems.map((item) => (
                    <tr key={item.delete_ref}>
                      <td className="mono">{item.code_masked}</td>
                      <td>{item.minutes}</td>
                      <td>{item.batch ?? '—'}</td>
                      <td>{item.used_by ?? '—'}</td>
                      <td>{item.used_at ? fmtDateTime(item.used_at) : '—'}</td>
                      <td>{fmtDateTime(item.created_at)}</td>
                      <td>
                        <button
                          type="button"
                          className="text-action admin-users__delete"
                          disabled={Boolean(item.used_by || item.used_at)}
                          title={item.used_by || item.used_at ? '已使用，不可删除' : '删除兑换码'}
                          aria-label={item.used_by || item.used_at ? '已使用，不可删除' : `删除兑换码 ${item.code_masked}`}
                          onClick={() => setPendingDelete(item)}
                        >
                          <Trash2 size={14} />删除
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <nav className="admin-pagination" aria-label="兑换码记录">
              <span className="hint">共 {total} 个</span>
              <div>
                <button className="icon-button" aria-label="上一页" title="上一页" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                  <ChevronLeft size={18} />
                </button>
                <span className="mono">{page} / {pages}</span>
                <button className="icon-button" aria-label="下一页" title="下一页" disabled={page >= pages} onClick={() => setPage(page + 1)}>
                  <ChevronRight size={18} />
                </button>
              </div>
            </nav>
          </>
        )}
      </div>
      {pendingDelete && (
        <Confirm
          title="删除这个兑换码？"
          desc={`${pendingDelete.code_masked} 将被永久删除，之后无法再用于兑换。`}
          confirmText={deletingRef ? '删除中…' : '删除'}
          onConfirm={() => void removeCode()}
          onCancel={() => {
            if (!deletingRef) setPendingDelete(null)
          }}
        />
      )}
    </div>
  )
}

/* ==================== 通用小件 ==================== */

function Field({ label, value, onChange, textarea, type, placeholder }: {
  label: string
  value: string
  onChange: (v: string) => void
  textarea?: boolean
  type?: string
  placeholder?: string
}) {
  return (
    <label className="admin-field">
      <span className="admin-field__label">{label}</span>
      {textarea ? (
        <textarea className="admin-textarea" rows={3} value={value} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <input className="admin-input" type={type ?? 'text'} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
      )}
    </label>
  )
}

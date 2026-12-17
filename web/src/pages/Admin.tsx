import { useEffect, useId, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import {
  Activity, AlertTriangle, ArrowLeft, Bell, BookOpen, Check, ChevronDown, ChevronLeft, ChevronRight,
  Copy, Download, FileClock, Image as ImageIcon, Loader2, LogOut, MessageSquare, Mic,
  Pencil, Plus, Radio, RefreshCw, Sliders, Sparkles, Tent, Ticket, Trash2, Upload, Users, X, ZoomIn,
} from 'lucide-react'
import Navbar from '../components/Navbar'
import { Confirm } from '../components/Toast'
import { LoadingDots, ErrorState } from '../components/States'
import { toast as showToast } from '../lib/toast'
import { adminApi, adminStorage, AdminKeyError, apiUrl } from '../lib/adminApi'
import { useAdminApi } from '../hooks/useAdminApi'
import ConversationSettingsPanel from '../components/ConversationSettingsPanel'
import AdminAISettingsPanel from '../components/AdminAISettingsPanel'
import AdminAICallLogs from '../components/AdminAICallLogs'
import AdminBarkSettingsPanel from '../components/AdminBarkSettingsPanel'
import AdminContentWorkspace from '../components/AdminContentWorkspace'
import AdminDayAuditModal from '../components/AdminDayAuditModal'
import { AIJobProgressCard, AIJobProgressModal } from '../components/AIJobProgress'
import {
  CONTENT_GEN_STEPS,
  DISTRACTOR_STEPS,
  IMAGE_GEN_STEPS,
  computeElapsedSeconds,
  currentTimestampMs,
  pollGenJob,
} from '../lib/aiJobProgress'
import AdminSpeakingWorkspace from '../components/AdminSpeakingWorkspace'
import AdminUserExceptions from '../components/AdminUserExceptions'
import AdminFeedbackPanel from '../components/AdminFeedbackPanel'
import AdminAppReleasePanel from '../components/AdminAppReleasePanel'
import AdminCampPanel from '../components/AdminCampPanel'
import AdminUsersWorkspace from '../components/admin/AdminUsersWorkspace'
import ChangelogList from '../components/ChangelogList'
import { formatDateTime } from '../lib/format'
import { backTo } from '../lib/navigation'
import { DIFFICULTY_OPTIONS, difficultyMeta, normalizeDifficultyTier } from '../lib/difficulty'
import { PUBLICATION_LABELS } from '../lib/publicationState'
import type { DifficultyTier } from '../types/api'
import type {
  AdminDay, AdminPhrase, AdminWord, ApplyResult,
  AdminFeedbackSummary, AdminUsersNewSummary, CoverCategory, CoverDay, CoversResponse,
  DistractorEntry, DistractorListResponse, DraftDay, GenJob,
  RedeemCodeGenerateResponse, RedeemCodeItem, RedeemCodeListResponse, RedeemCodePlain,
} from '../types/admin'
import '../styles/admin.css'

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
  | 'feedback'
  | 'redeem'
  | 'camp'
  | 'exceptions'
  | 'voice'
  | 'ai'
  | 'ai_logs'
  | 'bark'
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
      { id: 'feedback', label: '用户反馈', icon: MessageSquare },
      { id: 'redeem', label: '兑换码', icon: Ticket },
      { id: 'camp', label: '训练营', icon: Tent },
      { id: 'exceptions', label: '异常监控', icon: AlertTriangle },
    ],
  },
  {
    title: '系统配置',
    items: [
      { id: 'voice', label: '语音对话', icon: Radio },
      { id: 'ai', label: 'AI 模型与提示词', icon: Sliders },
      { id: 'ai_logs', label: 'AI 调用记录', icon: Activity },
      { id: 'bark', label: 'Bark 通知', icon: Bell },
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
    <div className={`page page-full admin admin--redesign${section === 'users' ? ' admin--wide' : ''}`}>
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
          {section === 'users' && <AdminUsersWorkspace onUsersSeen={() => setNewUsersCount(0)} />}
          {section === 'feedback' && <AdminFeedbackPanel onSummaryChange={setFeedbackSummary} />}
          {section === 'redeem' && <RedeemCodesPanel />}
          {section === 'camp' && <AdminCampPanel />}
          {section === 'exceptions' && <AdminUserExceptions />}
          {section === 'voice' && <ConversationSettingsPanel />}
          {section === 'ai' && <AdminAISettingsPanel />}
          {section === 'ai_logs' && <AdminAICallLogs />}
          {section === 'bark' && <AdminBarkSettingsPanel />}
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
  const [activeCoverJob, setActiveCoverJob] = useState<{
    title: string
    job: GenJob
    startedAtMs: number
    retryTarget: { kind: 'category'; category: string } | { kind: 'day'; day: CoverDay }
  } | null>(null)
  const [coverNowMs, setCoverNowMs] = useState(() => Date.now())
  const coverPollAbortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    if (!activeCoverJob || activeCoverJob.job.status !== 'running') return
    const timer = window.setInterval(() => setCoverNowMs(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [activeCoverJob])

  useEffect(() => () => { coverPollAbortRef.current?.abort() }, [])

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
    const catLabel = data?.categories.find((c) => c.key === category)?.label || category
    coverPollAbortRef.current?.abort()
    const controller = new AbortController()
    coverPollAbortRef.current = controller
    const now = currentTimestampMs()
    setCoverNowMs(now)
    setBusy(`cat:${category}`)
    try {
      const { job_id } = await adminApi.post<{ job_id: string }>(`/admin/covers/category/${category}/generate`, {})
      setActiveCoverJob({
        title: `正在生成「${catLabel}」大类封面`,
        startedAtMs: now,
        retryTarget: { kind: 'category', category },
        job: {
          id: job_id,
          kind: 'category',
          date: category,
          model: '',
          status: 'running',
          progress: 10,
          stage: 'preparing',
          stage_label: '正在准备大类封面提示词…',
          started_at: new Date(now).toISOString(),
          finished_at: null,
          duration_ms: null,
          summary: '',
          result: null,
          error: null,
        },
      })
      const job = await pollGenJob(job_id, {
        intervalMs: 850,
        signal: controller.signal,
        onUpdate: (snap) => setActiveCoverJob((prev) => (prev ? { ...prev, job: snap } : prev)),
      })
      if (job.status === 'done') {
        showToast(job.summary || '大类封面已更新')
        setActiveCoverJob(null)
        refresh()
      }
    } catch (e) {
      if ((e as DOMException)?.name === 'AbortError') return
      const msg = e instanceof Error ? e.message : '生成失败'
      setActiveCoverJob((prev) => (prev ? {
        ...prev,
        job: { ...prev.job, status: 'failed', error: msg },
      } : prev))
      showToast(msg)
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
    coverPollAbortRef.current?.abort()
    const controller = new AbortController()
    coverPollAbortRef.current = controller
    const now = currentTimestampMs()
    setCoverNowMs(now)
    setBusy(`day:${day.date}`)
    try {
      const { job_id } = await adminApi.post<{ job_id: string }>(`/admin/content/day/${day.date}/image`, {})
      setActiveCoverJob({
        title: `正在生成 ${day.date} 专属封面（${day.theme_zh}）`,
        startedAtMs: now,
        retryTarget: { kind: 'day', day },
        job: {
          id: job_id,
          kind: 'image',
          date: day.date,
          model: '',
          status: 'running',
          progress: 10,
          stage: 'preparing',
          stage_label: '正在准备主题封面提示词…',
          started_at: new Date(now).toISOString(),
          finished_at: null,
          duration_ms: null,
          summary: '',
          result: null,
          error: null,
        },
      })
      const job = await pollGenJob(job_id, {
        intervalMs: 850,
        signal: controller.signal,
        onUpdate: (snap) => setActiveCoverJob((prev) => (prev ? { ...prev, job: snap } : prev)),
      })
      if (job.status === 'done') {
        showToast('封面已生成')
        setActiveCoverJob(null)
        refresh()
      }
    } catch (e) {
      if ((e as DOMException)?.name === 'AbortError') return
      const msg = e instanceof Error ? e.message : '生成失败'
      setActiveCoverJob((prev) => (prev ? {
        ...prev,
        job: { ...prev.job, status: 'failed', error: msg },
      } : prev))
      showToast(msg)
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
      <AIJobProgressModal
        open={Boolean(activeCoverJob)}
        title={activeCoverJob?.title}
        status={activeCoverJob?.job.status ?? 'running'}
        progress={activeCoverJob?.job.progress ?? 0}
        stage={activeCoverJob?.job.stage}
        stageLabel={activeCoverJob?.job.stage_label}
        steps={IMAGE_GEN_STEPS}
        providerName={activeCoverJob?.job.provider_name}
        model={activeCoverJob?.job.model}
        elapsedSec={activeCoverJob ? computeElapsedSeconds(activeCoverJob.job.started_at, activeCoverJob.startedAtMs, coverNowMs) : 0}
        error={activeCoverJob?.job.error}
        summary={activeCoverJob?.job.summary}
        onClose={() => setActiveCoverJob(null)}
        actions={activeCoverJob?.job.status === 'failed' ? (
          <>
            <button
              className="btn btn-primary btn-sm"
              onClick={() => {
                const target = activeCoverJob.retryTarget
                if (target.kind === 'category') void regenerateCategory(target.category)
                else void regenerateDay(target.day)
              }}
            >
              <RefreshCw size={14} />重试
            </button>
            <button className="btn btn-outline btn-sm" onClick={() => setActiveCoverJob(null)}>
              <X size={14} />关闭
            </button>
          </>
        ) : undefined}
      />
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
  const [modal, setModal] = useState<{
    phase: 'running' | 'failed'
    jobId: string
    progress: number
    stage?: string
    stageLabel?: string
    model?: string
    providerName?: string | null
    error?: string
  } | null>(null)
  const [draft, setDraft] = useState<DraftDay | null>(null)
  const [waited, setWaited] = useState(0)
  const [section, setSection] = useState<'phrase' | 'word' | 'distractor'>('phrase')
  const [generatingImage, setGeneratingImage] = useState(false)
  const [imageJob, setImageJob] = useState<{ job: GenJob; startedAtMs: number } | null>(null)
  const [imageNowMs, setImageNowMs] = useState(() => Date.now())
  const imageAbortRef = useRef<AbortController | null>(null)
  const [uploadingImage, setUploadingImage] = useState(false)
  const [auditModalOpen, setAuditModalOpen] = useState(false)

  useEffect(() => {
    if (!imageJob || imageJob.job.status !== 'running') return
    const timer = window.setInterval(() => setImageNowMs(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [imageJob])

  useEffect(() => () => { imageAbortRef.current?.abort() }, [])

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
    imageAbortRef.current?.abort()
    const controller = new AbortController()
    imageAbortRef.current = controller
    const now = currentTimestampMs()
    setImageNowMs(now)
    setGeneratingImage(true)
    try {
      const { job_id } = await adminApi.post<{ job_id: string }>(`/admin/content/day/${dateStr}/image${diffQuery}`, {})
      setImageJob({
        startedAtMs: now,
        job: {
          id: job_id,
          kind: 'image',
          date: dateStr,
          model: '',
          status: 'running',
          progress: 10,
          stage: 'preparing',
          stage_label: '正在准备主题封面提示词…',
          started_at: new Date(now).toISOString(),
          finished_at: null,
          duration_ms: null,
          summary: '',
          result: null,
          error: null,
        },
      })
      const job = await pollGenJob(job_id, {
        intervalMs: 850,
        signal: controller.signal,
        onUpdate: (snap) => setImageJob((prev) => (prev ? { ...prev, job: snap } : prev)),
      })
      if (job.status === 'done') {
        showToast('主题配图已就绪')
        setImageJob(null)
        refresh()
      }
    } catch (error) {
      if ((error as DOMException)?.name === 'AbortError') return
      const msg = error instanceof Error ? error.message : '配图失败'
      setImageJob((prev) => (prev ? { ...prev, job: { ...prev.job, status: 'failed', error: msg } } : prev))
      showToast(msg)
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
          setModal({
            phase: 'failed',
            jobId: runningJobId,
            progress: job.progress ?? 0,
            stage: 'failed',
            stageLabel: job.stage_label || '生成失败',
            model: job.model,
            providerName: job.provider_name,
            error: job.error ?? '生成失败',
          })
        } else {
          setModal((m) => (m && m.phase === 'running' ? {
            ...m,
            progress: job.progress ?? m.progress,
            stage: job.stage ?? m.stage,
            stageLabel: job.stage_label ?? m.stageLabel,
            model: job.model || m.model,
            providerName: job.provider_name ?? m.providerName,
          } : m))
        }
      } catch {
        /* 网络抖动，下一秒再试 */
      }
    }
    void tick()
    const poll = window.setInterval(() => void tick(), 900)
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
      .then(({ job_id }) => setModal({
        phase: 'running',
        jobId: job_id,
        progress: 5,
        stage: 'preparing',
        stageLabel: '正在准备主题与历史去重词库…',
      }))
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
                <AIJobProgressCard
                  title={`AI 正在生成替换草稿 · ${day.theme_zh}`}
                  status="running"
                  progress={modal.progress}
                  stage={modal.stage}
                  stageLabel={modal.stageLabel || '进度按模型输出量估算'}
                  steps={CONTENT_GEN_STEPS}
                  providerName={modal.providerName}
                  model={modal.model}
                  elapsedSec={waited}
                />
              </div>
            )}
            {modal?.phase === 'failed' && (
              <div className="modal__body">
                <AIJobProgressCard
                  title="生成失败"
                  status="failed"
                  progress={modal.progress}
                  stage="failed"
                  stageLabel={modal.stageLabel || '常见原因：API Key 无效（401）、中转站上游不可用（502）、模型输出不合规。'}
                  providerName={modal.providerName}
                  model={modal.model}
                  elapsedSec={waited}
                  error={modal.error}
                  actions={(
                    <>
                      <button className="btn btn-primary" onClick={startPreview}><RefreshCw size={14} />重试</button>
                      <button className="btn btn-outline" onClick={() => setModal(null)}><X size={14} />关闭</button>
                    </>
                  )}
                />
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

      <AIJobProgressModal
        open={Boolean(imageJob)}
        title={`AI 正在生成主题封面 · ${day.theme_zh}`}
        status={imageJob?.job.status ?? 'running'}
        progress={imageJob?.job.progress ?? 0}
        stage={imageJob?.job.stage}
        stageLabel={imageJob?.job.stage_label}
        steps={IMAGE_GEN_STEPS}
        providerName={imageJob?.job.provider_name}
        model={imageJob?.job.model}
        elapsedSec={imageJob ? computeElapsedSeconds(imageJob.job.started_at, imageJob.startedAtMs, imageNowMs) : 0}
        error={imageJob?.job.error}
        summary={imageJob?.job.summary}
        onClose={() => setImageJob(null)}
        actions={imageJob?.job.status === 'failed' ? (
          <>
            <button className="btn btn-primary btn-sm" onClick={() => void generateImage()}>
              <RefreshCw size={14} />重试
            </button>
            <button className="btn btn-outline btn-sm" onClick={() => setImageJob(null)}>
              <X size={14} />关闭
            </button>
          </>
        ) : undefined}
      />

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
  const [prewarmJob, setPrewarmJob] = useState<{ job: GenJob; startedAtMs: number } | null>(null)
  const [prewarmNowMs, setPrewarmNowMs] = useState(() => Date.now())
  const prewarmAbortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    if (!prewarmJob || prewarmJob.job.status !== 'running') return
    const timer = window.setInterval(() => setPrewarmNowMs(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [prewarmJob])

  useEffect(() => () => { prewarmAbortRef.current?.abort() }, [])

  /** 预热/补齐该课全部选择题的 AI 干扰项（后台任务，已缓存的跳过） */
  const prewarm = async () => {
    prewarmAbortRef.current?.abort()
    const controller = new AbortController()
    prewarmAbortRef.current = controller
    const now = currentTimestampMs()
    setPrewarmNowMs(now)
    setPrewarming(true)
    try {
      const { job_id } = await adminApi.post<{ job_id: string }>(`/admin/content/${contentId}/distractors/prewarm`, {})
      setPrewarmJob({
        startedAtMs: now,
        job: {
          id: job_id,
          kind: 'distractor',
          date: '',
          model: '',
          status: 'running',
          progress: 5,
          stage: 'preparing',
          stage_label: '正在扫描课程选择题与已有干扰项缓存…',
          started_at: new Date(now).toISOString(),
          finished_at: null,
          duration_ms: null,
          summary: '',
          result: null,
          error: null,
        },
      })
      const job = await pollGenJob(job_id, {
        intervalMs: 850,
        signal: controller.signal,
        onUpdate: (snap) => setPrewarmJob((prev) => (prev ? { ...prev, job: snap } : prev)),
      })
      if (job.status === 'done') {
        showToast(job.summary || '干扰项已预热')
        setPrewarmJob(null)
        refresh()
      } else {
        showToast(job.error || '部分题目预热失败，可重试补齐')
      }
    } catch (e) {
      if ((e as DOMException)?.name === 'AbortError') return
      const msg = e instanceof Error ? e.message : '预热失败'
      setPrewarmJob((prev) => (prev ? { ...prev, job: { ...prev.job, status: 'failed', error: msg } } : prev))
      showToast(msg)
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
    <div style={{ marginBottom: 12 }}>
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <span className="hint" style={{ fontSize: 12 }}>
          发布时会自动预热全部选择题；这里可手动补齐缺失的（已缓存的不会重复生成）。
        </span>
        <button className="btn btn-outline" disabled={prewarming} onClick={() => void prewarm()}>
          {prewarming ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />}
          {prewarming ? '预热中…' : '预热干扰项'}
        </button>
      </div>
      {prewarmJob && (
        <div style={{ marginTop: 10 }}>
          <AIJobProgressCard
            compact
            title={prewarmJob.job.status === 'failed' ? 'AI 干扰项预热未完全成功' : 'AI 正在预热选择题干扰项'}
            status={prewarmJob.job.status}
            progress={prewarmJob.job.progress ?? 0}
            stage={prewarmJob.job.stage}
            stageLabel={prewarmJob.job.stage_label}
            steps={DISTRACTOR_STEPS}
            providerName={prewarmJob.job.provider_name}
            model={prewarmJob.job.model}
            elapsedSec={computeElapsedSeconds(prewarmJob.job.started_at, prewarmJob.startedAtMs, prewarmNowMs)}
            error={prewarmJob.job.error}
            summary={prewarmJob.job.summary}
            actions={prewarmJob.job.status === 'failed' ? (
              <>
                <button className="btn btn-outline btn-sm" onClick={() => void prewarm()}>
                  <RefreshCw size={13} />重试补齐
                </button>
                <button className="btn btn-outline btn-sm" onClick={() => setPrewarmJob(null)}>
                  <X size={13} />收起
                </button>
              </>
            ) : undefined}
          />
        </div>
      )}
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

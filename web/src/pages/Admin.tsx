import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowLeft, Check, Loader2, Pencil, Plus, RefreshCw, Trash2, X } from 'lucide-react'
import Navbar from '../components/Navbar'
import { Confirm } from '../components/Toast'
import { LoadingDots, ErrorState } from '../components/States'
import { toast as showToast } from '../lib/toast'
import { adminApi, adminStorage, AdminKeyError } from '../lib/adminApi'
import { useAdminApi } from '../hooks/useAdminApi'
import { durationText } from '../lib/format'
import type {
  AIConfig, AdminDay, AdminPhrase, AdminWord, AITestResult, ApplyResult,
  AdminUser, AdminUserListResponse,
  AutofillStatus, DistractorEntry, DistractorListResponse, DraftDay, GenJob,
  GenerateDayResult, InventoryResponse,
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
  throw new Error('等待超时（15 分钟），可稍后在「生成记录」里查看结果')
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

function isoDay(offset: number) {
  const d = new Date()
  d.setDate(d.getDate() + offset)
  return d.toISOString().slice(0, 10)
}

export default function Admin() {
  const navigate = useNavigate()
  const [hasKey, setHasKey] = useState(() => Boolean(adminStorage.get()))
  const [keyInput, setKeyInput] = useState('')
  const [checking, setChecking] = useState(false)
  const [tab, setTab] = useState<'content' | 'users' | 'settings'>('content')
  const [selectedDate, setSelectedDate] = useState<string | null>(null)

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
        <Navbar title="后台内容管理" onBack={() => navigate('/settings')} />
        <div className="card card--md admin-keygate">
          <div className="admin-keygate__title">输入管理密钥</div>
          <div className="muted" style={{ fontSize: 13, marginBottom: 12 }}>
            即后端 .env 里的 ADMIN_API_KEY，用于内容管理与 AI 配置接口。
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

  return (
    <div className="page page-full admin">
      <Navbar
        title="后台内容管理"
        onBack={() => (selectedDate ? setSelectedDate(null) : navigate('/settings'))}
      />
      <div className="admin-tabs" role="tablist">
        <button
          role="tab"
          aria-selected={tab === 'content'}
          className={`admin-tab${tab === 'content' ? ' is-active' : ''}`}
          onClick={() => { setTab('content'); setSelectedDate(null) }}
        >
          内容管理
        </button>
        <button
          role="tab"
          aria-selected={tab === 'users'}
          className={`admin-tab${tab === 'users' ? ' is-active' : ''}`}
          onClick={() => setTab('users')}
        >
          用户记录
        </button>
        <button
          role="tab"
          aria-selected={tab === 'settings'}
          className={`admin-tab${tab === 'settings' ? ' is-active' : ''}`}
          onClick={() => setTab('settings')}
        >
          AI 设置
        </button>
        <button
          className="text-action hint"
          style={{ marginLeft: 'auto', fontSize: 12 }}
          onClick={() => { adminStorage.clear(); setHasKey(false) }}
        >
          退出管理
        </button>
      </div>

      {tab === 'content' && (selectedDate
        ? <DayEditor dateStr={selectedDate} onBack={() => setSelectedDate(null)} />
        : <DayList onPick={setSelectedDate} />)}
      {tab === 'users' && <UsersPanel />}
      {tab === 'settings' && <AISettingsPanel />}
    </div>
  )
}

/* ==================== 内容总览 ==================== */

function DayList({ onPick }: { onPick: (date: string) => void }) {
  const { data, loading, error, refresh } = useAdminApi<InventoryResponse>(
    () => adminApi.get(`/admin/content/inventory?from=${isoDay(-7)}&days=60`), [],
  )
  const [generating, setGenerating] = useState<string | null>(null)

  const generate = async (date: string) => {
    setGenerating(date)
    try {
      const { job_id } = await adminApi.post<{ job_id: string }>(`/admin/generate/day/${date}`, {})
      const job = await waitForJob(job_id)
      const r = job.result as unknown as GenerateDayResult
      showToast(`${date} 已生成（${r.phrases} 短语 / ${r.words} 单词，${job.model}）`)
      refresh()
    } catch (e) {
      showToast(e instanceof Error ? e.message : '生成失败')
    } finally {
      setGenerating(null)
    }
  }

  if (loading) return <LoadingDots />
  if (error) return <ErrorState message={error} onRetry={refresh} />
  if (!data) return null

  return (
    <div className="admin-daylist">
      <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
        <span className="hint" style={{ fontSize: 13 }}>
          {data.available_count} 天有内容 · {data.missing_count} 天缺口
        </span>
      </div>
      {data.items.map((item) => (
        <div key={item.date} className={`admin-day-row${item.has_content ? '' : ' is-missing'}`}>
          <div className="admin-day-row__date mono">{item.date.slice(5)}</div>
          <div className="grow">
            {item.has_content ? (
              <>
                <div className="admin-day-row__theme">{item.theme_zh}</div>
                <div className="hint" style={{ fontSize: 12 }}>
                  {item.category_zh} · {item.phrases_count} 短语 · {item.words_count} 单词
                </div>
              </>
            ) : (
              <div className="admin-day-row__theme" style={{ color: 'var(--color-warning)' }}>缺内容</div>
            )}
          </div>
          {item.has_content ? (
            <button className="btn btn-outline" onClick={() => onPick(item.date)}>管理</button>
          ) : (
            <button
              className="btn btn-primary"
              disabled={generating === item.date}
              onClick={() => void generate(item.date)}
            >
              {generating === item.date ? <Loader2 size={14} className="spin" /> : 'AI 生成'}
            </button>
          )}
        </div>
      ))}
    </div>
  )
}

/* ==================== 单日管理 ==================== */

function DayEditor({ dateStr, onBack }: { dateStr: string; onBack: () => void }) {
  const { data: day, loading, error, refresh } = useAdminApi<AdminDay>(
    () => adminApi.get(`/admin/content/day/${dateStr}`), [dateStr],
  )
  // 生成弹框：running(进度条) → failed(错误) ；draft 存在时弹框显示勾选替换
  const [modal, setModal] = useState<{ phase: 'running' | 'failed'; jobId: string; progress: number; error?: string } | null>(null)
  const [draft, setDraft] = useState<DraftDay | null>(null)
  const [waited, setWaited] = useState(0)
  const [section, setSection] = useState<'phrase' | 'word' | 'distractor'>('phrase')
  const [generatingImage, setGeneratingImage] = useState(false)

  const generateImage = async () => {
    setGeneratingImage(true)
    try {
      const { job_id } = await adminApi.post<{ job_id: string }>(`/admin/content/day/${dateStr}/image`, {})
      const job = await waitForJob(job_id)
      showToast(job.status === 'done' ? '主题配图已就绪' : job.error || '配图失败，已保留兜底图')
      refresh()
    } catch (error) {
      showToast(error instanceof Error ? error.message : '配图失败')
    } finally {
      setGeneratingImage(false)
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
          showToast(`草稿已生成（${job.model}，${Math.round((job.duration_ms ?? 0) / 1000)}s），勾选后应用才会保存`)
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
      .post<{ job_id: string }>(`/admin/generate/day/${dateStr}/preview`, {})
      .then(({ job_id }) => setModal({ phase: 'running', jobId: job_id, progress: 0 }))
      .catch((e: unknown) => showToast(e instanceof Error ? e.message : '启动失败'))
  }

  const applyDraft = async (payload: Record<string, unknown>) => {
    const r = await adminApi.post<ApplyResult>(`/admin/content/day/${dateStr}/apply`, payload)
    setDraft(null)
    refresh()
    return r
  }

  if (loading) return <LoadingDots />
  if (error) return <ErrorState message={error} onRetry={refresh} />
  if (!day) return null

  return (
    <div className="admin-day">
      <div className="admin-day__head">
        <div>
          <span className="mono" style={{ fontSize: 13 }}>{day.date}</span>
          <span className="admin-day__theme">{day.theme_zh}</span>
          <span className="src-badge">{day.category_zh}</span>
        </div>
        <div className="row" style={{ gap: 8 }}>
          <button className="btn btn-outline" onClick={onBack}><ArrowLeft size={14} />返回</button>
          <button className="btn btn-outline" disabled={generatingImage} onClick={() => void generateImage()}>
            {generatingImage ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />}
            {generatingImage ? '配图中' : day.image_url ? '检查配图' : '生成配图'}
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
                  {day.theme_zh} · 已等待 {waited}s。生成完成后在这里直接勾选替换，点「应用替换」才会保存。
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
      showToast(`已应用：短语保留 ${r.kept_phrases} + 新增 ${r.added_phrases}，单词保留 ${r.kept_words} + 新增 ${r.added_words}`)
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
          应用替换（保留 {keepPhrases.size + keepWords.size} · 换入 {adoptPhrases.size + adoptWords.size}）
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
      await adminApi.put(`/admin/content/day/${day.date}`, {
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

  if (data.items.length === 0) {
    return (
      <div className="card card--md muted" style={{ fontSize: 13 }}>
        这天还没有干扰项缓存。学员进入学习/测验后，AI 生成的干扰项会缓存在这里。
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

/* ==================== 自动补货 ==================== */

function AutofillCard() {
  const { data, loading, error, refresh } = useAdminApi<AutofillStatus>(
    () => adminApi.get('/admin/autofill'), [],
  )
  const [toggling, setToggling] = useState(false)
  const [starting, setStarting] = useState(false)

  // 点了「立即补货」后轮询进度，直到 running 结束
  useEffect(() => {
    if (!data?.running) return
    const t = window.setInterval(() => refresh(), 3000)
    return () => window.clearInterval(t)
  }, [data?.running, refresh])

  const toggle = async () => {
    if (!data) return
    setToggling(true)
    try {
      await adminApi.put('/admin/autofill', { enabled: !data.enabled })
      showToast(data.enabled ? '已关闭自动补货' : '已开启自动补货')
      refresh()
    } catch (e) {
      showToast(e instanceof Error ? e.message : '操作失败')
    } finally {
      setToggling(false)
    }
  }

  const runNow = async () => {
    setStarting(true)
    try {
      const r = await adminApi.post<{ started: boolean }>('/admin/autofill/run')
      if (!r.started) showToast('已有补货任务在运行')
      else showToast('已开始补货，生成中…')
      refresh()
    } catch (e) {
      showToast(e instanceof Error ? e.message : '启动失败')
    } finally {
      setStarting(false)
    }
  }

  if (loading) return null
  if (error) return null
  if (!data) return null

  const last = data.last_run ? new Date(data.last_run).toLocaleString() : '从未运行'

  return (
    <div className="card card--md admin-form">
      <div className="admin-form__head">
        <span>自动补货（后端每 6 小时自动检查，无需服务器 cron）</span>
        <button
          className={`admin-switch${data.enabled ? ' is-on' : ''}`}
          role="switch"
          aria-checked={data.enabled}
          disabled={toggling}
          onClick={() => void toggle()}
        >
          <span className="admin-switch__knob" />
        </button>
      </div>
      <div className="hint" style={{ fontSize: 13, lineHeight: 1.7 }}>
        保证未来 {data.runway_days} 天内容充足，使用上方配置的提示词与模型。
        <br />
        当前缺口 <b style={{ color: data.missing_count > 0 ? 'var(--color-warning)' : 'var(--color-success)' }}>{data.missing_count}</b> 天
        · 上次检查：{last}
        {data.last_result && (
          <>
            <br />
            上次结果：补 {data.last_result.filled} 天
            {data.last_result.failed > 0 && <>，失败 {data.last_result.failed} 天（{data.last_result.errors?.[0]}）</>}
          </>
        )}
      </div>
      <div className="row" style={{ gap: 8 }}>
        <button className="btn btn-outline" disabled={starting || data.running} onClick={() => void runNow()}>
          {starting || data.running ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />}
          {data.running ? '补货中…' : '立即补货'}
        </button>
        <button className="text-action hint" style={{ fontSize: 12 }} onClick={refresh}>刷新状态</button>
      </div>
    </div>
  )
}

/* ==================== 生成记录 ==================== */

const JOB_KIND_LABELS: Record<string, string> = {
  image: '主题配图',
  preview: '预览草稿',
  regenerate: '重新生成',
  autofill: '自动补货',
}

function GenJobsCard() {
  const { data, loading, refresh } = useAdminApi<{ items: Omit<GenJob, 'result'>[] }>(
    () => adminApi.get('/admin/generate/jobs?limit=15'), [],
  )
  const running = data?.items.some((j) => j.status === 'running') ?? false

  // 有进行中的任务时轮询刷新
  useEffect(() => {
    if (!running) return
    const t = window.setInterval(() => refresh(), 5000)
    return () => window.clearInterval(t)
  }, [running, refresh])

  if (loading && !data) return null

  return (
    <div className="card card--md admin-form">
      <div className="admin-form__head">
        <span>生成记录{running ? '（有任务进行中…）' : ''}</span>
        <button className="text-action hint" style={{ fontSize: 12 }} onClick={refresh}>刷新</button>
      </div>
      {!data || data.items.length === 0 ? (
        <div className="muted" style={{ fontSize: 13 }}>还没有生成任务。手动预览/重新生成和自动补货都会记录在这里（进程内记录，服务重启后清空）。</div>
      ) : (
        <div className="admin-items">
          {data.items.map((job) => (
            <div key={job.id} className="admin-drow" style={{ fontSize: 13 }}>
              <div className="row" style={{ justifyContent: 'space-between', gap: 8 }}>
                <span className="mono">{job.date}</span>
                <span className="hint" style={{ fontSize: 12 }}>
                  {JOB_KIND_LABELS[job.kind] ?? job.kind}
                  {job.model && ` · ${job.model}`}
                  {job.duration_ms != null && ` · ${Math.round(job.duration_ms / 1000)}s`}
                </span>
                <span
                  className="src-badge"
                  style={{
                    marginLeft: 'auto',
                    color: job.status === 'done' ? 'var(--color-success)'
                      : job.status === 'failed' ? 'var(--color-error)' : 'var(--color-warning)',
                  }}
                >
                  {job.status === 'done' ? `✓ ${job.summary}` : job.status === 'failed' ? '✗ 失败' : '生成中…'}
                </span>
              </div>
              {job.status === 'failed' && job.error && (
                <div className="hint" style={{ fontSize: 12, marginTop: 2, wordBreak: 'break-all' }}>{job.error}</div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

/* ==================== AI 设置 ==================== */

interface SettingsDraft {
  base_url?: string
  model?: string
  temperature?: string
  api_key?: string
  prompts?: Record<string, string>
}

function AISettingsPanel() {
  const { data: cfg, loading, error, refresh } = useAdminApi<AIConfig>(
    () => adminApi.get('/admin/ai/config'), [],
  )
  const [draft, setDraft] = useState<SettingsDraft>({})
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<AITestResult | null>(null)

  const baseUrl = draft.base_url ?? cfg?.base_url ?? ''
  const model = draft.model ?? cfg?.model ?? ''
  const temperature = draft.temperature ?? (cfg ? String(cfg.temperature) : '0.8')
  const apiKey = draft.api_key ?? ''
  const promptValue = (key: string) =>
    draft.prompts?.[key] ?? cfg?.prompts.find((p) => p.key === key)?.value ?? ''

  const test = async () => {
    setTesting(true)
    setTestResult(null)
    try {
      setTestResult(await adminApi.post<AITestResult>('/admin/ai/test', {
        base_url: baseUrl || undefined,
        model: model || undefined,
        // 填了新 Key 就带着测（不保存），没填则用已保存的
        api_key: apiKey.trim() || undefined,
      }))
    } catch (e) {
      setTestResult({ ok: false, latency_ms: 0, model, reply: '', error: e instanceof Error ? e.message : '测试失败' })
    } finally {
      setTesting(false)
    }
  }

  const save = async () => {
    setSaving(true)
    try {
      const prompts = Object.fromEntries(
        (cfg?.prompts ?? []).map((p) => [p.key, draft.prompts?.[p.key] ?? p.value]),
      )
      await adminApi.put('/admin/ai/config', {
        base_url: baseUrl,
        model,
        temperature: Number(temperature) || 0.8,
        api_key: apiKey.trim() || undefined,
        prompts,
      })
      showToast('已保存，立即生效')
      setDraft({})
      refresh()
    } catch (e) {
      showToast(e instanceof Error ? e.message : '保存失败')
    } finally {
      setSaving(false)
    }
  }

  if (loading) return <LoadingDots />
  if (error) return <ErrorState message={error} onRetry={refresh} />
  if (!cfg) return null

  const sourceLabel: Record<string, string> = { db: '后台保存', env: '环境变量', default: '内置默认' }

  return (
    <div className="admin-settings">
      <AutofillCard />
      <GenJobsCard />
      <div className="card card--md admin-form">
        <div className="admin-form__head"><span>模型接入（OpenAI 兼容 /chat/completions）</span></div>
        <Field label="Base URL（中转站地址，如 https://relay.example.com/v1）" value={baseUrl} onChange={(v) => setDraft({ ...draft, base_url: v })} />
        <Field label="模型名（如 glm-4.7、gpt-4o-mini、deepseek-v4-flash）" value={model} onChange={(v) => setDraft({ ...draft, model: v })} />
        <Field
          label={`API Key${cfg.api_key_set ? `（已保存 ${cfg.api_key_preview}，来源：${sourceLabel[cfg.sources.api_key] ?? cfg.sources.api_key}；留空保持不变）` : '（未设置）'}`}
          value={apiKey}
          onChange={(v) => setDraft({ ...draft, api_key: v })}
          type="password"
          placeholder={cfg.api_key_set ? '••••••••' : 'sk-...'}
        />
        <Field label={`温度（当前 ${cfg.temperature}）`} value={temperature} onChange={(v) => setDraft({ ...draft, temperature: v })} />
        <div className="row" style={{ gap: 8 }}>
          <button className="btn btn-outline" disabled={testing} onClick={() => void test()}>
            {testing ? <Loader2 size={14} className="spin" /> : '⚡'}测试连接
          </button>
          <button className="btn btn-primary" disabled={saving} onClick={() => void save()}>
            {saving ? <Loader2 size={14} className="spin" /> : <Check size={14} />}保存配置
          </button>
        </div>
        {testResult && (
          <div className={`admin-test-result${testResult.ok ? ' is-ok' : ' is-bad'}`}>
            {testResult.ok
              ? `✓ 连接成功 · ${testResult.model} · ${testResult.latency_ms}ms · 回复「${testResult.reply}」`
              : `✗ ${testResult.error}`}
          </div>
        )}
      </div>

      {cfg.prompts.map((p) => (
        <div key={p.key} className="card card--md admin-form">
          <div className="admin-form__head">
            <span>{p.key === 'prompt.daily_content' ? '每日内容生成提示词' : '干扰项生成提示词'}</span>
            {!p.is_default && (
              <button
                className="text-action"
                style={{ fontSize: 12 }}
                onClick={() => setDraft({ ...draft, prompts: { ...draft.prompts, [p.key]: p.default } })}
              >
                恢复默认
              </button>
            )}
          </div>
          {p.key === 'prompt.daily_content' && (
            <div className="hint" style={{ fontSize: 12, marginBottom: 6 }}>
              可用占位符：{'{sub_zh}'} {'{sub_en}'} {'{big}'} {'{date_str}'} {'{cat}'} {'{cat_zh}'} {'{variation}'} {'{min_words}'} {'{max_words}'}
            </div>
          )}
          <textarea
            className="admin-textarea"
            rows={14}
            value={promptValue(p.key)}
            onChange={(e) => setDraft({ ...draft, prompts: { ...draft.prompts, [p.key]: e.target.value } })}
          />
        </div>
      ))}
    </div>
  )
}

/* ==================== 用户记录 ==================== */

function fmtDateTime(value?: string | null) {
  return value ? value.slice(0, 16).replace('T', ' ') : '—'
}

function UsersPanel() {
  const { data, loading, error, refresh } = useAdminApi<AdminUserListResponse>(
    () => adminApi.get('/admin/users'), [],
  )

  if (loading) return <LoadingDots />
  if (error) return <ErrorState message={error} onRetry={refresh} />
  if (!data) return null

  return (
    <div className="card card--md admin-users">
      <div className="admin-users__head">
        <div className="admin-users__title">注册用户</div>
        <div className="hint">共 {data.total} 位</div>
      </div>
      {data.items.length === 0 ? (
        <div className="hint" style={{ padding: '12px 0' }}>还没有注册用户</div>
      ) : (
        <div className="admin-users__scroll">
          <table className="admin-users__table">
            <thead>
              <tr>
                <th>用户</th>
                <th>注册时间</th>
                <th title="连续打卡：截至最近学习日连续学习的天数">连续打卡</th>
                <th>累计天数</th>
                <th>最近学习日</th>
                <th>已学条目</th>
                <th>平均掌握</th>
                <th>学习次数</th>
                <th>学习时长</th>
                <th>最近学习</th>
                <th>测验答题</th>
                <th>复习次数</th>
                <th>成就</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((u: AdminUser) => (
                <tr key={u.openid}>
                  <td title={u.nickname || undefined}>{u.openid}</td>
                  <td>{fmtDateTime(u.created_at)}</td>
                  <td><b>{u.study_streak}</b> 天</td>
                  <td>{u.total_study_days} 天</td>
                  <td>{u.last_study_date ?? '—'}</td>
                  <td>{u.learned_items}</td>
                  <td>{u.avg_mastery ?? '—'}</td>
                  <td>{u.learn_sessions}</td>
                  <td>{durationText(u.learn_seconds)}</td>
                  <td>{fmtDateTime(u.last_learn_at)}</td>
                  <td>{u.quiz_answers}</td>
                  <td>{u.review_count}</td>
                  <td>{u.achievements}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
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

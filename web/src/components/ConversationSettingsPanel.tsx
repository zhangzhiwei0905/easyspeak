import { lazy, Suspense, useState } from 'react'
import { Check, CheckCircle2, Circle, Eye, EyeOff, Loader2, Mic, Radio, RefreshCw, RotateCcw, Save, Search, Trash2, Users } from 'lucide-react'
import { adminApi } from '../lib/adminApi'
import { useAdminApi } from '../hooks/useAdminApi'
import { LoadingDots, ErrorState } from './States'
import { conversationProviderNames as names } from '../lib/conversationProviders'
import type {
  AdminVoiceUserLookupItem,
  ConversationConfig,
  ConversationPromptGroup,
  ConversationPromptItem,
  ConversationProviderId,
} from '../types/api'

const AdminVoiceTestStudio = lazy(() => import('./AdminVoiceTestStudio'))

const MAX_PROMPT_CHARS = 8000
const MAX_POLICY_CHARS = 12000

const PROMPT_GROUP_ORDER: Array<{ id: 'all' | ConversationPromptGroup; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'core', label: '核心模型提示词' },
  { id: 'rules', label: '篇幅与对话规则' },
  { id: 'difficulty', label: '难度等级适配' },
  { id: 'opening', label: '开场白指令' },
]

const SAMPLE_TOPIC_SCENARIO = {
  theme_en: 'Better Sleep Habits',
  theme_zh: '更好的睡眠习惯',
  cefr: { beginner: 'A1-A2', intermediate: 'B1-B2', advanced: 'C1-C2' },
}

function promptAriaLabel(item: ConversationPromptItem): string {
  if (item.key === 'gemini_system_prompt') return 'Gemini 系统提示词输入框'
  if (item.key === 'gemini_duplex_system_prompt') return 'Gemini 全双工系统提示词输入框'
  return `${item.label}输入框`
}

function buildAssembledPreview(
  getText: (key: string) => string,
  options: {
    model: 'gemini_duplex' | 'gemini'
    mode: 'free' | 'topic'
    correction: 'coach' | 'immersive'
    difficulty: 'beginner' | 'intermediate' | 'advanced'
  },
): string {
  const baseKey = options.model === 'gemini_duplex' ? 'gemini_duplex_system_prompt' : 'gemini_system_prompt'
  const sections: string[] = [
    getText(baseKey).trim(),
    `[Learner English Level Adaptation]\n${getText(`difficulty_${options.difficulty}`).trim()}`,
  ]
  if (options.mode === 'topic') {
    sections.push([
      'You are EasySpeak, playing a realistic, warm conversational partner in a focused role-play scenario based on the learner\'s daily lesson.',
      `[Scenario]\nTopic: ${SAMPLE_TOPIC_SCENARIO.theme_en} (${SAMPLE_TOPIC_SCENARIO.theme_zh})\nContext: Practice talking about sleep routines naturally.\nGoal: Help the Chinese-speaking English learner handle this exact real-life situation confidently and practice using today\'s target phrases and words naturally in context.`,
      '[Today\'s Target Phrases to Encourage]\n- wind down (放松下来)\nKey words: bedtime, routine, sleep',
      getText('roleplay_rules').trim(),
    ].join('\n\n'))
  }
  sections.push(
    getText(options.correction === 'immersive' ? 'immersive_rules' : 'coach_rules').trim(),
    getText('hint_rules').trim(),
    getText('wrap_rules').trim(),
    getText('output_rules').trim(),
  )
  const assembled = sections.filter(Boolean).join('\n\n')
  const opening = options.mode === 'topic'
    ? getText('opening_topic')
        .replace('{theme_en}', SAMPLE_TOPIC_SCENARIO.theme_en)
        .replace('{cefr}', SAMPLE_TOPIC_SCENARIO.cefr[options.difficulty])
        .trim()
    : getText(`opening_free_${options.difficulty}`).trim()
  if (!opening) return assembled
  return `${assembled}\n\nBegin the conversation immediately with a brief opening aligned to: ${opening}`
}

const PROVIDER_DESC: Record<ConversationProviderId, string> = {
  elevenlabs: 'WebRTC 实时低延迟通话，自然英语女声/男声表现稳定。',
  qwen: '阿里云百炼全双工实时中继，国内网络连通性好。',
  fish_audio: 'Fish Audio Agents 实时语音通话，支持多种自然音色。',
  gemini: 'Google Gemini Live 1 原生语音中继（GA，70+ 语言，支持代理）。',
  gemini_duplex: 'Google Gemini Live Duplex 1 原生全双工（v1beta/interactions/live，建议耳机/定向灰度）。',
}

export default function ConversationSettingsPanel() {
  const { data: config, loading, error, refresh } = useAdminApi<ConversationConfig>(
    () => adminApi.get('/admin/conversation/config'), [],
  )
  const [selected, setSelected] = useState<ConversationProviderId | null>(null)
  const [saving, setSaving] = useState(false)
  const [testingOpen, setTestingOpen] = useState(false)
  const [feedback, setFeedback] = useState('')
  const [feedbackKind, setFeedbackKind] = useState<'ok' | 'err'>('ok')

  const [promptDrafts, setPromptDrafts] = useState<Record<string, string>>({})
  const [promptGroup, setPromptGroup] = useState<'all' | ConversationPromptGroup>('all')
  const [previewOpen, setPreviewOpen] = useState(false)
  const [previewModel, setPreviewModel] = useState<'gemini_duplex' | 'gemini'>('gemini_duplex')
  const [previewMode, setPreviewMode] = useState<'free' | 'topic'>('free')
  const [previewCorrection, setPreviewCorrection] = useState<'coach' | 'immersive'>('coach')
  const [previewDifficulty, setPreviewDifficulty] = useState<'beginner' | 'intermediate' | 'advanced'>('intermediate')
  const [promptSaving, setPromptSaving] = useState(false)
  const [promptSavingKey, setPromptSavingKey] = useState<string | null>(null)
  const [promptFeedback, setPromptFeedback] = useState('')
  const [promptFeedbackKind, setPromptFeedbackKind] = useState<'ok' | 'err'>('ok')

  const [lookupQuery, setLookupQuery] = useState('')
  const [lookupLoading, setLookupLoading] = useState(false)
  const [lookupItems, setLookupItems] = useState<AdminVoiceUserLookupItem[] | null>(null)
  const [lookupDraftProvider, setLookupDraftProvider] = useState<Record<string, ConversationProviderId>>({})
  const [overrideBusyKey, setOverrideBusyKey] = useState<string | null>(null)
  const [overrideFeedback, setOverrideFeedback] = useState('')
  const [overrideFeedbackKind, setOverrideFeedbackKind] = useState<'ok' | 'err'>('ok')

  const promptItems = config?.prompts ?? []
  const promptByKey = new Map(promptItems.map((item) => [item.key, item]))
  const getPromptDraft = (key: string, fallback = '') => promptDrafts[key] ?? promptByKey.get(key)?.value ?? fallback

  const serverPrompt = config?.gemini_system_prompt ?? ''
  const effectivePromptDraft = getPromptDraft('gemini_system_prompt', serverPrompt)
  const promptDirty = promptDrafts.gemini_system_prompt !== undefined
    && promptDrafts.gemini_system_prompt.trim() !== serverPrompt.trim()

  const dirtyPromptKeys = promptItems
    .filter((item) => promptDrafts[item.key] !== undefined && promptDrafts[item.key].trim() !== item.value.trim())
    .map((item) => item.key)

  const clearDraftKeys = (keys: string[]) => {
    setPromptDrafts((prev) => {
      const next = { ...prev }
      for (const key of keys) delete next[key]
      return next
    })
  }

  if (loading && !config) return <LoadingDots />
  if (error || !config) return <ErrorState message={error || '语音配置不可用'} onRetry={refresh} />

  const activeProvider = config.provider
  const chosenProvider = selected ?? activeProvider
  const providerIds = Object.keys(names) as ConversationProviderId[]
  const chosenReady = Boolean(config.providers[chosenProvider]?.ready)
  const dirty = chosenProvider !== activeProvider

  const save = async () => {
    if (!chosenReady || saving) return
    setSaving(true)
    setFeedback('')
    try {
      await adminApi.put('/admin/conversation/config', {
        provider: chosenProvider,
        enabled_providers: [chosenProvider],
      })
      setSelected(null)
      setFeedbackKind('ok')
      setFeedback(`已切换为 ${names[chosenProvider]}，仅影响新发起的对话`)
      refresh()
    } catch (err) {
      setFeedbackKind('err')
      setFeedback(err instanceof Error ? err.message : '保存失败')
    } finally {
      setSaving(false)
    }
  }

  const savePrompt = async (nextPrompt: string | null) => {
    if (promptSaving) return
    setPromptSaving(true)
    setPromptSavingKey('gemini_system_prompt')
    setPromptFeedback('')
    try {
      await adminApi.put('/admin/conversation/gemini-prompt', { system_prompt: nextPrompt })
      clearDraftKeys(['gemini_system_prompt'])
      setPromptFeedbackKind('ok')
      setPromptFeedback(nextPrompt === null ? '已恢复 Gemini 默认系统提示词' : '已保存 Gemini 系统提示词，新对话立即生效')
      refresh()
    } catch (err) {
      setPromptFeedbackKind('err')
      setPromptFeedback(err instanceof Error ? err.message : '保存提示词失败')
    } finally {
      setPromptSaving(false)
      setPromptSavingKey(null)
    }
  }

  const savePromptBatch = async (updates: Record<string, string | null>, successMessage: string, savingKey: string) => {
    if (promptSaving) return
    const keys = Object.keys(updates)
    if (!keys.length) return
    setPromptSaving(true)
    setPromptSavingKey(savingKey)
    setPromptFeedback('')
    try {
      await adminApi.put('/admin/conversation/prompts', { prompts: updates })
      clearDraftKeys(keys)
      setPromptFeedbackKind('ok')
      setPromptFeedback(successMessage)
      refresh()
    } catch (err) {
      setPromptFeedbackKind('err')
      setPromptFeedback(err instanceof Error ? err.message : '保存提示词失败')
    } finally {
      setPromptSaving(false)
      setPromptSavingKey(null)
    }
  }

  const searchUsers = async () => {
    const q = lookupQuery.trim()
    if (q.length < 2 || lookupLoading) return
    setLookupLoading(true)
    setOverrideFeedback('')
    try {
      const res = await adminApi.get<{ items: AdminVoiceUserLookupItem[] }>(
        `/admin/conversation/user-lookup?q=${encodeURIComponent(q)}`,
      )
      setLookupItems(res.items || [])
    } catch (err) {
      setOverrideFeedbackKind('err')
      setOverrideFeedback(err instanceof Error ? err.message : '查找用户失败')
    } finally {
      setLookupLoading(false)
    }
  }

  const saveUserOverride = async (openid: string, nextProvider: ConversationProviderId | null) => {
    if (overrideBusyKey) return
    setOverrideBusyKey(openid)
    setOverrideFeedback('')
    try {
      await adminApi.put('/admin/conversation/user-overrides', { openid, provider: nextProvider })
      setOverrideFeedbackKind('ok')
      setOverrideFeedback(nextProvider ? `已为用户配置定向供应商：${names[nextProvider]}` : '已移除该用户的定向覆盖，恢复跟随全局默认')
      setLookupItems((prev) => (
        prev
          ? prev.map((item) => (item.openid === openid ? { ...item, override_provider: nextProvider } : item))
          : prev
      ))
      refresh()
    } catch (err) {
      setOverrideFeedbackKind('err')
      setOverrideFeedback(err instanceof Error ? err.message : '保存用户覆盖失败')
    } finally {
      setOverrideBusyKey(null)
    }
  }

  const userOverrides = config.user_overrides ?? []
  const readyProviderIds = providerIds.filter((id) => Boolean(config.providers[id]?.ready))
  const defaultOverrideChoice: ConversationProviderId = config.providers.gemini_duplex?.ready
    ? 'gemini_duplex'
    : (readyProviderIds[0] ?? activeProvider)
  const testPromptDraft = chosenProvider === 'gemini_duplex'
    ? getPromptDraft('gemini_duplex_system_prompt', config.gemini_duplex_system_prompt ?? serverPrompt)
    : effectivePromptDraft
  const customPromptCount = promptItems.filter((item) => item.is_custom).length
  const visiblePromptItems = promptGroup === 'all'
    ? promptItems
    : promptItems.filter((item) => item.group === promptGroup)
  const previewText = previewOpen && promptItems.length > 0
    ? buildAssembledPreview(
        (key) => getPromptDraft(key),
        {
          model: previewModel,
          mode: previewMode,
          correction: previewCorrection,
          difficulty: previewDifficulty,
        },
      )
    : ''
  const dirtyHasEmpty = dirtyPromptKeys.some((key) => !getPromptDraft(key).trim())
  const dirtyTooLong = dirtyPromptKeys.some((key) => getPromptDraft(key).trim().length > MAX_PROMPT_CHARS)

  return (
    <section className="admin-panel admin-voice" aria-label="语音对话供应商">
      <div className="admin-panel__head">
        <div>
          <h2 className="admin-panel__title">语音对话服务</h2>
          <p className="admin-panel__sub">
            由管理员统一指定当前生效的语音供应商，用户端不展示也不允许切换。更改仅作用于新对话，进行中的通话不受影响。
          </p>
        </div>
        <button type="button" className="icon-button" aria-label="刷新语音配置" title="刷新" onClick={refresh}>
          <RefreshCw size={16} />
        </button>
      </div>

      <div className="admin-voice__current">
        <Radio size={15} aria-hidden />
        <span>当前生效：<strong>{names[activeProvider]}</strong></span>
        <span className="admin-pill is-neutral">{config.source === 'database' ? '后台已保存' : '默认配置'}</span>
      </div>

      <div className="admin-provider-grid" role="radiogroup" aria-label="选择语音供应商">
        {providerIds.map((id) => {
          const info = config.providers[id]
          const ready = Boolean(info?.ready)
          const isCurrent = id === activeProvider
          const isSelected = id === chosenProvider
          return (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={isSelected}
              disabled={saving || !ready}
              className={`admin-provider-card${isSelected ? ' is-selected' : ''}${!ready ? ' is-unready' : ''}`}
              onClick={() => {
                setSelected(id)
                setFeedback('')
              }}
            >
              <div className="admin-provider-card__top">
                <span className="admin-provider-card__name">
                  {isSelected ? <CheckCircle2 size={17} aria-hidden /> : <Circle size={17} aria-hidden />}
                  <strong>{names[id]}</strong>
                </span>
                <span className={`admin-pill ${isCurrent ? 'is-published' : ready ? 'is-neutral' : 'is-warn'}`}>
                  {isCurrent ? '当前生效' : ready ? '配置就绪' : '未配置'}
                </span>
              </div>
              <p className="admin-provider-card__desc">{PROVIDER_DESC[id]}</p>
              <div className="admin-provider-card__meta">
                <span>模型：{info?.model || '未设置'}</span>
                {info?.region && <span>区域：{info.region}</span>}
              </div>
            </button>
          )
        })}
      </div>

      <div className="admin-voice__footer">
        <button
          className="btn btn-primary"
          type="button"
          disabled={saving || !chosenReady || !dirty}
          onClick={() => void save()}
        >
          {saving ? <Loader2 size={15} className="spin" /> : <Check size={15} />}
          {saving ? '保存中…' : dirty ? `切换为 ${names[chosenProvider]}` : '当前已生效'}
        </button>
        <button
          className="btn btn-outline"
          type="button"
          disabled={!chosenReady}
          onClick={() => setTestingOpen((open) => !open)}
        >
          <Mic size={15} />
          {testingOpen ? `收起试测` : `在线试测 ${names[chosenProvider]}`}
        </button>
        <span className="hint" style={{ fontSize: 12 }}>
          试测仅管理员可用，不影响线上生效供应商与用户额度。
        </span>
      </div>

      {feedback && (
        <div className={`admin-test-result ${feedbackKind === 'ok' ? 'is-ok' : 'is-bad'}`} role="status">
          {feedback}
        </div>
      )}

      {testingOpen && (
        <Suspense fallback={<LoadingDots />}>
          <AdminVoiceTestStudio
            provider={chosenProvider}
            activeProvider={activeProvider}
            ready={chosenReady}
            geminiPromptDraft={testPromptDraft}
            onClose={() => setTestingOpen(false)}
          />
        </Suspense>
      )}

      <section className="admin-voice-overrides" aria-label="按用户定向灰度覆盖">
        <div className="admin-voice-prompt__head">
          <div>
            <h3 className="admin-voice-prompt__title">
              <Users size={15} aria-hidden />
              <span>按用户定向灰度覆盖</span>
            </h3>
            <p className="hint" style={{ margin: '2px 0 0', fontSize: 12 }}>
              为指定体验账号（如尾号 8678）单独指定语音供应商，不影响全局默认与其他线上学员；新建会话时生效。
            </p>
          </div>
          <span className="admin-pill is-neutral">已配置 {userOverrides.length} 条</span>
        </div>

        <form
          className="admin-voice-override-search"
          onSubmit={(e) => {
            e.preventDefault()
            void searchUsers()
          }}
        >
          <input
            type="text"
            className="admin-input"
            aria-label="查找用户"
            placeholder="输入手机尾号（如 8678）、完整手机号、邮箱或昵称"
            value={lookupQuery}
            onChange={(e) => setLookupQuery(e.target.value)}
          />
          <button
            type="submit"
            className="btn btn-outline btn-sm"
            disabled={lookupLoading || lookupQuery.trim().length < 2}
          >
            {lookupLoading ? <Loader2 size={14} className="spin" /> : <Search size={14} />}
            查找用户
          </button>
        </form>

        {lookupItems !== null && (
          <div className="admin-voice-override-list">
            {lookupItems.length === 0 ? (
              <p className="hint" style={{ margin: 0, fontSize: 12 }}>未找到匹配用户，请换个尾号、邮箱或昵称重试。</p>
            ) : (
              lookupItems.map((item) => {
                const chosen = lookupDraftProvider[item.openid] ?? item.override_provider ?? defaultOverrideChoice
                return (
                  <div key={item.openid} className="admin-voice-override-row">
                    <div className="admin-voice-override-row__meta">
                      <strong>{item.account_label}</strong>
                      <span>{item.nickname || item.openid}</span>
                      {item.override_provider && (
                        <span className="admin-pill is-published">当前：{names[item.override_provider]}</span>
                      )}
                    </div>
                    <div className="admin-voice-override-row__actions">
                      <select
                        className="admin-input"
                        aria-label={`${item.account_label} 目标供应商`}
                        value={chosen}
                        onChange={(e) => setLookupDraftProvider((prev) => ({
                          ...prev,
                          [item.openid]: e.target.value as ConversationProviderId,
                        }))}
                      >
                        {providerIds.map((id) => (
                          <option key={id} value={id} disabled={!config.providers[id]?.ready}>
                            {names[id]}{!config.providers[id]?.ready ? '（未配置）' : ''}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={Boolean(overrideBusyKey) || !config.providers[chosen]?.ready}
                        onClick={() => void saveUserOverride(item.openid, chosen)}
                      >
                        {overrideBusyKey === item.openid ? <Loader2 size={14} className="spin" /> : <Check size={14} />}
                        保存覆盖
                      </button>
                    </div>
                  </div>
                )
              })
            )}
          </div>
        )}

        <div className="admin-voice-override-list">
          {userOverrides.length === 0 ? (
            <p className="hint" style={{ margin: 0, fontSize: 12 }}>暂无定向覆盖规则，所有用户均跟随上方全局默认。</p>
          ) : (
            userOverrides.map((item) => (
              <div key={item.openid} className="admin-voice-override-row is-saved">
                <div className="admin-voice-override-row__meta">
                  <strong>{item.account_label}</strong>
                  <span>{item.nickname || item.openid}</span>
                </div>
                <div className="admin-voice-override-row__actions">
                  <select
                    className="admin-input"
                    aria-label={`${item.account_label} 已保存供应商`}
                    value={item.provider}
                    disabled={Boolean(overrideBusyKey)}
                    onChange={(e) => void saveUserOverride(item.openid, e.target.value as ConversationProviderId)}
                  >
                    {providerIds.map((id) => (
                      <option key={id} value={id} disabled={!config.providers[id]?.ready}>
                        {names[id]}{!config.providers[id]?.ready ? '（未配置）' : ''}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    disabled={Boolean(overrideBusyKey)}
                    onClick={() => void saveUserOverride(item.openid, null)}
                  >
                    {overrideBusyKey === item.openid ? <Loader2 size={14} className="spin" /> : <Trash2 size={14} />}
                    移除
                  </button>
                </div>
              </div>
            ))
          )}
        </div>

        {overrideFeedback && (
          <div className={`admin-test-result ${overrideFeedbackKind === 'ok' ? 'is-ok' : 'is-bad'}`} role="status">
            {overrideFeedback}
          </div>
        )}
      </section>

      {promptItems.length > 0 ? (
        <section className="admin-voice-prompt admin-voice-prompts" aria-label="对话提示词配置">
          <div className="admin-voice-prompt__head">
            <div>
              <h3 className="admin-voice-prompt__title">对话提示词配置（全量可查看 / 修改）</h3>
              <p className="hint" style={{ margin: '2px 0 0', fontSize: 12 }}>
                新会话按「模型基础提示词 → 难度等级适配 → 场景与角色扮演 → 纠错模式 → 提示/收尾规则 → 通用输出与篇幅控制 → 开场白」顺序拼接发给模型；越靠后优先级越高，仅影响新发起的对话。
              </p>
            </div>
            <div className="admin-prompt-item__meta">
              <span className="admin-pill is-neutral">共 {promptItems.length} 项</span>
              <span className={`admin-pill ${customPromptCount > 0 ? 'is-published' : 'is-neutral'}`}>
                已自定义 {customPromptCount} 项
              </span>
            </div>
          </div>

          <div className="admin-voice-prompt__actions">
            <button
              type="button"
              className="btn btn-primary"
              disabled={promptSaving || dirtyPromptKeys.length === 0 || dirtyHasEmpty || dirtyTooLong}
              onClick={() => {
                const updates: Record<string, string | null> = {}
                for (const key of dirtyPromptKeys) updates[key] = getPromptDraft(key)
                void savePromptBatch(
                  updates,
                  `已保存 ${dirtyPromptKeys.length} 项提示词改动，新对话立即生效`,
                  '__all__',
                )
              }}
            >
              {promptSaving && promptSavingKey === '__all__' ? <Loader2 size={15} className="spin" /> : <Save size={15} />}
              {promptSaving && promptSavingKey === '__all__'
                ? '保存中…'
                : dirtyPromptKeys.length > 0
                  ? `保存全部改动（${dirtyPromptKeys.length}）`
                  : '保存全部改动'}
            </button>
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => setPreviewOpen((open) => !open)}
            >
              {previewOpen ? <EyeOff size={15} /> : <Eye size={15} />}
              {previewOpen ? '收起拼接预览' : '查看完整拼接预览'}
            </button>
          </div>

          {previewOpen && (
            <div className="admin-prompt-preview" aria-label="完整拼接效果预览">
              <div className="admin-prompt-preview__controls">
                <label className="admin-prompt-preview__field">
                  <span>模型</span>
                  <select
                    className="admin-input"
                    aria-label="预览模型"
                    value={previewModel}
                    onChange={(e) => setPreviewModel(e.target.value as 'gemini_duplex' | 'gemini')}
                  >
                    <option value="gemini_duplex">全双工 gemini-live-duplex-1</option>
                    <option value="gemini">Gemini Live 1</option>
                  </select>
                </label>
                <label className="admin-prompt-preview__field">
                  <span>对话模式</span>
                  <select
                    className="admin-input"
                    aria-label="预览对话模式"
                    value={previewMode}
                    onChange={(e) => setPreviewMode(e.target.value as 'free' | 'topic')}
                  >
                    <option value="free">自由对话</option>
                    <option value="topic">场景实战（示例主题）</option>
                  </select>
                </label>
                <label className="admin-prompt-preview__field">
                  <span>纠错模式</span>
                  <select
                    className="admin-input"
                    aria-label="预览纠错模式"
                    value={previewCorrection}
                    onChange={(e) => setPreviewCorrection(e.target.value as 'coach' | 'immersive')}
                  >
                    <option value="coach">实时教练</option>
                    <option value="immersive">沉浸畅聊</option>
                  </select>
                </label>
                <label className="admin-prompt-preview__field">
                  <span>用户水平</span>
                  <select
                    className="admin-input"
                    aria-label="预览用户水平"
                    value={previewDifficulty}
                    onChange={(e) => setPreviewDifficulty(e.target.value as 'beginner' | 'intermediate' | 'advanced')}
                  >
                    <option value="beginner">初级 A1–A2</option>
                    <option value="intermediate">中级 B1–B2</option>
                    <option value="advanced">高级 C1–C2</option>
                  </select>
                </label>
                <span className={`admin-pill ${previewText.length > MAX_POLICY_CHARS ? 'is-warn' : 'is-neutral'}`}>
                  总长度 {previewText.length} / {MAX_POLICY_CHARS} 字符
                </span>
              </div>
              <pre className="admin-voice-prompt__preview-code">{previewText}</pre>
            </div>
          )}

          <div className="admin-prompt-tabs" role="group" aria-label="筛选提示词分组">
            {PROMPT_GROUP_ORDER.map((group) => {
              const count = group.id === 'all'
                ? promptItems.length
                : promptItems.filter((item) => item.group === group.id).length
              const active = promptGroup === group.id
              return (
                <button
                  key={group.id}
                  type="button"
                  aria-pressed={active}
                  className={`admin-prompt-tab${active ? ' is-active' : ''}`}
                  onClick={() => setPromptGroup(group.id)}
                >
                  {group.label}（{count}）
                </button>
              )
            })}
          </div>

          {promptFeedback && (
            <div className={`admin-test-result ${promptFeedbackKind === 'ok' ? 'is-ok' : 'is-bad'}`} role="status">
              {promptFeedback}
            </div>
          )}

          <div className="admin-prompt-list">
            {visiblePromptItems.map((item) => {
              const draftValue = getPromptDraft(item.key, item.value)
              const itemDirty = promptDrafts[item.key] !== undefined && promptDrafts[item.key].trim() !== item.value.trim()
              const trimmedLen = draftValue.trim().length
              const isTooLong = trimmedLen > MAX_PROMPT_CHARS
              const isEmpty = trimmedLen === 0
              const isLegacyGemini = item.key === 'gemini_system_prompt'
              const isDuplex = item.key === 'gemini_duplex_system_prompt'
              const itemBusy = promptSaving && (promptSavingKey === item.key || promptSavingKey === '__all__')
              return (
                <article
                  key={item.key}
                  className={`admin-prompt-item${isDuplex ? ' is-featured' : ''}`}
                  aria-label={item.label}
                >
                  <div className="admin-prompt-item__head">
                    <div className="admin-prompt-item__title-block">
                      <div className="admin-prompt-item__title-row">
                        <strong>{item.label}</strong>
                        <code className="admin-prompt-item__key">{item.key}</code>
                      </div>
                      <p className="hint" style={{ margin: '3px 0 0', fontSize: 12 }}>
                        {item.description}
                        {item.placeholders.length > 0 && ` 支持变量：${item.placeholders.join('、')}`}
                      </p>
                    </div>
                    <div className="admin-prompt-item__meta">
                      {itemDirty && <span className="admin-pill is-warn">未保存改动</span>}
                      <span className={`admin-pill ${item.is_custom ? 'is-published' : 'is-neutral'}`}>
                        {item.is_custom ? '已自定义' : (isLegacyGemini ? '默认提示词' : '默认')}
                      </span>
                    </div>
                  </div>
                  <textarea
                    className="admin-voice-prompt__input"
                    aria-label={promptAriaLabel(item)}
                    rows={item.group === 'core' ? 8 : 4}
                    value={draftValue}
                    onChange={(e) => {
                      const nextValue = e.target.value
                      setPromptDrafts((prev) => ({ ...prev, [item.key]: nextValue }))
                      setPromptFeedback('')
                    }}
                  />
                  <div className="admin-prompt-item__foot">
                    <span className={`hint admin-prompt-item__count${isTooLong ? ' is-over' : ''}`}>
                      {trimmedLen} / {MAX_PROMPT_CHARS} 字符
                    </span>
                    <div className="admin-voice-prompt__actions">
                      <button
                        type="button"
                        className={isDuplex || isLegacyGemini ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm'}
                        disabled={promptSaving || !itemDirty || isEmpty || isTooLong}
                        onClick={() => (
                          isLegacyGemini
                            ? void savePrompt(draftValue)
                            : void savePromptBatch(
                                { [item.key]: draftValue },
                                `已保存「${item.label}」，新对话立即生效`,
                                item.key,
                              )
                        )}
                      >
                        {itemBusy ? <Loader2 size={14} className="spin" /> : <Save size={14} />}
                        {isLegacyGemini ? '保存提示词' : '保存此项'}
                      </button>
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        disabled={promptSaving || (!item.is_custom && !itemDirty)}
                        onClick={() => (
                          isLegacyGemini
                            ? void savePrompt(null)
                            : void savePromptBatch(
                                { [item.key]: null },
                                `已还原「${item.label}」为默认内容`,
                                item.key,
                              )
                        )}
                      >
                        <RotateCcw size={14} />
                        {isLegacyGemini ? '恢复默认' : '还原默认'}
                      </button>
                    </div>
                  </div>
                </article>
              )
            })}
          </div>
        </section>
      ) : config.gemini_system_prompt !== undefined && (
        <section className="admin-voice-prompt" aria-label="Gemini Live 系统提示词">
          <div className="admin-voice-prompt__head">
            <div>
              <h3 className="admin-voice-prompt__title">Gemini Live 系统提示词</h3>
              <p className="hint" style={{ margin: '2px 0 0', fontSize: 12 }}>
                此处提示词用于「自由对话」并自动附加用户难度等级；「场景实战」会自动结合当日主题、短语与用户水平生成角色扮演提示词。
              </p>
            </div>
            <span className={`admin-pill ${config.gemini_system_prompt_is_custom ? 'is-published' : 'is-neutral'}`}>
              {config.gemini_system_prompt_is_custom ? '已自定义' : '默认提示词'}
            </span>
          </div>
          <textarea
            className="admin-voice-prompt__input"
            aria-label="Gemini 系统提示词输入框"
            rows={5}
            value={effectivePromptDraft}
            onChange={(e) => {
              const nextValue = e.target.value
              setPromptDrafts((prev) => ({ ...prev, gemini_system_prompt: nextValue }))
              setPromptFeedback('')
            }}
          />
          <div className="admin-voice-prompt__actions">
            <button
              type="button"
              className="btn btn-primary"
              disabled={promptSaving || !promptDirty || !effectivePromptDraft.trim()}
              onClick={() => void savePrompt(effectivePromptDraft)}
            >
              {promptSaving ? <Loader2 size={15} className="spin" /> : <Save size={15} />}
              {promptSaving ? '保存中…' : '保存提示词'}
            </button>
            <button
              type="button"
              className="btn btn-outline"
              disabled={promptSaving || (!config.gemini_system_prompt_is_custom && !promptDirty)}
              onClick={() => void savePrompt(null)}
            >
              <RotateCcw size={15} />
              恢复默认
            </button>
          </div>
          {promptFeedback && (
            <div className={`admin-test-result ${promptFeedbackKind === 'ok' ? 'is-ok' : 'is-bad'}`} role="status">
              {promptFeedback}
            </div>
          )}
        </section>
      )}
    </section>
  )
}

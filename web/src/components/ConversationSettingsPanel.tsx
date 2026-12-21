import { lazy, Suspense, useState } from 'react'
import { Check, CheckCircle2, Circle, Loader2, Mic, Radio, RefreshCw, RotateCcw, Save, Search, Trash2, Users } from 'lucide-react'
import { adminApi } from '../lib/adminApi'
import { useAdminApi } from '../hooks/useAdminApi'
import { LoadingDots, ErrorState } from './States'
import { conversationProviderNames as names } from '../lib/conversationProviders'
import type { AdminVoiceUserLookupItem, ConversationConfig, ConversationProviderId } from '../types/api'

const AdminVoiceTestStudio = lazy(() => import('./AdminVoiceTestStudio'))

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

  const [promptDraft, setPromptDraft] = useState<string | null>(null)
  const [promptSaving, setPromptSaving] = useState(false)
  const [promptFeedback, setPromptFeedback] = useState('')
  const [promptFeedbackKind, setPromptFeedbackKind] = useState<'ok' | 'err'>('ok')

  const [lookupQuery, setLookupQuery] = useState('')
  const [lookupLoading, setLookupLoading] = useState(false)
  const [lookupItems, setLookupItems] = useState<AdminVoiceUserLookupItem[] | null>(null)
  const [lookupDraftProvider, setLookupDraftProvider] = useState<Record<string, ConversationProviderId>>({})
  const [overrideBusyKey, setOverrideBusyKey] = useState<string | null>(null)
  const [overrideFeedback, setOverrideFeedback] = useState('')
  const [overrideFeedbackKind, setOverrideFeedbackKind] = useState<'ok' | 'err'>('ok')

  const serverPrompt = config?.gemini_system_prompt ?? ''
  const effectivePromptDraft = promptDraft ?? serverPrompt
  const promptDirty = promptDraft !== null && promptDraft.trim() !== serverPrompt.trim()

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
    setPromptFeedback('')
    try {
      await adminApi.put('/admin/conversation/gemini-prompt', { system_prompt: nextPrompt })
      setPromptDraft(null)
      setPromptFeedbackKind('ok')
      setPromptFeedback(nextPrompt === null ? '已恢复 Gemini 默认系统提示词' : '已保存 Gemini 系统提示词，新对话立即生效')
      refresh()
    } catch (err) {
      setPromptFeedbackKind('err')
      setPromptFeedback(err instanceof Error ? err.message : '保存提示词失败')
    } finally {
      setPromptSaving(false)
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
            geminiPromptDraft={effectivePromptDraft}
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

      {config.gemini_system_prompt !== undefined && (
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
              setPromptDraft(e.target.value)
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

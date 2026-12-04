import { lazy, Suspense, useState } from 'react'
import { Check, CheckCircle2, Circle, Loader2, Mic, Radio, RefreshCw, RotateCcw, Save } from 'lucide-react'
import { adminApi } from '../lib/adminApi'
import { useAdminApi } from '../hooks/useAdminApi'
import { LoadingDots, ErrorState } from './States'
import { conversationProviderNames as names } from '../lib/conversationProviders'
import type { ConversationConfig, ConversationProviderId } from '../types/api'

const AdminVoiceTestStudio = lazy(() => import('./AdminVoiceTestStudio'))

const PROVIDER_DESC: Record<ConversationProviderId, string> = {
  elevenlabs: 'WebRTC 实时低延迟通话，自然英语女声/男声表现稳定。',
  qwen: '阿里云百炼全双工实时中继，国内网络连通性好。',
  fish_audio: 'Fish Audio Agents 实时语音通话，支持多种自然音色。',
  gemini: 'Google Gemini 4 Live 原生语音中继，低延迟自然对话（支持代理）。',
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

      {config.gemini_system_prompt !== undefined && (
        <section className="admin-voice-prompt" aria-label="Gemini Live 系统提示词">
          <div className="admin-voice-prompt__head">
            <div>
              <h3 className="admin-voice-prompt__title">Gemini Live 系统提示词</h3>
              <p className="hint" style={{ margin: '2px 0 0', fontSize: 12 }}>
                支持直接在上方“在线试测 Gemini Live”中体验未保存的草稿提示词；保存后对新发起的 Gemini 对话生效。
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

import { useState } from 'react'
import {
  Check,
  ChevronDown,
  Loader2,
  Pencil,
  Plus,
  Star,
  Trash2,
  X,
  Zap,
} from 'lucide-react'
import { adminApi } from '../lib/adminApi'
import { toast as showToast } from '../lib/toast'
import { useAdminApi } from '../hooks/useAdminApi'
import { Confirm } from './Toast'
import { ErrorState, LoadingDots } from './States'
import type {
  AIConfig,
  AIProtocol,
  AIProviderItem,
  AITestResult,
  PromptModelBinding,
} from '../types/admin'

const PROTOCOL_OPTIONS: Array<{
  value: AIProtocol
  label: string
  placeholder: string
  hint: string
}> = [
  {
    value: 'openai_compatible',
    label: 'OpenAI 兼容 (/chat/completions)',
    placeholder: 'https://api.openai.com/v1',
    hint: '适用于 OpenAI、DeepSeek、智谱 GLM、阿里云百炼及各类中转站',
  },
  {
    value: 'openai_responses',
    label: 'OpenAI Responses (/responses)',
    placeholder: 'https://api.openai.com/v1',
    hint: '适用于 OpenAI Responses API 及兼容网关',
  },
  {
    value: 'anthropic',
    label: 'Anthropic (/v1/messages)',
    placeholder: 'https://api.anthropic.com',
    hint: '适用于 Claude 官方及 Anthropic Messages 协议中转站',
  },
  {
    value: 'gemini',
    label: 'Gemini (:generateContent)',
    placeholder: 'https://generativelanguage.googleapis.com/v1beta',
    hint: '适用于 Google Gemini REST 接口及 Gemini 协议代理',
  },
]

const PROTOCOL_LABELS: Record<string, string> = Object.fromEntries(
  PROTOCOL_OPTIONS.map((item) => [item.value, item.label.split(' ')[0] + (item.value === 'openai_responses' ? ' Responses' : item.value === 'openai_compatible' ? ' 兼容' : '')]),
)

const PROMPT_LABELS: Record<string, string> = {
  'prompt.daily_content': '每日内容主提示词',
  'prompt.hard_distractor': '干扰项生成提示词',
  'prompt.distractors': '干扰项生成提示词',
  'prompt.content_audit': '跨模型内容审计提示词',
  'prompt.difficulty.beginner': '初级难度指南（A1–A2）',
  'prompt.difficulty.intermediate': '中级难度指南（B1–B2）',
  'prompt.difficulty.advanced': '高级难度指南（C1–C2）',
}

interface SettingsDraft {
  base_url?: string
  model?: string
  temperature?: string
  api_key?: string
  prompts?: Record<string, string>
  prompt_models?: Record<string, { provider_id: string; model: string } | null>
  image_base_url?: string
  image_model?: string
  image_size?: string
  image_api_key?: string
  image_enabled?: boolean
}

interface ProviderFormDraft {
  id?: string
  name: string
  protocol: AIProtocol
  base_url: string
  api_key: string
  api_key_set?: boolean
  api_key_preview?: string
  modelsText: string
  default_model: string
  temperature: string
  enabled: boolean
  is_default: boolean
}

function parseModelsInput(raw: string): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const part of raw.split(/[\n,，]+/)) {
    const trimmed = part.trim()
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed)
      out.push(trimmed)
    }
  }
  return out
}

function protocolMeta(protocol: string) {
  return PROTOCOL_OPTIONS.find((item) => item.value === protocol) ?? PROTOCOL_OPTIONS[0]
}

function emptyProviderDraft(isFirst: boolean): ProviderFormDraft {
  return {
    name: '',
    protocol: 'openai_compatible',
    base_url: '',
    api_key: '',
    modelsText: '',
    default_model: '',
    temperature: '0.8',
    enabled: true,
    is_default: isFirst,
  }
}

function draftFromProvider(p: AIProviderItem): ProviderFormDraft {
  const proto = (PROTOCOL_OPTIONS.some((o) => o.value === p.protocol) ? p.protocol : 'openai_compatible') as AIProtocol
  return {
    id: p.id,
    name: p.name,
    protocol: proto,
    base_url: p.base_url,
    api_key: '',
    api_key_set: p.api_key_set,
    api_key_preview: p.api_key_preview,
    modelsText: p.models.join('\n'),
    default_model: p.default_model,
    temperature: String(p.temperature),
    enabled: p.enabled,
    is_default: p.is_default,
  }
}

export default function AdminAISettingsPanel() {
  const { data: cfg, loading, error, refresh } = useAdminApi<AIConfig>(
    () => adminApi.get('/admin/ai/config'),
    [],
  )
  const [subTab, setSubTab] = useState<'providers' | 'prompts'>('providers')
  const [draft, setDraft] = useState<SettingsDraft>({})
  const [saving, setSaving] = useState(false)

  // Legacy fallback + image test states
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<AITestResult | null>(null)
  const [imgTesting, setImgTesting] = useState(false)
  const [imgTestResult, setImgTestResult] = useState<AITestResult | null>(null)

  // Multi-provider management state
  const [providerModal, setProviderModal] = useState<ProviderFormDraft | null>(null)
  const [providerSaving, setProviderSaving] = useState(false)
  const [modalTesting, setModalTesting] = useState(false)
  const [modalTestResult, setModalTestResult] = useState<AITestResult | null>(null)
  const [cardTestModel, setCardTestModel] = useState<Record<string, string>>({})
  const [cardTestingId, setCardTestingId] = useState<string | null>(null)
  const [cardTestResults, setCardTestResults] = useState<Record<string, AITestResult>>({})
  const [deleteTarget, setDeleteTarget] = useState<AIProviderItem | null>(null)

  const providers = cfg?.providers ?? []
  const enabledProviders = providers.filter((p) => p.enabled)

  const baseUrl = draft.base_url ?? cfg?.base_url ?? ''
  const model = draft.model ?? cfg?.model ?? ''
  const temperature = draft.temperature ?? (cfg ? String(cfg.temperature) : '0.8')
  const apiKey = draft.api_key ?? ''
  const imgBaseUrl = draft.image_base_url ?? cfg?.image?.base_url ?? ''
  const imgModel = draft.image_model ?? cfg?.image?.model ?? ''
  const imgSize = draft.image_size ?? cfg?.image?.size ?? ''
  const imgApiKey = draft.image_api_key ?? ''
  const imgEnabled = draft.image_enabled ?? cfg?.image?.enabled ?? false

  const promptValue = (key: string) =>
    draft.prompts?.[key] ?? cfg?.prompts.find((p) => p.key === key)?.value ?? ''

  const effectivePromptBinding = (
    key: string,
    serverBinding?: PromptModelBinding | null,
  ): { provider_id: string; model: string } | null => {
    if (draft.prompt_models && key in draft.prompt_models) {
      return draft.prompt_models[key] ?? null
    }
    if (!serverBinding) return null
    return { provider_id: serverBinding.provider_id, model: serverBinding.model }
  }

  const updatePromptBinding = (key: string, next: { provider_id: string; model: string } | null) => {
    setDraft((prev) => ({
      ...prev,
      prompt_models: {
        ...(prev.prompt_models ?? {}),
        [key]: next,
      },
    }))
  }

  const testLegacy = async () => {
    setTesting(true)
    setTestResult(null)
    try {
      setTestResult(await adminApi.post<AITestResult>('/admin/ai/test', {
        base_url: baseUrl || undefined,
        model: model || undefined,
        api_key: apiKey.trim() || undefined,
      }))
    } catch (e) {
      setTestResult({
        ok: false,
        latency_ms: 0,
        model,
        reply: '',
        error: e instanceof Error ? e.message : '测试失败',
      })
    } finally {
      setTesting(false)
    }
  }

  const testImage = async () => {
    setImgTesting(true)
    setImgTestResult(null)
    try {
      setImgTestResult(await adminApi.post<AITestResult>('/admin/ai/image-test', {
        base_url: imgBaseUrl.trim() || undefined,
        model: imgModel.trim() || undefined,
        size: imgSize.trim() || undefined,
        api_key: imgApiKey.trim() || undefined,
      }))
    } catch (e) {
      setImgTestResult({
        ok: false,
        latency_ms: 0,
        model: imgModel,
        reply: '',
        error: e instanceof Error ? e.message : '测试失败',
      })
    } finally {
      setImgTesting(false)
    }
  }

  const saveAllConfig = async () => {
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
        prompt_models: draft.prompt_models,
        image_base_url: imgBaseUrl,
        image_model: imgModel,
        image_size: imgSize,
        image_api_key: imgApiKey.trim() || undefined,
        image_enabled: imgEnabled,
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

  const testCardProvider = async (provider: AIProviderItem) => {
    const chosenModel = (cardTestModel[provider.id] ?? provider.default_model ?? provider.models[0] ?? '').trim()
    setCardTestingId(provider.id)
    try {
      const res = await adminApi.post<AITestResult>('/admin/ai/providers/test', {
        provider_id: provider.id,
        model: chosenModel || undefined,
      })
      setCardTestResults((prev) => ({ ...prev, [provider.id]: res }))
    } catch (e) {
      setCardTestResults((prev) => ({
        ...prev,
        [provider.id]: {
          ok: false,
          latency_ms: 0,
          model: chosenModel,
          protocol: provider.protocol,
          reply: '',
          error: e instanceof Error ? e.message : '测试失败',
        },
      }))
    } finally {
      setCardTestingId(null)
    }
  }

  const setAsDefaultProvider = async (provider: AIProviderItem) => {
    try {
      await adminApi.put(`/admin/ai/providers/${provider.id}`, { is_default: true, enabled: true })
      showToast(`已将「${provider.name}」设为默认供应商`)
      refresh()
    } catch (e) {
      showToast(e instanceof Error ? e.message : '设置默认失败')
    }
  }

  const confirmDeleteProvider = async () => {
    if (!deleteTarget) return
    const target = deleteTarget
    setDeleteTarget(null)
    try {
      await adminApi.del(`/admin/ai/providers/${target.id}`)
      showToast(`已删除「${target.name}」`)
      refresh()
    } catch (e) {
      showToast(e instanceof Error ? e.message : '删除失败')
    }
  }

  const testModalProvider = async () => {
    if (!providerModal) return
    const models = parseModelsInput(providerModal.modelsText)
    const testModel = (providerModal.default_model || models[0] || '').trim()
    setModalTesting(true)
    setModalTestResult(null)
    try {
      const res = await adminApi.post<AITestResult>('/admin/ai/providers/test', {
        provider_id: providerModal.id,
        protocol: providerModal.protocol,
        base_url: providerModal.base_url.trim(),
        api_key: providerModal.api_key.trim() || undefined,
        model: testModel,
        temperature: Number(providerModal.temperature) || 0.8,
      })
      setModalTestResult(res)
    } catch (e) {
      setModalTestResult({
        ok: false,
        latency_ms: 0,
        model: testModel,
        protocol: providerModal.protocol,
        reply: '',
        error: e instanceof Error ? e.message : '测试失败',
      })
    } finally {
      setModalTesting(false)
    }
  }

  const saveModalProvider = async () => {
    if (!providerModal) return
    if (!providerModal.name.trim() || !providerModal.base_url.trim()) {
      showToast('请填写供应商名称与 Base URL')
      return
    }
    const models = parseModelsInput(providerModal.modelsText)
    const payload = {
      name: providerModal.name.trim(),
      protocol: providerModal.protocol,
      base_url: providerModal.base_url.trim(),
      api_key: providerModal.api_key.trim() || undefined,
      models,
      default_model: providerModal.default_model.trim() || models[0] || '',
      temperature: Number(providerModal.temperature) || 0.8,
      enabled: providerModal.enabled,
      is_default: providerModal.is_default,
    }
    setProviderSaving(true)
    try {
      if (providerModal.id) {
        await adminApi.put(`/admin/ai/providers/${providerModal.id}`, payload)
        showToast('供应商已更新')
      } else {
        await adminApi.post('/admin/ai/providers', {
          ...payload,
          api_key: providerModal.api_key.trim(),
        })
        showToast('供应商已创建')
      }
      setProviderModal(null)
      setModalTestResult(null)
      refresh()
    } catch (e) {
      showToast(e instanceof Error ? e.message : '保存供应商失败')
    } finally {
      setProviderSaving(false)
    }
  }

  if (loading) return <LoadingDots />
  if (error) return <ErrorState message={error} onRetry={refresh} />
  if (!cfg) return null

  const sourceLabel: Record<string, string> = {
    db: '后台保存',
    env: '环境变量',
    default: '内置默认',
    inherit: '继承文本模型',
    provider: '默认供应商',
    default_provider: '默认供应商',
  }

  const modalParsedModels = providerModal ? parseModelsInput(providerModal.modelsText) : []
  const modalProtoMeta = providerModal ? protocolMeta(providerModal.protocol) : PROTOCOL_OPTIONS[0]

  return (
    <div className="admin-settings">
      <div className="admin-panel__head">
        <div>
          <h2 className="admin-panel__title">AI 模型与提示词</h2>
          <p className="admin-panel__sub">
            管理多个多协议模型供应商，为不同提示词分别绑定模型，并配置默认生成与配图接口
          </p>
        </div>
        <button className="btn btn-primary" disabled={saving} onClick={() => void saveAllConfig()}>
          {saving ? <Loader2 size={14} className="spin" /> : <Check size={14} />}
          保存全部配置
        </button>
      </div>

      <div className="admin-segment" role="tablist" aria-label="AI 配置分栏">
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'providers'}
          className={`admin-segment__btn${subTab === 'providers' ? ' is-active' : ''}`}
          onClick={() => setSubTab('providers')}
        >
          模型供应商 ({providers.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'prompts'}
          className={`admin-segment__btn${subTab === 'prompts' ? ' is-active' : ''}`}
          onClick={() => setSubTab('prompts')}
        >
          提示词与模型绑定 ({cfg.prompts.length})
        </button>
      </div>

      {subTab === 'providers' && (
        <>
          <section className="admin-panel" aria-label="多模型供应商列表">
            <div className="admin-section-head">
              <div>
                <h3 style={{ fontSize: 16 }}>已接入供应商（支持多协议与测试）</h3>
                <p className="hint" style={{ fontSize: 12.5 }}>
                  支持 OpenAI 兼容、OpenAI Responses、Anthropic 与 Gemini 协议；可在「提示词与模型绑定」按任务单独选用
                </p>
              </div>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => {
                  setModalTestResult(null)
                  setProviderModal(emptyProviderDraft(providers.length === 0))
                }}
              >
                <Plus size={14} />新增供应商
              </button>
            </div>

            {providers.length === 0 ? (
              <div className="admin-empty" style={{ paddingBlock: 24 }}>
                尚未添加多协议供应商，当前使用下方「默认兜底配置」。点击右上角「新增供应商」即可录入多个运营商与模型。
              </div>
            ) : (
              <div className="admin-provider-grid">
                {providers.map((provider) => {
                  const selectedModel = (
                    cardTestModel[provider.id]
                    ?? provider.default_model
                    ?? provider.models[0]
                    ?? ''
                  )
                  const cardResult = cardTestResults[provider.id]
                  const isBusy = cardTestingId === provider.id
                  return (
                    <article
                      key={provider.id}
                      className={`admin-provider-card${provider.is_default ? ' is-default' : ''}${!provider.enabled ? ' is-disabled' : ''}`}
                    >
                      <div className="admin-provider-card__head">
                        <div className="admin-provider-card__title">
                          <strong>{provider.name}</strong>
                          <span className="admin-pill is-neutral">
                            {PROTOCOL_LABELS[provider.protocol] ?? provider.protocol}
                          </span>
                          {provider.is_default && (
                            <span className="admin-pill is-published">默认供应商</span>
                          )}
                          {!provider.enabled && (
                            <span className="admin-pill is-rejected">已停用</span>
                          )}
                        </div>
                        <div className="row" style={{ gap: 4 }}>
                          {!provider.is_default && (
                            <button
                              type="button"
                              className="icon-button"
                              title="设为默认供应商"
                              aria-label={`将 ${provider.name} 设为默认`}
                              onClick={() => void setAsDefaultProvider(provider)}
                            >
                              <Star size={15} />
                            </button>
                          )}
                          <button
                            type="button"
                            className="icon-button"
                            title="编辑供应商"
                            aria-label={`编辑 ${provider.name}`}
                            onClick={() => {
                              setModalTestResult(null)
                              setProviderModal(draftFromProvider(provider))
                            }}
                          >
                            <Pencil size={15} />
                          </button>
                          <button
                            type="button"
                            className="icon-button"
                            title="删除供应商"
                            aria-label={`删除 ${provider.name}`}
                            onClick={() => setDeleteTarget(provider)}
                          >
                            <Trash2 size={15} />
                          </button>
                        </div>
                      </div>

                      <div className="admin-provider-card__meta">
                        <span className="mono">{provider.base_url}</span>
                        <span>
                          Key：{provider.api_key_set ? provider.api_key_preview : '未配置'} · 温度 {provider.temperature}
                        </span>
                      </div>

                      {provider.models.length > 0 && (
                        <div className="admin-provider-card__models">
                          {provider.models.map((m) => (
                            <button
                              key={m}
                              type="button"
                              className={`admin-pill admin-model-chip${selectedModel === m ? ' is-active' : ''}`}
                              onClick={() => setCardTestModel((prev) => ({ ...prev, [provider.id]: m }))}
                            >
                              {m}
                              {m === provider.default_model ? ' (默认)' : ''}
                            </button>
                          ))}
                        </div>
                      )}

                      <div className="admin-provider-card__test">
                        <input
                          className="admin-input"
                          aria-label={`${provider.name} 待测模型`}
                          value={selectedModel}
                          placeholder="输入或点选模型名"
                          onChange={(e) => setCardTestModel((prev) => ({
                            ...prev,
                            [provider.id]: e.target.value,
                          }))}
                        />
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          disabled={isBusy}
                          onClick={() => void testCardProvider(provider)}
                        >
                          {isBusy ? <Loader2 size={14} className="spin" /> : <Zap size={14} />}
                          测试模型
                        </button>
                      </div>

                      {cardResult && (
                        <div className={`admin-test-result${cardResult.ok ? ' is-ok' : ' is-bad'}`}>
                          {cardResult.ok
                            ? `✓ ${cardResult.model} · ${cardResult.latency_ms}ms · 「${cardResult.reply}」`
                            : `✗ ${cardResult.error}`}
                        </div>
                      )}
                    </article>
                  )
                })}
              </div>
            )}
          </section>

          <div className="admin-ai-grid">
            <div className="admin-panel admin-form">
              <div className="admin-form__head"><span>默认兜底文本模型（OpenAI 兼容）</span></div>
              <label className="admin-field">
                <span className="admin-field__label">Base URL（中转站地址，如 https://relay.example.com/v1）</span>
                <input
                  className="admin-input"
                  value={baseUrl}
                  onChange={(e) => setDraft({ ...draft, base_url: e.target.value })}
                />
              </label>
              <label className="admin-field">
                <span className="admin-field__label">模型名（如 glm-4.7、gpt-4o-mini、deepseek-v4-flash）</span>
                <input
                  className="admin-input"
                  value={model}
                  onChange={(e) => setDraft({ ...draft, model: e.target.value })}
                />
              </label>
              <label className="admin-field">
                <span className="admin-field__label">
                  API Key
                  {cfg.api_key_set
                    ? `（已保存 ${cfg.api_key_preview}，来源：${sourceLabel[cfg.sources.api_key] ?? cfg.sources.api_key}；留空保持不变）`
                    : '（未设置）'}
                </span>
                <input
                  className="admin-input"
                  type="password"
                  value={apiKey}
                  placeholder={cfg.api_key_set ? '••••••••' : 'sk-...'}
                  onChange={(e) => setDraft({ ...draft, api_key: e.target.value })}
                />
              </label>
              <label className="admin-field">
                <span className="admin-field__label">温度（当前 {cfg.temperature}）</span>
                <input
                  className="admin-input"
                  value={temperature}
                  onChange={(e) => setDraft({ ...draft, temperature: e.target.value })}
                />
              </label>
              <div className="row" style={{ gap: 8 }}>
                <button className="btn btn-outline btn-sm" disabled={testing} onClick={() => void testLegacy()}>
                  {testing ? <Loader2 size={14} className="spin" /> : '⚡'}测试连接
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

            <div className="admin-panel admin-form">
              <div className="admin-form__head">
                <span>图像模型（主题封面）</span>
                <label className="row" style={{ gap: 6, fontSize: 13, cursor: 'pointer', fontWeight: 500 }}>
                  <input
                    type="checkbox"
                    checked={imgEnabled}
                    onChange={(e) => setDraft({ ...draft, image_enabled: e.target.checked })}
                  />
                  启用主题配图生成
                </label>
              </div>
              <label className="admin-field">
                <span className="admin-field__label">
                  Base URL
                  {cfg.image.sources.base_url === 'inherit'
                    ? `（留空继承文本模型：${cfg.image.base_url}）`
                    : `（来源：${sourceLabel[cfg.image.sources.base_url] ?? cfg.image.sources.base_url}）`}
                </span>
                <input
                  className="admin-input"
                  value={imgBaseUrl}
                  onChange={(e) => setDraft({ ...draft, image_base_url: e.target.value })}
                />
              </label>
              <label className="admin-field">
                <span className="admin-field__label">模型名（如 wan2.7-image-pro、cogview-4）</span>
                <input
                  className="admin-input"
                  value={imgModel}
                  onChange={(e) => setDraft({ ...draft, image_model: e.target.value })}
                />
              </label>
              <label className="admin-field">
                <span className="admin-field__label">
                  API Key
                  {cfg.image.api_key_set
                    ? `（已保存 ${cfg.image.api_key_preview}，来源：${sourceLabel[cfg.image.sources.api_key] ?? cfg.image.sources.api_key}；留空保持不变）`
                    : '（留空继承文本模型的 Key）'}
                </span>
                <input
                  className="admin-input"
                  type="password"
                  value={imgApiKey}
                  placeholder={cfg.image.api_key_set ? '••••••••' : '继承文本模型'}
                  onChange={(e) => setDraft({ ...draft, image_api_key: e.target.value })}
                />
              </label>
              <label className="admin-field">
                <span className="admin-field__label">
                  尺寸（当前 {cfg.image.size || '模型默认'}；宽幅封面可填 1792x1024）
                </span>
                <input
                  className="admin-input"
                  value={imgSize}
                  onChange={(e) => setDraft({ ...draft, image_size: e.target.value })}
                />
              </label>
              <div className="row" style={{ gap: 8 }}>
                <button className="btn btn-outline btn-sm" disabled={imgTesting} onClick={() => void testImage()}>
                  {imgTesting ? <Loader2 size={14} className="spin" /> : '🎨'}测试生图（产生少量费用）
                </button>
              </div>
              {imgTestResult && (
                <div className={`admin-test-result${imgTestResult.ok ? ' is-ok' : ' is-bad'}`}>
                  {imgTestResult.ok
                    ? `✓ 生成成功 · ${imgTestResult.model} · ${imgTestResult.latency_ms}ms · ${imgTestResult.reply}`
                    : `✗ ${imgTestResult.error}`}
                </div>
              )}
            </div>
          </div>
        </>
      )}

      {subTab === 'prompts' && (
        <div className="admin-prompt-list">
          {cfg.prompts.map((p) => {
            const binding = effectivePromptBinding(p.key, p.model_binding)
            const selectedProvider = binding
              ? providers.find((item) => item.id === binding.provider_id)
              : undefined
            const providerModels = selectedProvider?.models ?? []
            const bindingBadge = binding
              ? `${
                binding.provider_id === 'default'
                  ? '默认配置'
                  : (selectedProvider?.name ?? p.model_binding?.provider_name ?? '已绑定')
              } · ${binding.model || selectedProvider?.default_model || cfg.model}`
              : '跟随全局默认'

            return (
              <details key={p.key} className="admin-collapse" open={p.key === 'prompt.content_audit'}>
                <summary className="admin-collapse__summary">
                  <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                    <strong>{PROMPT_LABELS[p.key] ?? p.key}</strong>
                    <span className={`admin-pill ${p.is_default ? 'is-neutral' : 'is-pending'}`}>
                      {p.is_default ? '内置默认' : '已自定义'}
                    </span>
                    <span className={`admin-pill ${binding ? 'is-approved' : 'is-neutral'}`}>
                      模型：{bindingBadge}
                    </span>
                  </div>
                  <ChevronDown size={16} className="admin-collapse__chevron" aria-hidden />
                </summary>

                <div className="admin-form" style={{ marginTop: 12 }}>
                  <div className="admin-prompt-binding-box">
                    <div className="admin-prompt-binding-box__fields">
                      <label className="admin-field">
                        <span className="admin-field__label">执行供应商</span>
                        <select
                          className="admin-input"
                          aria-label={`${PROMPT_LABELS[p.key] ?? p.key} 供应商`}
                          value={binding?.provider_id ?? ''}
                          onChange={(e) => {
                            const nextPid = e.target.value
                            if (!nextPid) {
                              updatePromptBinding(p.key, null)
                              return
                            }
                            const prov = providers.find((item) => item.id === nextPid)
                            const nextModel = nextPid === 'default'
                              ? (binding?.model || cfg.model)
                              : (prov?.default_model || prov?.models[0] || '')
                            updatePromptBinding(p.key, { provider_id: nextPid, model: nextModel })
                          }}
                        >
                          <option value="">跟随全局默认（不单独指定）</option>
                          <option value="default">全局默认配置（{cfg.model}）</option>
                          {enabledProviders.map((prov) => (
                            <option key={prov.id} value={prov.id}>
                              {prov.name}（{PROTOCOL_LABELS[prov.protocol] ?? prov.protocol}）
                            </option>
                          ))}
                        </select>
                      </label>

                      <label className="admin-field">
                        <span className="admin-field__label">指定模型</span>
                        {providerModels.length > 0 ? (
                          <div className="admin-prompt-model-combo">
                            <select
                              className="admin-input"
                              aria-label={`${PROMPT_LABELS[p.key] ?? p.key} 预设模型`}
                              value={providerModels.includes(binding?.model ?? '') ? (binding?.model ?? '') : '__custom__'}
                              disabled={!binding}
                              onChange={(e) => {
                                if (!binding) return
                                if (e.target.value !== '__custom__') {
                                  updatePromptBinding(p.key, { ...binding, model: e.target.value })
                                }
                              }}
                            >
                              {providerModels.map((m) => (
                                <option key={m} value={m}>{m}</option>
                              ))}
                              <option value="__custom__">自定义输入…</option>
                            </select>
                            <input
                              className="admin-input"
                              aria-label={`${PROMPT_LABELS[p.key] ?? p.key} 模型名`}
                              disabled={!binding}
                              value={binding?.model ?? ''}
                              placeholder="自定义模型名"
                              onChange={(e) => {
                                if (!binding) return
                                updatePromptBinding(p.key, { ...binding, model: e.target.value })
                              }}
                            />
                          </div>
                        ) : (
                          <input
                            className="admin-input"
                            aria-label={`${PROMPT_LABELS[p.key] ?? p.key} 模型名`}
                            disabled={!binding}
                            value={binding?.model ?? ''}
                            placeholder={binding ? '输入该供应商下的模型名' : '跟随全局默认模型'}
                            onChange={(e) => {
                              if (!binding) return
                              updatePromptBinding(p.key, { ...binding, model: e.target.value })
                            }}
                          />
                        )}
                      </label>

                      {binding && (
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          style={{ alignSelf: 'end' }}
                          onClick={() => updatePromptBinding(p.key, null)}
                        >
                          清除绑定
                        </button>
                      )}
                    </div>

                    {p.key === 'prompt.content_audit' && (
                      <p className="hint" style={{ fontSize: 12, marginTop: 8 }}>
                        说明：此模型绑定仅用于管理后台「每日课程 → AI 按日分析」，不影响本地 Antigravity 定时任务使用的模型。
                      </p>
                    )}
                  </div>

                  <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                    {p.key === 'prompt.daily_content' ? (
                      <div className="hint" style={{ fontSize: 12 }}>
                        可用占位符：{'{sub_zh}'} {'{sub_en}'} {'{big}'} {'{date_str}'} {'{cat}'} {'{cat_zh}'} {'{variation}'} {'{min_words}'} {'{max_words}'} {'{difficulty_label}'} {'{cefr_level}'} {'{difficulty_guide}'}
                      </div>
                    ) : p.key === 'prompt.content_audit' ? (
                      <div className="hint" style={{ fontSize: 12 }}>
                        可用占位符：{'{guide_beginner}'} {'{guide_intermediate}'} {'{guide_advanced}'}
                      </div>
                    ) : <span />}
                    {!p.is_default && (
                      <button
                        type="button"
                        className="text-action"
                        style={{ fontSize: 12 }}
                        onClick={() => setDraft({ ...draft, prompts: { ...draft.prompts, [p.key]: p.default } })}
                      >
                        恢复默认模板
                      </button>
                    )}
                  </div>
                  <textarea
                    className="admin-textarea"
                    rows={p.key.startsWith('prompt.difficulty.') ? 6 : 12}
                    value={promptValue(p.key)}
                    onChange={(e) => setDraft({ ...draft, prompts: { ...draft.prompts, [p.key]: e.target.value } })}
                  />
                </div>
              </details>
            )
          })}
        </div>
      )}

      {providerModal && (
        <div
          className="modal-mask"
          role="dialog"
          aria-modal="true"
          aria-label={providerModal.id ? '编辑模型供应商' : '新增模型供应商'}
          onClick={(e) => {
            if (e.target === e.currentTarget && !providerSaving) setProviderModal(null)
          }}
        >
          <div className="modal admin-provider-modal">
            <div className="admin-section-head" style={{ marginBottom: 14 }}>
              <h3 style={{ fontSize: 18 }}>{providerModal.id ? '编辑模型供应商' : '新增模型供应商'}</h3>
              <button
                type="button"
                className="icon-button"
                aria-label="关闭供应商弹窗"
                onClick={() => setProviderModal(null)}
              >
                <X size={18} />
              </button>
            </div>

            <div className="admin-form">
              <div className="admin-provider-modal__row">
                <label className="admin-field">
                  <span className="admin-field__label">供应商名称</span>
                  <input
                    className="admin-input"
                    placeholder="例如：Anthropic 官方 / OpenAI 中转 / Google Gemini"
                    value={providerModal.name}
                    onChange={(e) => setProviderModal({ ...providerModal, name: e.target.value })}
                  />
                </label>

                <label className="admin-field">
                  <span className="admin-field__label">接口协议</span>
                  <select
                    className="admin-input"
                    value={providerModal.protocol}
                    onChange={(e) => setProviderModal({
                      ...providerModal,
                      protocol: e.target.value as AIProtocol,
                    })}
                  >
                    {PROTOCOL_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>{opt.label}</option>
                    ))}
                  </select>
                </label>
              </div>

              <label className="admin-field">
                <span className="admin-field__label">Base URL（{modalProtoMeta.hint}）</span>
                <input
                  className="admin-input"
                  placeholder={modalProtoMeta.placeholder}
                  value={providerModal.base_url}
                  onChange={(e) => setProviderModal({ ...providerModal, base_url: e.target.value })}
                />
              </label>

              <label className="admin-field">
                <span className="admin-field__label">
                  API Key
                  {providerModal.id && providerModal.api_key_set
                    ? `（已保存 ${providerModal.api_key_preview}；留空保持不变）`
                    : ''}
                </span>
                <input
                  className="admin-input"
                  type="password"
                  placeholder={providerModal.id && providerModal.api_key_set ? '••••••••' : '输入 API Key'}
                  value={providerModal.api_key}
                  onChange={(e) => setProviderModal({ ...providerModal, api_key: e.target.value })}
                />
              </label>

              <label className="admin-field">
                <span className="admin-field__label">可用模型列表（每行或逗号分隔，支持提前录入多个模型）</span>
                <textarea
                  className="admin-textarea"
                  rows={3}
                  placeholder={'claude-sonnet-4-5\ngpt-4.1\ngemini-2.5-pro'}
                  value={providerModal.modelsText}
                  onChange={(e) => setProviderModal({ ...providerModal, modelsText: e.target.value })}
                />
              </label>

              <div className="admin-provider-modal__row">
                <label className="admin-field">
                  <span className="admin-field__label">默认模型</span>
                  {modalParsedModels.length > 0 ? (
                    <select
                      className="admin-input"
                      value={modalParsedModels.includes(providerModal.default_model) ? providerModal.default_model : modalParsedModels[0]}
                      onChange={(e) => setProviderModal({ ...providerModal, default_model: e.target.value })}
                    >
                      {modalParsedModels.map((m) => (
                        <option key={m} value={m}>{m}</option>
                      ))}
                    </select>
                  ) : (
                    <input
                      className="admin-input"
                      placeholder="例如：claude-sonnet-4-5"
                      value={providerModal.default_model}
                      onChange={(e) => setProviderModal({ ...providerModal, default_model: e.target.value })}
                    />
                  )}
                </label>

                <label className="admin-field">
                  <span className="admin-field__label">温度（0 - 2）</span>
                  <input
                    className="admin-input"
                    value={providerModal.temperature}
                    onChange={(e) => setProviderModal({ ...providerModal, temperature: e.target.value })}
                  />
                </label>
              </div>

              <div className="row" style={{ gap: 18, flexWrap: 'wrap' }}>
                <label className="row" style={{ gap: 6, fontSize: 13, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={providerModal.enabled}
                    onChange={(e) => setProviderModal({ ...providerModal, enabled: e.target.checked })}
                  />
                  启用该供应商
                </label>
                <label className="row" style={{ gap: 6, fontSize: 13, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={providerModal.is_default}
                    onChange={(e) => setProviderModal({ ...providerModal, is_default: e.target.checked })}
                  />
                  设为全局默认供应商
                </label>
              </div>

              {modalTestResult && (
                <div className={`admin-test-result${modalTestResult.ok ? ' is-ok' : ' is-bad'}`}>
                  {modalTestResult.ok
                    ? `✓ ${modalTestResult.model} · ${modalTestResult.latency_ms}ms · 回复「${modalTestResult.reply}」`
                    : `✗ ${modalTestResult.error}`}
                </div>
              )}

              <div className="row" style={{ justifyContent: 'space-between', gap: 10, marginTop: 6 }}>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  disabled={modalTesting || providerSaving}
                  onClick={() => void testModalProvider()}
                >
                  {modalTesting ? <Loader2 size={14} className="spin" /> : <Zap size={14} />}
                  测试当前模型
                </button>
                <div className="row" style={{ gap: 8 }}>
                  <button
                    type="button"
                    className="btn btn-outline"
                    disabled={providerSaving}
                    onClick={() => setProviderModal(null)}
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={providerSaving}
                    onClick={() => void saveModalProvider()}
                  >
                    {providerSaving ? <Loader2 size={14} className="spin" /> : <Check size={14} />}
                    保存供应商
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {deleteTarget && (
        <Confirm
          title={`删除「${deleteTarget.name}」？`}
          desc="删除后，绑定该供应商的提示词将自动恢复为跟随全局默认。"
          confirmText="确认删除"
          onConfirm={() => void confirmDeleteProvider()}
          onCancel={() => setDeleteTarget(null)}
        />
      )}
    </div>
  )
}

import { useEffect, useState } from 'react'
import {
  Check,
  ChevronDown,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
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
  AIProviderModelsResult,
  AITestResult,
  PromptModelBinding,
  SceneModelBinding,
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
  PROTOCOL_OPTIONS.map((item) => [
    item.value,
    item.label.split(' ')[0] + (item.value === 'openai_responses' ? ' Responses' : item.value === 'openai_compatible' ? ' 兼容' : ''),
  ]),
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

const CONTENT_PROMPT_KEYS = new Set([
  'prompt.daily_content',
  'prompt.difficulty.beginner',
  'prompt.difficulty.intermediate',
  'prompt.difficulty.advanced',
])

const IMAGE_MODEL_HINT_RE = /wan|image|dall|flux|cogview|imagen|seedream|kolors|gpt-image|banana/i

interface SettingsDraft {
  text_provider_id?: string
  text_model?: string
  base_url?: string
  model?: string
  temperature?: string
  api_key?: string
  prompts?: Record<string, string>
  prompt_models?: Record<string, { provider_id: string; model: string } | null>
  scene_models?: Record<string, { provider_id: string; model: string; thinking_enabled?: boolean | null } | null>
  image_provider_id?: string
  image_model?: string
  image_size?: string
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
  selectedModels: string[]
  fetchedModels: string[]
  modelSearch: string
  customModelInput: string
  default_model: string
  temperature: string
  thinking_enabled: boolean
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

function normalizeUniqueModels(models: string[], ensureModel?: string): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of models) {
    const trimmed = item.trim()
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed)
      out.push(trimmed)
    }
  }
  const extra = (ensureModel ?? '').trim()
  if (extra && !seen.has(extra)) {
    out.unshift(extra)
  }
  return out
}

function applySelectedModels(
  prev: ProviderFormDraft,
  nextModels: string[],
  preferredDefault?: string,
): ProviderFormDraft {
  const cleaned = normalizeUniqueModels(nextModels)
  const pref = (preferredDefault ?? '').trim()
  let nextDefault = ''
  if (pref && cleaned.includes(pref)) {
    nextDefault = pref
  } else if (prev.default_model.trim() && cleaned.includes(prev.default_model.trim())) {
    nextDefault = prev.default_model.trim()
  } else {
    nextDefault = cleaned[0] ?? ''
  }
  return {
    ...prev,
    selectedModels: cleaned,
    default_model: nextDefault,
  }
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
    selectedModels: [],
    fetchedModels: [],
    modelSearch: '',
    customModelInput: '',
    default_model: '',
    temperature: '0.8',
    thinking_enabled: true,
    enabled: true,
    is_default: isFirst,
  }
}

function draftFromProvider(p: AIProviderItem): ProviderFormDraft {
  const proto = (PROTOCOL_OPTIONS.some((o) => o.value === p.protocol) ? p.protocol : 'openai_compatible') as AIProtocol
  const selectedModels = normalizeUniqueModels(p.models, p.default_model)
  const defaultModel = p.default_model && selectedModels.includes(p.default_model)
    ? p.default_model
    : (selectedModels[0] ?? '')
  return {
    id: p.id,
    name: p.name,
    protocol: proto,
    base_url: p.base_url,
    api_key: '',
    api_key_set: p.api_key_set,
    api_key_preview: p.api_key_preview,
    selectedModels,
    fetchedModels: [],
    modelSearch: '',
    customModelInput: '',
    default_model: defaultModel,
    temperature: String(p.temperature),
    thinking_enabled: p.thinking_enabled ?? true,
    enabled: p.enabled,
    is_default: p.is_default,
  }
}

function IOSSwitch({
  checked,
  disabled,
  label,
  size = 'md',
  onChange,
}: {
  checked: boolean
  disabled?: boolean
  label: string
  size?: 'sm' | 'md'
  onChange: (next: boolean) => void
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className={`admin-ios-switch${size === 'sm' ? ' admin-ios-switch--sm' : ''}${checked ? ' is-on' : ''}`}
      onClick={() => onChange(!checked)}
    >
      <span className="admin-ios-switch__thumb" />
    </button>
  )
}

function TestElapsedLabel({ label }: { label: string }) {
  const [startedAt] = useState(() => Date.now())
  const [elapsedSec, setElapsedSec] = useState(0)
  useEffect(() => {
    const timer = window.setInterval(() => {
      setElapsedSec(Math.floor(Math.max(0, Date.now() - startedAt) / 1000))
    }, 300)
    return () => window.clearInterval(timer)
  }, [startedAt])
  return <span>{label}（已用 {elapsedSec}s）</span>
}

export default function AdminAISettingsPanel() {
  const { data: cfg, loading, error, refresh } = useAdminApi<AIConfig>(
    () => adminApi.get('/admin/ai/config'),
    [],
  )
  const [subTab, setSubTab] = useState<'providers' | 'scenes' | 'prompts'>('providers')
  const [draft, setDraft] = useState<SettingsDraft>({})
  const [saving, setSaving] = useState(false)
  const [clearingOverrides, setClearingOverrides] = useState(false)

  // Bottom text & image test states
  const [textCustomMode, setTextCustomMode] = useState(false)
  const [imageCustomMode, setImageCustomMode] = useState(false)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<AITestResult | null>(null)
  const [imgTesting, setImgTesting] = useState(false)
  const [imgTestResult, setImgTestResult] = useState<AITestResult | null>(null)

  // Multi-provider management state
  const [providerModal, setProviderModal] = useState<ProviderFormDraft | null>(null)
  const [providerSaving, setProviderSaving] = useState(false)
  const [fetchingModels, setFetchingModels] = useState(false)
  const [fetchModelsError, setFetchModelsError] = useState<string | null>(null)
  const [fetchModelsNotice, setFetchModelsNotice] = useState<string | null>(null)
  const [modalTesting, setModalTesting] = useState(false)
  const [modalTestResult, setModalTestResult] = useState<AITestResult | null>(null)
  const [cardTestModel, setCardTestModel] = useState<Record<string, string>>({})
  const [cardTestingId, setCardTestingId] = useState<string | null>(null)
  const [cardTestResults, setCardTestResults] = useState<Record<string, AITestResult>>({})
  const [togglingProviderId, setTogglingProviderId] = useState<string | null>(null)
  const [togglingThinkingId, setTogglingThinkingId] = useState<string | null>(null)
  const [settingDefaultModelId, setSettingDefaultModelId] = useState<string | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<AIProviderItem | null>(null)
  const [batchScope, setBatchScope] = useState<'all' | 'efficiency' | 'quality'>('all')
  const [batchProviderId, setBatchProviderId] = useState('')
  const [batchModel, setBatchModel] = useState('')
  const [batchThinking, setBatchThinking] = useState<'' | 'false' | 'true'>('')

  const providers = cfg?.providers ?? []
  const sceneRoutes = cfg?.scene_routes ?? []
  const enabledProviders = providers.filter((p) => p.enabled)

  // Resolved text provider & model selection
  const defaultEnabledProvider = enabledProviders.find((p) => p.is_default) ?? enabledProviders[0]
  const selectedTextProviderId = draft.text_provider_id !== undefined
    ? draft.text_provider_id
    : (cfg?.default_provider_id && enabledProviders.some((p) => p.id === cfg.default_provider_id)
        ? cfg.default_provider_id
        : (defaultEnabledProvider?.id ?? ''))
  const selectedTextProvider = enabledProviders.find((p) => p.id === selectedTextProviderId)
  const selectedTextModels = selectedTextProvider?.models ?? []
  const textModel = draft.text_model !== undefined
    ? draft.text_model
    : (selectedTextProvider
        ? (selectedTextProvider.id === cfg?.default_provider_id
            ? (cfg?.model || selectedTextProvider.default_model || selectedTextModels[0] || '')
            : (selectedTextProvider.default_model || selectedTextModels[0] || ''))
        : (draft.model ?? cfg?.model ?? ''))

  // Legacy fallback fields (only shown when no enabled providers exist)
  const baseUrl = draft.base_url ?? cfg?.base_url ?? ''
  const model = draft.model ?? cfg?.model ?? ''
  const temperature = draft.temperature ?? (selectedTextProvider ? String(selectedTextProvider.temperature) : (cfg ? String(cfg.temperature) : '0.8'))
  const apiKey = draft.api_key ?? ''

  // Resolved image provider & model selection
  const rawServerImagePid = cfg?.image?.provider_id ?? ''
  const serverImagePid = rawServerImagePid && enabledProviders.some((p) => p.id === rawServerImagePid)
    ? rawServerImagePid
    : ''
  const selectedImageProviderId = draft.image_provider_id !== undefined
    ? draft.image_provider_id
    : serverImagePid
  const hasStandaloneImageConfig =
    !serverImagePid &&
    (cfg?.image?.sources?.base_url === 'db' || cfg?.image?.sources?.base_url === 'env')
  const usingStandaloneImage = hasStandaloneImageConfig && draft.image_provider_id === undefined
  const effectiveImageProvider = selectedImageProviderId
    ? enabledProviders.find((p) => p.id === selectedImageProviderId)
    : (usingStandaloneImage ? undefined : selectedTextProvider)
  const imageProviderModels = effectiveImageProvider?.models ?? []
  const imgModel = draft.image_model ?? cfg?.image?.model ?? ''
  const imgSize = draft.image_size ?? cfg?.image?.size ?? ''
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

  const effectiveSceneBinding = (
    sceneKey: string,
    serverBinding?: SceneModelBinding | null,
  ): { provider_id: string; model: string; thinking_enabled?: boolean | null } | null => {
    if (draft.scene_models && sceneKey in draft.scene_models) {
      return draft.scene_models[sceneKey] ?? null
    }
    if (!serverBinding) return null
    return {
      provider_id: serverBinding.provider_id,
      model: serverBinding.model,
      thinking_enabled: serverBinding.thinking_enabled ?? null,
    }
  }

  const updateSceneBinding = (
    sceneKey: string,
    next: { provider_id: string; model: string; thinking_enabled?: boolean | null } | null,
  ) => {
    setDraft((prev) => ({
      ...prev,
      scene_models: {
        ...(prev.scene_models ?? {}),
        [sceneKey]: next,
      },
    }))
  }

  const batchProvider = batchProviderId && batchProviderId !== 'default'
    ? providers.find((item) => item.id === batchProviderId)
    : undefined
  const batchProviderModels = batchProvider?.models ?? []

  const applyBatchSceneBinding = () => {
    const targets = sceneRoutes.filter((item) => {
      if (batchScope === 'efficiency') return item.group === 'efficiency'
      if (batchScope === 'quality') return item.group !== 'efficiency'
      return true
    })
    if (targets.length === 0) return
    const nextMap: Record<string, { provider_id: string; model: string; thinking_enabled?: boolean | null } | null> = {}
    if (!batchProviderId) {
      for (const item of targets) {
        nextMap[item.scene_key] = null
      }
    } else {
      const resolvedModel = batchModel.trim() || batchProvider?.default_model || cfg?.model || ''
      const resolvedThinking = batchThinking === 'false' ? false : batchThinking === 'true' ? true : null
      for (const item of targets) {
        nextMap[item.scene_key] = {
          provider_id: batchProviderId,
          model: resolvedModel,
          thinking_enabled: resolvedThinking,
        }
      }
    }
    setDraft((prev) => ({
      ...prev,
      scene_models: {
        ...(prev.scene_models ?? {}),
        ...nextMap,
      },
    }))
    showToast(`已将 ${targets.length} 个场景更新到草稿，点击「保存路由修改」生效`)
  }

  const overridingContentPrompts = (cfg?.prompts ?? []).filter((p) => {
    if (!CONTENT_PROMPT_KEYS.has(p.key)) return false
    const binding = effectivePromptBinding(p.key, p.model_binding)
    if (!binding) return false
    if (!selectedTextProviderId) return true
    if (binding.provider_id === 'default') {
      return Boolean(binding.model && binding.model !== textModel.trim())
    }
    if (binding.provider_id !== selectedTextProviderId) return true
    return Boolean(binding.model && binding.model !== textModel.trim())
  })

  const clearContentPromptOverrides = async () => {
    if (overridingContentPrompts.length === 0) return
    setClearingOverrides(true)
    try {
      const clearMap = Object.fromEntries(overridingContentPrompts.map((p) => [p.key, null]))
      await adminApi.put('/admin/ai/config', { prompt_models: clearMap })
      setDraft((prev) => {
        if (!prev.prompt_models) return prev
        const nextBindings = { ...prev.prompt_models }
        for (const p of overridingContentPrompts) {
          delete nextBindings[p.key]
        }
        return { ...prev, prompt_models: nextBindings }
      })
      showToast('已清除内容生成提示词的单独绑定，将跟随默认文本模型')
      refresh()
    } catch (e) {
      showToast(e instanceof Error ? e.message : '清除绑定失败')
    } finally {
      setClearingOverrides(false)
    }
  }

  const testSelectedTextModel = async () => {
    setTesting(true)
    setTestResult(null)
    try {
      if (enabledProviders.length > 0 && selectedTextProviderId) {
        setTestResult(await adminApi.post<AITestResult>('/admin/ai/providers/test', {
          provider_id: selectedTextProviderId,
          model: textModel.trim() || undefined,
          temperature: Number(temperature) || 0.8,
        }))
      } else {
        setTestResult(await adminApi.post<AITestResult>('/admin/ai/test', {
          base_url: baseUrl || undefined,
          model: model || undefined,
          api_key: apiKey.trim() || undefined,
        }))
      }
    } catch (e) {
      setTestResult({
        ok: false,
        latency_ms: 0,
        model: enabledProviders.length > 0 ? textModel : model,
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
      const targetProviderId = selectedImageProviderId
        ? selectedImageProviderId
        : (usingStandaloneImage ? undefined : (selectedTextProviderId || undefined))
      setImgTestResult(await adminApi.post<AITestResult>('/admin/ai/image-test', {
        provider_id: targetProviderId,
        model: imgModel.trim() || undefined,
        size: imgSize.trim() || undefined,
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
    if (!cfg) return
    setSaving(true)
    try {
      const payload: Record<string, unknown> = {
        image_model: imgModel.trim(),
        image_size: imgSize.trim(),
        image_enabled: imgEnabled,
      }
      if (enabledProviders.length > 0 && selectedTextProviderId) {
        payload.text_provider_id = selectedTextProviderId
        payload.text_model = textModel.trim()
        payload.temperature = Number(temperature) || 0.8
      } else {
        payload.base_url = baseUrl
        payload.model = model
        payload.temperature = Number(temperature) || 0.8
        if (apiKey.trim()) payload.api_key = apiKey.trim()
      }
      if (!usingStandaloneImage && (enabledProviders.length > 0 || draft.image_provider_id !== undefined || cfg.image?.provider_id)) {
        payload.image_provider_id = selectedImageProviderId
      }
      if (draft.prompts && Object.keys(draft.prompts).length > 0) {
        const changedPrompts: Record<string, string> = {}
        for (const [k, v] of Object.entries(draft.prompts)) {
          const def = cfg.prompts.find((p) => p.key === k)?.default
          changedPrompts[k] = def !== undefined && v === def ? '' : v
        }
        payload.prompts = changedPrompts
      }
      if (draft.prompt_models && Object.keys(draft.prompt_models).length > 0) {
        payload.prompt_models = draft.prompt_models
      }
      if (draft.scene_models && Object.keys(draft.scene_models).length > 0) {
        payload.scene_models = draft.scene_models
      }

      await adminApi.put('/admin/ai/config', payload)
      showToast('已保存，立即生效')
      setDraft({})
      setCardTestModel({})
      setTextCustomMode(false)
      setImageCustomMode(false)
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
        thinking_enabled: provider.thinking_enabled ?? true,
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

  const toggleProviderEnabled = async (provider: AIProviderItem, nextEnabled: boolean) => {
    if (togglingProviderId) return
    setTogglingProviderId(provider.id)
    try {
      await adminApi.put(`/admin/ai/providers/${provider.id}`, { enabled: nextEnabled })
      if (!nextEnabled && draft.text_provider_id === provider.id) {
        setDraft((prev) => ({ ...prev, text_provider_id: undefined, text_model: undefined }))
      }
      if (!nextEnabled && draft.image_provider_id === provider.id) {
        setDraft((prev) => ({ ...prev, image_provider_id: '' }))
      }
      showToast(nextEnabled ? `已开启「${provider.name}」` : `已停用「${provider.name}」`)
      refresh()
    } catch (e) {
      showToast(e instanceof Error ? e.message : '切换供应商状态失败')
    } finally {
      setTogglingProviderId(null)
    }
  }

  const toggleProviderThinking = async (provider: AIProviderItem, nextThinking: boolean) => {
    if (togglingThinkingId) return
    setTogglingThinkingId(provider.id)
    try {
      await adminApi.put(`/admin/ai/providers/${provider.id}`, { thinking_enabled: nextThinking })
      showToast(`已为「${provider.name}」${nextThinking ? '开启' : '关闭'}深度思考`)
      refresh()
    } catch (e) {
      showToast(e instanceof Error ? e.message : '切换深度思考失败')
    } finally {
      setTogglingThinkingId(null)
    }
  }

  const setCardDefaultModel = async (provider: AIProviderItem, nextModel: string) => {
    const cleanModel = nextModel.trim()
    if (!cleanModel) return
    setSettingDefaultModelId(provider.id)
    try {
      const nextModels = normalizeUniqueModels(provider.models, cleanModel)
      await adminApi.put(`/admin/ai/providers/${provider.id}`, {
        models: nextModels,
        default_model: cleanModel,
      })
      setCardTestModel((prev) => {
        const copy = { ...prev }
        delete copy[provider.id]
        return copy
      })
      if (draft.text_provider_id === provider.id) {
        setDraft((prev) => ({ ...prev, text_model: cleanModel }))
      }
      showToast(`已将「${provider.name}」默认模型设为 ${cleanModel}`)
      refresh()
    } catch (e) {
      showToast(e instanceof Error ? e.message : '更新默认模型失败')
    } finally {
      setSettingDefaultModelId(null)
    }
  }

  const setAsDefaultProvider = async (provider: AIProviderItem) => {
    try {
      await adminApi.put(`/admin/ai/providers/${provider.id}`, { is_default: true, enabled: true })
      setDraft((prev) => ({
        ...prev,
        text_provider_id: provider.id,
        text_model: provider.default_model || provider.models[0] || '',
        temperature: String(provider.temperature),
      }))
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

  const openNewProviderModal = () => {
    setModalTestResult(null)
    setFetchModelsError(null)
    setFetchModelsNotice(null)
    setProviderModal(emptyProviderDraft(providers.length === 0))
  }

  const openEditProviderModal = (provider: AIProviderItem) => {
    setModalTestResult(null)
    setFetchModelsError(null)
    setFetchModelsNotice(null)
    setProviderModal(draftFromProvider(provider))
  }

  const fetchModalModels = async () => {
    if (!providerModal) return
    if (!providerModal.base_url.trim()) {
      setFetchModelsError('请先填写 Base URL')
      setFetchModelsNotice(null)
      return
    }
    if (!providerModal.api_key.trim() && !(providerModal.id && providerModal.api_key_set)) {
      setFetchModelsError('请先填写 API Key')
      setFetchModelsNotice(null)
      return
    }
    setFetchingModels(true)
    setFetchModelsError(null)
    setFetchModelsNotice(null)
    try {
      const res = await adminApi.post<AIProviderModelsResult>('/admin/ai/providers/models', {
        provider_id: providerModal.id,
        protocol: providerModal.protocol,
        base_url: providerModal.base_url.trim(),
        api_key: providerModal.api_key.trim() || undefined,
      })
      if (res.ok) {
        const fetched = normalizeUniqueModels(res.models)
        setProviderModal((prev) => (prev ? { ...prev, fetchedModels: fetched } : prev))
        setFetchModelsNotice(
          fetched.length > 0
            ? `已获取 ${fetched.length} 个可用模型，勾选需要启用的模型`
            : (res.error || '接口未返回模型列表，可手动添加'),
        )
      } else {
        setFetchModelsError(res.error || '获取模型列表失败')
      }
    } catch (e) {
      setFetchModelsError(e instanceof Error ? e.message : '获取模型列表失败')
    } finally {
      setFetchingModels(false)
    }
  }

  const addCustomModelsToModal = () => {
    if (!providerModal) return
    const items = parseModelsInput(providerModal.customModelInput)
    if (items.length === 0) return
    setProviderModal((prev) => {
      if (!prev) return prev
      const next = applySelectedModels(prev, [...prev.selectedModels, ...items])
      return { ...next, customModelInput: '' }
    })
  }

  const toggleFetchedModel = (modelId: string, checked: boolean) => {
    setProviderModal((prev) => {
      if (!prev) return prev
      const nextList = checked
        ? [...prev.selectedModels, modelId]
        : prev.selectedModels.filter((item) => item !== modelId)
      return applySelectedModels(prev, nextList)
    })
  }

  const removeSelectedModel = (modelId: string) => {
    setProviderModal((prev) => {
      if (!prev) return prev
      return applySelectedModels(
        prev,
        prev.selectedModels.filter((item) => item !== modelId),
      )
    })
  }

  const testModalProvider = async () => {
    if (!providerModal) return
    const extra = parseModelsInput(providerModal.customModelInput)
    const models = normalizeUniqueModels([...providerModal.selectedModels, ...extra])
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
        thinking_enabled: providerModal.thinking_enabled,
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
    const extra = parseModelsInput(providerModal.customModelInput)
    const chosenDefault = providerModal.default_model.trim()
    const models = normalizeUniqueModels([...providerModal.selectedModels, ...extra], chosenDefault)
    const defaultModel = chosenDefault && models.includes(chosenDefault)
      ? chosenDefault
      : (models[0] ?? '')
    const payload = {
      name: providerModal.name.trim(),
      protocol: providerModal.protocol,
      base_url: providerModal.base_url.trim(),
      api_key: providerModal.api_key.trim() || undefined,
      models,
      default_model: defaultModel,
      temperature: Number(providerModal.temperature) || 0.8,
      thinking_enabled: providerModal.thinking_enabled,
      enabled: providerModal.enabled,
      is_default: providerModal.is_default,
    }
    const editedId = providerModal.id
    setProviderSaving(true)
    try {
      if (editedId) {
        await adminApi.put(`/admin/ai/providers/${editedId}`, payload)
        setCardTestModel((prev) => {
          const copy = { ...prev }
          delete copy[editedId]
          return copy
        })
        if (draft.text_provider_id === editedId) {
          setDraft((prev) => ({
            ...prev,
            text_model: defaultModel,
            temperature: String(payload.temperature),
          }))
        }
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
    provider: '已选供应商',
    default_provider: '默认供应商',
  }

  const modalProtoMeta = providerModal ? protocolMeta(providerModal.protocol) : PROTOCOL_OPTIONS[0]
  const modalSelectedSet = new Set(providerModal?.selectedModels ?? [])
  const modalSearchQuery = (providerModal?.modelSearch ?? '').trim().toLowerCase()
  const modalFilteredFetched = (providerModal?.fetchedModels ?? []).filter((m) =>
    !modalSearchQuery || m.toLowerCase().includes(modalSearchQuery),
  )

  return (
    <div className="admin-settings">
      <div className="admin-panel__head">
        <div>
          <h2 className="admin-panel__title">AI 模型与提示词</h2>
          <p className="admin-panel__sub">
            管理多个多协议模型供应商，一键拉取可用模型，并直接为文本与生图任务选择供应商和模型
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
          aria-selected={subTab === 'scenes'}
          className={`admin-segment__btn${subTab === 'scenes' ? ' is-active' : ''}`}
          onClick={() => setSubTab('scenes')}
        >
          场景模型路由 ({sceneRoutes.length})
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
                <h3 style={{ fontSize: 16 }}>已接入供应商（支持一键拉取模型与快捷开关）</h3>
                <p className="hint" style={{ fontSize: 12.5 }}>
                  支持 OpenAI 兼容、OpenAI Responses、Anthropic 与 Gemini 协议；填入 Base URL 与 API Key 后可一键获取全部模型
                </p>
              </div>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={openNewProviderModal}
              >
                <Plus size={14} />新增供应商
              </button>
            </div>

            {providers.length === 0 ? (
              <div className="admin-empty" style={{ paddingBlock: 24 }}>
                尚未添加模型供应商。点击右上角「新增供应商」录入 Base URL、API Key 并一键获取支持的模型。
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
                  const canPromoteModel = Boolean(
                    selectedModel.trim() && selectedModel.trim() !== provider.default_model,
                  )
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
                          {provider.is_default && provider.enabled && (
                            <span className="admin-pill is-published">默认供应商</span>
                          )}
                          <span className={`admin-pill ${(provider.thinking_enabled ?? true) ? 'is-neutral' : 'is-approved'}`}>
                            {(provider.thinking_enabled ?? true) ? '深度思考：开' : '深度思考：关'}
                          </span>
                          {!provider.enabled && (
                            <span className="admin-pill is-rejected">已停用</span>
                          )}
                        </div>
                        <div className="admin-provider-card__actions">
                          <IOSSwitch
                            size="sm"
                            checked={provider.enabled}
                            disabled={togglingProviderId === provider.id}
                            label={`启用供应商 ${provider.name}`}
                            onChange={(next) => void toggleProviderEnabled(provider, next)}
                          />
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
                            onClick={() => openEditProviderModal(provider)}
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
                          默认模型：<strong className="mono">{provider.default_model || '未设置'}</strong>
                        </span>
                        <span>
                          Key：{provider.api_key_set ? provider.api_key_preview : '未配置'} · 温度 {provider.temperature}
                        </span>
                      </div>

                      <div className="admin-provider-card__thinking">
                        <div className="admin-provider-switch-row">
                          <IOSSwitch
                            size="sm"
                            checked={provider.thinking_enabled ?? true}
                            disabled={togglingThinkingId === provider.id}
                            label={`深度思考 ${provider.name}`}
                            onChange={(next) => void toggleProviderThinking(provider, next)}
                          />
                          <span>开启深度思考（关闭可大幅降低等待时长）</span>
                        </div>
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
                        {canPromoteModel && (
                          <button
                            type="button"
                            className="btn btn-outline btn-sm"
                            disabled={settingDefaultModelId === provider.id}
                            onClick={() => void setCardDefaultModel(provider, selectedModel)}
                          >
                            {settingDefaultModelId === provider.id
                              ? <Loader2 size={14} className="spin" />
                              : <Check size={14} />}
                            设为默认
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          disabled={isBusy}
                          onClick={() => void testCardProvider(provider)}
                        >
                          {isBusy ? <Loader2 size={14} className="spin" /> : <Zap size={14} />}
                          {isBusy ? <TestElapsedLabel label="测试中" /> : '测试模型'}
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
              <div className="admin-form__head">
                <span>默认文本模型</span>
                {selectedTextProvider && (
                  <span className="admin-pill is-published">
                    {selectedTextProvider.name}
                  </span>
                )}
              </div>

              {enabledProviders.length > 0 ? (
                <>
                  <label className="admin-field">
                    <span className="admin-field__label">供应商</span>
                    <select
                      className="admin-input"
                      aria-label="默认文本模型供应商"
                      value={selectedTextProviderId}
                      onChange={(e) => {
                        const nextPid = e.target.value
                        const nextProv = enabledProviders.find((p) => p.id === nextPid)
                        setTextCustomMode(false)
                        setDraft((prev) => ({
                          ...prev,
                          text_provider_id: nextPid,
                          text_model: nextProv?.default_model || nextProv?.models[0] || '',
                          temperature: nextProv ? String(nextProv.temperature) : prev.temperature,
                        }))
                        setTestResult(null)
                      }}
                    >
                      {enabledProviders.map((prov) => (
                        <option key={prov.id} value={prov.id}>
                          {prov.name}（{PROTOCOL_LABELS[prov.protocol] ?? prov.protocol}）
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="admin-field">
                    <span className="admin-field__label">模型</span>
                    {selectedTextModels.length > 0 ? (
                      <>
                        <select
                          className="admin-input"
                          aria-label="默认文本模型"
                          value={
                            textCustomMode || (textModel !== '' && !selectedTextModels.includes(textModel))
                              ? '__custom__'
                              : (textModel || selectedTextModels[0] || '')
                          }
                          onChange={(e) => {
                            if (e.target.value === '__custom__') {
                              setTextCustomMode(true)
                            } else {
                              setTextCustomMode(false)
                              setDraft((prev) => ({ ...prev, text_model: e.target.value }))
                            }
                          }}
                        >
                          {selectedTextModels.map((m) => (
                            <option key={m} value={m}>{m}</option>
                          ))}
                          <option value="__custom__">自定义模型名…</option>
                        </select>
                        {(textCustomMode || (textModel !== '' && !selectedTextModels.includes(textModel))) && (
                          <input
                            className="admin-input"
                            aria-label="自定义文本模型名"
                            placeholder="输入模型名，如 gpt-6.2-sol"
                            value={textModel}
                            onChange={(e) => setDraft((prev) => ({ ...prev, text_model: e.target.value }))}
                          />
                        )}
                      </>
                    ) : (
                      <input
                        className="admin-input"
                        aria-label="默认文本模型"
                        placeholder="输入模型名，如 gpt-6.2-sol"
                        value={textModel}
                        onChange={(e) => setDraft((prev) => ({ ...prev, text_model: e.target.value }))}
                      />
                    )}
                  </label>

                  <label className="admin-field">
                    <span className="admin-field__label">温度（0 - 2）</span>
                    <input
                      className="admin-input"
                      aria-label="默认文本温度"
                      value={temperature}
                      onChange={(e) => setDraft((prev) => ({ ...prev, temperature: e.target.value }))}
                    />
                  </label>

                  {selectedTextProvider && (
                    <div className="admin-provider-summary-bar">
                      <span>
                        已复用「{selectedTextProvider.name}」配置（{PROTOCOL_LABELS[selectedTextProvider.protocol] ?? selectedTextProvider.protocol}）
                      </span>
                      <span className="mono">{selectedTextProvider.base_url}</span>
                      <span>
                        Key：{selectedTextProvider.api_key_set ? selectedTextProvider.api_key_preview : '未配置'}
                      </span>
                    </div>
                  )}

                  {overridingContentPrompts.length > 0 && (
                    <div className="admin-prompt-override-notice" role="status">
                      <span>
                        以下提示词已单独绑定模型，会覆盖上方默认选择：
                        {overridingContentPrompts.map((p) => PROMPT_LABELS[p.key] ?? p.key).join('、')}
                      </span>
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        disabled={clearingOverrides}
                        onClick={() => void clearContentPromptOverrides()}
                      >
                        {clearingOverrides ? <Loader2 size={14} className="spin" /> : null}
                        清除提示词单独绑定
                      </button>
                    </div>
                  )}

                  <div className="row" style={{ gap: 8 }}>
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      disabled={testing}
                      onClick={() => void testSelectedTextModel()}
                    >
                      {testing ? <Loader2 size={14} className="spin" /> : <Zap size={14} />}
                      {testing ? <TestElapsedLabel label="测试中" /> : '测试连接'}
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div className="admin-provider-summary-bar">
                    <span>暂无已开启的多协议供应商，请先新增或开启供应商。</span>
                    <div>
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        style={{ marginTop: 6 }}
                        onClick={openNewProviderModal}
                      >
                        <Plus size={14} />立即新增供应商
                      </button>
                    </div>
                  </div>

                  <details className="admin-collapse">
                    <summary className="admin-collapse__summary">
                      <span>无可用供应商时的环境变量/兜底配置（当前 {cfg.model}）</span>
                      <ChevronDown size={15} className="admin-collapse__chevron" aria-hidden />
                    </summary>
                    <div className="admin-form" style={{ marginTop: 10 }}>
                      <label className="admin-field">
                        <span className="admin-field__label">Base URL</span>
                        <input
                          className="admin-input"
                          value={baseUrl}
                          onChange={(e) => setDraft((prev) => ({ ...prev, base_url: e.target.value }))}
                        />
                      </label>
                      <label className="admin-field">
                        <span className="admin-field__label">模型名</span>
                        <input
                          className="admin-input"
                          value={model}
                          onChange={(e) => setDraft((prev) => ({ ...prev, model: e.target.value }))}
                        />
                      </label>
                      <label className="admin-field">
                        <span className="admin-field__label">
                          API Key
                          {cfg.api_key_set
                            ? `（已保存 ${cfg.api_key_preview}，来源：${sourceLabel[cfg.sources.api_key] ?? cfg.sources.api_key}）`
                            : '（未设置）'}
                        </span>
                        <input
                          className="admin-input"
                          type="password"
                          value={apiKey}
                          placeholder={cfg.api_key_set ? '••••••••' : 'sk-...'}
                          onChange={(e) => setDraft((prev) => ({ ...prev, api_key: e.target.value }))}
                        />
                      </label>
                      <label className="admin-field">
                        <span className="admin-field__label">温度</span>
                        <input
                          className="admin-input"
                          value={temperature}
                          onChange={(e) => setDraft((prev) => ({ ...prev, temperature: e.target.value }))}
                        />
                      </label>
                      <div className="row" style={{ gap: 8 }}>
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          disabled={testing}
                          onClick={() => void testSelectedTextModel()}
                        >
                          {testing ? <Loader2 size={14} className="spin" /> : <Zap size={14} />}
                          测试连接
                        </button>
                      </div>
                    </div>
                  </details>
                </>
              )}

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
                <label className="admin-switch-label">
                  <IOSSwitch
                    size="sm"
                    checked={imgEnabled}
                    label="启用主题配图生成"
                    onChange={(next) => setDraft((prev) => ({ ...prev, image_enabled: next }))}
                  />
                  <span>{imgEnabled ? '已开启' : '已关闭'}</span>
                </label>
              </div>

              <label className="admin-field">
                <span className="admin-field__label">供应商</span>
                <select
                  className="admin-input"
                  aria-label="图像模型供应商"
                  value={selectedImageProviderId}
                  onChange={(e) => {
                    const nextPid = e.target.value
                    const nextProv = nextPid
                      ? enabledProviders.find((p) => p.id === nextPid)
                      : selectedTextProvider
                    const suggestedModel = nextProv?.models.find((m) => IMAGE_MODEL_HINT_RE.test(m))
                    const keepExistingImageModel = IMAGE_MODEL_HINT_RE.test(imgModel) ? imgModel : ''
                    const nextModel = nextPid
                      ? (suggestedModel ?? (nextProv?.models.includes(imgModel) ? imgModel : (keepExistingImageModel || nextProv?.models[0] || imgModel)))
                      : (suggestedModel ?? imgModel)
                    setImageCustomMode(false)
                    setDraft((prev) => ({
                      ...prev,
                      image_provider_id: nextPid,
                      image_model: nextModel,
                    }))
                    setImgTestResult(null)
                  }}
                >
                  <option value="">
                    {usingStandaloneImage
                      ? `当前独立生图配置（${cfg?.image?.base_url || '自定义'}）`
                      : `跟随默认文本供应商${selectedTextProvider ? `（${selectedTextProvider.name}）` : ''}`}
                  </option>
                  {enabledProviders.map((prov) => (
                    <option key={prov.id} value={prov.id}>
                      {prov.name}（{PROTOCOL_LABELS[prov.protocol] ?? prov.protocol}）
                    </option>
                  ))}
                </select>
              </label>

              <label className="admin-field">
                <span className="admin-field__label">模型</span>
                {imageProviderModels.length > 0 ? (
                  <>
                    <select
                      className="admin-input"
                      aria-label="图像模型"
                      value={
                        imageCustomMode || (imgModel !== '' && !imageProviderModels.includes(imgModel))
                          ? '__custom__'
                          : (imgModel || imageProviderModels[0] || '')
                      }
                      onChange={(e) => {
                        if (e.target.value === '__custom__') {
                          setImageCustomMode(true)
                        } else {
                          setImageCustomMode(false)
                          setDraft((prev) => ({ ...prev, image_model: e.target.value }))
                        }
                      }}
                    >
                      {imageProviderModels.map((m) => (
                        <option key={m} value={m}>{m}</option>
                      ))}
                      <option value="__custom__">自定义模型名…</option>
                    </select>
                    {(imageCustomMode || (imgModel !== '' && !imageProviderModels.includes(imgModel))) && (
                      <input
                        className="admin-input"
                        aria-label="自定义图像模型名"
                        placeholder="如 gemini-nano-banana-3、gpt-image-2.5-sunburst"
                        value={imgModel}
                        onChange={(e) => setDraft((prev) => ({ ...prev, image_model: e.target.value }))}
                      />
                    )}
                  </>
                ) : (
                  <input
                    className="admin-input"
                    aria-label="图像模型"
                    placeholder="如 gemini-nano-banana-3、gpt-image-2.5-sunburst"
                    value={imgModel}
                    onChange={(e) => setDraft((prev) => ({ ...prev, image_model: e.target.value }))}
                  />
                )}
              </label>

              <label className="admin-field">
                <span className="admin-field__label">
                  尺寸（当前 {cfg.image.size || '模型默认'}；宽幅封面可填 3:2 或 1792x1024）
                </span>
                <input
                  className="admin-input"
                  aria-label="图像尺寸"
                  value={imgSize}
                  onChange={(e) => setDraft((prev) => ({ ...prev, image_size: e.target.value }))}
                />
              </label>

              <div className="admin-provider-summary-bar">
                {effectiveImageProvider ? (
                  <>
                    <span>
                      复用「{effectiveImageProvider.name}」接口与 Key（无需重复填写）
                    </span>
                    <span className="mono">{effectiveImageProvider.base_url}</span>
                    <span>
                      Key：{effectiveImageProvider.api_key_set ? effectiveImageProvider.api_key_preview : '未配置'}
                    </span>
                  </>
                ) : (
                  <>
                    <span>
                      当前接口：{cfg.image.base_url || '未配置'}（{sourceLabel[cfg.image.sources.base_url] ?? cfg.image.sources.base_url}）
                    </span>
                    <span>
                      Key：{cfg.image.api_key_set ? cfg.image.api_key_preview : '未配置'}
                    </span>
                  </>
                )}
              </div>

              <div className="row" style={{ gap: 8 }}>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  disabled={imgTesting}
                  onClick={() => void testImage()}
                >
                  {imgTesting ? <Loader2 size={14} className="spin" /> : '🎨'}
                  {imgTesting ? <TestElapsedLabel label="生图测试中" /> : '测试生图（产生少量费用）'}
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

      {subTab === 'scenes' && (
        <section className="admin-panel admin-scene-routing" aria-label="场景模型路由">
          <div className="admin-section-head">
            <div>
              <h3 style={{ fontSize: 16 }}>按场景分流模型与思考开关</h3>
              <p className="hint" style={{ fontSize: 12.5 }}>
                按业务场景手动指定执行供应商、模型与思考开关；未单独指定时自动跟随全局默认供应商。
              </p>
            </div>
            {draft.scene_models && Object.keys(draft.scene_models).length > 0 && (
              <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={saving}
                  onClick={() => void saveAllConfig()}
                >
                  {saving ? <Loader2 size={14} className="spin" /> : <Check size={14} />}
                  保存路由修改
                </button>
              </div>
            )}
          </div>

          <div className="admin-scene-batch" aria-label="批量配置场景路由">
            <div className="admin-scene-batch__head">
              <strong>批量配置（可选）</strong>
              <span className="hint" style={{ fontSize: 12 }}>先选定目标范围与供应商/模型，再一次性写入草稿</span>
            </div>
            <div className="admin-scene-batch__controls">
              <label className="admin-field">
                <span className="admin-field__label">目标场景范围</span>
                <select
                  className="admin-input"
                  aria-label="批量配置 目标场景范围"
                  value={batchScope}
                  onChange={(e) => setBatchScope(e.target.value as 'all' | 'efficiency' | 'quality')}
                >
                  <option value="all">全部场景（{sceneRoutes.length}）</option>
                  <option value="efficiency">
                    高频与实时交互场景（{sceneRoutes.filter((item) => item.group === 'efficiency').length}）
                  </option>
                  <option value="quality">
                    后台异步生成场景（{sceneRoutes.filter((item) => item.group !== 'efficiency').length}）
                  </option>
                </select>
              </label>

              <label className="admin-field">
                <span className="admin-field__label">执行供应商</span>
                <select
                  className="admin-input"
                  aria-label="批量配置 供应商"
                  value={batchProviderId}
                  onChange={(e) => {
                    const nextPid = e.target.value
                    setBatchProviderId(nextPid)
                    if (!nextPid) {
                      setBatchModel('')
                      setBatchThinking('')
                      return
                    }
                    if (nextPid === 'default') {
                      setBatchModel(cfg.model)
                      return
                    }
                    const prov = providers.find((item) => item.id === nextPid)
                    setBatchModel(prov?.default_model || prov?.models[0] || '')
                  }}
                >
                  <option value="">跟随全局默认（清除绑定）</option>
                  <option value="default">跟随当前默认配置</option>
                  {enabledProviders.map((prov) => (
                    <option key={prov.id} value={prov.id}>
                      {prov.name}（{PROTOCOL_LABELS[prov.protocol] ?? prov.protocol}）
                    </option>
                  ))}
                </select>
              </label>

              <label className="admin-field">
                <span className="admin-field__label">指定模型</span>
                {batchProviderModels.length > 0 ? (
                  <div className="admin-prompt-model-combo">
                    <select
                      className="admin-input"
                      aria-label="批量配置 预设模型"
                      value={batchProviderModels.includes(batchModel) ? batchModel : '__custom__'}
                      disabled={!batchProviderId}
                      onChange={(e) => {
                        if (e.target.value !== '__custom__') setBatchModel(e.target.value)
                      }}
                    >
                      {batchProviderModels.map((m) => (
                        <option key={m} value={m}>{m}</option>
                      ))}
                      <option value="__custom__">自定义输入…</option>
                    </select>
                    <input
                      className="admin-input"
                      aria-label="批量配置 模型名"
                      disabled={!batchProviderId}
                      value={batchModel}
                      placeholder="输入该供应商下的模型名"
                      onChange={(e) => setBatchModel(e.target.value)}
                    />
                  </div>
                ) : (
                  <input
                    className="admin-input"
                    aria-label="批量配置 模型名"
                    disabled={!batchProviderId}
                    value={batchModel}
                    placeholder={batchProviderId ? '输入该供应商下的模型名' : '跟随全局默认模型'}
                    onChange={(e) => setBatchModel(e.target.value)}
                  />
                )}
              </label>

              <label className="admin-field">
                <span className="admin-field__label">思考开关</span>
                <select
                  className="admin-input"
                  aria-label="批量配置 思考开关"
                  disabled={!batchProviderId}
                  value={batchThinking}
                  onChange={(e) => setBatchThinking(e.target.value as '' | 'false' | 'true')}
                >
                  <option value="">跟随供应商</option>
                  <option value="false">关闭思考</option>
                  <option value="true">开启思考</option>
                </select>
              </label>

              <button
                type="button"
                className="btn btn-outline btn-sm"
                style={{ alignSelf: 'end', whiteSpace: 'nowrap' }}
                onClick={applyBatchSceneBinding}
              >
                批量应用到所选场景
              </button>
            </div>
          </div>

          {(['efficiency', 'quality'] as const).map((groupKey) => {
            const groupItems = sceneRoutes.filter((item) => (
              groupKey === 'efficiency' ? item.group === 'efficiency' : item.group !== 'efficiency'
            ))
            if (groupItems.length === 0) return null
            return (
              <div key={groupKey} className="admin-scene-route-group">
                <div className="admin-scene-route-group__head">
                  <strong>
                    {groupKey === 'efficiency' ? '高频与实时交互场景' : '后台异步生成场景'}
                  </strong>
                  <span className="hint" style={{ fontSize: 12 }}>{groupItems.length} 个场景</span>
                </div>
                <div className="admin-scene-route-list">
                  {groupItems.map((route) => {
                    const binding = effectiveSceneBinding(route.scene_key, route.binding)
                    const selectedProvider = binding
                      ? providers.find((item) => item.id === binding.provider_id)
                      : undefined
                    const providerModels = selectedProvider?.models ?? []
                    const thinkVal = binding?.thinking_enabled === false
                      ? 'false'
                      : binding?.thinking_enabled === true
                        ? 'true'
                        : ''
                    const badgeText = binding
                      ? `${
                        binding.provider_id === 'default'
                          ? '全局默认'
                          : (selectedProvider?.name ?? route.binding?.provider_name ?? '已指定')
                      } · ${binding.model || selectedProvider?.default_model || cfg.model}${
                        binding.thinking_enabled === false
                          ? ' · 关思考'
                          : binding.thinking_enabled === true
                            ? ' · 开思考'
                            : ''
                      }`
                      : '跟随全局默认'

                    return (
                      <div key={route.scene_key} className="admin-scene-route-card">
                        <div className="admin-scene-route-card__top">
                          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                            <strong>{route.label}</strong>
                            <span className="admin-pill is-neutral mono">{route.scene_key}</span>
                          </div>
                          <span className={`admin-pill ${binding ? 'is-approved' : 'is-neutral'}`}>
                            {badgeText}
                          </span>
                        </div>
                        {route.description && (
                          <p className="hint" style={{ fontSize: 12, margin: 0 }}>{route.description}</p>
                        )}
                        <div className="admin-scene-route-row__controls">
                          <label className="admin-field">
                            <span className="admin-field__label">执行供应商</span>
                            <select
                              className="admin-input"
                              aria-label={`${route.label} 供应商`}
                              value={binding?.provider_id ?? ''}
                              onChange={(e) => {
                                const nextPid = e.target.value
                                if (!nextPid) {
                                  updateSceneBinding(route.scene_key, null)
                                  return
                                }
                                const prov = providers.find((item) => item.id === nextPid)
                                const nextModel = nextPid === 'default'
                                  ? (binding?.model || cfg.model)
                                  : (prov?.default_model || prov?.models[0] || '')
                                updateSceneBinding(route.scene_key, {
                                  provider_id: nextPid,
                                  model: nextModel,
                                  thinking_enabled: binding?.thinking_enabled ?? null,
                                })
                              }}
                            >
                              <option value="">跟随全局默认（不单独指定）</option>
                              <option value="default">跟随当前默认配置</option>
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
                                  aria-label={`${route.label} 预设模型`}
                                  value={providerModels.includes(binding?.model ?? '') ? (binding?.model ?? '') : '__custom__'}
                                  disabled={!binding}
                                  onChange={(e) => {
                                    if (!binding) return
                                    if (e.target.value !== '__custom__') {
                                      updateSceneBinding(route.scene_key, { ...binding, model: e.target.value })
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
                                  aria-label={`${route.label} 模型名`}
                                  disabled={!binding}
                                  value={binding?.model ?? ''}
                                  placeholder="输入该供应商下的模型名"
                                  onChange={(e) => {
                                    if (!binding) return
                                    updateSceneBinding(route.scene_key, { ...binding, model: e.target.value })
                                  }}
                                />
                              </div>
                            ) : (
                              <input
                                className="admin-input"
                                aria-label={`${route.label} 模型名`}
                                disabled={!binding}
                                value={binding?.model ?? ''}
                                placeholder={binding ? '输入该供应商下的模型名' : '跟随全局默认模型'}
                                onChange={(e) => {
                                  if (!binding) return
                                  updateSceneBinding(route.scene_key, { ...binding, model: e.target.value })
                                }}
                              />
                            )}
                          </label>

                          <label className="admin-field">
                            <span className="admin-field__label">思考开关</span>
                            <select
                              className="admin-input"
                              aria-label={`${route.label} 思考开关`}
                              disabled={!binding}
                              value={thinkVal}
                              onChange={(e) => {
                                if (!binding) return
                                const v = e.target.value
                                updateSceneBinding(route.scene_key, {
                                  ...binding,
                                  thinking_enabled: v === 'false' ? false : v === 'true' ? true : null,
                                })
                              }}
                            >
                              <option value="">跟随供应商</option>
                              <option value="false">关闭思考</option>
                              <option value="true">开启思考</option>
                            </select>
                          </label>

                          {binding && (
                            <button
                              type="button"
                              className="btn btn-outline btn-sm"
                              style={{ alignSelf: 'end' }}
                              onClick={() => updateSceneBinding(route.scene_key, null)}
                            >
                              清除
                            </button>
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            )
          })}
        </section>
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
                  ? '全局默认'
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
                          {binding?.provider_id === 'default' && (
                            <option value="default">全局默认配置（旧版兼容 · {cfg.model}）</option>
                          )}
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
                        说明：此模型绑定仅用于管理后台「每日课程 → 内容审核 / 内容库」中的「AI 评审」，不影响本地 Antigravity 定时任务使用的模型。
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
                    placeholder="例如：Amazingzz / Anthropic 官方 / OpenAI 中转"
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

              <div className="admin-model-picker">
                <div className="admin-model-picker__head">
                  <span className="admin-field__label" style={{ margin: 0 }}>
                    可用模型（已选 {providerModal.selectedModels.length} 个）
                  </span>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    disabled={fetchingModels || providerSaving}
                    onClick={() => void fetchModalModels()}
                  >
                    {fetchingModels ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />}
                    一键获取模型
                  </button>
                </div>

                {fetchModelsNotice && (
                  <p className="hint" style={{ fontSize: 12, margin: 0 }}>{fetchModelsNotice}</p>
                )}
                {fetchModelsError && (
                  <p className="admin-inline-error" role="alert" style={{ margin: 0 }}>{fetchModelsError}</p>
                )}

                {providerModal.selectedModels.length > 0 && (
                  <div className="admin-model-picker__selected" aria-label="已选模型列表">
                    {providerModal.selectedModels.map((m) => {
                      const isDef = m === providerModal.default_model
                      return (
                        <span
                          key={m}
                          className={`admin-model-selected-chip${isDef ? ' is-default' : ''}`}
                        >
                          <button
                            type="button"
                            className="admin-model-selected-chip__pick"
                            title={isDef ? '当前默认模型' : '点击设为默认模型'}
                            onClick={() => setProviderModal({ ...providerModal, default_model: m })}
                          >
                            <span className="mono">{m}</span>
                            {isDef && <span>(默认)</span>}
                          </button>
                          <button
                            type="button"
                            className="admin-model-selected-chip__remove"
                            aria-label={`移除模型 ${m}`}
                            onClick={() => removeSelectedModel(m)}
                          >
                            <X size={12} />
                          </button>
                        </span>
                      )
                    })}
                  </div>
                )}

                {providerModal.fetchedModels.length > 0 && (
                  <>
                    <input
                      className="admin-input"
                      aria-label="筛选获取的模型"
                      placeholder="搜索获取到的模型，如 gpt-6.2-sol"
                      value={providerModal.modelSearch}
                      onChange={(e) => setProviderModal({ ...providerModal, modelSearch: e.target.value })}
                    />
                    <div className="admin-model-picker__toolbar">
                      <span className="hint" style={{ fontSize: 12 }}>
                        匹配 {modalFilteredFetched.length} / {providerModal.fetchedModels.length} 个模型
                      </span>
                      <div className="row" style={{ gap: 6 }}>
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          onClick={() => setProviderModal((prev) => (
                            prev ? applySelectedModels(prev, [...prev.selectedModels, ...modalFilteredFetched]) : prev
                          ))}
                        >
                          全选当前结果
                        </button>
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          onClick={() => setProviderModal((prev) => (
                            prev ? applySelectedModels(prev, []) : prev
                          ))}
                        >
                          清空已选
                        </button>
                      </div>
                    </div>
                    <div className="admin-model-picker__list" role="group" aria-label="获取到的模型选项">
                      {modalFilteredFetched.length === 0 ? (
                        <span className="hint" style={{ fontSize: 12, padding: 6 }}>没有匹配的模型</span>
                      ) : (
                        modalFilteredFetched.map((m) => (
                          <label key={m} className="admin-model-picker__item">
                            <input
                              type="checkbox"
                              checked={modalSelectedSet.has(m)}
                              onChange={(e) => toggleFetchedModel(m, e.target.checked)}
                            />
                            <span className="mono">{m}</span>
                            {m === providerModal.default_model && (
                              <span className="admin-pill is-published" style={{ marginLeft: 'auto' }}>默认</span>
                            )}
                          </label>
                        ))
                      )}
                    </div>
                  </>
                )}

                <div className="admin-model-picker__add">
                  <input
                    className="admin-input"
                    aria-label="手动添加模型名"
                    placeholder="手动输入模型名（支持逗号分隔），如 gpt-6.2-sol"
                    value={providerModal.customModelInput}
                    onChange={(e) => setProviderModal({ ...providerModal, customModelInput: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        addCustomModelsToModal()
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={addCustomModelsToModal}
                  >
                    <Plus size={14} />添加模型
                  </button>
                </div>
              </div>

              <div className="admin-provider-modal__row">
                <label className="admin-field">
                  <span className="admin-field__label">默认模型</span>
                  {providerModal.selectedModels.length > 0 ? (
                    <select
                      className="admin-input"
                      aria-label="默认模型"
                      value={providerModal.default_model}
                      onChange={(e) => setProviderModal({ ...providerModal, default_model: e.target.value })}
                    >
                      {providerModal.selectedModels.map((m) => (
                        <option key={m} value={m}>{m}</option>
                      ))}
                    </select>
                  ) : (
                    <input
                      className="admin-input"
                      aria-label="默认模型"
                      placeholder="例如：gpt-6.2-sol"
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
                <div className="admin-provider-switch-row">
                  <IOSSwitch
                    size="sm"
                    checked={providerModal.enabled}
                    label="启用该供应商"
                    onChange={(next) => setProviderModal({ ...providerModal, enabled: next })}
                  />
                  <span>启用该供应商</span>
                </div>
                <div className="admin-provider-switch-row">
                  <IOSSwitch
                    size="sm"
                    checked={providerModal.is_default}
                    label="设为全局默认供应商"
                    onChange={(next) => setProviderModal({ ...providerModal, is_default: next })}
                  />
                  <span>设为全局默认供应商</span>
                </div>
                <div className="admin-provider-switch-row">
                  <IOSSwitch
                    size="sm"
                    checked={providerModal.thinking_enabled}
                    label="开启深度思考"
                    onChange={(next) => setProviderModal({ ...providerModal, thinking_enabled: next })}
                  />
                  <span>开启深度思考</span>
                </div>
              </div>
              <p className="hint" style={{ fontSize: 12, margin: 0 }}>
                关闭后对 Gemini 注入 thinkingBudget=0、对智谱 GLM 与火山方舟（DeepSeek/豆包）注入 thinking=disabled、对百炼 Qwen 关闭思考，显著降低响应耗时
              </p>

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

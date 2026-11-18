import { useState } from 'react'
import { adminApi } from '../lib/adminApi'
import { useAdminApi } from '../hooks/useAdminApi'
import { LoadingDots, ErrorState } from './States'
import { conversationProviderNames as names } from '../lib/conversationProviders'
import type { ConversationConfig, ConversationProviderId } from '../types/api'

export default function ConversationSettingsPanel() {
  const { data: config, loading, error, refresh } = useAdminApi<ConversationConfig>(
    () => adminApi.get('/admin/conversation/config'), [],
  )
  const [selected, setSelected] = useState<ConversationProviderId | null>(null)
  const [enabledDraft, setEnabledDraft] = useState<ConversationProviderId[] | null>(null)
  const [saving, setSaving] = useState(false)
  const [feedback, setFeedback] = useState('')
  if (loading) return <LoadingDots />
  if (error || !config) return <ErrorState message={error || '语音配置不可用'} onRetry={refresh} />
  const provider = selected ?? config.provider
  const enabled = enabledDraft ?? config.enabled_providers
  const providerIds = Object.keys(names) as ConversationProviderId[]
  const save = async () => {
    setSaving(true)
    setFeedback('')
    try {
      await adminApi.put('/admin/conversation/config', { provider, ...(enabled ? { enabled_providers: enabled } : {}) })
      setSelected(null)
      setEnabledDraft(null)
      setFeedback('语音供应商已保存，仅影响新对话')
      refresh()
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : '保存失败')
    } finally { setSaving(false) }
  }
  return <section className="admin-card" aria-label="语音对话供应商">
    <h3>语音对话供应商</h3>
    <p>当前：{names[config.provider]} · {config.source === 'database' ? '数据库配置' : '默认配置'}</p>
    <p>仅影响新对话，正在进行的对话不会切换。不修改文本或图像模型。就绪仅表示本地配置完整，保存不会发起付费测试。</p>
    <label>{enabled ? '默认语音供应商' : '语音供应商'} <select aria-label={enabled ? '默认语音供应商' : '语音供应商'} value={provider} disabled={saving} onChange={(event) => {
      setSelected(event.target.value as ConversationProviderId)
      setFeedback('')
    }}>
      {providerIds.map((name) => <option value={name} key={name}
        disabled={!!enabled && (!enabled.includes(name) || !config.providers[name]?.ready)}>{names[name]}</option>)}
    </select></label>
    {enabled && <p>只有已启用且配置就绪的供应商会提供给用户选择。</p>}
    <ul>{providerIds.map((name) => {
      const info = config.providers[name]
      return <li key={name}>
        {enabled ? <label><input type="checkbox" checked={enabled.includes(name)}
          disabled={saving || (!info?.ready && !enabled.includes(name))}
          onChange={(event) => {
            setEnabledDraft(event.target.checked ? [...enabled, name] : enabled.filter((item) => item !== name))
            setFeedback('')
          }} />启用 {names[name]}</label> : names[name]}：{info?.ready ? '配置就绪' : '未配置'}
        {info?.model && ` · ${info.model}`}
        {info?.region && ` · ${info.region}`}
      </li>
    })}</ul>
    {enabled && !enabled.includes(provider) && <p>请选择一项已启用且配置就绪的默认供应商。</p>}
    <button className="btn btn-primary" type="button" disabled={saving || !config.providers[provider]?.ready || (!!enabled && !enabled.includes(provider))} onClick={() => void save()}>
      {saving ? '保存中…' : '保存语音供应商'}
    </button>
    {feedback && <p role="status">{feedback}</p>}
  </section>
}

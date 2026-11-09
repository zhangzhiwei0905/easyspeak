import { useState } from 'react'
import { adminApi } from '../lib/adminApi'
import { useAdminApi } from '../hooks/useAdminApi'
import { LoadingDots, ErrorState } from './States'
import type { ConversationConfig } from '../types/api'

export default function ConversationSettingsPanel() {
  const { data: config, loading, error, refresh } = useAdminApi<ConversationConfig>(
    () => adminApi.get('/admin/conversation/config'), [],
  )
  const [selected, setSelected] = useState<ConversationConfig['provider'] | null>(null)
  const [saving, setSaving] = useState(false)
  const [feedback, setFeedback] = useState('')
  if (loading) return <LoadingDots />
  if (error || !config) return <ErrorState message={error || '语音配置不可用'} onRetry={refresh} />
  const provider = selected ?? config.provider
  const save = async () => {
    setSaving(true)
    setFeedback('')
    try {
      await adminApi.put('/admin/conversation/config', { provider })
      setFeedback('语音供应商已保存，仅影响新对话')
      refresh()
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : '保存失败')
    } finally { setSaving(false) }
  }
  return <section className="admin-card" aria-label="语音对话供应商">
    <h3>语音对话供应商</h3>
    <p>当前：{config.provider === 'qwen' ? 'Qwen' : 'ElevenLabs'} · {config.source === 'database' ? '数据库配置' : '默认配置'}</p>
    <p>仅影响新对话，正在进行的对话不会切换。不修改文本或图像模型。就绪仅表示本地配置完整，保存不会发起付费测试。</p>
    <label>语音供应商 <select aria-label="语音供应商" value={provider} onChange={(event) => {
      setSelected(event.target.value as ConversationConfig['provider'])
      setFeedback('')
    }}>
      <option value="elevenlabs">ElevenLabs</option>
      <option value="qwen">Qwen</option>
    </select></label>
    <ul>{(['elevenlabs', 'qwen'] as const).map((name) => <li key={name}>
      {name === 'qwen' ? 'Qwen' : 'ElevenLabs'}：{config.providers[name].ready ? '配置就绪' : '未配置'}
      {config.providers[name].model && ` · ${config.providers[name].model}`}
      {config.providers[name].region && ` · ${config.providers[name].region}`}
    </li>)}</ul>
    <button className="btn btn-primary" type="button" disabled={saving || !config.providers[provider].ready} onClick={() => void save()}>
      {saving ? '保存中…' : '保存语音供应商'}
    </button>
    {feedback && <p role="status">{feedback}</p>}
  </section>
}

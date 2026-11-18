import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowLeft, ChevronLeft, ChevronRight, Clock3, MessageCircle, Trash2 } from 'lucide-react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import PageHeader from '../components/PageHeader'
import { EmptyState, ErrorState, LoadingDots } from '../components/States'
import { api, getAuthSessionRevision } from '../lib/api'
import { onGateChange } from '../lib/auth'
import { conversationHistoryView, conversationProviderNames } from '../lib/conversationProviders'
import { formatQuotaClock } from '../lib/quota'
import type { ConversationHistoryDetail as HistoryDetail, ConversationHistoryPage, ConversationHistorySummary } from '../types/api'
import './ConversationHistory.css'

function sessionTime(value: string | null) {
  if (!value) return '时间未记录'
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
  }).format(new Date(value))
}

const transcriptStatus: Record<ConversationHistorySummary['transcript_status'], string> = {
  pending: '文字同步中', ready: '查看复盘', partial: '部分文字可用',
  failed: '文字同步失败', unavailable: '无可用文字',
}

function ModelAttribution({ item }: { item: ConversationHistorySummary }) {
  if (!item.model_ids) return null
  return <span className="conversation-history-model">{item.model_ids.length
    ? `${item.model_ids.join('、')}${item.model_attribution_complete ? '' : '（部分回合未记录）'}`
    : '模型未记录'}</span>
}

function showDuration(duration: number | null) {
  return duration === null ? '时长未记录' : formatQuotaClock(duration)
}

function useHistoryRevision() {
  const [revision, setRevision] = useState(getAuthSessionRevision)
  useEffect(() => onGateChange(() => setRevision(getAuthSessionRevision())), [])
  return revision
}

export function ConversationHistory() {
  const revision = useHistoryRevision()
  return <HistoryList key={revision} />
}

function HistoryList() {
  const navigate = useNavigate()
  const [page, setPage] = useState(1)
  const [data, setData] = useState<ConversationHistoryPage | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const request = useRef(0)
  const load = useCallback(async () => {
    const id = ++request.current
    const revision = getAuthSessionRevision()
    const current = () => id === request.current && revision === getAuthSessionRevision()
    setLoading(true)
    setError(null)
    try {
      const view = await conversationHistoryView()
      if (!current()) return
      const result = await api.get<ConversationHistoryPage>(`/conversation/history?page=${page}&size=20${view ? `&${view}` : ''}`)
      if (current()) setData(result)
    } catch (caught) {
      if (current()) setError(caught instanceof Error ? caught.message : '对话记录加载失败')
    } finally {
      if (current()) setLoading(false)
    }
  }, [page])
  // Data fetching is synchronized with the page parameter; cleanup invalidates stale responses.
  // oxlint-disable-next-line react/set-state-in-effect
  useEffect(() => {
    const requests = request
    // oxlint-disable-next-line react/set-state-in-effect
    void load()
    return () => { requests.current++ }
  }, [load])

  return <div className="page conversation-history-page">
    <PageHeader title="对话复盘" subtitle="回顾与不同语音供应商的对话" action={
      <button className="icon-button" type="button" aria-label="返回口语对话" title="返回" onClick={() => navigate('/conversation')}>
        <ArrowLeft size={19} aria-hidden />
      </button>
    } />
    {loading ? <LoadingDots /> : error ? <ErrorState message={error} onRetry={() => void load()} /> :
      !data?.items.length ? <EmptyState title="还没有对话记录" desc="完成一次英语对话后，可以在这里复盘。" icon={MessageCircle} /> : <>
        <div className="conversation-history-list">
          {data.items.map((item) => <Link className="conversation-history-row" key={item.session_id} to={`/conversation/history/${item.session_id}`}>
            <div className="conversation-history-row__meta">
              <span>{sessionTime(item.started_at)}</span>
              <span><Clock3 size={14} aria-hidden />{showDuration(item.duration_seconds)}</span>
            </div>
            <ModelAttribution item={item} />
            <div className="conversation-history-row__footer">
              <span>{conversationProviderNames[item.provider]} · {item.message_count} 条</span>
              <span>{transcriptStatus[item.transcript_status]}<ChevronRight size={15} aria-hidden /></span>
            </div>
          </Link>)}
        </div>
        {data.pages > 1 && <nav className="conversation-history-pagination" aria-label="对话记录分页">
          <button className="icon-button" type="button" aria-label="上一页" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}><ChevronLeft size={18} /></button>
          <span>{page} / {data.pages}</span>
          <button className="icon-button" type="button" aria-label="下一页" disabled={page >= data.pages} onClick={() => setPage((value) => value + 1)}><ChevronRight size={18} /></button>
        </nav>}
      </>}
  </div>
}

export function ConversationHistoryDetail() {
  const revision = useHistoryRevision()
  const { sessionId = '' } = useParams()
  return <HistoryDetailPage key={`${revision}:${sessionId}`} sessionId={sessionId} />
}

function HistoryDetailPage({ sessionId }: { sessionId: string }) {
  const navigate = useNavigate()
  const [data, setData] = useState<HistoryDetail | null>(null)
  const historyPath = useRef('')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [deleting, setDeleting] = useState(false)
  const request = useRef(0)
  const load = useCallback(async () => {
    const id = ++request.current
    const revision = getAuthSessionRevision()
    const current = () => id === request.current && revision === getAuthSessionRevision()
    setLoading(true)
    setError(null)
    try {
      const view = await conversationHistoryView()
      if (!current()) return
      const path = `/conversation/history/${encodeURIComponent(sessionId)}${view ? `?${view}` : ''}`
      const result = await api.get<HistoryDetail>(path)
      if (current()) { historyPath.current = path; setData(result) }
    } catch (caught) {
      if (current()) setError(caught instanceof Error ? caught.message : '对话记录加载失败')
    } finally {
      if (current()) setLoading(false)
    }
  }, [sessionId])
  // A direct URL change cannot be overwritten by the previous detail response.
  // oxlint-disable-next-line react/set-state-in-effect
  useEffect(() => {
    const requests = request
    // oxlint-disable-next-line react/set-state-in-effect
    void load()
    return () => { requests.current++ }
  }, [load])
  const remove = async () => {
    if (!window.confirm('仅删除 EasySpeak 中的复盘文字，不影响额度记录，也不会删除供应商端记录。确定删除吗？')) return
    const revision = getAuthSessionRevision()
    const id = request.current
    const current = () => id === request.current && revision === getAuthSessionRevision()
    setDeleting(true)
    setError(null)
    try {
      await api.del(historyPath.current)
      if (current()) navigate('/conversation/history', { replace: true })
    } catch (caught) {
      if (!current()) return
      setError(caught instanceof Error ? caught.message : '删除失败，请重试')
      setDeleting(false)
    }
  }

  return <div className="page conversation-history-page">
    <PageHeader title="对话详情" subtitle={data ? `${sessionTime(data.started_at)} · ${showDuration(data.duration_seconds)}` : '对话原文'} action={
      <button className="icon-button" type="button" aria-label="返回对话复盘" title="返回" onClick={() => navigate('/conversation/history')}>
        <ArrowLeft size={19} aria-hidden />
      </button>
    } />
    {loading ? <LoadingDots /> : error && !data ? <ErrorState message={error} onRetry={() => void load()} /> : data && <>
      <div className="conversation-history-detail__meta"><span>{conversationProviderNames[data.provider]}</span><span>{data.message_count} 条原文</span><ModelAttribution item={data} /></div>
      {data.messages.length > 0 && data.transcript_status !== 'ready' && <p role="status">{transcriptStatus[data.transcript_status]}</p>}
      <section className="conversation-history-messages" aria-label="对话原文">
        {data.messages.length ? data.messages.map((message, index) => <div key={message.sequence ?? index} className={`conversation-history-message conversation-history-message--${message.role}`}>
          <span>{message.role === 'user' ? '你' : 'AI'}</span>
          <p>{message.text}{message.interrupted && <small>（已打断）</small>}</p>
        </div>) : <EmptyState title={data.transcript_status === 'ready' ? '本次没有对话文字' : transcriptStatus[data.transcript_status]} desc="历史对话只能复盘，不能恢复或继续。" />}
      </section>
      {error && <p className="conversation-history-delete-error" role="alert">{error}</p>}
      <button className="btn btn-outline conversation-history-delete" type="button" disabled={deleting} onClick={() => void remove()}>
        <Trash2 size={17} aria-hidden />{deleting ? '正在删除…' : '删除这条复盘记录'}
      </button>
      <p className="conversation-history-privacy">仅删除 EasySpeak 中的复盘文字，不影响额度流水，也不会删除供应商端记录。</p>
    </>}
  </div>
}

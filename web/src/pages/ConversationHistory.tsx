import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowLeft, ChevronLeft, ChevronRight, Clock3, MessageCircle, Trash2 } from 'lucide-react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import PageHeader from '../components/PageHeader'
import { EmptyState, ErrorState, LoadingDots } from '../components/States'
import { api } from '../lib/api'
import { formatQuotaClock } from '../lib/quota'
import type { ConversationHistoryDetail, ConversationHistoryPage } from '../types/api'
import './ConversationHistory.css'

function sessionTime(value: string) {
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
  }).format(new Date(value))
}

export function ConversationHistory() {
  const navigate = useNavigate()
  const [page, setPage] = useState(1)
  const [data, setData] = useState<ConversationHistoryPage | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const request = useRef(0)
  const load = useCallback(async () => {
    const id = ++request.current
    setLoading(true)
    setError(null)
    try {
      const result = await api.get<ConversationHistoryPage>(`/conversation/history?page=${page}&size=20`)
      if (id === request.current) setData(result)
    } catch (caught) {
      if (id === request.current) setError(caught instanceof Error ? caught.message : '对话记录加载失败')
    } finally {
      if (id === request.current) setLoading(false)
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
    <PageHeader title="对话复盘" subtitle="查看 Fish Audio 英文对话原文" action={
      <button className="icon-button" type="button" aria-label="返回口语对话" title="返回" onClick={() => navigate('/conversation')}>
        <ArrowLeft size={19} aria-hidden />
      </button>
    } />
    {loading ? <LoadingDots /> : error ? <ErrorState message={error} onRetry={() => void load()} /> :
      !data?.items.length ? <EmptyState title="还没有对话记录" desc="完成一次 Fish Audio 英语对话后，可以在这里复盘。" icon={MessageCircle} /> : <>
        <div className="conversation-history-list">
          {data.items.map((item) => <Link className="conversation-history-row" key={item.session_id} to={`/conversation/history/${item.session_id}`}>
            <div className="conversation-history-row__meta">
              <span>{sessionTime(item.started_at)}</span>
              <span><Clock3 size={14} aria-hidden />{formatQuotaClock(item.duration_seconds ?? 0)}</span>
            </div>
            <p>{item.preview || '本次对话没有可展示的文字'}</p>
            <div className="conversation-history-row__footer">
              <span>Fish Audio · {item.message_count} 条</span>
              <span>{item.transcript_status === 'ready' ? '查看复盘' : '记录同步中'}<ChevronRight size={15} aria-hidden /></span>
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
  const { sessionId = '' } = useParams()
  const navigate = useNavigate()
  const [data, setData] = useState<ConversationHistoryDetail | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [deleting, setDeleting] = useState(false)
  const request = useRef(0)
  const load = useCallback(async () => {
    const id = ++request.current
    setLoading(true)
    setError(null)
    try {
      const result = await api.get<ConversationHistoryDetail>(`/conversation/history/${encodeURIComponent(sessionId)}`)
      if (id === request.current) setData(result)
    } catch (caught) {
      if (id === request.current) setError(caught instanceof Error ? caught.message : '对话记录加载失败')
    } finally {
      if (id === request.current) setLoading(false)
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
    if (!window.confirm('仅删除 EasySpeak 中的英文复盘文字，不影响额度记录，也不代表删除 Fish Audio 云端记录。确定删除吗？')) return
    setDeleting(true)
    setError(null)
    try {
      await api.del(`/conversation/history/${encodeURIComponent(sessionId)}`)
      navigate('/conversation/history', { replace: true })
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : '删除失败，请重试')
      setDeleting(false)
    }
  }

  return <div className="page conversation-history-page">
    <PageHeader title="对话详情" subtitle={data ? `${sessionTime(data.started_at)} · ${formatQuotaClock(data.duration_seconds ?? 0)}` : '英文对话原文'} action={
      <button className="icon-button" type="button" aria-label="返回对话复盘" title="返回" onClick={() => navigate('/conversation/history')}>
        <ArrowLeft size={19} aria-hidden />
      </button>
    } />
    {loading ? <LoadingDots /> : error && !data ? <ErrorState message={error} onRetry={() => void load()} /> : data && <>
      <div className="conversation-history-detail__meta"><span>Fish Audio</span><span>{data.message_count} 条英文原文</span></div>
      <section className="conversation-history-messages" aria-label="英文对话原文">
        {data.messages.length ? data.messages.map((message) => <div key={message.sequence} className={`conversation-history-message conversation-history-message--${message.role}`}>
          <span>{message.role === 'user' ? '你' : 'AI'}</span>
          <p>{message.text}</p>
        </div>) : <EmptyState title={data.transcript_status === 'ready' ? '本次没有对话文字' : '英文记录正在同步'} desc="历史对话只能复盘，不能恢复或继续。" />}
      </section>
      {error && <p className="conversation-history-delete-error" role="alert">{error}</p>}
      <button className="btn btn-outline conversation-history-delete" type="button" disabled={deleting} onClick={() => void remove()}>
        <Trash2 size={17} aria-hidden />{deleting ? '正在删除…' : '删除这条复盘记录'}
      </button>
      <p className="conversation-history-privacy">仅删除本地英文文字，不影响额度流水，也不代表删除 Fish Audio 云端记录。</p>
    </>}
  </div>
}

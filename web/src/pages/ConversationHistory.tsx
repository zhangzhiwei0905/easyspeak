import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Clock3, Languages, MessageCircle, Trash2 } from 'lucide-react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import ConversationRecapEntry from '../components/ConversationRecapEntry'
import Navbar from '../components/Navbar'
import SentenceFavoriteStar from '../components/SentenceFavoriteStar'
import SpeakButton from '../components/SpeakButton'
import { EmptyState, ErrorState, LoadingDots } from '../components/States'
import { api, getAuthSessionRevision } from '../lib/api'
import { onGateChange } from '../lib/auth'
import {
  DEFAULT_CONVERSATION_PREFERENCES,
  getConversationPreferences,
  updateConversationPreferences,
} from '../lib/conversationPreferences'
import { conversationHistoryView } from '../lib/conversationProviders'
import { fetchSessionTranslations, type TranslationEntry } from '../lib/conversationTranslations'
import { backTo } from '../lib/navigation'
import { formatQuotaClock } from '../lib/quota'
import type {
  ConversationHistoryDetail as HistoryDetail,
  ConversationHistoryPage,
  ConversationHistorySummary,
  ConversationPreferences,
} from '../types/api'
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
    <Navbar title="对话复盘" subtitle="回顾你的英语口语对话原文" backLabel="返回口语对话" fallback="/conversation" />
    {loading ? <LoadingDots /> : error ? <ErrorState message={error} onRetry={() => void load()} /> :
      !data?.items.length ? <EmptyState title="还没有对话记录" desc="完成一次英语对话后，可以在这里复盘。" icon={MessageCircle} /> : <>
        <div className="conversation-history-list">
          {data.items.map((item) => <Link className="conversation-history-row" key={item.session_id} to={`/conversation/history/${item.session_id}`}>
            <div className="conversation-history-row__meta">
              <span className={`conversation-history-mode${item.mode === 'topic' ? ' is-topic' : ''}`}>
                {item.mode === 'topic' && item.scenario?.theme_zh
                  ? `场景实战 · ${item.scenario.theme_zh}`
                  : item.mode === 'topic'
                    ? '场景实战'
                    : '自由对话'}
              </span>
              <span>{sessionTime(item.started_at)}</span>
              <span><Clock3 size={14} aria-hidden />{showDuration(item.duration_seconds)}</span>
            </div>
            <div className="conversation-history-row__footer">
              <span>{item.message_count} 条对话</span>
              <span className="conversation-history-row__badges">
                {item.recap_status === 'ready' && (
                  <span className="conversation-history-recap-badge">复盘卡已就绪</span>
                )}
                <span>{transcriptStatus[item.transcript_status]}<ChevronRight size={15} aria-hidden /></span>
              </span>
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
  const location = useLocation()
  const [data, setData] = useState<HistoryDetail | null>(null)
  const historyPath = useRef('')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [deleting, setDeleting] = useState(false)
  const [preferences, setPreferences] = useState<ConversationPreferences>(DEFAULT_CONVERSATION_PREFERENCES)
  const [translations, setTranslations] = useState<Record<string, TranslationEntry>>({})
  const translationsRef = useRef<Record<string, TranslationEntry>>({})
  const inflightRef = useRef<Set<string>>(new Set())
  const translationEpochRef = useRef(0)
  const translationMountedRef = useRef(true)
  const request = useRef(0)
  const load = useCallback(async () => {
    const id = ++request.current
    const revision = getAuthSessionRevision()
    const current = () => id === request.current && revision === getAuthSessionRevision()
    setLoading(true)
    setError(null)
    try {
      const [view, prefs] = await Promise.all([
        conversationHistoryView(),
        getConversationPreferences().catch(() => DEFAULT_CONVERSATION_PREFERENCES),
      ])
      if (!current()) return
      setPreferences(prefs)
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
  useEffect(() => {
    translationMountedRef.current = true
    translationEpochRef.current += 1
    const inflight = inflightRef.current
    inflight.clear()
    translationsRef.current = {}
    // oxlint-disable-next-line react/set-state-in-effect
    setTranslations({})
    return () => {
      translationMountedRef.current = false
      translationEpochRef.current += 1
      inflight.clear()
    }
  }, [sessionId])
  useEffect(() => {
    if (!preferences.translation_enabled || !data?.messages.length) return
    const pending = data.messages
      .map((message, index) => ({ message, seq: message.sequence ?? index, id: `msg-${message.sequence ?? index}` }))
      .filter(({ message, id }) =>
        message.role === 'agent'
        && Boolean(message.text.trim())
        && !translationsRef.current[id]
        && !inflightRef.current.has(id),
      )
    if (!pending.length) return
    const epoch = translationEpochRef.current
    const inflight = inflightRef.current
    pending.forEach(({ id }) => inflight.add(id))
    void fetchSessionTranslations(
      sessionId,
      pending.map(({ id, seq, message }) => ({ message_id: id, sequence: seq, text: message.text })),
    ).then((results) => {
      if (epoch === translationEpochRef.current) {
        pending.forEach(({ id }) => inflight.delete(id))
      }
      if (epoch !== translationEpochRef.current || !translationMountedRef.current) return
      setTranslations((current) => {
        const next = { ...current }
        for (const item of results) {
          next[item.message_id] = {
            status: item.status,
            translation: item.translation,
            ...(item.error ? { error: item.error } : {}),
          }
        }
        translationsRef.current = next
        return next
      })
    })
  }, [preferences.translation_enabled, data, sessionId])
  const toggleTranslation = () => {
    const next = !preferences.translation_enabled
    setPreferences((cur) => ({ ...cur, translation_enabled: next }))
    void updateConversationPreferences({ translation_enabled: next }).catch(() => {})
  }
  const retryMessageTranslation = (id: string, seq: number, text: string) => {
    if (inflightRef.current.has(id)) return
    const epoch = translationEpochRef.current
    const inflight = inflightRef.current
    inflight.add(id)
    setTranslations((current) => {
      const next: Record<string, TranslationEntry> = { ...current, [id]: { status: 'loading' } }
      translationsRef.current = next
      return next
    })
    void fetchSessionTranslations(sessionId, [{ message_id: id, sequence: seq, text }]).then((results) => {
      if (epoch === translationEpochRef.current) {
        inflight.delete(id)
      }
      if (epoch !== translationEpochRef.current || !translationMountedRef.current) return
      setTranslations((current) => {
        const next = { ...current }
        for (const item of results) {
          next[item.message_id] = {
            status: item.status,
            translation: item.translation,
            ...(item.error ? { error: item.error } : {}),
          }
        }
        translationsRef.current = next
        return next
      })
    })
  }
  const remove = async () => {
    if (!window.confirm('仅删除 EasySpeak 中的复盘文字，不影响额度记录。确定删除吗？')) return
    const revision = getAuthSessionRevision()
    const id = request.current
    const current = () => id === request.current && revision === getAuthSessionRevision()
    setDeleting(true)
    setError(null)
    try {
      await api.del(historyPath.current)
      if (current()) backTo(navigate, location, '/conversation/history')
    } catch (caught) {
      if (!current()) return
      setError(caught instanceof Error ? caught.message : '删除失败，请重试')
      setDeleting(false)
    }
  }

  return <div className="page conversation-history-page">
    <Navbar
      title="对话详情"
      subtitle={data ? `${sessionTime(data.started_at)} · ${showDuration(data.duration_seconds)}` : '对话原文'}
      backLabel="返回对话复盘"
      fallback="/conversation/history"
    />
    {loading ? <LoadingDots /> : error && !data ? <ErrorState message={error} onRetry={() => void load()} /> : data && <>
      <div className="conversation-history-detail__meta">
        <span className={`conversation-history-mode${data.mode === 'topic' ? ' is-topic' : ''}`}>
          {data.mode === 'topic' && data.scenario?.theme_zh
            ? `场景实战 · ${data.scenario.theme_zh}`
            : data.mode === 'topic'
              ? '场景实战'
              : '自由对话'}
        </span>
        <span>{data.message_count} 条原文</span>
        <button
          type="button"
          className={`conversation-history-translation-toggle${preferences.translation_enabled ? ' is-active' : ''}`}
          aria-pressed={preferences.translation_enabled}
          onClick={toggleTranslation}
        >
          <Languages size={14} aria-hidden />
          AI 译文
        </button>
      </div>
      {data.messages.length > 0 && data.transcript_status !== 'ready' && <p role="status">{transcriptStatus[data.transcript_status]}</p>}
      <ConversationRecapEntry sessionId={sessionId} variant="history" />
      <section className="conversation-history-messages" aria-label="对话原文">
        {data.messages.length ? data.messages.map((message, index) => {
          const seq = message.sequence ?? index
          const msgId = `msg-${seq}`
          const tr = translations[msgId]
          const showTr = preferences.translation_enabled && message.role === 'agent'
          return (
            <div key={seq} className={`conversation-history-message conversation-history-message--${message.role}`}>
              <span>{message.role === 'user' ? '你' : 'AI'}</span>
              <div className="conversation-history-message__body">
                <p>{message.text}{message.interrupted && <small>（已打断）</small>}</p>
                {message.role === 'agent' && message.text.trim() && (
                  <div className="conversation-history-message__actions">
                    <SentenceFavoriteStar
                      text={message.text}
                      translation={tr?.status === 'ready' ? tr.translation : undefined}
                      sourceType="conversation"
                      sourceLabel="AI 对话 · 原文"
                      size={13}
                    />
                    <SpeakButton text={message.text} source="fish" tier="dynamic" size={13} ariaLabel="播放 AI 句子" />
                  </div>
                )}
                {showTr && (
                  <div className="conversation-history-message__translation">
                    {tr?.status === 'ready' && tr.translation ? (
                      <span>{tr.translation}</span>
                    ) : tr?.status === 'too_long' ? (
                      <span>内容较长，暂不翻译</span>
                    ) : tr?.status === 'failed' ? (
                      <span className="is-error">
                        {tr.error || '翻译失败'}
                        <button type="button" onClick={() => retryMessageTranslation(msgId, seq, message.text)}>重试</button>
                      </span>
                    ) : (
                      <span className="conversation-tr-loading">
                        <span className="conversation-tr-shimmer" aria-hidden="true" />
                        <span>翻译中…</span>
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>
          )
        }) : <EmptyState title={data.transcript_status === 'ready' ? '本次没有对话文字' : transcriptStatus[data.transcript_status]} desc="历史对话只能复盘，不能恢复或继续。" />}
      </section>
      {error && <p className="conversation-history-delete-error" role="alert">{error}</p>}
      <button className="btn btn-outline conversation-history-delete" type="button" disabled={deleting} onClick={() => void remove()}>
        <Trash2 size={17} aria-hidden />{deleting ? '正在删除…' : '删除这条复盘记录'}
      </button>
      <p className="conversation-history-privacy">仅删除 EasySpeak 中的复盘文字，不影响额度流水。</p>
    </>}
  </div>
}

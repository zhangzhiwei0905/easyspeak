import { useEffect, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { ArrowRight, BookMarked, RotateCcw } from 'lucide-react'
import Navbar from '../components/Navbar'
import SentenceFavoriteStar from '../components/SentenceFavoriteStar'
import SpeakButton from '../components/SpeakButton'
import { ErrorState, LoadingDots } from '../components/States'
import CampUnavailable from '../components/camp/CampUnavailable'
import { ApiError } from '../lib/api'
import { campApi, getApiErrorCode, getApiErrorMessage, trackCamp } from '../lib/camp'
import { backTo, getPreviousRouteEntry } from '../lib/navigation'
import type { CampReportResponse } from '../types/api'

const LEVEL_BADGE: Record<string, { label: string; bg: string }> = {
  excellent: { label: '优秀通关', bg: 'var(--tint-success)' },
  pass: { label: '顺利通关', bg: 'var(--tint-primary)' },
  retry: { label: '待重测冲刺', bg: 'var(--tint-warning)' },
  in_progress: { label: '学习中', bg: 'var(--color-card)' },
}

export default function CampReport() {
  const { slug = 'travel' } = useParams()
  const navigate = useNavigate()
  const location = useLocation()
  const [data, setData] = useState<CampReportResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [notFound, setNotFound] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = () => {
    setLoading(true)
    setError(null)
    setNotFound(false)
    campApi
      .getReport(slug)
      .then((res) => {
        setData(res)
        trackCamp('camp_report_viewed', { camp: slug })
      })
      .catch((caught: unknown) => {
        if (caught instanceof ApiError && caught.status === 404) {
          if (getApiErrorCode(caught) === 'not_enrolled') {
            navigate(`/camp/${slug}`, { replace: true })
            return
          }
          setNotFound(true)
        } else {
          setError(getApiErrorMessage(caught, '加载成绩单失败'))
        }
      })
      .finally(() => setLoading(false))
  }

  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug])

  const goBack = () => {
    const prev = getPreviousRouteEntry(location)
    backTo(
      navigate,
      location,
      prev?.pathname === '/' || prev?.pathname === '/practice/camp' ? prev.pathname : `/camp/${slug}/home`,
    )
  }

  if (notFound) return <CampUnavailable title="结营成绩单" />
  if (loading) return <div className="camp-page"><Navbar title="结营成绩单" onBack={goBack} /><LoadingDots /></div>
  if (error || !data) return <div className="camp-page"><Navbar title="结营成绩单" onBack={goBack} /><ErrorState message={error || '加载失败'} onRetry={load} /></div>

  const { baseline, final, day_scores, retake_allowed, reward_granted, certificate, camp } = data
  const badge = LEVEL_BADGE[certificate.level] || LEVEL_BADGE.in_progress
  const campTitle = certificate.camp_title || camp?.title || '7 天口语打卡营'
  const contextLabel = certificate.context_label_zh || camp?.context_label_zh || '目的地'
  const phrasebookTitle = camp?.phrasebook_title_zh || '随身句卡'
  const dims = final
    ? [
        { key: 'task', label: '任务完成', weight: '40%', val: final.task },
        { key: 'intel', label: '可懂度', weight: '25%', val: final.intel },
        { key: 'resp', label: '听懂并回应', weight: '20%', val: final.resp },
        { key: 'fluency', label: '流利与救场', weight: '15%', val: final.fluency },
      ]
    : []

  return (
    <div className="camp-page">
      <Navbar title="结营成绩单" onBack={goBack} />

      <section className="camp-card" style={{ textAlign: 'center', background: badge.bg }}>
        <div style={{ fontSize: 38 }} aria-hidden>🏅</div>
        <div className="camp-eyebrow">CERTIFICATE · {badge.label}</div>
        <h1 style={{ fontSize: 20, fontWeight: 800, margin: '6px 0 2px' }}>
          {certificate.nickname} · {campTitle}
        </h1>
        <div className="hint" style={{ fontSize: 12 }}>
          {contextLabel}：{certificate.destination_zh} · {certificate.date}
        </div>

        <div className="row" style={{ justifyContent: 'center', alignItems: 'flex-end', gap: 22, marginTop: 14 }}>
          <div>
            <div className="hint" style={{ fontSize: 11 }}>Day0 起点</div>
            <strong className="hint" style={{ fontSize: 24 }}>{baseline?.score ?? '--'}</strong>
          </div>
          <span style={{ fontSize: 18, marginBottom: 6 }}>→</span>
          <div>
            <div className="hint" style={{ fontSize: 11 }}>结营得分</div>
            <strong style={{ fontSize: 40, lineHeight: 1, color: 'var(--color-primary)' }}>
              {final?.total ?? '--'}
            </strong>
          </div>
        </div>
        <div style={{ fontSize: 13, marginTop: 8 }}>
          能独立完成的场景：<strong>{baseline?.scenes_ready ?? 0}/7 → {final?.scenes_ready ?? 0}/7</strong>
        </div>
      </section>

      {dims.length > 0 && (
        <section>
          <h2 style={{ fontSize: 16, fontWeight: 800, margin: '4px 0 8px' }}>能力维度</h2>
          <div className="camp-card--flat" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {dims.map((d) => (
              <div key={d.key}>
                <div className="row" style={{ justifyContent: 'space-between', fontSize: 13, marginBottom: 4 }}>
                  <span>{d.label} <span className="hint">{d.weight}</span></span>
                  <strong>{d.val}</strong>
                </div>
                <div className="camp-seg" style={{ height: 8 }}>
                  <i style={{ width: `${d.val}%` }} />
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      <section>
        <h2 style={{ fontSize: 16, fontWeight: 800, margin: '4px 0 8px' }}>7 天学习轨迹</h2>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 6 }}>
          {day_scores.map((d) => (
            <div key={d.day} className="camp-card--flat" style={{ textAlign: 'center', padding: 8 }}>
              <div style={{ fontSize: 18 }}>{d.icon}</div>
              <div style={{ fontSize: 11, fontWeight: 700 }}>Day{d.day}</div>
              <div className="hint" style={{ fontSize: 11 }}>{d.score !== null ? `${d.score}分` : d.completed ? '已完' : '未完'}</div>
            </div>
          ))}
        </div>
      </section>

      {final && final.weak_items.length > 0 && (
        <section>
          <h2 style={{ fontSize: 16, fontWeight: 800, margin: '4px 0 8px' }}>最值得继续练的 3 条表达</h2>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {final.weak_items.map((w) => (
              <div key={w.id} className="camp-card--flat row" style={{ gap: 10, alignItems: 'center' }}>
                <SpeakButton text={w.en} size={15} ariaLabel={`播放 ${w.en}`} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 14, fontWeight: 700 }}>{w.en}</div>
                  <div className="hint" style={{ fontSize: 12 }}>Day{w.day} · {w.zh}</div>
                </div>
                <SentenceFavoriteStar
                  text={w.en}
                  translation={w.zh}
                  note={`Day ${w.day}`}
                  sourceType="camp_expression"
                  sourceLabel="打卡营 · 重点复练"
                  size={13}
                />
              </div>
            ))}
          </div>
        </section>
      )}

      {reward_granted && (
        <div className="camp-card" style={{ background: 'var(--tint-success)' }}>
          <strong>🎁 完课奖励已发放</strong>
          <div style={{ fontSize: 13, marginTop: 4 }}>10 分钟 AI 对话额度已到账，可在自由对话或场景实战中使用。</div>
        </div>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {retake_allowed && (
          <button
            type="button"
            className="camp-btn camp-btn--primary camp-btn--block"
            onClick={() => navigate(`/camp/${slug}/day/7`)}
          >
            <RotateCcw size={15} /> 3 天内免费重测一次
          </button>
        )}
        <button
          type="button"
          className="camp-btn camp-btn--ghost camp-btn--block"
          onClick={() => navigate(`/camp/${slug}/phrasebook`)}
        >
          <BookMarked size={15} /> 打开{phrasebookTitle} <ArrowRight size={14} />
        </button>
      </div>

      {camp?.next_camp && (
        <div className="camp-card--flat row" style={{ justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
          <div>
            <div className="camp-eyebrow">推荐下一期</div>
            <div style={{ fontWeight: 700, fontSize: 14, marginTop: 2 }}>
              {camp.next_camp.icon} 第 {camp.next_camp.episode} 期 · {camp.next_camp.title}
            </div>
          </div>
          <button
            type="button"
            className="camp-btn camp-btn--ghost"
            onClick={() => navigate(`/camp/${camp.next_camp!.slug}`)}
          >
            {camp.next_camp.preview_only ? '预览课表' : '立即查看'} <ArrowRight size={14} />
          </button>
        </div>
      )}
    </div>
  )
}
